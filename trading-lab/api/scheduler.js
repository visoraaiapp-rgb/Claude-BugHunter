// /api/scheduler — protégé par CRON_SECRET. Crée, met à jour, met en pause et
// surveille la tâche cron-job.org qui fait tourner le serveur chaque minute,
// même navigateur fermé et téléphone éteint.
//
// Clé API cron-job.org : en-tête `x-cronjob-key` envoyé par l'application
// (mémorisée dans le navigateur), ou variable Vercel CRONJOB_API_KEY.
// POST { action: 'status' }                     état et dernières exécutions
// POST { action: 'setup', config, bypass? }     crée ou met à jour la tâche (active)
// POST { action: 'pause' }                      désactive la tâche
// POST { action: 'watchdog' }                   (gardien horaire) réactive la tâche désactivée
// POST { action: 'config', resume? }            réglages enregistrés dans la tâche ;
//                                               resume: réactive une tâche désactivée par cron-job.org

import { checkAuth, parseConfig, tradingMode, telegram, tgEnv, normalizeNotify } from '../lib/server.js';
import { capitalConfigured, capitalEnv } from '../lib/capital.js';
import { CronJobClient, buildJob, buildWatchdog, extractSummary } from '../lib/scheduler.js';
import { findBestTrader, applyPick } from '../lib/autopilot.js';

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch { return {}; }
}

/** Historique des exécutions et rapport du dernier passage arrivé au serveur. */
async function lastRun(cj, jobId) {
  const history = await cj.history(jobId).catch(() => []);
  const h = history.find((x) => x.httpStatus) || null;
  let report = null;
  if (h?.id) {
    const body = await cj.detail(jobId, h.id).catch(() => '');
    report = extractSummary(body);
    if (!report && body) report = { raw: body.slice(0, 300) };
    if (report) report.at = h.at;
  }
  return { history, report };
}

/** Réglages contenus dans une tâche déjà lue (GET /jobs/:id), sans nouvel appel. */
function configOf(job) {
  let config = null;
  try { config = JSON.parse(job.extendedData?.body || '{}').config || null; } catch { config = null; }
  return { enabled: job.enabled !== false, config };
}

export default async function handler(req, res) {
  const auth = checkAuth(req);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST attendu.' });
    return;
  }
  const body = readBody(req);
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const url = `https://${host}/api/cron`;
  const server = {
    url,
    env: capitalEnv(),
    capital: capitalConfigured(),
    telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
  };
  try {
    if (body.action === 'telegram') {
      // test des alertes du serveur : bot Vercel, sinon celui des réglages de l'application
      const vercel = server.telegram;
      const env = tgEnv({ notify: normalizeNotify(body.notify) });
      if (!env.TELEGRAM_BOT_TOKEN) {
        res.status(200).json({ ...server, sent: false, error: 'aucun bot : renseigne le jeton et le chat ID (ou TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID sur Vercel)' });
        return;
      }
      const sent = await telegram('✅ Trading Lab : les notifications du serveur arrivent bien ici.\nTu seras prévenu des leaders copiés et de chaque signal copié.', env);
      res.status(200).json({ ...server, sent, source: vercel ? 'vercel' : 'app', error: sent ? undefined : 'Telegram a refusé le message : vérifie le jeton et le chat ID (et envoie /start à ton bot)' });
      return;
    }
    const cronKey = req.headers['x-cronjob-key'] || process.env.CRONJOB_API_KEY;
    const cj = new CronJobClient(cronKey);
    // l'API cron-job.org est limitée à 100 appels par jour : avec l'identifiant de la tâche
    // (mémorisé par l'application), une seule lecture au lieu de la liste complète
    const hint = Number(body.jobId) || 0;
    const quick = hint && body.action !== 'setup' && body.action !== 'pause';
    let job = null; let duplicates = []; let watchdog = null;
    if (quick) job = await cj.get(hint);
    if (!job) ({ job, duplicates, watchdog } = await cj.findAll(url));

    if (body.action === 'watchdog') {
      // appelé chaque heure par le gardien : la tâche principale doit rester active
      const revive = Boolean(job && !job.enabled);
      if (revive) await cj.upsert({ enabled: true }, job.jobId);
      res.status(200).json({ ok: true, job: Boolean(job), revived: revive });
      return;
    }

    if (body.action === 'setup') {
      const config = parseConfig(body.config || {});
      // positions ouvertes par le serveur depuis la dernière synchronisation de l'application :
      // gardées (sinon elles ne seraient plus fermées au prochain changement de trader)
      if (job) {
        const prev = await cj.config(job.jobId).then((c) => c.config?.copy?.owned || [], () => []);
        if (prev.length) config.copy.owned = [...new Set([...config.copy.owned, ...prev.map(String)])].slice(-200);
      }
      if (config.copy.enabled && !config.copy.leaders.length && !config.copy.auto.enabled) throw new Error('Aucun portefeuille leader valide.');
      if (config.copy.enabled && !Object.keys(config.copy.markets).length) throw new Error('Aucun marché copié.');
      if (config.copy.enabled && tradingMode(config.copy) !== 'simulation' && !server.capital) {
        throw new Error('Identifiants Capital.com absents sur Vercel : impossible de trader en arrière-plan.');
      }
      const bypass = String(body.bypass || process.env.VERCEL_AUTOMATION_BYPASS_SECRET || '').trim();
      // la clé cron-job.org accompagne la tâche : le pilote automatique y enregistre le trader choisi
      const def = buildJob({ url, secret: process.env.CRON_SECRET, bypass, config, enabled: true, key: config.copy.auto.enabled ? cronKey : '' });
      if (def.extendedData.body.length > 60000) throw new Error('Configuration trop volumineuse : réduis le nombre de marchés ou de portefeuilles.');
      const r = await cj.upsert(def, job?.jobId);
      // une seule tâche doit piloter le copy-trading : les doublons sont mis en pause
      // gardien : réactive la tâche si cron-job.org la désactive après des échecs
      let guard = false;
      try {
        const minute = (Number(String(r.jobId).slice(-2)) || 7) % 60;
        await cj.upsert(buildWatchdog({ url: url.replace(/\/api\/cron$/, '/api/scheduler'), secret: process.env.CRON_SECRET, key: cronKey, bypass, minute, jobId: r.jobId }), watchdog?.jobId);
        guard = true;
      } catch { guard = false; }
      const paused = [];
      for (const d of duplicates) {
        if (await cj.upsert({ enabled: false }, d.jobId).then(() => true, () => false)) paused.push(d.title || d.url);
      }
      // confirmation Telegram : combien de leaders sont copiés, lesquels, et dans quel mode
      const tg = tgEnv(config);
      if (tg.TELEGRAM_BOT_TOKEN && config.notify.leaders && config.copy.enabled) {
        const team = config.copy.auto.enabled ? config.copy.auto.team : config.copy.leaders.map((address) => ({ address }));
        const n = team.length;
        const who = team.map((m, i) => `${i + 1}. ${m.name ? `${m.name} ` : ''}${m.address.slice(0, 6)}…${m.address.slice(-4)}`).join('\n');
        const mode = tradingMode(config.copy);
        await telegram(`✅ Copy-trading 24h/24 activé (${mode})\n👥 ${n > 1 ? `${n} leaders copiés` : n === 1 ? '1 leader copié' : 'leaders : recherche automatique en cours'}${who ? `\n${who}` : ''}`, tg).catch(() => false);
      }
      res.status(200).json({
        ...server, telegram: Boolean(tg.TELEGRAM_BOT_TOKEN), ...r, enabled: true, bypass: Boolean(bypass), pausedDuplicates: paused, watchdog: guard, passes: config.copy.passes, stopsMode: config.copy.stopsMode,
        mode: config.copy.enabled ? tradingMode(config.copy) : 'désactivé',
        leaders: config.copy.leaders.length, markets: Object.keys(config.copy.markets).length, wallets: config.alerts.wallets.length,
      });
      return;
    }
    // au démarrage de l'application : réglages réellement utilisés par la tâche, et
    // réactivation si cron-job.org l'a désactivée après des échecs (resume: true)
    if (body.action === 'config') {
      if (!job) { res.status(200).json({ ...server, job: null, duplicates: duplicates.map((d) => d.title || d.url) }); return; }
      const { enabled, config } = quick && job.extendedData ? configOf(job) : await cj.config(job.jobId);
      let resumed = false;
      if (!enabled && body.resume === true) {
        await cj.upsert({ enabled: true }, job.jobId);
        resumed = true;
      }
      const cfg = config ? parseConfig(config) : null;
      res.status(200).json({
        ...server, telegram: server.telegram || Boolean(cfg?.notify?.tg), jobId: job.jobId, enabled: enabled || resumed, resumed, config,
        mode: cfg?.copy.enabled ? tradingMode(cfg.copy) : 'désactivé',
        duplicates: duplicates.map((d) => d.title || d.url),
      });
      return;
    }
    if (body.action === 'autopilot') {
      // recherche immédiate de l'équipe de traders, puis enregistrement dans la tâche.
      // La recherche passe d'abord : un refus de cron-job.org (quota) n'empêche plus de la faire.
      if (!job) throw new Error('Active d\'abord le fonctionnement 24h/24.');
      const config = body.config?.copy ? body.config : (quick && job.extendedData ? configOf(job) : await cj.config(job.jobId)).config || {};
      const cfg = parseConfig(config);
      if (!cfg.copy.auto.enabled) throw new Error('Le pilote automatique est désactivé : active-le puis « Activer le fonctionnement 24h/24 ».');
      const found = await findBestTrader({ markets: cfg.copy.markets, auto: cfg.copy.auto, deadline: Date.now() + 22000 });
      if (!found.best) { res.status(200).json({ ...server, jobId: job.jobId, found, changed: false }); return; }
      const auto = applyPick(cfg.copy.auto, found.picks, { reason: 'recherche manuelle' });
      const leaders = auto.team.map((m) => m.address);
      const next = { ...config, copy: { ...config.copy, auto, leaders, leader: leaders[0] || '' } };
      // en-têtes reconstruits ici (secret, contournement, clé) : un seul appel à cron-job.org
      const bypass = String(body.bypass || process.env.VERCEL_AUTOMATION_BYPASS_SECRET || '').trim();
      const def = buildJob({ url: job.url || url, secret: process.env.CRON_SECRET, bypass, config: next, key: cronKey });
      let saved = true; let saveError;
      try { await cj.upsert({ extendedData: def.extendedData }, job.jobId); } catch (e) { saved = false; saveError = e.message; }
      res.status(200).json({ ...server, jobId: job.jobId, found, auto, changed: true, saved, saveError });
      return;
    }
    if (body.action === 'pause') {
      if (!job) throw new Error('Aucune tâche Trading Lab sur ce compte cron-job.org.');
      await cj.upsert({ enabled: false }, job.jobId);
      // sinon le gardien la réactiverait dans l'heure
      if (watchdog) await cj.upsert({ enabled: false }, watchdog.jobId).catch(() => {});
      res.status(200).json({ ...server, jobId: job.jobId, enabled: false });
      return;
    }
    // status
    if (!job) {
      res.status(200).json({ ...server, job: null, duplicates: duplicates.map((d) => d.title || d.url) });
      return;
    }
    res.status(200).json({
      ...server,
      duplicates: duplicates.map((d) => d.title || d.url),
      job: { jobId: job.jobId, enabled: job.enabled, lastStatus: job.lastStatus, lastExecution: (job.lastExecution || 0) * 1000, nextExecution: (job.nextExecution || 0) * 1000 },
      jobId: job.jobId,
      ...(await lastRun(cj, job.jobId)),
    });
  } catch (e) {
    res.status(400).json({ ...server, error: e.message });
  }
}
