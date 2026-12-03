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
  checkAuth, loadConfig, parseConfig, runAlerts, runCopy, telegram, describeAction, manualCopy,
} from '../lib/server.js';

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return {};
}

export default async function handler(req, res) {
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
  const report = { at: new Date().toISOString(), dry, manual, scheduled };
  try {
    let cfg;
    if (scheduled) {
      cfg = parseConfig(body.config || {});
    } else {
      cfg = loadConfig();
      if (manual) cfg.copy = manualCopy(body);
    }
    report.alerts = manual ? [] : (await runAlerts(cfg)).map((a) => a.text);
    const copy = await runCopy(cfg, { forceDry: dry });
    report.copy = { ...copy, messages: copy.actions.map((a) => describeAction(a, copy.mode)) };
    if (copy.error) report.copy.messages.push(`⚠️ Copy-trading : ${copy.error}`);

    if (!dry) {
      // une erreur persistante se répète à chaque minute : en automatique, on ne la signale
      // qu'à :00 et :30 pour ne pas inonder Telegram ; les ordres réussis partent toujours.
      const remind = manual || new Date().getUTCMinutes() % 30 === 0;
      const acts = copy.actions.filter((a) => a.type !== 'skip' && (!a.error || remind));
      const notify = [...report.alerts, ...acts.map((a) => describeAction(a, copy.mode))];
      if (copy.error && remind) notify.push(`⚠️ Copy-trading : ${copy.error}`);
      for (const text of notify) await telegram(text).catch(() => false);
    }
    res.status(200).json(report);
  } catch (e) {
    if (!dry && !manual && new Date().getUTCMinutes() % 30 === 0) await telegram(`⚠️ Trading Lab : ${e.message}`).catch(() => false);
    res.status(manual ? 400 : 500).json({ ...report, error: e.message });
  }
}
