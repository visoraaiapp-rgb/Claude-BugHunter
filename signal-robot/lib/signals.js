// Moteur de signaux : flèches BUY / SELL calculées uniquement sur des bougies
// CLÔTURÉES (aucun repaint : un signal émis ne change plus jamais), avec
// entrée, stop-loss, trois take-profits et un score de confluence.

import { ema, rsi, atr, macd, bollinger, stochastic, adx, highest, lowest } from './indicators.js';

export const STRATEGIES = {
  scalper: {
    label: 'Scalper tendance (flèches)',
    description: 'Croisement EMA rapide/lente dans le sens de la tendance de fond (EMA 200), confirmé par RSI, MACD et ADX.',
  },
  reversal: {
    label: 'Retournement (Bollinger + RSI + Stoch)',
    description: 'Rejet d\'une bande de Bollinger en zone de surachat/survente, confirmé par le croisement de la stochastique.',
  },
  breakout: {
    label: 'Cassure de range (Donchian + ATR)',
    description: 'Clôture au-delà du plus haut/bas des N dernières bougies avec expansion de volatilité.',
  },
};

export const DEFAULT_PARAMS = {
  fast: 9,
  slow: 21,
  trend: 200,
  rsiLen: 14,
  atrLen: 14,
  slAtr: 1.5, // stop-loss = 1,5 × ATR
  tp1R: 1, // TP1 = 1 × le risque
  tp2R: 2,
  tp3R: 3,
  minScore: 3, // confirmations minimales (sur 5)
  adxMin: 18,
  bbLen: 20,
  bbMult: 2,
  donchian: 20,
};

/** Prépare toutes les séries d'indicateurs une seule fois. */
export function prepare(candles, params = {}) {
  const p = { ...DEFAULT_PARAMS, ...params };
  const o = candles.map((c) => c.open), h = candles.map((c) => c.high), l = candles.map((c) => c.low), c = candles.map((x) => x.close);
  return {
    p, candles, o, h, l, c,
    emaFast: ema(c, p.fast),
    emaSlow: ema(c, p.slow),
    emaTrend: ema(c, p.trend),
    rsi: rsi(c, p.rsiLen),
    atr: atr(h, l, c, p.atrLen),
    macd: macd(c),
    bb: bollinger(c, p.bbLen, p.bbMult),
    stoch: stochastic(h, l, c),
    adx: adx(h, l, c),
  };
}

const ok = (...xs) => xs.every((x) => Number.isFinite(x));

/**
 * Signal sur la bougie i (supposée clôturée). Renvoie null ou
 * { dir: 1|-1, entry, sl, tp1, tp2, tp3, score, maxScore, reasons[] }.
 */
export function signalAt(ctx, i, strategy = 'scalper') {
  if (i < 2) return null;
  const fn = RULES[strategy];
  if (!fn) throw new Error(`Stratégie inconnue : ${strategy}`);
  const raw = fn(ctx, i);
  if (!raw) return null;
  const { p } = ctx;
  if (raw.score < p.minScore) return null;
  const a = ctx.atr[i];
  if (!ok(a) || a <= 0) return null;
  const entry = ctx.c[i];
  const risk = p.slAtr * a;
  const d = raw.dir;
  return {
    time: ctx.candles[i].time,
    dir: d,
    side: d > 0 ? 'BUY' : 'SELL',
    entry,
    sl: entry - d * risk,
    tp1: entry + d * risk * p.tp1R,
    tp2: entry + d * risk * p.tp2R,
    tp3: entry + d * risk * p.tp3R,
    atr: a,
    score: raw.score,
    maxScore: raw.maxScore,
    reasons: raw.reasons,
  };
}

const RULES = {
  scalper(x, i) {
    const { emaFast: f, emaSlow: s, emaTrend: t, c } = x;
    if (!ok(f[i], s[i], f[i - 1], s[i - 1], t[i])) return null;
    const crossUp = f[i - 1] <= s[i - 1] && f[i] > s[i];
    const crossDn = f[i - 1] >= s[i - 1] && f[i] < s[i];
    if (!crossUp && !crossDn) return null;
    const dir = crossUp ? 1 : -1;
    const reasons = [`Croisement EMA ${x.p.fast}/${x.p.slow} ${dir > 0 ? 'haussier' : 'baissier'}`];
    let score = 1;
    if ((c[i] - t[i]) * dir > 0) { score++; reasons.push(`Prix ${dir > 0 ? 'au-dessus' : 'en dessous'} de l'EMA ${x.p.trend}`); }
    const r = x.rsi[i];
    if (ok(r) && (dir > 0 ? r > 50 && r < 72 : r < 50 && r > 28)) { score++; reasons.push(`RSI ${r.toFixed(0)} dans le sens du trade, sans excès`); }
    const hist = x.macd.hist[i];
    if (ok(hist) && hist * dir > 0) { score++; reasons.push('Histogramme MACD confirmé'); }
    const ax = x.adx[i];
    if (ok(ax) && ax >= x.p.adxMin) { score++; reasons.push(`ADX ${ax.toFixed(0)} : marché directionnel`); }
    return { dir, score, maxScore: 5, reasons };
  },

  reversal(x, i) {
    const { bb, c, h, l } = x;
    const { k, d } = x.stoch;
    if (!ok(bb.up[i], bb.lo[i], k[i], d[i], k[i - 1], d[i - 1])) return null;
    const touchedLo = l[i] <= bb.lo[i] || l[i - 1] <= bb.lo[i - 1];
    const touchedUp = h[i] >= bb.up[i] || h[i - 1] >= bb.up[i - 1];
    const stochUp = k[i - 1] <= d[i - 1] && k[i] > d[i];
    const stochDn = k[i - 1] >= d[i - 1] && k[i] < d[i];
    let dir = 0;
    if (touchedLo && stochUp && c[i] > bb.lo[i]) dir = 1;
    else if (touchedUp && stochDn && c[i] < bb.up[i]) dir = -1;
    if (!dir) return null;
    const reasons = [`Rejet de la bande de Bollinger ${dir > 0 ? 'basse' : 'haute'}`, 'Croisement de la stochastique'];
    let score = 2;
    const r = x.rsi[i - 1];
    if (ok(r) && (dir > 0 ? r < 35 : r > 65)) { score++; reasons.push(`RSI ${r.toFixed(0)} en zone ${dir > 0 ? 'de survente' : 'de surachat'}`); }
    if ((c[i] - x.o[i]) * dir > 0) { score++; reasons.push(`Bougie de confirmation ${dir > 0 ? 'verte' : 'rouge'}`); }
    const ax = x.adx[i];
    if (ok(ax) && ax < 30) { score++; reasons.push(`ADX ${ax.toFixed(0)} : pas de tendance forte contre le trade`); }
    return { dir, score, maxScore: 5, reasons };
  },

  breakout(x, i) {
    const n = x.p.donchian;
    if (i < n + 1) return null;
    const hh = highest(x.h, n, i - 1), ll = lowest(x.l, n, i - 1);
    const c = x.c[i];
    let dir = 0;
    if (c > hh) dir = 1;
    else if (c < ll) dir = -1;
    if (!dir) return null;
    // une seule flèche par cassure : la bougie précédente ne devait pas déjà casser
    const phh = highest(x.h, n, i - 2), pll = lowest(x.l, n, i - 2);
    if ((dir > 0 && x.c[i - 1] > phh) || (dir < 0 && x.c[i - 1] < pll)) return null;
    const reasons = [`Clôture ${dir > 0 ? 'au-dessus du plus haut' : 'sous le plus bas'} des ${n} bougies`];
    let score = 1;
    const range = x.h[i] - x.l[i];
    if (ok(x.atr[i - 1]) && range > 1.2 * x.atr[i - 1]) { score++; reasons.push('Bougie d\'expansion (> 1,2 ATR)'); }
    if (ok(x.emaTrend[i]) && (c - x.emaTrend[i]) * dir > 0) { score++; reasons.push(`Dans le sens de l'EMA ${x.p.trend}`); }
    if (ok(x.macd.hist[i]) && x.macd.hist[i] * dir > 0) { score++; reasons.push('MACD confirmé'); }
    if (ok(x.adx[i], x.adx[i - 1]) && x.adx[i] > x.adx[i - 1]) { score++; reasons.push('ADX en hausse'); }
    return { dir, score, maxScore: 5, reasons };
  },
};

/** Tous les signaux d'une série (pour le graphique et le backtest). */
export function allSignals(candles, strategy, params, lastClosedIndex = candles.length - 1) {
  const ctx = prepare(candles, params);
  const out = [];
  for (let i = 0; i <= lastClosedIndex; i++) {
    const s = signalAt(ctx, i, strategy);
    if (s) out.push({ ...s, index: i });
  }
  return out;
}

/** Message au format « canal de signaux » (texte brut + HTML Telegram). */
export function formatSignal(sig, { name, epic, tf, decimals = 5 } = {}) {
  const f = (v) => Number(v).toFixed(decimals);
  const icon = sig.dir > 0 ? '🟢' : '🔴';
  const lines = [
    `${icon} <b>${sig.side} ${name || epic}</b> (${tf})`,
    `Entrée : <b>${f(sig.entry)}</b>`,
    `🎯 TP1 : ${f(sig.tp1)}`,
    `🎯 TP2 : ${f(sig.tp2)}`,
    `🎯 TP3 : ${f(sig.tp3)}`,
    `🛑 SL : ${f(sig.sl)}`,
    `Score : ${sig.score}/${sig.maxScore}`,
    ...sig.reasons.map((r) => `• ${r}`),
  ];
  if (sig.ai) lines.push(`🤖 IA : ${sig.ai.verdict} (${sig.ai.confidence}%) — ${sig.ai.comment}`);
  return lines.join('\n');
}

/** Nombre de décimales à afficher, déduit des prix. */
export function guessDecimals(price) {
  if (!Number.isFinite(price) || price <= 0) return 2;
  if (price < 2) return 5;
  if (price < 50) return 4;
  if (price < 1000) return 3;
  return 2;
}
