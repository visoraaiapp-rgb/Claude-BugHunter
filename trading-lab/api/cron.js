// /api/cron — protégé par `Authorization: Bearer <CRON_SECRET>`.
//
// Passe automatique (copy-trading + notifications Telegram), chaque minute :
//   GET                                   réglages lus dans TL_CONFIG
//   POST { scheduled: true, config }      réglages envoyés par le planificateur
//                                         (tâche cron-job.org créée depuis l'application)
//   `?dry=1` force la simulation (aucun ordre, aucune alerte Telegram).
// Lancement manuel depuis l'application (bouton « Lancer le copy-trading ») :
//   POST { copy, execute: false }  aperçu, aucun ordre envoyé
//   POST { copy, execute: true }   exécution (simulation, démo ou réel selon le mode)

import {
  checkAuth, loadConfig, parseConfig, runCopy, telegram, tgEnv, normalizeNotify, describeAction, manualCopy, normalizeCopy,
} from '../lib/server.js';
import { hlPassWeight } from '../js/smartmoney.js';
import { autopilotStep, describeAuto } from '../lib/autopilot.js';
import { CronJobClient, buildJob } from '../lib/scheduler.js';

const jobIds = new Map(); // URL de la tâche → identifiant cron-job.org (une recherche par instance)

/**
 * Écriture de la configuration dans la tâche cron-job.org (sa configuration est le corps de la
 * requête) : nouvel état du pilote, positions ouvertes par le copy-trading. Un appel (PATCH)
 * quand l'identifiant de la tâche est connu : l'API cron-job.org est limitée à 100 appels/jour.
 */
export function jobWriter(req, body, { Client = CronJobClient } = {}) {
  const key = req.headers['x-cronjob-key'] || process.env.CRONJOB_API_KEY;
  if (!key) return null;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const url = `https://${host}/api/cron`;
  let raw = body.config || {};
  const write = async (config) => {
    const cj = new Client(key);
    let id = jobIds.get(url);
    if (!id) {
      const { job } = await cj.findAll(url);
      if (!job) throw new Error('tâche cron-job.org introuvable');
      id = job.jobId;
      jobIds.set(url, id);
    }
    const def = buildJob({ url, secret: process.env.CRON_SECRET, bypass: req.headers['x-vercel-protection-bypass'] || '', config, key });
    try {
      await cj.upsert({ extendedData: def.extendedData }, id);
    } catch (e) {
      if (/cron-job\.org 404/.test(e.message)) jobIds.delete(url);
      throw e;
    }
    raw = config;
    return { ok: true, jobId: id };
  };
  return {
    auto: (auto) => {
      const leaders = (auto.team || []).map((m) => m.address);
      return write({ ...raw, copy: { ...(raw.copy || {}), auto, leaders, leader: leaders[0] || '' } });
    },
    owned: (owned) => write({ ...raw, copy: { ...(raw.copy || {}), owned } }),
  };
}

/**
 * Liste des positions ouvertes par le copy-trading après un passage : les nouvelles, plus les
 * anciennes encore ouvertes sur Capital.com (les positions fermées en sortent).
 */
export function nextOwned(prev = [], opened = [], mineIds = null) {
  const still = mineIds ? new Set(mineIds.map(String)) : null;
  const keep = prev.map(String).filter((x) => !still || still.has(x));
  return [...new Set([...keep, ...opened.map(String)])].slice(-200);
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
    passes: (report.passes || []).length + (report.background || 0),
    background: report.background || 0,
    ms: (report.passes || []).map((p) => p.at),
    totalMs: report.ms || null,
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
const BG_MS = 56000; // fin des passages en arrière-plan (maxDuration 60 s dans vercel.json)

/**
 * waitUntil de Vercel (même accès que le paquet @vercel/functions) : garde la fonction en vie
 * après la réponse. null hors Vercel.
 */
export function vercelWaitUntil() {
  try {
    const ctx = globalThis[Symbol.for('@vercel/request-context')]?.get?.();
    return typeof ctx?.waitUntil === 'function' ? (p) => ctx.waitUntil(p) : null;
  } catch { return null; }
}

/** Résultat de la promesse, ou `fallback` si elle n'a pas abouti à temps. */
const HL_BUDGET = 800; // points Hyperliquid par minute qu'on s'autorise (sur 1 200)

/** Nombre de passages de copie qui tiennent dans le budget Hyperliquid de la minute. */
export function hlPasses(cfg, manual = false) {
  const pass = hlPassWeight(normalizeCopy(cfg.copy || {}));
  if (!pass) return 3;
  return Math.max(1, Math.min(3, Math.floor(HL_BUDGET / pass)));
}

export function withTimeout(promise, ms, fallback) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), Math.max(0, ms)); }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Enchaîne les passages de copie aux instants i × period depuis t0. Le premier est attendu ;
 * avec `bgWait`, les suivants continuent après la réponse (jusqu'à bgEnd) et `rest` les porte,
 * sinon ils sont attendus ici (jusqu'à end). Un passage en erreur arrête les suivants ; un
 * passage qui ne finirait pas avant l'échéance n'est pas lancé.
 */
export async function spreadPasses({ passes, t0, period, end, bgEnd, bgWait, runPass, lastMs = () => 0, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const later = async (from) => {
    for (let i = from; i < passes; i++) {
      const stop = bgWait ? bgEnd : end;
      const wait = Math.max(0, t0 + i * period - now());
      if (now() + wait + Math.max(lastMs(), 4000) > stop - 2000) break;
      if (wait > 0) await sleep(wait);
      if (!(await runPass(i))) break;
    }
  };
  const ok = await runPass(0);
  if (!ok || passes < 2) return { background: 0, rest: Promise.resolve() };
  if (!bgWait) { await later(1); return { background: 0, rest: Promise.resolve() }; }
  return { background: passes - 1, rest: later(1).catch(() => {}) };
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
    const tg = tgEnv(cfg);
    const notify = cfg.notify || { leaders: true, signals: true, closes: true };
    const notifyAll = (texts) => (dry || !texts.length ? null
      : Promise.allSettled(texts.map((t) => telegram(t, tg))));
    // noms des leaders dans les messages « signal copié »
    const names = {};
    for (const m of cfg.copy?.auto?.team || []) if (m.name) names[m.address.toLowerCase()] = m.name;
    const ctx = { names, breakevenPips: cfg.copy?.breakevenPips, trail: cfg.copy?.trail };
    // préférences Telegram : ouvertures = « signaux », clôtures et breakeven = « clôtures »
    const tgWanted = (x) => Boolean(x.error) || (x.type === 'open' ? notify.signals : notify.closes);
    const pending = [];
    const writer = scheduled && !dry ? jobWriter(req, body) : null;

    // pilote automatique : meilleur trader du jour (nouvelle journée, perte, inactivité > 2 h)
    if (scheduled && cfg.copy.enabled && cfg.copy.auto?.enabled) {
      const persist = writer ? writer.auto : null;
      report.auto = await withTimeout(
        autopilotStep(cfg, { deadline: t0 + 13000, persist, normalize: normalizeCopy }).catch((e) => ({ searched: true, error: e.message })),
        14000, { searched: true, error: 'recherche trop lente, reprise à la minute suivante' },
      );
      if (report.auto?.searched && !persist && report.auto.changed) report.auto.saved = { error: 'clé cron-job.org absente de la tâche : clique sur « Activer le fonctionnement 24h/24 »' };
      const msg = describeAuto(report.auto);
      if (msg && !dry && (notify.leaders || report.auto?.error)) pending.push(Promise.allSettled([telegram(msg, tg)]));
    }


    // limite de débit Hyperliquid (1 200 points / minute / IP, IP Vercel partagée) : on garde
    // une marge et on réduit le nombre de passages si les leaders coûtent trop
    const wanted = scheduled ? Math.min(3, Math.max(1, Math.floor(+cfg.copy?.passes || 1))) : 1;
    const passes = Math.min(wanted, hlPasses(cfg, manual));
    report.hlWeight = { passes, wanted };
    let last = 0;
    const remind = manual || new Date().getUTCMinutes() % 30 === 0;
    report.passes = [];
    // passages répartis sur toute la minute (0, 20, 40 s) : la réponse part après le premier,
    // les suivants continuent en arrière-plan (waitUntil de Vercel, fonction limitée à 60 s).
    // Sans waitUntil (hors Vercel), repli : passages serrés dans les 25 s de l'appel.
    // CRON_SPREAD=0 sur Vercel : revient aux passages serrés (si le quota de fonctions est juste)
    const bgWait = scheduled && passes > 1 && process.env.CRON_SPREAD !== '0' ? vercelWaitUntil() : null;
    const period = bgWait ? 60000 / passes : 30000 / passes;
    const bgEnd = t0 + BG_MS;
    report.spread = Boolean(bgWait);
    let opened = false;
    // enregistrement dans la tâche seulement si une position a été ouverte (les fermetures
    // seules attendent la prochaine écriture) : au plus quelques appels cron-job.org par jour
    const saveOwned = async () => {
      if (!writer || !opened) return;
      report.ownedSaved = await writer.owned(cfg.copy.owned).then(() => true, (e) => e.message);
    };
    const runPass = async (i) => {
      const p0 = Date.now();
      const end = i > 0 && bgWait ? bgEnd : deadline;
      // Hyperliquid : 12 s au plus après le début de la passe ; ordres : jusqu'à 21 s
      const copy = await runCopy(cfg, {
        forceDry: dry,
        deadline: i > 0 && bgWait ? Math.min(p0 + 21000, end - 1500) : t0 + 21000,
        readDeadline: i > 0 && bgWait ? Math.min(p0 + 12000, end - 5000) : Math.min(p0 + 12000, t0 + 17000),
      });
      last = Date.now() - p0;
      // positions du pilote : connues des passages suivants de cette minute, puis enregistrées
      if (copy.status === 'ok' && cfg.copy) {
        cfg.copy.owned = nextOwned(cfg.copy.owned || [], copy.opened || [], copy.mineIds);
        if (copy.opened?.length) opened = true;
      }
      const messages = copy.actions.map((x) => describeAction(x, copy.mode, ctx));
      if (copy.error) messages.push(`⚠️ Copy-trading : ${copy.error}`);
      if (i === 0) report.copy = { ...copy, messages };
      else {
        // seules les actions réelles des passes suivantes sont ajoutées au rapport
        const acts = copy.actions.filter((x) => x.type !== 'skip');
        report.copy.actions.push(...acts);
        report.copy.messages.push(...acts.map((x) => describeAction(x, copy.mode, ctx)));
      }
      report.passes.push({ at: Date.now() - t0, actions: copy.actions.filter((x) => x.type !== 'skip').length });
      // une erreur persistante se répète à chaque minute : en automatique, on ne la signale
      // qu'à :00 et :30 (et une seule fois) ; les ordres réussis partent toujours.
      const acts = copy.actions.filter((x) => x.type !== 'skip' && (!x.error || (remind && i === 0)));
      const texts = acts.filter(tgWanted).map((x) => describeAction(x, copy.mode, ctx));
      if (copy.error && remind && i === 0) texts.push(`⚠️ Copy-trading : ${copy.error}`);
      const n = notifyAll(texts);
      if (n) pending.push(n);
      return !(copy.error || copy.status !== 'ok');
    };
    const sched = await spreadPasses({ passes, t0, period, end: deadline, bgEnd, bgWait, runPass, lastMs: () => last });
    if (sched.background) {
      report.background = sched.background;
      bgWait(sched.rest.then(() => Promise.allSettled([saveOwned(), ...pending])).then(() => withTimeout(Promise.allSettled(pending), Math.max(0, bgEnd - Date.now()), null)));
    } else {
      await withTimeout(saveOwned().catch(() => {}), Math.max(0, left() - 1500), null);
    }
    // les messages Telegram partent en parallèle, sans dépasser l'échéance
    await withTimeout(Promise.allSettled(pending), Math.max(0, left() - 500), null);
    report.ms = Date.now() - t0;
    report.summary = summarize(report);
    res.status(200).json(report);
  } catch (e) {
    report.summary = { error: e.message };
    if (!dry && !manual && new Date().getUTCMinutes() % 30 === 0) await withTimeout(telegram(`⚠️ Trading Lab : ${e.message}`, tgEnv({ notify: normalizeNotify(body.config?.notify) })).catch(() => false), 4000, false);
    // en automatique, une erreur passagère ne doit pas compter comme un échec pour cron-job.org
    // (qui désactive la tâche après une série d'échecs) : elle figure dans le rapport et Telegram
    res.status(manual ? 400 : scheduled ? 200 : 500).json({ ...report, error: e.message });
  }
}
