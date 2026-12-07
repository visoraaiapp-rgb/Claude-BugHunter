// Logique de décision pure (aucun appel réseau) : testable et identique en démo et en réel.
import type { GoldConfig } from './config.ts';
import { atr, ema, rsi, type Candle } from './indicators.ts';

export type Dir = 1 | -1;

// ── Horaires ────────────────────────────────────────────────────────────────

const PARIS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris', weekday: 'short', hour: '2-digit', minute: '2-digit', day: '2-digit', hourCycle: 'h23',
});
const WD: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function parisClock(now: Date) {
  const p = Object.fromEntries(PARIS.formatToParts(now).map((x) => [x.type, x.value]));
  return { weekday: WD[p.weekday], minutes: Number(p.hour) * 60 + Number(p.minute), day: Number(p.day) };
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.trim().split(':').map(Number);
  return h * 60 + (m || 0);
};

/** Le bot a-t-il le droit d'ouvrir une position maintenant ? */
export function entryWindow(cfg: GoldConfig, now: Date): { ok: boolean; reason: string } {
  const { weekday, minutes, day } = parisClock(now);
  const days = cfg.TRADE_DAYS.split(',').map(Number);
  if (!days.includes(weekday)) return { ok: false, reason: 'jour non tradé' };
  if (weekday === 5 && cfg.FRIDAY_STOP && minutes >= toMin(cfg.FRIDAY_STOP)) {
    return { ok: false, reason: 'vendredi après l\'heure limite' };
  }
  const inSession = cfg.SESSIONS_PARIS.split(',').filter(Boolean).some((s) => {
    const [a, b] = s.split('-');
    return minutes >= toMin(a) && minutes < toMin(b);
  });
  if (!inSession) return { ok: false, reason: 'hors des sessions autorisées' };
  if (cfg.NFP_AUTO && weekday === 5 && day <= 7 && minutes >= 13 * 60 && minutes < 15 * 60) {
    return { ok: false, reason: 'fenêtre NFP (1er vendredi du mois)' };
  }
  const win = cfg.NEWS_WINDOW_MIN * 60_000;
  for (const s of cfg.NEWS_BLACKOUTS.split(',').map((x) => x.trim()).filter(Boolean)) {
    const t = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
    if (Number.isFinite(t) && Math.abs(now.getTime() - t) <= win) {
      return { ok: false, reason: `annonce économique (${s} UTC)` };
    }
  }
  return { ok: true, reason: 'ok' };
}

// ── Signal ──────────────────────────────────────────────────────────────────

export interface Signal {
  dir: Dir | 0;
  atr: number;
  reason: string;
}

/**
 * m1 et m5 ne doivent contenir que des bougies CLÔTURÉES (la dernière = la plus récente).
 * Tendance en M5 (EMA 50/200), entrée en M1 sur un repli vers l'EMA 20-50 confirmé par le RSI.
 */
export function goldSignal(cfg: GoldConfig, m1: Candle[], m5: Candle[]): Signal {
  const c5 = m5.map((b) => b.close);
  const f5 = ema(c5, cfg.TREND_EMA_FAST);
  const s5 = ema(c5, cfg.TREND_EMA_SLOW);
  const k = c5.length - 1;
  if (!(k >= 0 && Number.isFinite(s5[k]))) return { dir: 0, atr: NaN, reason: `pas assez de bougies M5 (${m5.length})` };

  const c1 = m1.map((b) => b.close);
  const e20 = ema(c1, cfg.EMA_PULLBACK);
  const e50 = ema(c1, cfg.EMA_SUPPORT);
  const r = rsi(c1, cfg.RSI_PERIOD);
  const a = atr(m1, cfg.ATR_PERIOD);
  const i = m1.length - 1;
  const L = cfg.PULLBACK_LOOKBACK;
  if (i - L < 1 || !Number.isFinite(e50[i - L]) || !Number.isFinite(r[i - L]) || !Number.isFinite(a[i])) {
    return { dir: 0, atr: NaN, reason: `pas assez de bougies M1 (${m1.length})` };
  }
  const vol = a[i];
  if (vol < cfg.MIN_ATR) return { dir: 0, atr: vol, reason: `ATR trop faible (${vol.toFixed(2)})` };
  if (vol > cfg.MAX_ATR) return { dir: 0, atr: vol, reason: `ATR trop élevé (${vol.toFixed(2)})` };

  const up = f5[k] > s5[k] && c5[k] > f5[k];
  const down = f5[k] < s5[k] && c5[k] < f5[k];
  if (!up && !down) return { dir: 0, atr: vol, reason: 'pas de tendance M5 nette' };

  const span = Array.from({ length: L }, (_, n) => i - L + n);   // bougies du repli (avant la bougie signal)
  const bar = m1[i];

  if (up) {
    const touched = span.some((j) => m1[j].low <= e20[j]);
    const held = [...span, i].every((j) => m1[j].close >= e50[j]);
    const dipped = Math.min(...span.map((j) => r[j])) <= cfg.RSI_LONG;
    const trigger = bar.close > e20[i] && bar.close > bar.open && r[i] > cfg.RSI_LONG && r[i] > r[i - 1];
    if (touched && held && dipped && trigger) return { dir: 1, atr: vol, reason: 'achat : repli sur EMA 20-50 en tendance haussière' };
    return { dir: 0, atr: vol, reason: `tendance haussière, attente (repli:${touched} support:${held} rsi:${dipped} déclencheur:${trigger})` };
  }

  const touched = span.some((j) => m1[j].high >= e20[j]);
  const held = [...span, i].every((j) => m1[j].close <= e50[j]);
  const spiked = Math.max(...span.map((j) => r[j])) >= cfg.RSI_SHORT;
  const trigger = bar.close < e20[i] && bar.close < bar.open && r[i] < cfg.RSI_SHORT && r[i] < r[i - 1];
  if (touched && held && spiked && trigger) return { dir: -1, atr: vol, reason: 'vente : rebond sur EMA 20-50 en tendance baissière' };
  return { dir: 0, atr: vol, reason: `tendance baissière, attente (rebond:${touched} résistance:${held} rsi:${spiked} déclencheur:${trigger})` };
}

// ── Taille de position ──────────────────────────────────────────────────────

export function positionSize(
  cfg: GoldConfig, balance: number, stopDist: number, minSize: number, maxSize: number,
): number {
  const risk = balance * (cfg.RISK_PCT / 100);
  const raw = risk / (stopDist * cfg.POINT_VALUE);
  const decimals = minSize > 0 ? (String(minSize).split('.')[1] || '').length : 2;
  const f = 10 ** decimals;
  const size = Math.floor(Math.min(raw, maxSize, cfg.MAX_SIZE) * f) / f;
  return size >= minSize ? size : 0;   // jamais arrondi vers le haut : on ne risque pas plus que prévu
}

// ── Garde-fous journaliers ──────────────────────────────────────────────────

export interface ClosedTrade { time: number; pnl: number }

export function riskGate(
  cfg: GoldConfig, closedToday: ClosedTrade[], openedToday: number, balance: number, now: Date,
): { ok: boolean; reason: string } {
  const pnl = closedToday.reduce((s, t) => s + t.pnl, 0);
  if (pnl <= -balance * (cfg.MAX_DAILY_LOSS_PCT / 100)) {
    return { ok: false, reason: `perte max du jour atteinte (${pnl.toFixed(2)})` };
  }
  if (openedToday >= cfg.MAX_TRADES_DAY) return { ok: false, reason: `${openedToday} trades aujourd'hui (max ${cfg.MAX_TRADES_DAY})` };
  const sorted = [...closedToday].sort((a, b) => b.time - a.time);
  let streak = 0;
  for (const t of sorted) { if (t.pnl < 0) streak++; else break; }
  if (streak >= cfg.MAX_CONSEC_LOSSES) return { ok: false, reason: `${streak} pertes d'affilée : arrêt pour aujourd'hui` };
  if (sorted[0] && now.getTime() - sorted[0].time < cfg.COOLDOWN_MIN * 60_000) {
    return { ok: false, reason: 'pause après la dernière clôture' };
  }
  return { ok: true, reason: 'ok' };
}

// ── Suivi d'une position ouverte ────────────────────────────────────────────

export interface OpenPos { dir: Dir; level: number; stopLevel: number | null; openedAt: number }

export type Manage =
  | { type: 'none'; reason: string }
  | { type: 'close'; reason: string }
  | { type: 'breakeven'; stopLevel: number; reason: string };

/** `price` = prix auquel la position se fermerait (bid pour un achat, ask pour une vente). */
export function managePosition(cfg: GoldConfig, p: OpenPos, price: number, vol: number, now: Date): Manage {
  if (now.getTime() - p.openedAt >= cfg.MAX_HOLD_MIN * 60_000) {
    return { type: 'close', reason: `durée max (${cfg.MAX_HOLD_MIN} min) atteinte` };
  }
  const gain = (price - p.level) * p.dir;
  const be = p.level + p.dir * cfg.BREAKEVEN_BUFFER;
  const already = p.stopLevel !== null && (p.stopLevel - be) * p.dir >= -1e-9;
  if (Number.isFinite(vol) && !already && gain >= cfg.BREAKEVEN_ATR * vol && (price - be) * p.dir > 0) {
    return { type: 'breakeven', stopLevel: be, reason: `gain ${gain.toFixed(2)} $ ≥ ${cfg.BREAKEVEN_ATR} ATR : stop au prix d'entrée` };
  }
  return { type: 'none', reason: `position suivie (gain ${gain.toFixed(2)} $)` };
}
