import test from 'node:test';
import assert from 'node:assert/strict';
import { Bot } from '../lib/bot.js';
import { SimBroker } from '../lib/sim.js';
import { DAY } from '../lib/turtle.js';

const today = Math.floor(Date.now() / DAY) * DAY;
const days = (last) => {
  const a = Array.from({ length: 29 }, (_, i) => ({ t: today - (30 - i) * DAY, o: 100000, h: 101000, l: 99000, c: 100000 }));
  a.push({ t: today - DAY, o: 100000, h: Math.max(101000, last), l: 99000, c: last });
  return a;
};
const cal = () => ({ refresh: async () => {}, block: () => null, upcoming: () => [], nextHigh: () => null, error: null, toJSON: () => null, restore() {} });

// Prix pilotés : or en hausse régulière (signal d'achat du radar), bitcoin en cassure journalière.
class Broker extends SimBroker {
  constructor() { super({ fetchImpl: async () => { throw new Error('offline'); } }); this.gold = 4300; this.btc = 103000; this.balance = 10000; }
  async loadKlines(epic) {
    const now = Math.floor(Date.now() / 60e3) * 60e3;
    this.series[epic] = Array.from({ length: 120 }, (_, i) => { const o = 4200 + i * 0.8; return { t: now - (120 - i) * 60e3, o, h: o + 1.2, l: o - 0.3, c: o + 0.8 }; });
    this.lastKlines[epic] = Date.now();
  }
  async dailyCandles() { return [...days(103000), { t: today, o: 103000, h: 103000, l: 103000, c: 103000 }]; }
  async quotes(epics) {
    const out = {};
    for (const e of epics) {
      if (!this.series[e]) await this.loadKlines(e);
      out[e] = e === 'GOLD' ? { bid: this.gold - 0.2, ask: this.gold + 0.2, status: 'TRADEABLE' } : { bid: this.btc, ask: this.btc + 40, status: 'TRADEABLE' };
    }
    this.last = out;
    return out;
  }
}

function trendBot(broker) {
  const bot = new Bot({ broker, calendar: cal() });
  bot.setConfig('BTCUSD', { mode: 'trend', sameDirOnly: false, noSignalClose: false });
  return bot;
}
const btcPreds = (bot) => bot.preds.filter((p) => p.epic === 'BTCUSD');

test('prédiction exécutée en réel puis clôturée en perte au stop', async () => {
  const broker = new Broker();
  const bot = trendBot(broker);
  bot.setEnabled('BTCUSD', true);
  await bot.tick();
  const [p] = btcPreds(bot);
  assert.ok(p, 'prédiction créée');
  assert.equal(p.exec, 'executed');
  assert.equal(p.dir, 1);
  assert.equal(p.closedAt, null);
  broker.btc = 90000; // sous le stop (≈ 103 040 − 2 ATR)
  await bot.tick();
  assert.ok(p.closedAt, 'clôturée');
  assert.equal(p.closeReason, 'stop');
  assert.ok(p.profit < 0);
});

test('robot arrêté : la prédiction est suivie quand même, marquée « robot arrêté »', async () => {
  const bot = trendBot(new Broker());
  await bot.tick();
  const [p] = btcPreds(bot);
  assert.equal(p.exec, 'off');
  assert.equal(bot.sym.BTCUSD.trend.pos, null, 'aucune position réelle');
});

test('ordre refusé pour marge insuffisante : prédiction marquée « bloqué marge »', async () => {
  const broker = new Broker();
  broker.open = async () => { throw new Error('Capital.com POST /positions → 400 : error.not-enough.funds'); };
  const bot = trendBot(broker);
  bot.setEnabled('BTCUSD', true);
  await bot.tick();
  const [p] = btcPreds(bot);
  assert.equal(p.exec, 'margin');
  assert.match(p.note, /not-enough\.funds/);
});

test('panier de couverture virtuel sur l\'or : ouvert puis clôturé en gain à l\'objectif', async () => {
  const broker = new Broker();
  const bot = new Bot({ broker, calendar: cal() });
  bot.setConfig('GOLD', { cooldownSec: 0, tpUsd: 3 });
  await bot.tick();
  const p = bot.preds.find((x) => x.epic === 'GOLD');
  assert.ok(p, 'prédiction or créée');
  assert.equal(p.exec, 'off');
  assert.equal(p.dir, 1);
  assert.equal(broker.pos.length, 0, 'aucun ordre réel');
  broker.gold += 10;
  await bot.tick();
  assert.equal(p.closeReason, 'tp');
  assert.ok(p.profit >= 3);
  assert.ok(p.marginNeed > 0);
});

test('les prédictions survivent à la sauvegarde / reprise de l\'état', async () => {
  const broker = new Broker();
  const bot = trendBot(broker);
  await bot.tick();
  const saved = JSON.parse(JSON.stringify(bot.exportState()));
  const bot2 = new Bot({ broker, calendar: cal() }).importState(saved);
  assert.equal(bot2.preds.length, bot.preds.length);
  await bot2.tick();
  assert.equal(btcPreds(bot2).length, 1, 'pas de doublon après reprise');
});
