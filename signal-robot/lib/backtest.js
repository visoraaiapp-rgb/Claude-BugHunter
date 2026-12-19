// Backtest honnête des signaux : signal à la clôture de la bougie i, entrée à
// l'ouverture de i+1 (spread payé), sortie intra-barre au SL ou au TP choisi.
// Si SL et TP sont touchés dans la même bougie, on retient le SL (pessimiste).

import { prepare, signalAt } from './signals.js';

/**
 * @param candles  bougies { time, open, high, low, close }
 * @param opts     { strategy, params, target: 1|2|3, breakeven: bool, spread, maxBars }
 */
export function backtest(candles, opts = {}) {
  const { strategy = 'scalper', params = {}, target = 2, breakeven = true, spread = 0, maxBars = 200 } = opts;
  const ctx = prepare(candles, params);
  const trades = [];
  let i = 0;
  const n = candles.length;
  while (i < n - 1) {
    const sig = signalAt(ctx, i, strategy);
    if (!sig) { i++; continue; }
    const d = sig.dir;
    const entry = candles[i + 1].open + (d * spread) / 2;
    const risk = Math.abs(sig.entry - sig.sl);
    let sl = entry - d * risk;
    const tp1 = entry + d * risk * ctx.p.tp1R;
    const tp = entry + d * risk * ctx.p[`tp${target}R`];
    let beDone = false;
    let exit = null, exitIdx = null, why = '';
    for (let j = i + 1; j < n && j <= i + maxBars; j++) {
      const c = candles[j];
      // prix de sortie vus côté opposé : on retire la moitié du spread
      const lo = c.low - spread / 2, hi = c.high + spread / 2;
      const adverse = d > 0 ? lo : hi, favorable = d > 0 ? c.high - spread / 2 : c.low + spread / 2;
      if ((adverse - sl) * d <= 0) {
        // gap au-delà du stop : sortie à l'ouverture
        const o = c.open - (d * spread) / 2;
        exit = (o - sl) * d < 0 ? o : sl; exitIdx = j; why = beDone ? 'Break-even' : 'SL';
        break;
      }
      if ((favorable - tp) * d >= 0) { exit = tp; exitIdx = j; why = `TP${target}`; break; }
      if (breakeven && !beDone && target > 1 && (favorable - tp1) * d >= 0) { sl = entry; beDone = true; }
    }
    if (exit === null) {
      exitIdx = Math.min(n - 1, i + maxBars);
      exit = candles[exitIdx].close - (d * spread) / 2;
      why = exitIdx === n - 1 ? 'Fin des données' : 'Durée max.';
    }
    const r = ((exit - entry) * d) / risk;
    trades.push({
      side: sig.side, entryTime: candles[i + 1].time, exitTime: candles[exitIdx].time,
      entry, exit, sl: entry - d * risk, tp, r, why, score: sig.score,
    });
    i = exitIdx + 1; // une position à la fois
  }
  return { trades, stats: stats(trades) };
}

export function stats(trades) {
  const wins = trades.filter((t) => t.r > 0.01), losses = trades.filter((t) => t.r < -0.01);
  const gross = wins.reduce((s, t) => s + t.r, 0), loss = -losses.reduce((s, t) => s + t.r, 0);
  let eq = 0, peak = 0, maxDD = 0, streak = 0, worstStreak = 0;
  for (const t of trades) {
    eq += t.r; peak = Math.max(peak, eq); maxDD = Math.max(maxDD, peak - eq);
    streak = t.r < -0.01 ? streak + 1 : 0; worstStreak = Math.max(worstStreak, streak);
  }
  return {
    trades: trades.length,
    winRate: trades.length ? wins.length / trades.length : 0,
    totalR: eq,
    avgR: trades.length ? eq / trades.length : 0,
    profitFactor: loss > 0 ? gross / loss : (gross > 0 ? Infinity : 0),
    maxDrawdownR: maxDD,
    worstLosingStreak: worstStreak,
  };
}
