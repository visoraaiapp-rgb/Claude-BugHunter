// Logique de décision pure (aucun appel réseau) : testable, identique en démo et en réel.
import type { GoldConfig } from './config.ts';
import { ema, macd, type Candle } from './indicators.ts';

export type Dir = 1 | -1;
export const HOUR_MS = 3_600_000;

// ── Signal ──────────────────────────────────────────────────────────────────

export interface Signal {
  dir: Dir | 0;
  reason: string;
  barClose: number;   // ms UTC : clôture de la bougie signal
}

/** `h1` ne doit contenir que des bougies de 1 h CLÔTURÉES (la dernière = la plus récente). */
export function goldSignal(cfg: GoldConfig, h1: Candle[]): Signal {
  const i = h1.length - 1;
  const barClose = i >= 0 ? h1[i].time + HOUR_MS : NaN;
  const c = h1.map((b) => b.close);
  const trend = ema(c, cfg.TREND_EMA);
  const { line, signal } = macd(c, cfg.MACD_FAST, cfg.MACD_SLOW, cfg.MACD_SIGNAL);
  if (i < 1 || ![trend[i], line[i], signal[i], line[i - 1], signal[i - 1]].every(Number.isFinite)) {
    return { dir: 0, reason: `pas assez de bougies 1 h (${h1.length}, il en faut ${cfg.TREND_EMA + 1})`, barClose };
  }
  const crossUp = line[i - 1] <= signal[i - 1] && line[i] > signal[i];
  const crossDown = line[i - 1] >= signal[i - 1] && line[i] < signal[i];
  const above = c[i] > trend[i];
  const below = c[i] < trend[i];
  if (crossUp && above) return { dir: 1, reason: 'achat : MACD croise son signal vers le haut, au-dessus de l\'EMA 200', barClose };
  if (crossDown && below) return { dir: -1, reason: 'vente : MACD croise son signal vers le bas, sous l\'EMA 200', barClose };
  if (crossUp) return { dir: 0, reason: 'croisement haussier ignoré : prix sous l\'EMA 200', barClose };
  if (crossDown) return { dir: 0, reason: 'croisement baissier ignoré : prix au-dessus de l\'EMA 200', barClose };
  return { dir: 0, reason: 'pas de croisement MACD sur la dernière bougie', barClose };
}

// ── Fenêtre d'entrée ────────────────────────────────────────────────────────

/** Entrée autorisée seulement juste après la clôture de la bougie signal, hors annonces. */
export function entryWindow(cfg: GoldConfig, now: Date, barClose: number): { ok: boolean; reason: string } {
  const age = now.getTime() - barClose;
  if (!(age >= 0 && age <= cfg.ENTRY_WINDOW_MIN * 60_000)) {
    return { ok: false, reason: `bougie signal clôturée il y a ${Math.round(age / 60_000)} min (max ${cfg.ENTRY_WINDOW_MIN})` };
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

/** Minuit (heure de Paris) du jour en cours, en ms UTC. */
export function parisMidnight(now: Date): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((x) => [x.type, x.value]));
  const elapsed = (Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second)) * 1000;
  return now.getTime() - elapsed - now.getUTCMilliseconds();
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

export function riskGate(cfg: GoldConfig, closedToday: ClosedTrade[], balance: number): { ok: boolean; reason: string } {
  const pnl = closedToday.reduce((s, t) => s + t.pnl, 0);
  if (pnl <= -balance * (cfg.MAX_DAILY_LOSS_PCT / 100)) {
    return { ok: false, reason: `perte max du jour atteinte (${pnl.toFixed(2)})` };
  }
  let streak = 0;
  for (const t of [...closedToday].sort((a, b) => b.time - a.time)) { if (t.pnl < 0) streak++; else break; }
  if (streak >= cfg.MAX_CONSEC_LOSSES) return { ok: false, reason: `${streak} pertes d'affilée : plus d'entrée aujourd'hui` };
  return { ok: true, reason: 'ok' };
}

// ── Suivi d'une position ouverte ────────────────────────────────────────────

export interface OpenPos { dir: Dir; level: number; openedAt: number }

export type Manage = { type: 'none'; reason: string } | { type: 'close'; reason: string };

/** Stop et objectif sont chez Capital.com ; le bot ne gère que la durée maximale. */
export function managePosition(cfg: GoldConfig, p: OpenPos, now: Date): Manage {
  const held = now.getTime() - p.openedAt;
  if (held >= cfg.MAX_HOLD_H * HOUR_MS) return { type: 'close', reason: `durée max (${cfg.MAX_HOLD_H} h) atteinte` };
  return { type: 'none', reason: `position suivie depuis ${Math.floor(held / 60_000)} min` };
}
