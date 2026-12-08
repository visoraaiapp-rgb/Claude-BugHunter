// Une passe du bot or, appelée chaque minute par cron-job.org.
// Variables d'environnement :
//   CAPITAL_API_KEY, CAPITAL_IDENTIFIER, CAPITAL_PASSWORD   identifiants API Capital.com
//   CAPITAL_ENV          "demo" (défaut) ou "live" pour le compte réel
//   GOLD_BOT_ENABLED     "true" pour activer (coupe-circuit : tout autre valeur = bot arrêté)
//   GOLD_DRY_RUN         "true" = calcule tout mais n'envoie aucun ordre
//   GOLD_PROFILE         "prudent" (défaut) ou "rapide" (20+ trades par jour) — voir config.ts
//   GOLD_*               surcharges des paramètres de config.ts
import { Capital } from './capital.ts';
import { loadGoldConfig } from './config.ts';
import type { Candle } from './indicators.ts';
import { atr } from './indicators.ts';
import { entryWindow, goldSignal, managePosition, parisClock, positionSize, riskGate } from './strategy.ts';

type Env = Record<string, string | undefined>;

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** Retire la bougie encore en cours de formation. */
function closedOnly(c: Candle[], periodMs: number, now: number) {
  return c.filter((b) => b.time + periodMs <= now);
}

export async function runGoldTick(env: Env, now = new Date()) {
  const log: string[] = [];
  const report: Record<string, unknown> = { at: now.toISOString(), log };

  if (env.GOLD_BOT_ENABLED !== 'true') return { ...report, status: 'off', message: 'GOLD_BOT_ENABLED ≠ true' };
  const dry = env.GOLD_DRY_RUN === 'true';
  const cfg = loadGoldConfig(env);
  const cap = new Capital({
    apiKey: env.CAPITAL_API_KEY || '',
    identifier: env.CAPITAL_IDENTIFIER || '',
    password: env.CAPITAL_PASSWORD || '',
    live: env.CAPITAL_ENV === 'live',
  });
  report.mode = `${cap.isLive ? 'RÉEL' : 'DÉMO'}${dry ? ' (simulation)' : ''}`;
  report.profile = (env.GOLD_PROFILE || 'prudent').toLowerCase();

  const mkt = await cap.market(cfg.EPIC);
  const spread = mkt.offer - mkt.bid;
  report.market = { status: mkt.status, bid: mkt.bid, offer: mkt.offer, spread: round(spread, 3) };
  if (mkt.status !== 'TRADEABLE') return { ...report, status: 'closed', message: `marché ${mkt.status}` };

  const [m1raw, m5raw] = await Promise.all([
    cap.candles(cfg.EPIC, 'MINUTE', 300),
    cap.candles(cfg.EPIC, 'MINUTE_5', 1000),   // 1000 bougies : EMA 200 stabilisée
  ]);
  const m1 = closedOnly(m1raw, 60_000, now.getTime());
  const m5 = closedOnly(m5raw, 300_000, now.getTime());
  const a = atr(m1, cfg.ATR_PERIOD);
  const vol = a[a.length - 1];
  report.atr = Number.isFinite(vol) ? round(vol, 3) : null;

  // 1) Position déjà ouverte : on la gère, on n'en ouvre pas d'autre.
  const open = await cap.positions(cfg.EPIC);
  if (open.length) {
    for (const p of open) {
      const exitPrice = p.dir > 0 ? mkt.bid : mkt.offer;
      const m = managePosition(cfg, p, exitPrice, vol, now);
      log.push(`${p.dealId} : ${m.reason}`);
      if (dry || m.type === 'none') continue;
      if (m.type === 'close') await cap.close(p.dealId);
      if (m.type === 'breakeven') await cap.updateStops(p.dealId, round(m.stopLevel, mkt.decimals), p.profitLevel);
    }
    return { ...report, status: 'managing', positions: open };
  }

  // 2) Filtres horaires et garde-fous du jour.
  const win = entryWindow(cfg, now);
  if (!win.ok) return { ...report, status: 'wait', message: win.reason };

  const { balance, currency } = await cap.balance();
  const midnight = now.getTime() - parisClock(now).minutes * 60_000 - now.getUTCSeconds() * 1000;
  const closed = await cap.closedTrades(midnight);
  report.today = { trades: closed.length, pnl: round(closed.reduce((s, t) => s + t.pnl, 0), 2), currency };
  const gate = riskGate(cfg, closed, closed.length, balance, now);
  if (!gate.ok) return { ...report, status: 'blocked', message: gate.reason };

  if (spread > cfg.MAX_SPREAD) return { ...report, status: 'wait', message: `spread trop large (${spread.toFixed(2)} $)` };

  // 3) Signal.
  const sig = goldSignal(cfg, m1, m5);
  report.signal = sig.reason;
  if (!sig.dir) return { ...report, status: 'wait', message: sig.reason };

  const entry = sig.dir > 0 ? mkt.offer : mkt.bid;
  const stopDist = Math.max(cfg.SL_ATR * sig.atr, mkt.minStopDist);
  const tpDist = Math.max(cfg.TP_ATR * sig.atr, mkt.minStopDist);
  const stopLevel = round(entry - sig.dir * stopDist, mkt.decimals);
  const profitLevel = round(entry + sig.dir * tpDist, mkt.decimals);
  const size = positionSize(cfg, balance, stopDist, mkt.minSize, mkt.maxSize);
  const order = { dir: sig.dir > 0 ? 'BUY' : 'SELL', size, entry, stopLevel, profitLevel, risk: round(size * stopDist * cfg.POINT_VALUE, 2) };
  report.order = order;
  if (!size) return { ...report, status: 'skip', message: `taille < minimum (${mkt.minSize}) pour ${cfg.RISK_PCT} % de risque` };
  if (dry) return { ...report, status: 'signal', message: 'simulation : ordre non envoyé' };

  const res = await cap.open(cfg.EPIC, sig.dir, size, stopLevel, profitLevel);
  return { ...report, status: 'opened', deal: res };
}
