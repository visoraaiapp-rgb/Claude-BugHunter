import test from 'node:test';
import assert from 'node:assert/strict';
import { TREND, DAY, levels, trendSize, newTrend, trendStep } from '../lib/turtle.js';
import { Bot } from '../lib/bot.js';
import { SimBroker } from '../lib/sim.js';

const cfg = { ...TREND };
const today = Math.floor(Date.now() / DAY) * DAY;
// 30 jours calmes autour de 100 000 (amplitude 2 000), puis une dernière clôture donnée
function days(lastClose, n = 30) {
  const a = Array.from({ length: n - 1 }, (_, i) => ({ t: today - (n - i) * DAY, o: 100000, h: 101000, l: 99000, c: 100000 }));
  a.push({ t: today - DAY, o: 100000, h: Math.max(101000, lastClose), l: Math.min(99000, lastClose), c: lastClose });
  return a;
}
const rules = { minSize: 0.01, step: 0.01 };
const ctx = (over) => ({ now: Date.now(), bid: 103000, ask: 103040, alive: new Set(), enabled: true, equity: 10000, rules, maxSpread: 150, ...over });

test('niveaux : canal 20 jours, sortie 10 jours et ATR', () => {
  const lv = levels(days(103000), cfg);
  assert.equal(lv.hh, 101000);
  assert.equal(lv.ll, 99000);
  assert.equal(lv.c, 103000);
  assert.ok(lv.atr >= 2000 && lv.atr < 2400);
  assert.equal(levels(days(103000, 15), cfg), null, 'pas assez d\'historique');
});

test('taille : 1 % de risque, minimum du courtier et plafond de risque', () => {
  assert.deepEqual(trendSize(10000, 4000, cfg, rules).size, 0.02); // 100 / 4000 = 0,025 → 0,02
  const small = trendSize(1000, 4000, cfg, rules); // 0,0025 → minimum 0,01 = 4 % de risque
  assert.equal(small.size, 0);
  assert.match(small.reason, /risque 4\.0 %/);
  assert.equal(trendSize(1000, 4000, { ...cfg, maxRiskPct: 5 }, rules).size, 0.01);
});

test('cassure haussière → achat avec stop à 2 ATR, une seule fois par jour', () => {
  const tr = newTrend();
  const r = trendStep(tr, cfg, ctx({ days: days(103000) }));
  assert.equal(r.actions.length, 1);
  const a = r.actions[0];
  assert.equal(a.type, 'open');
  assert.equal(a.dir, 1);
  assert.ok(Math.abs(a.stop - (103040 - 2 * tr.signal.atr)) < 1e-6);
  // le robot a ouvert : plus aucune entrée tant que la position vit
  tr.pos = { dealId: 'D1', dir: 1, size: a.size, level: 103040, stop: a.stop, brokerStop: true, time: Date.now() };
  tr.want = null;
  const r2 = trendStep(tr, cfg, ctx({ days: days(103000), alive: new Set(['D1']) }));
  assert.equal(r2.actions.length, 0);
});

test('pas de cassure → rien ; robot arrêté → signal sans ordre', () => {
  assert.equal(trendStep(newTrend(), cfg, ctx({ days: days(100500) })).actions.length, 0);
  const tr = newTrend();
  const r = trendStep(tr, cfg, ctx({ days: days(103000), enabled: false }));
  assert.equal(r.actions.length, 0);
  assert.equal(tr.signal.dir, 1);
});

test('sortie quand la clôture casse le plus bas 10 jours', () => {
  const tr = newTrend();
  tr.pos = { dealId: 'D1', dir: 1, size: 0.02, level: 100000, stop: 96000, brokerStop: true, time: Date.now() - DAY };
  const r = trendStep(tr, cfg, ctx({ days: days(98500), alive: new Set(['D1']) }));
  assert.deepEqual(r.actions.map((a) => a.type), ['close']);
});

test('position disparue chez le courtier (stop touché) : signalée, pas rouverte', () => {
  const tr = newTrend();
  tr.lastDay = today - DAY;
  tr.pos = { dealId: 'D1', dir: 1, size: 0.02, level: 100000, stop: 96000, brokerStop: true, time: Date.now() - 60e3 };
  const r = trendStep(tr, cfg, ctx({ days: days(103000), alive: new Set() }));
  assert.equal(r.gone.dealId, 'D1');
  assert.equal(tr.pos, null);
  assert.equal(r.actions.length, 0, 'signal du jour déjà traité');
});

test('stop virtuel de secours quand le courtier n\'a pas le stop', () => {
  const tr = newTrend();
  tr.lastDay = today - DAY;
  tr.pos = { dealId: 'D1', dir: 1, size: 0.02, level: 100000, stop: 96000, brokerStop: false, time: Date.now() - 60e3 };
  const r = trendStep(tr, cfg, ctx({ days: days(103000), alive: new Set(['D1']), bid: 95900, ask: 95940 }));
  assert.deepEqual(r.actions, [{ type: 'close', reason: 'stop' }]);
});

// ---------- intégration robot ----------
class TrendBroker extends SimBroker {
  constructor() { super({ fetchImpl: async () => { throw new Error('offline'); } }); this.btc = 103000; this.balance = 10000; this.dailyLast = 103000; }
  async loadKlines(epic) {
    const now = Math.floor(Date.now() / 60e3) * 60e3;
    this.series[epic] = Array.from({ length: 60 }, (_, i) => ({ t: now - (60 - i) * 60e3, o: 100, h: 101, l: 99, c: 100 }));
    this.lastKlines[epic] = Date.now();
  }
  async dailyCandles() { return [...days(this.dailyLast), { t: today, o: this.dailyLast, h: this.dailyLast, l: this.dailyLast, c: this.dailyLast }]; }
  async quotes(epics) {
    const out = {};
    for (const e of epics) {
      if (!this.series[e]) await this.loadKlines(e);
      out[e] = e === 'GOLD' ? { bid: 4300, ask: 4300.4, status: 'TRADEABLE' } : { bid: this.btc, ask: this.btc + 40, status: 'TRADEABLE' };
    }
    this.last = out;
    for (const p of [...this.pos]) {
      const q = out[p.epic];
      if (Number.isFinite(p.stop) && ((p.dir > 0 && q.bid <= p.stop) || (p.dir < 0 && q.ask >= p.stop))) {
        this.balance += p.dir * (p.stop - p.level) * p.size;
        this.pos = this.pos.filter((x) => x !== p);
      }
    }
    return out;
  }
}
const cal = () => ({ refresh: async () => {}, block: () => null, upcoming: () => [], nextHigh: () => null, error: null, toJSON: () => null, restore() {} });

test('robot : mode Tendance réservé au bitcoin', () => {
  const bot = new Bot({ broker: new TrendBroker(), calendar: cal() });
  assert.throws(() => bot.setConfig('GOLD', { mode: 'trend' }), /réservé au bitcoin/);
  bot.setConfig('BTCUSD', { mode: 'trend' });
  assert.equal(bot.sym.BTCUSD.cfg.mode, 'trend');
  assert.equal(bot.sym.BTCUSD.cfg.entryDays, 20);
  assert.equal(bot.sym.BTCUSD.cfg.maxSpread, 150);
  bot.setConfig('BTCUSD', { maxRiskPct: 3 });
  bot.setConfig('BTCUSD', { mode: 'auto' });
  assert.equal(bot.sym.BTCUSD.cfg.maxSpread, 60, 'écart max. du scalping restauré');
  bot.setConfig('BTCUSD', { mode: 'trend' });
  assert.equal(bot.sym.BTCUSD.cfg.maxRiskPct, 3, 'réglage Tendance personnalisé conservé');
});

test('robot : entrée sur cassure avec stop chez le courtier, stop touché, aucune réouverture', async () => {
  const broker = new TrendBroker();
  const bot = new Bot({ broker, calendar: cal() });
  bot.setConfig('BTCUSD', { mode: 'trend', sameDirOnly: false, noSignalClose: false });
  bot.setEnabled('BTCUSD', true);
  await bot.tick();
  assert.equal(bot.status, 'running', bot.lastError);
  const tr = bot.sym.BTCUSD.trend;
  assert.ok(tr.pos, 'position ouverte');
  assert.equal(tr.pos.dir, 1);
  assert.equal(broker.pos.length, 1);
  assert.ok(Number.isFinite(broker.pos[0].stop), 'stop transmis au courtier');
  assert.equal(tr.pos.size, 0.02);
  assert.equal(bot.sym.BTCUSD.basket.layers.length, 0, 'aucun panier de couverture');

  // état sauvegardé / repris, puis le prix touche le stop
  const saved = JSON.parse(JSON.stringify(bot.exportState()));
  const bot2 = new Bot({ broker, calendar: cal() }).importState(saved);
  bot2.sym.BTCUSD.trend.pos.time = Date.now() - 60e3;
  broker.btc = tr.pos.stop - 100;
  await bot2.tick();
  assert.equal(broker.pos.length, 0);
  assert.equal(bot2.sym.BTCUSD.trend.pos, null);
  assert.equal(bot2.history.length, 1);
  assert.equal(bot2.history[0].reason, 'trend-stop');
  await bot2.tick();
  assert.equal(broker.pos.length, 0, 'pas de réouverture le même jour');
});

test('robot : clôture manuelle de la position tendance', async () => {
  const broker = new TrendBroker();
  const bot = new Bot({ broker, calendar: cal() });
  bot.setConfig('BTCUSD', { mode: 'trend', sameDirOnly: false, noSignalClose: false });
  bot.setEnabled('BTCUSD', true);
  await bot.tick();
  assert.throws(() => bot.setConfig('BTCUSD', { mode: 'auto' }), /position tendance est ouverte/);
  await bot.closeAll('BTCUSD');
  assert.equal(broker.pos.length, 0);
  assert.equal(bot.history[0].reason, 'trend-manual');
});
