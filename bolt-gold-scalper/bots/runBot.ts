// Moteur commun des bots GBP/USD, Nasdaq 100 et S&P 500 (MACD 1 h, la règle du bot or).
// Une passe par appel de cron-job.org (chaque minute). Réutilise le client Capital.com
// et la stratégie du dossier gold/ sans les modifier.
// Variables d'environnement (PREFIX = GBPUSD, US100 ou US500) :
//   CAPITAL_API_KEY, CAPITAL_IDENTIFIER, CAPITAL_PASSWORD   identifiants API Capital.com (les mêmes que le bot or)
//   CAPITAL_ENV            "live" = compte réel ; toute autre valeur = compte démo
//   <PREFIX>_BOT_ENABLED   "true" pour activer (coupe-circuit : toute autre valeur = bot arrêté)
//   <PREFIX>_DRY_RUN       "true" = calcule tout mais n'envoie aucun ordre
//   <PREFIX>_*             surcharges des paramètres (ex. US100_RISK_PCT=0.25)
import { Capital } from '../gold/capital.ts';
import type { GoldConfig } from '../gold/config.ts';
import {
  entryWindow, goldSignal, HOUR_MS, managePosition, parisMidnight, positionSize, riskGate,
} from '../gold/strategy.ts';

type Env = Record<string, string | undefined>;

export interface BotDef {
  bot: string;              // nom affiché dans la réponse (ex. « NASDAQ 100 »)
  prefix: string;           // préfixe des variables d'environnement (ex. « US100 »)
  defaults: GoldConfig;     // paramètres par défaut du marché
  nameMatch: RegExp;        // nom de l'instrument dans l'historique des transactions Capital.com
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** Applique les surcharges <PREFIX>_* lues dans l'environnement. */
export function loadBotConfig(def: BotDef, env: Env): GoldConfig {
  const cfg: Record<string, unknown> = { ...def.defaults };
  for (const [k, d] of Object.entries(def.defaults)) {
    const raw = env[`${def.prefix}_${k}`];
    if (raw === undefined || raw === '') continue;
    if (typeof d === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error(`${def.prefix}_${k} doit être un nombre (reçu « ${raw} »)`);
      cfg[k] = n;
    } else {
      cfg[k] = raw;
    }
  }
  return cfg as GoldConfig;
}

export async function runBotTick(def: BotDef, env: Env, now = new Date()) {
  const log: string[] = [];
  const report: Record<string, unknown> = { at: now.toISOString(), bot: def.bot, strategy: 'MACD 1 h', log };
  const P = def.prefix;

  if (env[`${P}_BOT_ENABLED`] !== 'true') return { ...report, status: 'off', message: `${P}_BOT_ENABLED ≠ true` };
  const dry = env[`${P}_DRY_RUN`] === 'true';
  const cfg = loadBotConfig(def, env);
  const cap = new Capital({
    apiKey: env.CAPITAL_API_KEY || '',
    identifier: env.CAPITAL_IDENTIFIER || '',
    password: env.CAPITAL_PASSWORD || '',
    live: env.CAPITAL_ENV === 'live',
  });
  report.mode = `${cap.isLive ? 'RÉEL' : 'DÉMO'}${dry ? ' (simulation)' : ''}`;

  const mkt = await cap.market(cfg.EPIC);
  const spread = mkt.offer - mkt.bid;
  report.market = { epic: cfg.EPIC, status: mkt.status, bid: mkt.bid, offer: mkt.offer, spread: round(spread, mkt.decimals + 1) };
  if (mkt.status !== 'TRADEABLE') return { ...report, status: 'closed', message: `marché ${mkt.status}` };

  // 1) Position déjà ouverte sur ce marché : seule la durée maximale est gérée ici (stop et objectif sont chez Capital.com).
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

  // 3) Une seule entrée par bougie signal, puis garde-fous du jour (trades de ce marché seulement).
  const midnight = parisMidnight(now);
  const closed = await cap.closedTrades(Math.min(midnight, sig.barClose), def.nameMatch);
  if (closed.some((t) => t.time >= sig.barClose)) {
    return { ...report, status: 'wait', message: 'déjà tradé sur cette bougie' };
  }
  const { balance, currency } = await cap.balance();
  const today = closed.filter((t) => t.time >= midnight);
  report.today = { trades: today.length, pnl: round(today.reduce((s, t) => s + t.pnl, 0), 2), currency };
  const gate = riskGate(cfg, today, balance);
  if (!gate.ok) return { ...report, status: 'blocked', message: gate.reason };
  if (spread > cfg.MAX_SPREAD) {
    return { ...report, status: 'wait', message: `spread trop large (${spread.toFixed(mkt.decimals)} > ${cfg.MAX_SPREAD})` };
  }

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
