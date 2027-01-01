import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankDay, rankPro, chooseTeam, findBestTrader, needSearch, applyPick, normalizeAuto, autopilotStep, parisDay, parisWeek, describeAuto, INACTIVE_MS, _resetCache } from '../lib/autopilot.js';
import { normalizeCopy, planCopy, runCopy, breakevenLevel, pipSize } from '../lib/server.js';
import { tradeAmount } from '../js/copysim.js';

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
    markets: { BTC: 'BTCUSD', ETH: 'ETHUSD' }, now, auto: { strategy: 'day' },
    deps: { leaderboard: async () => [row(A('a'), 900), row(A('b'), 800), row(A('c'), 700), row(A('d'), 600)], hlFills: async (addr) => fills[addr] || [] },
  });
  assert.equal(r.best.address, A('c'));
  assert.equal(r.best.rank, 3);
  assert.match(r.checked[0].why, /inactif/);
  assert.match(r.checked[1].why, /Capital\.com/);
});

test('needSearch : nouvelle journée, perte dans la minute, inactivité', () => {
  const base = normalizeAuto({ enabled: true, strategy: 'day', leader: A('c'), since: now - 3 * 3600e3, day: parisDay(now) });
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
  assert.equal(c.joinExisting, false); // nouveaux signaux seulement
  const c2 = normalizeCopy({ leaders: [A('1')], auto: { enabled: true } });
  assert.deepEqual(c2.leaders, []);
});

test('planCopy : après un changement de trader, seules les positions ouvertes par le pilote sont fermées', () => {
  const copy = normalizeCopy({ markets: { BTC: 'BTCUSD', ETH: 'ETHUSD' }, maxPositions: 3, owned: ['X'], auto: { enabled: true, leader: A('d'), prevLeader: A('c'), since: now - 60e3 } });
  const pos = [{ coin: 'ETH', size: 1, value: 5000, leader: A('d'), account: 1e5 }];
  const mine = [{ epic: 'BTCUSD', dir: 1, dealId: 'X', size: 1 }, { epic: 'BTCUSD', dir: 1, dealId: 'MANUEL', size: 2 }];
  const acts = planCopy({ copy, leaderPositions: pos, leaderFills: [], mine, now });
  assert.deepEqual(acts.filter((a) => a.type === 'close').map((a) => a.dealId), ['X']); // la position ouverte à la main reste
  assert.ok(acts.some((a) => a.type === 'skip' && /1 position\(s\) non ouverte\(s\) par le pilote/.test(a.reason)));
  assert.ok(!acts.some((a) => a.type === 'open')); // position déjà ouverte du nouveau trader : pas rejointe
  const acts2 = planCopy({ copy, leaderPositions: pos, leaderFills: [{ ...fill('ETH', now - 30e3), leader: A('d') }], mine: [], now });
  assert.ok(acts2.some((a) => a.type === 'open' && a.epic === 'ETHUSD')); // nouveau signal copié
  // aucune position connue du pilote (liste vide) : rien n'est fermé
  const acts3 = planCopy({ copy: { ...copy, owned: [] }, leaderPositions: pos, leaderFills: [], mine, now });
  assert.ok(!acts3.some((a) => a.type === 'close'));
});

test('positions du pilote : ajout des ouvertures, retrait des positions fermées, écriture en un appel', async () => {
  const { nextOwned, jobWriter } = await import('../api/cron.js');
  assert.deepEqual(nextOwned(['A', 'B'], ['C'], ['B', 'C', 'Z']), ['B', 'C']);
  assert.deepEqual(nextOwned(['A'], [], null), ['A']); // positions illisibles : on ne retire rien
  const calls = [];
  class Fake {
    async findAll() { calls.push('GET /jobs'); return { job: { jobId: 7 } }; }
    async upsert(job, id) { calls.push(`PATCH ${id}`); this.last = job; Fake.body = JSON.parse(job.extendedData.body); }
  }
  const w = jobWriter({ headers: { 'x-cronjob-key': 'K', host: 'w.app' } }, { config: { copy: { markets: { BTC: 'BTCUSD' } } } }, { Client: Fake });
  await w.owned(['D1']);
  await w.auto({ team: [{ address: A('e') }] });
  assert.deepEqual(calls, ['GET /jobs', 'PATCH 7', 'PATCH 7']); // identifiant gardé : un appel par écriture
  assert.deepEqual(Fake.body.config.copy.owned, ['D1']); // l'état du pilote garde la liste
  assert.deepEqual(Fake.body.config.copy.leaders, [A('e')]);
});

test('autopilotStep (day) : perte → recherche, nouveau trader enregistré dans la tâche', async () => {
  _resetCache();
  const cfg = { copy: normalizeCopy({ enabled: true, markets: { ETH: 'ETHUSD' }, auto: { enabled: true, strategy: 'day', leader: A('c'), since: now - 3600e3, day: parisDay(now) } }) };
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
  const cfg = { copy: normalizeCopy({ enabled: true, markets: { ETH: 'ETHUSD' }, auto: { enabled: true, strategy: 'day', leader: A('c'), since: now - 3600e3, day: parisDay(now) } }) };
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

// ---------------------------------------------------------------- stratégie « pro »
const prow = (addr, { acc = 5e5, w = 0.05, m = 0.4, a = 1, vlm = 5e6, name = '' } = {}) => ({
  address: addr, name, accountValue: acc,
  perf: { day: { pnl: 1000, roi: 0.01, vlm }, week: { pnl: 5000, roi: w, vlm }, month: { pnl: 20000, roi: m, vlm }, allTime: { pnl: 50000, roi: a, vlm } },
});

test('rankPro : régularité 30 j, filtres anti-levier, compte et volume', () => {
  const r = rankPro([
    prow(A('1'), { m: 0.3 }), prow(A('2'), { m: 0.8 }),
    prow(A('3'), { m: 3 }), // +300 % en 30 j : levier excessif
    prow(A('4'), { w: -0.02 }), // semaine perdante
    prow(A('5'), { acc: 5e4 }), // compte trop petit
    prow(A('6'), { vlm: 1e5 }), // volume trop faible
    prow(A('7'), { m: 0.05 }), // moins de 10 % sur 30 j
  ], { minAccount: 1e5, minVolume: 1e6, maxRoiMonth: 1.5 });
  assert.deepEqual(r.map((x) => x.address), [A('2'), A('1')]);
  assert.ok(Math.abs(r[0].score - (0.6 * 0.8 + 0.25 * 0.05 + 0.15 * 1)) < 1e-9);
});

test('pro : 3 traders → vote 2 sur 3, et normalizeAuto par défaut', () => {
  const a = normalizeAuto({ enabled: true });
  assert.equal(a.strategy, 'pro');
  assert.equal(a.inactiveH, 24);
  assert.equal(a.minAccount, 100000);
  const team = [A('1'), A('2'), A('3')].map((address) => ({ address }));
  const c = normalizeCopy({ auto: { enabled: true, count: 3, team } });
  assert.deepEqual(c.leaders, [A('1'), A('2'), A('3')]);
  assert.equal(c.minAgree, 2);
});

test('chooseTeam : la sélection hebdomadaire garde le trader en place sans 20 % de mieux', () => {
  const auto = normalizeAuto({ enabled: true, team: [{ address: A('1') }] });
  const valid = [{ address: A('2'), score: 1.1 }, { address: A('1'), score: 1.0 }];
  assert.equal(chooseTeam(auto, { valid }, 'sélection hebdomadaire').picks[0].address, A('1'));
  const valid2 = [{ address: A('2'), score: 1.3 }, { address: A('1'), score: 1.0 }];
  assert.equal(chooseTeam(auto, { valid: valid2 }, 'sélection hebdomadaire').picks[0].address, A('2'));
  // dégradation ou inactivité : le meilleur est pris directement
  assert.equal(chooseTeam(auto, { valid }, 'ROI 7 jours négatif').picks[0].address, A('2'));
});

test('autopilotStep (pro) : ROI 7 jours négatif → remplacement, même sans perte', async () => {
  _resetCache();
  const t = Date.UTC(2027, 0, 1, 12, 7, 30); // contrôle horaire (minute 7)
  const cfg = { copy: normalizeCopy({ enabled: true, markets: { ETH: 'ETHUSD' }, auto: { enabled: true, team: [{ address: A('c'), name: 'Old', since: t - 3600e3 }], since: t - 3600e3, week: parisWeek(t) } }) };
  const r = await autopilotStep(cfg, {
    now: t, normalize: normalizeCopy,
    deps: {
      hlFills: async () => [fill('ETH', t - 3600e3)],
      leaderboard: async () => [prow(A('c'), { w: -0.05, name: 'Old' }), prow(A('e'), { name: 'Steady' })],
    },
  });
  assert.match(r.reason, /ROI 7 jours négatif/);
  assert.equal(r.leader, A('e'));
  assert.deepEqual(cfg.copy.leaders, [A('e')]);
  assert.match(describeAuto(r), /nouveau trader copié Steady/);
});

test('findBestTrader (pro) : écarte les scalpeurs', async () => {
  const many = Array.from({ length: 450 }, (_, i) => fill('ETH', now - i * 1000));
  const r = await findBestTrader({
    markets: { ETH: 'ETHUSD' }, now, auto: { strategy: 'pro' },
    deps: { leaderboard: async () => [prow(A('1'), { m: 0.9 }), prow(A('2'), { m: 0.5 })], hlFills: async (a) => (a === A('1') ? many : [fill('ETH', now - 3600e3)]) },
  });
  assert.equal(r.best.address, A('2'));
  assert.match(r.checked[0].why, /scalping/);
});

// ---------------------------------------------------------------- taille et breakeven
test('tradeAmount proportionnelle : même part du capital que le leader', () => {
  assert.equal(tradeAmount({ sizing: 'proportional', amountUsd: 100 }, { leaderValue: -50000, leaderAccount: 1e6, myEquity: 2000 }), 100);
  assert.equal(tradeAmount({ sizing: 'proportional', amountUsd: 100 }, { leaderValue: 250000, leaderAccount: 1e6, myEquity: 2000 }), 500);
  assert.equal(tradeAmount({ sizing: 'proportional', amountUsd: 80 }, { leaderValue: 1, leaderAccount: 0, myEquity: 2000 }), 80); // repli
});

test('breakeven : 30 pips de gain → stop au prix d\'entrée, jamais relâché', () => {
  assert.equal(pipSize(1.0842), 0.0001);
  assert.equal(pipSize(151.2), 0.01);
  assert.equal(pipSize(97000), 1);
  const long = { dir: 1, level: 1.1, bid: 1.1031, offer: 1.1032, stopLevel: 1.09 };
  assert.equal(breakevenLevel(long, 30), 1.1);
  assert.equal(breakevenLevel({ ...long, bid: 1.1020 }, 30), null); // 20 pips seulement
  assert.equal(breakevenLevel({ ...long, stopLevel: 1.1 }, 30), null); // déjà fait
  const short = { dir: -1, level: 3000, bid: 2968, offer: 2969, stopLevel: null };
  assert.equal(breakevenLevel(short, 30), 3000);
  assert.equal(breakevenLevel({ ...short, offer: 2975 }, 30), null);
  assert.equal(breakevenLevel(long, 0), null);
});

test('runCopy : taille proportionnelle au capital, plus de breakeven à 30 pips', async () => {
  const calls = [];
  const capital = {
    positions: async () => [{ dealId: 'D1', epic: 'BTCUSD', dir: 1, size: 0.01, level: 90000, bid: 90040, offer: 90041, stopLevel: 88000, profitLevel: null, trailing: false }],
    accounts: async () => [{ preferred: true, balance: 10000, pnl: 0 }],
    market: async () => ({ status: 'TRADEABLE', bid: 3000, offer: 3001, minSize: 0.01, maxSize: 1000, decimals: 2 }),
    open: async (o) => { calls.push(['open', o]); return { dealId: 'N1', level: 3001, size: o.size }; },
    updateStops: async (id, u) => { calls.push(['stops', id, u]); return true; },
    close: async () => true,
  };
  const cfg = { copy: { enabled: true, dryRun: false, leaders: [A('1')], markets: { BTC: 'BTCUSD', ETH: 'ETHUSD' }, maxPositions: 3, joinExisting: true, stopsMode: 'none', sizing: 'proportional', capUsd: 100000 } };
  const r = await runCopy(cfg, {
    env: { CAPITAL_API_KEY: 'k', CAPITAL_IDENTIFIER: 'i', CAPITAL_PASSWORD: 'p', CAPITAL_ENV: 'demo' },
    now,
    deps: {
      capital,
      hlState: async () => ({ accountValue: 1e6, positions: [{ coin: 'BTC', size: 1, value: 90000 }, { coin: 'ETH', size: 20, value: 60000 }] }),
      hlFills: async () => [fill('ETH', now - 20e3)],
    },
  });
  assert.equal(r.status, 'ok');
  const open = calls.find((c) => c[0] === 'open');
  assert.ok(open, 'ouverture ETH');
  // 60 000 $ sur un compte de 1 M$ = 6 % ; 6 % de 10 000 = 600 $ → 0,19 ETH à 3 001
  assert.equal(open[1].size, 0.19); // arrondi vers le bas au pas de 0,01
  // +40 pips : ni breakeven (retiré) ni stop suiveur (dès +60 pips) → stop du leader inchangé
  assert.equal(calls.find((c) => c[0] === 'stops'), undefined);
  assert.ok(!r.actions.some((a) => a.breakeven));
});
