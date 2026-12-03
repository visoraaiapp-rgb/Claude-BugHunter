// GET /api/capital — état du compte Capital.com (lecture seule), protégé par CRON_SECRET.
// Sert à vérifier depuis l'application que les identifiants sont bons.

import { checkAuth, loadConfig, tradingMode } from '../lib/server.js';
import { CapitalClient, capitalConfigured, capitalEnv } from '../lib/capital.js';

export default async function handler(req, res) {
  const auth = checkAuth(req);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  const out = {
    env: capitalEnv(),
    configured: capitalConfigured(),
    telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
  };
  try {
    const cfg = loadConfig();
    out.copy = { ...cfg.copy, mode: cfg.copy.enabled ? tradingMode(cfg.copy) : 'désactivé' };
    out.alertWallets = cfg.alerts.wallets.length;
    if (out.configured) {
      const c = new CapitalClient();
      out.accounts = await c.accounts();
      out.positions = await c.positions();
    }
    res.status(200).json(out);
  } catch (e) {
    res.status(200).json({ ...out, error: e.message });
  }
}
