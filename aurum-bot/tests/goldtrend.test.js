import test from 'node:test';
import assert from 'node:assert/strict';
import { GTREND, gtLevels, gtTarget, newGtrend, gtStep, held } from '../lib/goldtrend.js';
import { Bot } from '../lib/bot.js';
import { SimBroker } from '../lib/sim.js';

const DAY = 86400e3;
const today = Math.floor(Date.now() / DAY) * DAY;
const rules = { minSize: 0.01, step: 0.01 };
// 300 jours de bourse : tendance réglable, petite oscillation (volatilité ≈ 16 %/an)
function days(drift, n = 300) {
  let p = 3000;
  return Array.from({ length: n }, (_, i) => {
    p *= 1 + drift + (i % 2 ? 0.01 : -0.01);
    return { t: today - (n - i) * DAY, o: p, h: p * 1.005, l: p * 0.995, c: p };
  });
}
const ctx = (over) => ({ now: Date.now(), bid: 3500, ask: 3500.4, alive: null, enabled: true, equity: 10000, rules, maxSpread: 2, ...over });

test('signal : EMA 50 > EMA 200 en hausse, à plat en baisse ; volatilité annualisée', () => {
  const up = gtLevels(days(0.002), GTREND);
  assert.equal(up.on, true);
  assert.ok(up.vol > 0.1 && up.vol < 0.25, `vol ${up.vol}`);
  assert.equal(gtLevels(days(-0.002), GTREND).on, false);
  assert.equal(gtLevels(days(0.002, 200), GTREND), null, 'historique insuffisant');
});

test('taille : volatilité cible, plafond de levier, rien si à plat', () => {
  const lv = { on: true, c: 4000, vol: 0.15 };
  assert.equal(gtTarget(lv, 10000, GTREND, rules), 2.5); // 10 000 × 15 % / 15 % / 4 000
  assert.equal(gtTarget({ ...lv, vol: 0.01 }, 10000, GTREND, rules), 7.5, 'plafond 3× les capitaux');
  assert.equal(gtTarget({ ...lv, on: false }, 10000, GTREND, rules), 0);
});

test('cycle : entrée, pas d\'ajustement sous 20 %, réduction, sortie', () => {
  const st = newGtrend();
  let r = gtStep(st, GTREND, ctx({ days: days(0.002) }));
  assert.equal(r.actions[0].type, 'add');
  const size = r.actions[0].size;
  st.legs.push({ dealId: 'a', size, level: 3500, time: Date.now() });
  st.want = null;
  // même jour : rien de nouveau
  assert.equal(gtStep(st, GTREND, ctx({ days: days(0.002) })).actions.length, 0);
  // jour suivant, taille visée proche : pas d'ordre
  st.want = { target: +(size * 1.1).toFixed(2), day: today };
  assert.equal(gtStep(st, GTREND, ctx({ days: days(0.002) })).actions.length, 0);
  // volatilité doublée : réduction par reconstruction
  st.want = { target: +(size / 2).toFixed(2), day: today };
  r = gtStep(st, GTREND, ctx({ days: days(0.002) }));
  assert.deepEqual(r.actions, [{ type: 'rebuild', size: +(size / 2).toFixed(2) }]);
  // tendance cassée : sortie, même robot arrêté
  st.lastDay = 0;
  r = gtStep(st, GTREND, ctx({ days: days(-0.002), enabled: false }));
  assert.deepEqual(r.actions, [{ type: 'closeAll', reason: 'exit' }]);
  assert.equal(held(st), size);
});

test('robot arrêté : aucune entrée ; position fermée hors du robot détectée', () => {
  const st = newGtrend();
  assert.equal(gtStep(st, GTREND, ctx({ days: days(0.002), enabled: false })).actions.length, 0);
  st.legs.push({ dealId: 'x', size: 1, level: 3500, time: Date.now() - 60e3 });
  const r = gtStep(st, GTREND, ctx({ days: days(0.002), alive: new Set() }));
  assert.equal(r.gone.length, 1);
  assert.equal(st.legs.length, 0);
});

test('réglages : Tendance lente réservée à l\'or', () => {
  const bot = new Bot({ broker: new SimBroker({ fetchImpl: async () => { throw new Error('hors ligne'); } }), calendar: { block: () => null, upcoming: () => [], nextHigh: () => null } });
  assert.throws(() => bot.setConfig('BTCUSD', { mode: 'gtrend' }), /réservée à l'or/);
  bot.setConfig('GOLD', { mode: 'gtrend', volTarget: 10 });
  assert.equal(bot.sym.GOLD.cfg.mode, 'gtrend');
  assert.equal(bot.sym.GOLD.cfg.volTarget, 10);
  assert.equal(bot.sym.GOLD.cfg.slow, 200);
  assert.throws(() => bot.setConfig('GOLD', { fast: 100, slow: 80 }), /plus longue/);
});
