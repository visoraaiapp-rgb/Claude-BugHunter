// Une passe du bot argent (XAG/USD, MACD 1 h), appelée chaque minute par cron-job.org.
// Réutilise le client Capital.com et la stratégie du dossier gold/ (sans les modifier).
// Variables d'environnement :
//   CAPITAL_API_KEY, CAPITAL_IDENTIFIER, CAPITAL_PASSWORD   identifiants API Capital.com (les mêmes que le bot or)
//   CAPITAL_ENV         "live" = compte réel ; toute autre valeur = compte démo
//   SILVER_BOT_ENABLED     "true" pour activer (coupe-circuit : toute autre valeur = bot arrêté)
//   SILVER_DRY_RUN         "true" = calcule tout mais n'envoie aucun ordre
//   SILVER_*               surcharges des paramètres de silver/config.ts
import { Capital } from '../gold/capital.ts';
import {
  entryWindow, goldSignal, HOUR_MS, managePosition, parisMidnight, positionSize, riskGate,
} from '../gold/strategy.ts';
import { loadSilverConfig } from './config.ts';

type Env = Record<string, string | undefined>;

/** Nom de l'instrument dans l'historique des transactions Capital.com (« Silver »). */
export const SILVER_NAME = /silver|xag/i;

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

export async function runSilverTick(env: Env, now = new Date()) {
  const log: string[] = [];
  const report: Record<string, unknown> = { at: now.toISOString(), bot: 'ARGENT', strategy: 'MACD 1 h', log };

  if (env.SILVER_BOT_ENABLED !== 'true') return { ...report, status: 'off', message: 'SILVER_BOT_ENABLED ≠ true' };
  const dry = env.SILVER_DRY_RUN === 'true';
  const cfg = loadSilverConfig(env);
  const cap = new Capital({
    apiKey: env.CAPITAL_API_KEY || '',
    identifier: env.CAPITAL_IDENTIFIER || '',
    password: env.CAPITAL_PASSWORD || '',
    live: env.CAPITAL_ENV === 'live',
  });
  report.mode = `${cap.isLive ? 'RÉEL' : 'DÉMO'}${dry ? ' (simulation)' : ''}`;

  const mkt = await cap.market(cfg.EPIC);
  const spread = mkt.offer - mkt.bid;
  report.market = { epic: cfg.EPIC, status: mkt.status, bid: mkt.bid, offer: mkt.offer, spread: round(spread, 3) };
  if (mkt.status !== 'TRADEABLE') return { ...report, status: 'closed', message: `marché ${mkt.status}` };

  // 1) Position argent déjà ouverte : seule la durée maximale est gérée ici (stop et objectif sont chez Capital.com).
  const open = await cap.positions(cfg.EPIC);
  if (open.length) {
    for (const p of open) {
      const m = managePosition(cfg, p, now);
      log.push(`${p.dealId} : ${m.reason}`);
      if (m.type === 'close' && !dry) await cap.close(p.dealId);
    }
    return { ...report, status: 'managing', positions: open };
  }

  // 2) Signal sur la dernière bougie de 1 h clôturée.
  const raw = await cap.candles(cfg.EPIC, 'HOUR', 1000);
  const h1 = raw.filter((b) => b.time + HOUR_MS <= now.getTime());
  const sig = goldSignal(cfg, h1);
  report.signal = sig.reason;
  if (!sig.dir) return { ...report, status: 'wait', message: sig.reason };

  const win = entryWindow(cfg, now, sig.barClose);
  if (!win.ok) return { ...report, status: 'wait', message: win.reason };

  // 3) Une seule entrée par bougie signal, puis garde-fous du jour (trades argent seulement).
  const midnight = parisMidnight(now);
  const closed = await cap.closedTrades(Math.min(midnight, sig.barClose), SILVER_NAME);
  if (closed.some((t) => t.time >= sig.barClose)) {
    return { ...report, status: 'wait', message: 'déjà tradé sur cette bougie' };
  }
  const { balance, currency } = await cap.balance();
  const today = closed.filter((t) => t.time >= midnight);
  report.today = { trades: today.length, pnl: round(today.reduce((s, t) => s + t.pnl, 0), 2), currency };
  const gate = riskGate(cfg, today, balance);
  if (!gate.ok) return { ...report, status: 'blocked', message: gate.reason };
  if (spread > cfg.MAX_SPREAD) return { ...report, status: 'wait', message: `spread trop large (${spread.toFixed(3)} $)` };

  // 4) Ordre avec stop et objectif envoyés chez Capital.com.
  const entry = sig.dir > 0 ? mkt.offer : mkt.bid;
  const stopDist = Math.max(entry * cfg.SL_PCT / 100, mkt.minStopDist);
  const tpDist = Math.max(entry * cfg.TP_PCT / 100, mkt.minStopDist);
  const stopLevel = round(entry - sig.dir * stopDist, mkt.decimals);
  const profitLevel = round(entry + sig.dir * tpDist, mkt.decimals);
  const size = positionSize(cfg, balance, stopDist, mkt.minSize, mkt.maxSize);
  const order = { dir: sig.dir > 0 ? 'BUY' : 'SELL', size, entry, stopLevel, profitLevel, risk: round(size * stopDist * cfg.POINT_VALUE, 2) };
  report.order = order;
  if (!size) {
    const need = Math.ceil(mkt.minSize * stopDist * cfg.POINT_VALUE / (cfg.RISK_PCT / 100));
    return { ...report, status: 'skip', message: `taille < minimum (${mkt.minSize}) : il faut un solde d'environ ${need} ${currency} pour ${cfg.RISK_PCT} % de risque` };
  }
  if (dry) return { ...report, status: 'signal', message: 'simulation : ordre non envoyé' };

  const res = await cap.open(cfg.EPIC, sig.dir, size, stopLevel, profitLevel);
  return { ...report, status: 'opened', deal: res };
}
