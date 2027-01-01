import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ICT, scanA, scanB, atrH1, splitLegs, newIct, ictStep } from '../lib/ict.js';
import { Bot } from '../lib/bot.js';
import { SimBroker } from '../lib/sim.js';

// Vraies bougies de l'or (PAXG) du 29 au 30 décembre 2026 : la journée de la vidéo D.A.B.
const fx = JSON.parse(readFileSync(new URL('./fixtures/gold-2026-12-30.json', import.meta.url)));
const D0 = Date.parse('2026-12-30T00:00:00Z');
const M5 = 300e3;
const H = 3600e3;
const upTo = (t) => ({ m5: fx.m5.filter((b) => b.t + M5 <= t), h1: fx.h1.filter((b) => b.t + H <= t) });
const day = (t) => upTo(t).m5.filter((b) => b.t >= D0);
const rules = { minSize: 0.01, step: 0.01 };

test('setup A du 30/12 : vente à la clôture M5 de 06:35 UTC (7h35 Paris), comme la vidéo', () => {
  const t = Date.parse('2026-12-30T06:35:00Z');
  const radar = {};
  const sg = scanA(day(t), upTo(t).h1, ICT, radar);
  assert.equal(sg.strat, 'A');
  assert.equal(sg.dir, -1);
  assert.equal(sg.t + M5, t);
  assert.ok(sg.stop > sg.close && sg.target < sg.close);
  assert.ok(sg.rr >= ICT.minRR);
  assert.match(radar.a, /Asian High .* sous FVG H1/);
  // une bougie plus tôt : pas encore de signal
  assert.equal(scanA(day(t - M5), upTo(t - M5).h1, ICT), null);
});

test('setup B du 30/12 : vente à la clôture M5 de 15:20 UTC (16h20 Paris), comme la vidéo', () => {
  const t = Date.parse('2026-12-30T15:20:00Z');
  const cfg = { ...ICT, _atrB: atrH1(upTo(t).h1, D0 + 11 * H) };
  const sg = scanB(day(t), cfg);
  assert.equal(sg.strat, 'B');
  assert.equal(sg.dir, -1);
  assert.equal(sg.t + M5, t);
  assert.ok(Math.abs(sg.target - 3508.5) < 0.5, 'objectif = bas de la jambe');
  assert.equal(scanB(day(t - M5), { ...cfg }), null);
});

test('morceaux : 3 TP si la taille le permet, sinon 2 ou 1', () => {
  assert.deepEqual(splitLegs(0.9, rules).map((l) => l.size), [0.3, 0.3, 0.3]);
  assert.deepEqual(splitLegs(1, rules).map((l) => l.size), [0.33, 0.33, 0.34]);
  assert.deepEqual(splitLegs(0.02, rules).map((l) => [l.size, l.frac]), [[0.01, 1 / 3], [0.01, 1]]);
  assert.deepEqual(splitLegs(0.01, rules).map((l) => l.frac), [1]);
});

test('cycle complet : ouverture en 3 morceaux, TP1 → stop à l\'entrée, fin de trade', () => {
  const st = newIct();
  const cfg = { ...ICT, stratB: false };
  let opened = null;
  // rejoue la matinée minute par minute
  for (let t = D0 + 6 * H; t <= D0 + 7 * H && !opened; t += 60e3) {
    const c = upTo(t);
    const last = c.m5[c.m5.length - 1];
    const r = ictStep(st, cfg, { now: t, ...c, bid: last.c - 0.2, ask: last.c + 0.2, alive: new Set(), enabled: true, equity: 10000, rules, maxSpread: 1.2 });
    opened = r.actions.find((a) => a.type === 'open');
    if (opened) assert.equal(t, Date.parse('2026-12-30T06:35:00Z'));
  }
  assert.ok(opened, 'le setup A doit se déclencher');
  assert.equal(opened.legs.length, 3);
  assert.ok(opened.legs[0].tp > opened.legs[1].tp && opened.legs[1].tp > opened.legs[2].tp, 'vente : TP de plus en plus bas');
  const entry = opened.entry;
  const risk = (entry - opened.stop) * opened.legs.reduce((a, l) => a + l.size, 0);
  assert.ok(Math.abs(risk + 100) < 5, 'risque ≈ 1 % de 10 000');
  assert.equal(st.done.A, '2026-12-30');

  st.pos = { strat: 'A', dir: -1, entry, stop: opened.stop, target: opened.target, legs: opened.legs.map((l, i) => ({ ...l, dealId: `d${i}`, closed: null })), brokerStop: true, be: false, time: D0 + 6.6 * H };
  const now = D0 + 8 * H;
  const tp1 = opened.legs[0].tp;
  let r = ictStep(st, cfg, { now, m5: [], h1: [], bid: tp1 - 0.5, ask: tp1 - 0.1, alive: new Set(['d1', 'd2']), enabled: true, equity: 10000, rules });
  assert.equal(st.pos.legs[0].closed, 'tp');
  assert.deepEqual(r.actions, [{ type: 'move', stop: entry }]);
  assert.equal(st.pos.stop, entry);
  // les deux autres morceaux sortent à l'entrée (stop remonté)
  r = ictStep(st, cfg, { now: now + 60e3, m5: [], h1: [], bid: entry + 0.1, ask: entry + 0.5, alive: new Set(), enabled: true, equity: 10000, rules });
  assert.ok(r.gone);
  assert.deepEqual(r.gone.legs.map((l) => l.closed), ['tp', 'stop', 'stop']);
  assert.equal(st.pos, null);
});

test('clôture de fin de journée à 20:00 UTC et signal manqué', () => {
  const st = newIct();
  st.pos = { strat: 'B', dir: 1, entry: 100, stop: 99, target: 103, legs: [{ n: 1, dealId: 'x', size: 1, tp: 103, closed: null }], brokerStop: true, be: false, time: D0 + 15 * H };
  const r = ictStep(st, ICT, { now: D0 + 20 * H + 60e3, m5: [], h1: [], bid: 101, ask: 101.3, alive: new Set(['x']), enabled: true, equity: 1000, rules });
  assert.deepEqual(r.actions, [{ type: 'close', reason: 'time' }]);

  // robot hors ligne pendant le signal A : il n'est pas joué en retard
  const st2 = newIct();
  const t = Date.parse('2026-12-30T07:00:00Z');
  const c = upTo(t);
  const r2 = ictStep(st2, { ...ICT, stratB: false }, { now: t, ...c, bid: 3547, ask: 3547.4, alive: new Set(), enabled: true, equity: 10000, rules });
  assert.equal(r2.actions.length, 0);
  assert.ok(r2.events.some((e) => /manqué/.test(e.text)));
});

test('réglages : mode Smart Money réservé à l\'or, valeurs bornées', () => {
  const bot = new Bot({ broker: new SimBroker({ fetchImpl: async () => { throw new Error('hors ligne'); } }), calendar: { block: () => null, upcoming: () => [], nextHigh: () => null } });
  assert.throws(() => bot.setConfig('BTCUSD', { mode: 'ict' }), /réservé à l'or/);
  bot.setConfig('GOLD', { mode: 'ict', minRR: 9, stratB: false });
  const c = bot.sym.GOLD.cfg;
  assert.equal(c.mode, 'ict');
  assert.equal(c.minRR, 5);
  assert.equal(c.stratB, false);
  assert.equal(c.riskPct, 1);
  bot.setConfig('GOLD', { mode: 'auto' });
  bot.setConfig('GOLD', { mode: 'ict' });
  assert.equal(bot.sym.GOLD.cfg.minRR, 5, 'réglages Smart Money personnalisés conservés');
  assert.equal(bot.sym.GOLD.cfg.tokyoStart, 1, 'Tokyo 02h-07h Paris par défaut');
  assert.equal(bot.sym.GOLD.cfg.tokyoEnd, 6);
  assert.throws(() => bot.setConfig('GOLD', { tokyoStart: 5, tokyoEnd: 4 }), /Tokyo/);
});
