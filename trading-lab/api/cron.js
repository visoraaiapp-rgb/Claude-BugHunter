// /api/cron — protégé par `Authorization: Bearer <CRON_SECRET>`.
//
// Passe automatique (alertes Telegram + copy-trading), chaque minute :
//   GET                                   réglages lus dans TL_CONFIG
//   POST { scheduled: true, config }      réglages envoyés par le planificateur
//                                         (tâche cron-job.org créée depuis l'application)
//   `?dry=1` force la simulation (aucun ordre, aucune alerte Telegram).
// Lancement manuel depuis l'application (bouton « Lancer le copy-trading ») :
//   POST { copy, execute: false }  aperçu, aucun ordre envoyé
//   POST { copy, execute: true }   exécution (simulation, démo ou réel selon le mode)

import {
  checkAuth, loadConfig, parseConfig, runAlerts, runCopy, runTrail, telegram, describeAction, manualCopy, normalizeCopy,
} from '../lib/server.js';
import { hlPassWeight } from '../js/smartmoney.js';
import { autopilotStep, describeAuto } from '../lib/autopilot.js';
import { CronJobClient, buildJob } from '../lib/scheduler.js';

/**
 * Enregistre le nouvel état du pilote dans la tâche cron-job.org (sa configuration est le
 * corps de la requête) : 2 appels à l'API cron-job.org, seulement quand le trader change.
 */
function persister(req, body) {
  const key = req.headers['x-cronjob-key'] || process.env.CRONJOB_API_KEY;
  if (!key) return null;
  return async (auto) => {
    const cj = new CronJobClient(key);
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const { job } = await cj.findAll(`https://${host}/api/cron`);
    if (!job) throw new Error('tâche cron-job.org introuvable');
    const raw = body.config || {};
    const leaders = (auto.team || []).map((m) => m.address);
    const config = { ...raw, copy: { ...(raw.copy || {}), auto, leaders, leader: leaders[0] || '' } };
    const def = buildJob({ url: job.url, secret: process.env.CRON_SECRET, bypass: req.headers['x-vercel-protection-bypass'] || '', config, key });
    await cj.upsert({ extendedData: def.extendedData }, job.jobId);
    return { ok: true, jobId: job.jobId };
  };
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return {};
}

/** Résumé court du passage : lisible même si la réponse est tronquée. */
export function summarize(report) {
  const c = report.copy || {};
  const acts = c.actions || [];
  const d = c.diag || {};
  const count = (t) => acts.filter((a) => a.type === t && !a.error).length;
  const reasons = {};
  for (const a of acts.filter((x) => x.type === 'skip')) {
    const k = String(a.reason || '').replace(/\d+(?:[.,]\d+)?/g, 'N').slice(0, 90);
    reasons[k] = reasons[k] || { reason: a.reason, n: 0, epics: [] };
    reasons[k].n++;
    if (a.epic && a.epic !== '—' && reasons[k].epics.length < 4) reasons[k].epics.push(a.epic);
  }
  return {
    status: c.status || 'désactivé',
    mode: c.mode || null,
    error: c.error || null,
    passes: (report.passes || []).length,
    ms: (report.passes || []).map((p) => p.at),
    totalMs: report.ms || null,
    alerts: (report.alerts || []).length,
    leaders: c.leaders ? `${c.leaders.length - (d.leaderErrors || []).filter((x) => !x.partial).length}/${c.leaders.length}` : null,
    leaderErrors: (d.leaderErrors || []).slice(0, 3).map((x) => `${String(x.leader).slice(0, 8)}… ${String(x.error).slice(0, 120)}`),
    leaderPositions: (d.leaderPositions || []).length,
    mapped: (d.leaderPositions || []).filter((p) => p.epic).length,
    fresh: (d.leaderPositions || []).filter((p) => p.fresh).length,
    mine: (d.mine || []).length,
    timing: d.timing || null,
    opened: count('open'),
    closed: count('close'),
    stops: count('stops'),
    failed: acts.filter((a) => a.error).slice(0, 4).map((a) => `${a.type} ${a.epic} : ${String(a.error).slice(0, 140)}`),
    skips: Object.values(reasons).sort((a, b) => b.n - a.n).slice(0, 5),
    auto: report.auto ? {
      leader: report.auto.leader || '', name: report.auto.name || '', searched: Boolean(report.auto.searched),
      reason: report.auto.reason || '', changed: Boolean(report.auto.changed), error: report.auto.error || report.auto.saved?.error || null,
    } : null,
  };
}

const HARD_MS = 25000;
const TRAIL_EVERY = 10000; // suivi du stop suiveur : toutes les 10 s
const TRAIL_UNTIL = 57000; // la fonction vit 60 s au plus (vercel.json)

/** Travail poursuivi après la réponse (waitUntil de Vercel), si la plateforme le permet. */
function waitUntil(promise) {
  const ctx = globalThis[Symbol.for('@vercel/request-context')]?.get?.();
  if (typeof ctx?.waitUntil === 'function') { ctx.waitUntil(promise); return true; }
  return false;
}

/**
 * Boucle du stop suiveur : un contrôle toutes les 10 s jusqu'à `until`. Le premier message
 * Telegram de chaque position (activation) part ; les remontées suivantes restent au rapport.
 */
export async function trailLoop(cfg, { t0, until, dry, log = [], deps } = {}) {
  let next = t0 + TRAIL_EVERY;
  while (next < Date.now()) next += TRAIL_EVERY; // créneaux déjà passés : on ne rattrape pas
  while (next < until) {
    await new Promise((r) => setTimeout(r, Math.max(0, next - Date.now())));
    next += TRAIL_EVERY;
    try {
      const r = await runTrail(cfg, { forceDry: dry, deps });
      for (const a of r.actions) {
        log.push(a);
        if (!dry && (a.first || a.error)) await telegram(describeAction(a, r.mode)).catch(() => false);
      }
    } catch (e) { log.push({ type: 'skip', epic: '—', reason: `stop suiveur : ${e.message}` }); }
  }
  return log;
}

/** Résultat de la promesse, ou `fallback` si elle n'a pas abouti à temps. */
const HL_BUDGET = 800; // points Hyperliquid par minute qu'on s'autorise (sur 1 200)

/** Nombre de passages de copie qui tiennent dans le budget Hyperliquid de la minute. */
export function hlPasses(cfg, manual = false) {
  const alerts = manual ? 0 : (cfg.alerts?.wallets || []).filter((w) => w.platform !== 'polymarket').length * 21;
  const pass = hlPassWeight(normalizeCopy(cfg.copy || {}));
  if (!pass) return 3;
  return Math.max(1, Math.min(3, Math.floor((HL_BUDGET - alerts) / pass)));
}

export function withTimeout(promise, ms, fallback) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), Math.max(0, ms)); }),
  ]).finally(() => clearTimeout(timer));
}

export default async function handler(req, res) {
  const t0 = Date.now();
  const auth = checkAuth(req);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  const body = req.method === 'POST' ? readBody(req) : {};
  const scheduled = req.method === 'POST' && body.scheduled === true;
  const manual = req.method === 'POST' && !scheduled;
  const execute = manual && body.execute === true;
  const dry = manual ? !execute : req.query?.dry === '1';
  // « summary » en tête : cron-job.org conserve le début de la réponse, l'application
  // l'affiche dans « Vérifier les exécutions ».
  const report = { summary: null, at: new Date().toISOString(), dry, manual, scheduled };
  try {
    let cfg;
    if (scheduled) {
      cfg = parseConfig(body.config || {});
    } else {
      cfg = loadConfig();
      if (manual) cfg.copy = manualCopy(body);
    }
    // Tout l'appel tient en 25 s, comptées dès la réception : cron-job.org abandonne à 30 s
    // (« Échec (délai d'attente) ») et désactive la tâche après une série d'échecs.
    const deadline = t0 + HARD_MS;
    const left = () => deadline - Date.now();
    const notifyAll = (texts) => (dry || !texts.length ? null
      : Promise.allSettled(texts.map((t) => telegram(t))));
    const pending = [];

    // pilote automatique : meilleur trader du jour (nouvelle journée, perte, inactivité > 2 h)
    if (scheduled && cfg.copy.enabled && cfg.copy.auto?.enabled) {
      const persist = persister(req, body);
      report.auto = await withTimeout(
        autopilotStep(cfg, { deadline: t0 + 13000, persist, normalize: normalizeCopy }).catch((e) => ({ searched: true, error: e.message })),
        14000, { searched: true, error: 'recherche trop lente, reprise à la minute suivante' },
      );
      if (report.auto?.searched && !persist && report.auto.changed) report.auto.saved = { error: 'clé cron-job.org absente de la tâche : clique sur « Activer le fonctionnement 24h/24 »' };
      const msg = describeAuto(report.auto);
      if (msg && !dry) pending.push(Promise.allSettled([telegram(msg)]));
    }

    // alertes en parallèle de la première passe, jamais plus de 12 s
    const alertsP = manual ? Promise.resolve([])
      : withTimeout(runAlerts(cfg, { deadline: t0 + 12000 }), 12500, []).catch(() => []);

    // limite de débit Hyperliquid (1 200 points / minute / IP, IP Vercel partagée) : on garde
    // une marge et on réduit le nombre de passages si les leaders et alertes coûtent trop
    const wanted = scheduled ? Math.min(3, Math.max(1, Math.floor(+cfg.copy?.passes || 1))) : 1;
    const passes = Math.min(wanted, hlPasses(cfg, manual));
    report.hlWeight = { passes, wanted };
    let last = 0;
    const remind = manual || new Date().getUTCMinutes() % 30 === 0;
    report.passes = [];
    for (let i = 0; i < passes; i++) {
      if (i > 0) {
        // passes suivantes (toutes les 30 / 20 s) seulement si elles finissent à temps
        const at = (i * 30000) / passes;
        const wait = Math.max(0, at - (Date.now() - t0));
        if (wait + Math.max(last, 4000) > left() - 2000) break;
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      }
      const p0 = Date.now();
      // Hyperliquid : 12 s au plus après le début de la passe ; ordres : jusqu'à 21 s
      const copy = await runCopy(cfg, { forceDry: dry, deadline: t0 + 21000, readDeadline: Math.min(p0 + 12000, t0 + 17000) });
      last = Date.now() - p0;
      const messages = copy.actions.map((x) => describeAction(x, copy.mode));
      if (copy.error) messages.push(`⚠️ Copy-trading : ${copy.error}`);
      if (i === 0) report.copy = { ...copy, messages };
      else {
        // seules les actions réelles des passes suivantes sont ajoutées au rapport
        const acts = copy.actions.filter((x) => x.type !== 'skip');
        report.copy.actions.push(...acts);
        report.copy.messages.push(...acts.map((x) => describeAction(x, copy.mode)));
      }
      report.passes.push({ at: Date.now() - t0, actions: copy.actions.filter((x) => x.type !== 'skip').length });

      // une erreur persistante se répète à chaque minute : en automatique, on ne la signale
      // qu'à :00 et :30 (et une seule fois) ; les ordres réussis partent toujours.
      const acts = copy.actions.filter((x) => x.type !== 'skip' && (!x.error || (remind && i === 0)));
      const notify = acts.map((x) => describeAction(x, copy.mode));
      if (copy.error && remind && i === 0) notify.push(`⚠️ Copy-trading : ${copy.error}`);
      const n = notifyAll(notify);
      if (n) pending.push(n);
      if (copy.error || copy.status !== 'ok') break;
    }
    // stop suiveur : contrôles supplémentaires toutes les 10 s, jusqu'à la fin de la minute
    // (après la réponse à cron-job.org quand Vercel le permet, sinon dans le temps restant)
    if (scheduled && cfg.copy?.enabled && normalizeCopy(cfg.copy).trailStartPips > 0) {
      const bg = waitUntil(trailLoop(cfg, { t0, until: t0 + TRAIL_UNTIL, dry }));
      if (!bg) report.trail = (await trailLoop(cfg, { t0, until: deadline - 3000, dry })).filter((x) => x.type === 'stops').length;
      else report.trail = 'en arrière-plan toutes les 10 s';
    }
    report.alerts = (await withTimeout(alertsP, Math.max(0, left() - 2500), [])).map((x) => x.text);
    const na = notifyAll(report.alerts);
    if (na) pending.push(na);
    // les messages Telegram partent en parallèle, sans dépasser l'échéance
    await withTimeout(Promise.allSettled(pending), Math.max(0, left() - 500), null);
    report.ms = Date.now() - t0;
    report.summary = summarize(report);
    res.status(200).json(report);
  } catch (e) {
    report.summary = { error: e.message };
    if (!dry && !manual && new Date().getUTCMinutes() % 30 === 0) await withTimeout(telegram(`⚠️ Trading Lab : ${e.message}`).catch(() => false), 4000, false);
    // en automatique, une erreur passagère ne doit pas compter comme un échec pour cron-job.org
    // (qui désactive la tâche après une série d'échecs) : elle figure dans le rapport et Telegram
    res.status(manual ? 400 : scheduled ? 200 : 500).json({ ...report, error: e.message });
  }
}
