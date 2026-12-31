import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultConfig, newBasket, step, onFilled, onClosed, roundLot, layerLot, zoneWidth, tpTarget, radar } from '../lib/strategy.js';
import { adx, atr } from '../lib/indicators.js';

const rules = { minSize: 0.01, step: 0.01 };
const ind = (o = {}) => ({ adx: 25, pdi: 30, ndi: 10, atr: 2, ema50: 100, close: 101, ...o });

test('arrondi des lots et suite géométrique', () => {
  assert.equal(roundLot(0.037, rules), 0.03);
  assert.equal(roundLot(0.001, rules), 0.01);
  const cfg = { ...defaultConfig('GOLD'), baseLot: 0.01, lotMult: 2, maxLot: 0.1 };
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => layerLot(cfg, i, rules)), [0.01, 0.02, 0.04, 0.08, 0.1]);
});

test('zone bornée et objectif FIXED / SCALED', () => {
  const cfg = defaultConfig('GOLD');
  assert.equal(zoneWidth(cfg, 0.1), cfg.minZone);
  assert.equal(zoneWidth(cfg, 1000), cfg.maxZone);
  assert.equal(tpTarget({ tpMode: 'FIXED', tpUsd: 2 }, 3), 2);
  assert.equal(tpTarget({ tpMode: 'SCALED', tpUsd: 2 }, 3), 6);
});

test('radar : ADX, écart DI et filtre EMA', () => {
  const cfg = { ...defaultConfig('GOLD'), emaFilter: true };
  assert.equal(radar(ind(), cfg), 1);
  assert.equal(radar(ind({ pdi: 10, ndi: 30, close: 99 }), cfg), -1);
  assert.equal(radar(ind({ adx: 5 }), cfg), 0);
  assert.equal(radar(ind({ close: 99 }), cfg), 0); // achat sous l'EMA refusé
});

test('cycle complet : entrée, couverture, alternance, objectif', () => {
  const cfg = { ...defaultConfig('GOLD'), baseLot: 0.01, zoneAtr: 1, minZone: 1, maxZone: 50, cooldownSec: 0 };
  const b = newBasket('GOLD');
  const base = { rules, decimals: 2, enabled: true, newsBlock: false, alive: null, floating: 0 };

  let r = step(b, cfg, { ...base, now: 1, bid: 100, ask: 100.2, ind: ind(), barTime: 60 });
  assert.deepEqual(r.actions, [{ type: 'open', dir: 1, size: 0.01, layer: 1 }]);
  onFilled(b, cfg, r.actions[0], { dealId: 'a', level: 100.2, size: 0.01, time: 1 }, ind(), rules);
  assert.equal(b.anchors.sell, 98.2); // zone = ATR 2 × 1
  assert.deepEqual({ dir: b.pending.dir, size: b.pending.size, layer: b.pending.layer }, { dir: -1, size: 0.02, layer: 2 });

  // le prix tombe sur la zone → L2 SELL
  r = step(b, cfg, { ...base, now: 2, bid: 98.1, ask: 98.3, ind: ind(), barTime: 60, floating: -0.02 });
  assert.deepEqual(r.actions, [{ type: 'open', dir: -1, size: 0.02, layer: 2 }]);
  onFilled(b, cfg, r.actions[0], { dealId: 'b', level: 98.1, size: 0.02, time: 2 }, ind(), rules);
  assert.deepEqual({ dir: b.pending.dir, level: b.pending.level, size: b.pending.size }, { dir: 1, level: 100.2, size: 0.04 });

  // pas d'action tant que l'objectif n'est pas atteint
  r = step(b, cfg, { ...base, now: 3, bid: 99, ask: 99.2, ind: ind(), barTime: 60, floating: -0.5 });
  assert.equal(r.actions.length, 0);

  // objectif atteint → clôture de tout le panier
  r = step(b, cfg, { ...base, now: 4, bid: 90, ask: 90.2, ind: ind(), barTime: 60, floating: 2.5 });
  assert.deepEqual(r.actions, [{ type: 'closeAll', reason: 'tp' }]);
  onClosed(b, cfg, 5);
  assert.equal(b.layers.length, 0);
  assert.equal(b.phase, 'cooldown');
});

test('perte max. du panier → clôture forcée', () => {
  const cfg = { ...defaultConfig('GOLD'), maxBasketLossUsd: 10 };
  const b = newBasket('GOLD');
  onFilled(b, cfg, { dir: 1, size: 0.01, layer: 1 }, { dealId: 'a', level: 100, size: 0.01, time: 1 }, ind(), rules);
  const r = step(b, cfg, { now: 2, bid: 99, ask: 99.2, ind: ind(), barTime: 60, floating: -10.5, rules, enabled: true });
  assert.deepEqual(r.actions, [{ type: 'closeAll', reason: 'maxloss' }]);
});

test('couches max. : plus de couverture après la dernière couche', () => {
  const cfg = { ...defaultConfig('GOLD'), maxLayers: 2 };
  const b = newBasket('GOLD');
  onFilled(b, cfg, { dir: 1, size: 0.01, layer: 1 }, { dealId: 'a', level: 100, time: 1 }, ind(), rules);
  const p = onFilled(b, cfg, { dir: -1, size: 0.02, layer: 2 }, { dealId: 'b', level: 97, time: 2 }, ind(), rules);
  assert.equal(p, null);
  const r = step(b, cfg, { now: 3, bid: 50, ask: 50.2, ind: ind(), barTime: 60, floating: -1, rules, enabled: true });
  assert.equal(r.actions.length, 0);
});

test('annonce majeure et spread bloquent l\'entrée', () => {
  const cfg = defaultConfig('GOLD');
  let b = newBasket('GOLD');
  let r = step(b, cfg, { now: 1, bid: 100, ask: 100.2, ind: ind(), barTime: 60, floating: 0, rules, enabled: true, newsBlock: true });
  assert.equal(r.actions.length, 0);
  b = newBasket('GOLD');
  r = step(b, cfg, { now: 1, bid: 100, ask: 105, ind: ind(), barTime: 60, floating: 0, rules, enabled: true });
  assert.equal(r.actions.length, 0);
});

test('positions fermées hors du robot : le panier se vide', () => {
  const cfg = defaultConfig('GOLD');
  const b = newBasket('GOLD');
  onFilled(b, cfg, { dir: 1, size: 0.01, layer: 1 }, { dealId: 'a', level: 100, time: 1 }, ind(), rules);
  step(b, cfg, { now: 2, bid: 100, ask: 100.2, ind: ind(), barTime: 60, floating: 0, rules, enabled: true, alive: new Set() });
  assert.equal(b.layers.length, 0);
  assert.equal(b.phase, 'cooldown');
});

test('ADX / ATR : valeurs finies et tendance haussière détectée', () => {
  const cs = Array.from({ length: 80 }, (_, i) => ({ t: i, o: 100 + i, h: 101.5 + i, l: 99.5 + i, c: 101 + i }));
  const a = adx(cs);
  const i = cs.length - 1;
  assert.ok(Number.isFinite(a.adx[i]) && a.adx[i] > 50);
  assert.ok(a.pdi[i] > a.ndi[i]);
  assert.ok(Math.abs(atr(cs)[i] - 2) < 0.01);
});

test('licence : seul le code LIFETIME est accepté, quel que soit le format saisi', async () => {
  const { isLifetimeCode, normalize } = await import('../lib/license.js');
  assert.equal(normalize(' aurum-lt-ab12 '), 'AURUMLTAB12');
  assert.equal(isLifetimeCode('AURUM-LT-AAAA-BBBB-CCCC-DDDD'), false);
  assert.equal(isLifetimeCode(''), false);
});
