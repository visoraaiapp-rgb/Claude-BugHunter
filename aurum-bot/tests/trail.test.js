import test from 'node:test';
import assert from 'node:assert/strict';
import { trailLevel, TRAIL, PIP } from '../lib/trail.js';
import { Bot } from '../lib/bot.js';
import { SimBroker } from '../lib/sim.js';

const cal = { block: () => null, upcoming: () => [], nextHigh: () => null };
const newBot = () => new Bot({ broker: new SimBroker({ fetchImpl: async () => { throw new Error('hors ligne'); } }), calendar: cal });

test('stop suiveur : rien avant 60 pips, puis la moitié du gain max., jamais en arrière', () => {
  const g = { dir: 1, entry: 3500, pip: 0.1, startPips: 60, keepPct: 50, decimals: 2 };
  assert.equal(trailLevel({ ...g, price: 3505.9 }), null); // +59 pips (or : 1 pip = 0,10 $)
  assert.equal(trailLevel({ ...g, price: 3506 }), 3503); // +60 → +30 gardés
  assert.equal(trailLevel({ ...g, price: 3510, stop: 3503 }), 3505); // +100 → +50
  assert.equal(trailLevel({ ...g, price: 3507, stop: 3505 }), null); // recul : stop inchangé
  assert.equal(trailLevel({ ...g, price: 3506.37 }), 3503.18); // arrondi prudent
  const b = { dir: -1, entry: 90000, pip: 1, startPips: 60, keepPct: 50, decimals: 2 };
  assert.equal(trailLevel({ ...b, price: 89940, stop: 91000 }), 89970); // vente BTC +60 $ → +30
  assert.equal(trailLevel({ ...b, price: 89800, stop: 89970 }), 89900);
  assert.equal(trailLevel({ ...b, price: 89950, stop: 89900 }), null);
  assert.equal(trailLevel({ ...g, price: 3600, startPips: 0 }), null);
  assert.deepEqual(TRAIL, { trailOn: true, trailPips: 60, trailKeep: 50 });
  assert.deepEqual(PIP, { GOLD: 0.1, BTCUSD: 1 });
});

test('robot : stops remontés sur Tendance et Tendance lente, TP conservé, paniers ignorés', async () => {
  const bot = newBot();
  const calls = [];
  bot.broker.updatePosition = async (id, stop, tp) => { calls.push([id, stop, tp]); };
  bot.sym.BTCUSD.cfg.mode = 'trend';
  bot.sym.BTCUSD.trend.pos = { dealId: 'B', dir: 1, size: 0.01, level: 90000, stop: 88000, brokerStop: true, time: 1 };
  bot.sym.GOLD.cfg.mode = 'gtrend';
  bot.sym.GOLD.gt.legs = [{ dealId: 'G', size: 0.3, level: 3500, time: 1 }];
  bot.positions = [
    { dealId: 'B', epic: 'BTCUSD', dir: 1, level: 90000, bid: 90080, ask: 90100, stop: 88000, tp: null },
    { dealId: 'G', epic: 'GOLD', dir: 1, level: 3500, bid: 3506, ask: 3506.4, stop: null, tp: 3600 },
  ];
  await bot.trailStops();
  assert.deepEqual(calls.sort(), [['B', 90040, undefined], ['G', 3503, 3600]]);
  assert.equal(bot.sym.GOLD.gt.legs[0].trailed, true);
  assert.ok(bot.feed.some((e) => /Stop suiveur activé/.test(e.text)));
  // recul du prix : aucun ordre
  calls.length = 0;
  bot.positions[0].bid = 90050; bot.positions[1].bid = 3504;
  await bot.trailStops();
  assert.equal(calls.length, 0);
  // désactivé : rien
  bot.setConfig('GOLD', { trailOn: false });
  bot.positions[1].bid = 3520;
  await bot.trailStops();
  assert.ok(!calls.some((c) => c[0] === 'G'));
  // réglages bornés
  bot.setConfig('BTCUSD', { trailPips: 80.4, trailKeep: 99 });
  assert.equal(bot.sym.BTCUSD.cfg.trailPips, 80);
  assert.equal(bot.sym.BTCUSD.cfg.trailKeep, 95);
});

test('trailPass : ne lit le courtier que s\'il y a une position suivie', async () => {
  const bot = newBot();
  let reads = 0;
  bot.broker.positions = async () => { reads++; return []; };
  assert.equal(await bot.trailPass(), false);
  assert.equal(reads, 0);
  bot.sym.GOLD.cfg.mode = 'gtrend';
  bot.sym.GOLD.gt.legs = [{ dealId: 'G', size: 0.3, level: 3500, time: 1 }];
  assert.equal(await bot.trailPass(), true);
  assert.equal(reads, 1);
});
