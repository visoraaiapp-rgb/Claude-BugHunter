import test from 'node:test';
import assert from 'node:assert/strict';
import { Bot } from '../lib/bot.js';
import { SimBroker } from '../lib/sim.js';

// Courtier simulé hors ligne dont on pilote le prix ; les bougies montent pour donner un signal d'achat.
class TestBroker extends SimBroker {
  constructor() { super({ fetchImpl: async () => { throw new Error('offline'); } }); this.mid = 4300; }
  async loadKlines(epic) {
    const now = Math.floor(Date.now() / 60e3) * 60e3;
    this.series[epic] = Array.from({ length: 120 }, (_, i) => {
      const o = 4200 + i * 0.8;
      return { t: now - (120 - i) * 60e3, o, h: o + 1.2, l: o - 0.3, c: o + 0.8 };
    });
    this.lastKlines[epic] = Date.now();
  }
  async quotes(epics) {
    const out = {};
    for (const e of epics) {
      if (!this.series[e]) await this.loadKlines(e);
      out[e] = e === 'GOLD' ? { bid: this.mid - 0.2, ask: this.mid + 0.2, status: 'TRADEABLE' } : { bid: 90000, ask: 90030, status: 'TRADEABLE' };
    }
    this.last = out;
    for (const o of [...this.orders]) {
      const q = out[o.epic];
      if ((o.dir > 0 && q.ask >= o.level) || (o.dir < 0 && q.bid <= o.level)) {
        this.orders = this.orders.filter((x) => x !== o);
        this.pos.push({ dealId: String(++this.seq), epic: o.epic, dir: o.dir, size: o.size, level: o.level, time: Date.now() });
      }
    }
    return out;
  }
}
const cal = () => ({ refresh: async () => {}, block: () => null, upcoming: () => [], nextHigh: () => null, error: null, toJSON: () => null, restore() {} });

test('cycle complet avec ordres STOP chez le courtier et reprise de l\'état', async () => {
  const broker = new TestBroker();
  let bot = new Bot({ broker, calendar: cal() });
  bot.setConfig('GOLD', { zoneAtr: 1, minZone: 2, maxZone: 2, cooldownSec: 0, tpUsd: 3 });
  bot.setEnabled('GOLD', true);

  await bot.tick();
  assert.equal(bot.status, 'running', bot.lastError);
  const b = bot.sym.GOLD.basket;
  assert.equal(b.layers.length, 1, 'L1 ouverte');
  assert.equal(b.layers[0].dir, 1);
  assert.ok(b.pending.orderId, 'STOP de couverture posé chez le courtier');
  assert.equal(broker.orders.length, 1);
  assert.equal(broker.orders[0].dir, -1);

  // sauvegarde / reprise entre deux cycles (comme deux appels Vercel)
  const saved = JSON.parse(JSON.stringify(bot.exportState()));
  const broker2 = new TestBroker();
  broker2.restore(saved.broker);
  broker2.series = broker.series;
  bot = new Bot({ broker: broker2, calendar: cal() }).importState(saved);
  assert.equal(bot.sym.GOLD.basket.layers.length, 1);

  // le prix descend sous la zone : le courtier déclenche la couverture SELL
  broker2.mid = saved.sym.GOLD.basket.anchors.sell - 0.5;
  bot.lastTick = 0;
  await bot.tick();
  const b2 = bot.sym.GOLD.basket;
  assert.equal(b2.layers.length, 2, 'L2 adoptée après déclenchement');
  assert.equal(b2.layers[1].dir, -1);
  assert.equal(b2.pending.dir, 1, 'STOP BUY suivant');
  assert.ok(broker2.orders.some((o) => o.orderId === b2.pending.orderId && o.dir === 1));

  // forte baisse : le flottant du panier dépasse l'objectif → tout est clôturé, STOP annulé
  broker2.mid -= 400;
  await bot.tick();
  assert.equal(bot.sym.GOLD.basket.layers.length, 0, 'panier clôturé');
  assert.equal(broker2.pos.length, 0);
  assert.equal(broker2.orders.length, 0, 'STOP annulé');
  assert.equal(bot.history.length, 1);
  assert.ok(bot.history[0].profit > 0);
});

test('compte réel : aucun ordre tant que le trading réel n\'est pas armé', async () => {
  const broker = new TestBroker();
  broker.env = 'live';
  const bot = new Bot({ broker, calendar: cal() });
  assert.throws(() => bot.setEnabled('GOLD', true), /arme/);
  await bot.tick();
  assert.equal(broker.pos.length, 0);
});

test('une position d\'un autre robot n\'est pas prise pour la couverture', async () => {
  const broker = new TestBroker();
  const bot = new Bot({ broker, calendar: cal() });
  bot.setConfig('GOLD', { zoneAtr: 1, minZone: 2, maxZone: 2, cooldownSec: 0, tpUsd: 3 });
  bot.setEnabled('GOLD', true);
  await bot.tick();
  const p = bot.sym.GOLD.basket.pending;
  assert.ok(p.orderId);
  // un autre robot ouvre une vente sur l'or, puis l'ordre STOP disparaît (annulé à la main)
  broker.pos.push({ dealId: 'AUTRE', epic: 'GOLD', dir: -1, size: 0.5, level: 4250, time: Date.now() });
  broker.orders = [];
  bot.lastTick = 0;
  await bot.tick();
  const b = bot.sym.GOLD.basket;
  assert.equal(b.layers.length, 1, 'la position étrangère n\'est pas adoptée');
  assert.ok(!b.layers.some((l) => l.dealId === 'AUTRE'));
  assert.equal(broker.pos.length, 2, 'rien n\'est rouvert pendant le délai d\'attente');
  // délai écoulé : le STOP est reposé
  b.pending.missingSince = Date.now() - 21e3;
  bot.lastTick = 0;
  await bot.tick();
  assert.equal(bot.sym.GOLD.basket.layers.length, 1);
  assert.ok(bot.sym.GOLD.basket.pending.orderId, 'le STOP est reposé');
  assert.equal(broker.orders.length, 1);
});

test('STOP rempli avec un fort glissement : adopté, jamais doublé', async () => {
  const broker = new TestBroker();
  const bot = new Bot({ broker, calendar: cal() });
  bot.setConfig('GOLD', { zoneAtr: 1, minZone: 2, maxZone: 2, cooldownSec: 0, tpUsd: 50 });
  bot.setEnabled('GOLD', true);
  await bot.tick();
  const p = bot.sym.GOLD.basket.pending;
  assert.ok(p.orderId);
  // le courtier remplit le STOP 15 points plus bas (gap) et le prix est déjà au-delà de la zone
  broker.orders = [];
  broker.pos.push({ dealId: 'GAP', epic: 'GOLD', dir: p.dir, size: p.size, level: p.level - 15, time: Date.now() });
  broker.mid = p.level - 15;
  bot.lastTick = 0;
  await bot.tick();
  const b = bot.sym.GOLD.basket;
  assert.equal(b.layers.length, 2);
  assert.equal(b.layers[1].dealId, 'GAP');
  assert.equal(broker.pos.filter((x) => x.dir === p.dir).length, 1, 'une seule couverture');
});

test('ordre STOP disparu, position pas encore visible : aucune réouverture immédiate', async () => {
  const broker = new TestBroker();
  const bot = new Bot({ broker, calendar: cal() });
  bot.setConfig('GOLD', { zoneAtr: 1, minZone: 2, maxZone: 2, cooldownSec: 0, tpUsd: 50 });
  bot.setEnabled('GOLD', true);
  await bot.tick();
  const p = bot.sym.GOLD.basket.pending;
  broker.orders = [];
  broker.mid = p.level - 3; // prix au-delà du niveau : le déclenchement virtuel serait tentant
  bot.lastTick = 0;
  await bot.tick();
  assert.equal(broker.pos.length, 1, 'pas de couverture au marché pendant l\'attente');
  // la position du STOP apparaît enfin
  broker.pos.push({ dealId: 'TARD', epic: 'GOLD', dir: p.dir, size: p.size, level: p.level, time: Date.now() });
  bot.lastTick = 0;
  await bot.tick();
  assert.equal(bot.sym.GOLD.basket.layers[1].dealId, 'TARD');
  assert.equal(broker.pos.length, 2);
});

test('changement de compte : solde de départ et arrêt journalier remis à zéro', async () => {
  const broker = new TestBroker();
  const bot = new Bot({ broker, calendar: cal() }).importState({
    global: { accountKey: 'sim:sim:SIM', dayKey: new Date().toISOString().slice(0, 10), dayStart: 10000, halted: true },
  });
  broker.balance = 1745;
  broker.account = async () => ({ id: 'REEL1', name: 'Réel', currency: 'EUR', balance: 1745, equity: 1750, floating: 5, available: 1700, margin: 50 });
  await bot.tick();
  assert.equal(bot.global.dayStart, 1745);
  assert.equal(bot.global.halted, false);
  assert.ok(bot.feed.some((e) => /EUR/.test(e.text)));
});
