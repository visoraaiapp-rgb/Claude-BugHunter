// /api/cron — protégé par `Authorization: Bearer <CRON_SECRET>`.
//
// GET  : passe automatique, à appeler chaque minute (cron-job.org) :
//        1. alertes Telegram sur les portefeuilles suivis (TL_CONFIG.alerts)
//        2. copy-trading du leader vers Capital.com (TL_CONFIG.copy)
//        `?dry=1` force la simulation (aucun ordre, aucune alerte Telegram).
// POST : lancement manuel depuis l'application (bouton « Lancer le copy-trading »),
//        avec les réglages de l'application dans le corps :
//        { copy: {...}, execute: false } -> aperçu (aucun ordre envoyé)
//        { copy: {...}, execute: true }  -> exécution (simulation, démo ou réel selon le mode)

import {
  checkAuth, loadConfig, runAlerts, runCopy, telegram, describeAction, manualCopy,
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
  const manual = req.method === 'POST';
  const body = manual ? readBody(req) : {};
  const execute = manual && body.execute === true;
  const dry = manual ? !execute : req.query?.dry === '1';
  const report = { at: new Date().toISOString(), dry, manual };
  try {
    const cfg = loadConfig();
    if (manual) {
      cfg.copy = manualCopy(body);
      report.alerts = [];
    } else {
      report.alerts = (await runAlerts(cfg)).map((a) => a.text);
    }
    const copy = await runCopy(cfg, { forceDry: dry });
    report.copy = { ...copy, messages: copy.actions.map((a) => describeAction(a, copy.mode)) };
    if (copy.error) report.copy.messages.push(`⚠️ Copy-trading : ${copy.error}`);

    if (!dry) {
      const notify = [...report.alerts, ...copy.actions.filter((a) => a.type !== 'skip').map((a) => describeAction(a, copy.mode))];
      if (copy.error) notify.push(`⚠️ Copy-trading : ${copy.error}`);
      for (const text of notify) await telegram(text).catch(() => false);
    }
    res.status(200).json(report);
  } catch (e) {
    if (!dry && !manual) await telegram(`⚠️ Trading Lab : ${e.message}`).catch(() => false);
    res.status(manual ? 400 : 500).json({ ...report, error: e.message });
  }
}
