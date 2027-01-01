import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankDay, findBestTrader, needSearch, applyPick, normalizeAuto, autopilotStep, parisDay, describeAuto, INACTIVE_MS } from '../lib/autopilot.js';
import { normalizeCopy, planCopy } from '../lib/server.js';

const A = (c) => '0x' + c.repeat(40);
const now = Date.UTC(2027, 0, 1, 12, 0, 30);
const row = (addr, pnl, { acc = 50000, roi = 0.1, vlm = 1e6, name = '' } = {}) => ({ address: addr, name, accountValue: acc, perf: { day: { pnl, roi, vlm }, week: { pnl: pnl * 2, roi, vlm }, month: { pnl: pnl * 3, roi, vlm } } });
const fill = (coin, time, closedPnl = 0) => ({ coin, time, closedPnl, dir: closedPnl ? 'Close Long' : 'Open Long' });

test('rankDay : gains du jour, compte et volume minimum', () => {
  const r = rankDay([row(A('1'), 100), row(A('2'), 900), row(A('3'), 5000, { acc: 100 }), row(A('4'), -50), row(A('5'), 300, { vlm: 10 })], { minAccount: 10000, minVolume: 50000 });
  assert.deepEqual(r.map((x) => x.address), [A('2'), A('1')]);
});

test('findBestTrader : écarte les inactifs (> 2 h) et les non copiables', async () => {
  const fills = {
    [A('a')]: [fill('BTC', now - INACTIVE_MS - 60e3)], // inactif
    [A('b')]: [fill('DOGEX', now - 60e3)], // actif mais actif non disponible
    [A('c')]: [fill('ETH', now - 30 * 60e3)], // retenu
  };
  const r = await findBestTrader({
    markets: { BTC: 'BTCUSD', ETH: 'ETHUSD' }, now,
    deps: { leaderboard: async () => [row(A('a'), 900), row(A('b'), 800), row(A('c'), 700), row(A('d'), 600)], hlFills: async (addr) => fills[addr] || [] },
  });
  assert.equal(r.best.address, A('c'));
  assert.equal(r.best.rank, 3);
  assert.match(r.checked[0].why, /inactif/);
  assert.match(r.checked[1].why, /Capital\.com/);
});

test('needSearch : nouvelle journée, perte dans la minute, inactivité', () => {
  const base = normalizeAuto({ enabled: true, leader: A('c'), since: now - 3 * 3600e3, day: parisDay(now) });
  assert.equal(needSearch(normalizeAuto({ enabled: true }), { now }), 'aucun trader copié');
  assert.equal(needSearch({ ...base, day: '2026-12-31' }, { now }), 'nouvelle journée');
  const w = { from: now - 90e3, to: now - 30e3 };
  assert.match(needSearch(base, { now, window: w, lossFills: [fill('ETH', now - 60e3, -42)] }), /perte de 42 \$ sur ETH/);
  assert.equal(needSearch(base, { now, window: w, lossFills: [fill('ETH', now - 60e3, 42)] }), ''); // gain : on garde
  assert.equal(needSearch(base, { now, window: w, lossFills: [fill('ETH', now - 200e3, -42)] }), ''); // déjà traitée
  assert.equal(needSearch(base, { now, lastTrade: now - INACTIVE_MS - 1 }), 'inactif depuis plus de 2 h');
  assert.equal(needSearch(base, { now, lastTrade: now - 60e3 }), '');
});

test('applyPick : historique, même trader conservé sans nouvelle entrée', () => {
  const a0 = normalizeAuto({ enabled: true });
  const b = { address: A('c'), name: 'Alpha', pnlDay: 1000, roiDay: 0.2, accountValue: 5e4 };
  const a1 = applyPick(a0, b, { now, reason: 'nouvelle journée' });
  assert.equal(a1.leader, A('c'));
  assert.equal(a1.history.length, 1);
  const a2 = applyPick(a1, { ...b, pnlDay: 1200 }, { now: now + 1e6, reason: 'perte' });
  assert.equal(a2.history.length, 1);
  assert.equal(a2.since, now); // même trader : même début
  const a3 = applyPick(a2, { ...b, address: A('d'), name: 'Beta' }, { now: now + 2e6, reason: 'perte' });
  assert.equal(a3.history.length, 2);
  assert.equal(a3.history[0].until, now + 2e6);
  assert.equal(a3.prevLeader, A('c'));
});

test('normalizeCopy : le pilote impose un seul leader et toutes ses positions', () => {
  const c = normalizeCopy({ leaders: [A('1'), A('2')], minAgree: 2, auto: { enabled: true, leader: A('9') } });
  assert.deepEqual(c.leaders, [A('9')]);
  assert.equal(c.minAgree, 1);
  assert.equal(c.joinExisting, true);
  const c2 = normalizeCopy({ leaders: [A('1')], auto: { enabled: true } });
  assert.deepEqual(c2.leaders, []);
});

test('planCopy : après un changement de trader, les positions de l\'ancien sont fermées', () => {
  const copy = normalizeCopy({ markets: { BTC: 'BTCUSD', ETH: 'ETHUSD' }, maxPositions: 3, auto: { enabled: true, leader: A('d'), prevLeader: A('c'), since: now - 60e3 } });
  const acts = planCopy({ copy, leaderPositions: [{ coin: 'ETH', size: 1, value: 5000, leader: A('d'), account: 1e5 }], leaderFills: [], mine: [{ epic: 'BTCUSD', dir: 1, dealId: 'X', size: 1 }], now });
  assert.ok(acts.some((a) => a.type === 'close' && a.epic === 'BTCUSD' && /changement/.test(a.reason)));
  assert.ok(acts.some((a) => a.type === 'open' && a.epic === 'ETHUSD')); // position existante du nouveau trader rejointe
});

test('autopilotStep : perte → recherche, nouveau trader enregistré dans la tâche', async () => {
  const cfg = { copy: normalizeCopy({ enabled: true, markets: { ETH: 'ETHUSD' }, auto: { enabled: true, leader: A('c'), since: now - 3600e3, day: parisDay(now) } }) };
  const saved = [];
  const r = await autopilotStep(cfg, {
    now, normalize: normalizeCopy, persist: async (auto) => { saved.push(auto); return { ok: true }; },
    deps: {
      hlFills: async (addr, since) => (addr === A('c') && since < now ? [fill('ETH', now - 45e3, -10)] : [fill('ETH', now - 60e3)]),
      leaderboard: async () => [row(A('e'), 2000, { name: 'Gamma' }), row(A('c'), 100)],
    },
  });
  assert.match(r.reason, /perte/);
  assert.equal(r.leader, A('e'));
  assert.deepEqual(cfg.copy.leaders, [A('e')]);
  assert.equal(saved.length, 1);
  assert.match(describeAuto(r), /nouveau trader copié Gamma/);
});

test('autopilotStep : rien à faire → aucune recherche', async () => {
  const cfg = { copy: normalizeCopy({ enabled: true, markets: { ETH: 'ETHUSD' }, auto: { enabled: true, leader: A('c'), since: now - 3600e3, day: parisDay(now) } }) };
  let lb = 0;
  const r = await autopilotStep(cfg, { now, deps: { hlFills: async () => [fill('ETH', now - 45e3, 25)], leaderboard: async () => { lb++; return []; } } });
  assert.equal(r.searched, false);
  assert.equal(lb, 0);
});

test('podium : gain moyen par jour et moyenne des durées', async () => {
  const { podium, avgDaily } = await import('../api/hl-leaderboard.js');
  const rows = [row(A('1'), 700), row(A('2'), 100), row(A('3'), 3000, { acc: 10 }), row(A('4'), 400)];
  assert.equal(avgDaily(rows[0], 'week'), 200); // 1 400 $ sur 7 jours
  const p = podium(rows, { period: 'avg', minAccount: 1000 });
  assert.deepEqual(p.map((x) => x.address), [A('1'), A('4'), A('2')]);
  assert.equal(p[0].rank, 1);
});
