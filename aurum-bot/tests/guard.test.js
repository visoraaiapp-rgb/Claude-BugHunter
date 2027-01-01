import test from 'node:test';
import assert from 'node:assert/strict';
import { Bot, GUARD } from '../lib/bot.js';
import { SimBroker } from '../lib/sim.js';

const cal = { block: () => null, upcoming: () => [], nextHigh: () => null };
function setup() {
  const bot = new Bot({ broker: new SimBroker({ fetchImpl: async () => { throw new Error('hors ligne'); } }), calendar: cal });
  const calls = [];
  bot.broker.open = async (epic, dir, size) => { calls.push(['open', epic, dir, size]); return { dealId: `N${calls.length}`, size, level: 3500, time: Date.now() }; };
  bot.broker.close = async (id) => { calls.push(['close', id]); return { profit: 0 }; };
  bot.account = { equity: 10000, margin: 0 };
  bot.canTrade = () => true;
  const g = bot.sym.GOLD;
  bot.setConfig('GOLD', { mode: 'gtrend' });
  g.enabled = true;
  g.quote = { bid: 3500, ask: 3500.4, status: 'TRADEABLE' };
  return { bot, calls, g };
}

test('réglages par défaut : aucune clôture par signal, même sens uniquement', () => {
  assert.deepEqual(GUARD, { noSignalClose: true, sameDirOnly: true });
  const { g } = setup();
  assert.equal(g.cfg.noSignalClose, true);
  assert.equal(g.cfg.sameDirOnly, true);
});

test('entrée bloquée seulement si un trade du même marché est ouvert dans le sens inverse', async () => {
  const { bot, calls, g } = setup();
  // compte vide sur l'or (une vente bitcoin ne compte pas) : l'achat or est envoyé
  bot.positions = [{ dealId: 'X', epic: 'BTCUSD', dir: -1, level: 90000, bid: 90000, ask: 90030 }];
  g.gt.want = { target: 0.5, day: Date.now() };
  await bot.gtCycle(g, Date.now(), new Set(['X']));
  assert.deepEqual(calls, [['open', 'GOLD', 1, 0.5]]);
  // une vente or ouverte (même à côté d'achats) : l'achat est bloqué
  calls.length = 0;
  bot.positions.push({ dealId: 'Y', epic: 'GOLD', dir: -1, level: 3600, bid: 3500, ask: 3500.4 }, { dealId: 'Z', epic: 'GOLD', dir: 1, level: 3400, bid: 3500, ask: 3500.4 });
  g.gt.want = { target: 1, day: Date.now() };
  await bot.gtCycle(g, Date.now(), new Set([...bot.positions.map((p) => p.dealId), ...g.gt.legs.map((l) => l.dealId)]));
  assert.equal(calls.length, 0);
  assert.ok(bot.feed.some((e) => /ACHAT bloqué : 1 trade\(s\) VENTE/.test(e.text)));
});

test('signal de sortie ou de réduction : le trade reste ouvert', async () => {
  const { bot, calls, g } = setup();
  g.gt.legs = [{ dealId: 'L1', size: 1, level: 3400, time: 1 }];
  bot.positions = [{ dealId: 'L1', epic: 'GOLD', dir: 1, level: 3400, bid: 3500, ask: 3500.4 }];
  g.gt.want = { target: 0, day: Date.now() };
  await bot.gtCycle(g, Date.now(), new Set(['L1']));
  g.gt.want = { target: 0.4, day: Date.now() };
  await bot.gtCycle(g, Date.now(), new Set(['L1']));
  assert.equal(calls.length, 0);
  assert.equal(g.gt.legs.length, 1);
  assert.ok(bot.feed.some((e) => /Signal de sortie ignoré/.test(e.text)));
  // réglage désactivé : la sortie redevient possible
  bot.setConfig('GOLD', { noSignalClose: false });
  g.gt.want = { target: 0, day: Date.now() };
  await bot.gtCycle(g, Date.now(), new Set(['L1']));
  assert.deepEqual(calls, [['close', 'L1']]);
});

test('Tendance : la sortie par signal est ignorée, le stop de protection reste actif', async () => {
  const { bot, calls } = setup();
  const b = bot.sym.BTCUSD;
  bot.setConfig('BTCUSD', { mode: 'trend' });
  b.enabled = true;
  b.quote = { bid: 80000, ask: 80030, status: 'TRADEABLE' };
  b.trend.pos = { dealId: 'T', dir: 1, size: 0.01, level: 90000, stop: 85000, brokerStop: false, time: 1 };
  bot.positions = [{ dealId: 'T', epic: 'BTCUSD', dir: 1, level: 90000, bid: 80000, ask: 80030 }];
  await bot.trendCycle(b, Date.now(), new Set(['T'])); // stop virtuel touché (80 000 < 85 000)
  assert.deepEqual(calls, [['close', 'T']]);
});
