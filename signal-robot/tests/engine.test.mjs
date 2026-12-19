import test from 'node:test';
import assert from 'node:assert/strict';
import { ema, rsi, atr, sma } from '../lib/indicators.js';
import { prepare, signalAt, allSignals, formatSignal } from '../lib/signals.js';
import { backtest } from '../lib/backtest.js';
import { positionSize, preTradeChecks, DEFAULT_RISK } from '../lib/risk.js';
import { normalizePrices } from '../lib/capital.js';
import { parseReview } from '../lib/ai.js';
import { synthCandles } from './mock-capital.mjs';

test('indicateurs de base', () => {
  assert.deepEqual(sma([1, 2, 3, 4], 2).slice(1), [1.5, 2.5, 3.5]);
  const e = ema([1, 2, 3, 4, 5], 3);
  assert.equal(e[2], 2);
  assert.equal(e[3], 3);
  const r = rsi(Array.from({ length: 30 }, (_, i) => i), 14);
  assert.equal(r.at(-1), 100);
  const a = atr([2, 3, 4], [1, 1, 2], [1.5, 2, 3], 2);
  assert.ok(Number.isFinite(a[1]));
});

test('signaux : niveaux cohérents et aucun repaint', () => {
  const c = synthCandles(800);
  for (const strategy of ['scalper', 'reversal', 'breakout']) {
    const sigs = allSignals(c, strategy, { minScore: 2 });
    assert.ok(sigs.length > 0, `aucun signal pour ${strategy}`);
    for (const s of sigs) {
      assert.ok((s.tp1 - s.entry) * s.dir > 0 && (s.tp3 - s.tp2) * s.dir > 0 && (s.entry - s.sl) * s.dir > 0);
      // le même signal calculé avec uniquement les bougies connues à ce moment
      const ctx = prepare(c.slice(0, s.index + 1), { minScore: 2 });
      const again = signalAt(ctx, s.index, strategy);
      assert.equal(again?.entry, s.entry, `repaint détecté (${strategy})`);
    }
  }
  assert.match(formatSignal(allSignals(c, 'scalper', { minScore: 2 })[0], { epic: 'GOLD', tf: 'M15', decimals: 2 }), /TP3/);
});

test('backtest : statistiques et stop prioritaire', () => {
  const c = synthCandles(1000);
  const { trades, stats } = backtest(c, { strategy: 'scalper', params: { minScore: 2 }, spread: 0.3 });
  assert.equal(stats.trades, trades.length);
  assert.ok(trades.every((t) => t.r >= -1.6), 'une perte dépasse largement 1 R');
  // bougie qui touche SL et TP : le SL l'emporte
  const flat = Array.from({ length: 300 }, (_, i) => ({ time: i * 60, open: 100, high: 100.1, low: 99.9, close: 100 }));
  assert.equal(backtest(flat).trades.length, 0);
});

test('taille de position et règles de risque', () => {
  const r = positionSize({ balance: 10000, entry: 2000, sl: 1990, minSize: 0.01 }, { ...DEFAULT_RISK, riskPct: 1, maxNotional: 1e9 });
  assert.equal(r.size, 10); // 100 $ de risque / 10 points
  const capped = positionSize({ balance: 10000, entry: 2000, sl: 1990, minSize: 0.01 }, { ...DEFAULT_RISK, riskPct: 1, maxNotional: 5000 });
  assert.equal(capped.size, 2.5);
  const tiny = positionSize({ balance: 100, entry: 2000, sl: 1990, minSize: 1 }, { ...DEFAULT_RISK, riskPct: 0.5 });
  assert.equal(tiny.size, 0);
  const refus = preTradeChecks({ sig: { atr: 1 }, epic: 'GOLD', spread: 0.1, managed: [], journalToday: 0, dayPnlPct: -5 }, DEFAULT_RISK);
  assert.ok(refus.some((x) => x.includes('Perte du jour')));
});

test('lecture des bougies Capital.com et de la réponse IA', () => {
  const c = normalizePrices([{ snapshotTimeUTC: '2026-01-01T00:00:00', openPrice: { bid: 1, ask: 3 }, highPrice: { bid: 4, ask: 6 }, lowPrice: { bid: 0, ask: 2 }, closePrice: { bid: 2, ask: 4 } }]);
  assert.deepEqual([c[0].open, c[0].high, c[0].low, c[0].close, c[0].spread], [2, 5, 1, 3, 2]);
  assert.equal(c[0].time, Date.UTC(2026, 0, 1) / 1000);
  assert.equal(parseReview('Voici : {"verdict":"rejeter","confidence":80,"comment":"Résistance"}').verdict, 'REJETER');
});
