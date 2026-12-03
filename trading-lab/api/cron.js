// GET /api/cron — à appeler chaque minute (cron-job.org, ou Vercel Cron sur un plan Pro)
// avec l'en-tête `Authorization: Bearer <CRON_SECRET>`.
//   1. alertes Telegram sur les portefeuilles suivis (TL_CONFIG.alerts)
//   2. copy-trading du leader vers Capital.com (TL_CONFIG.copy)
// `?dry=1` force la simulation (aucun ordre envoyé, aucune alerte Telegram).

import { checkAuth, loadConfig, runAlerts, runCopy, telegram, describeAction } from '../lib/server.js';

export default async function handler(req, res) {
  const auth = checkAuth(req);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const dry = req.query?.dry === '1';
  const report = { at: new Date().toISOString(), dry };
  try {
    const cfg = loadConfig();
    const alerts = await runAlerts(cfg);
    report.alerts = alerts.map((a) => a.text);
    const copy = await runCopy(cfg, { forceDry: dry });
    report.copy = { ...copy, messages: copy.actions.map((a) => describeAction(a, copy.mode)) };
    if (copy.error) report.copy.messages.push(`⚠️ Copy-trading : ${copy.error}`);

    if (!dry) {
      const notify = [...report.alerts, ...copy.actions.filter((a) => a.type !== 'skip').map((a) => describeAction(a, copy.mode))];
      if (copy.error) notify.push(`⚠️ Copy-trading : ${copy.error}`);
      for (const text of notify) await telegram(text).catch(() => false);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(report);
  } catch (e) {
    if (!dry) await telegram(`⚠️ Trading Lab : ${e.message}`).catch(() => false);
    res.status(500).json({ ...report, error: e.message });
  }
}
