import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { allSignals } from '../lib/signals.js';
import { MockCapital, synthCandles } from './mock-capital.mjs';

function setup(env = {}) {
  // horloge placée juste après la clôture d'une bougie qui porte un signal
  const candles = synthCandles(800, { endTime: 1_800_000_000 });
  const sigs = allSignals(candles, 'scalper', { minScore: 3 });
  const target = sigs.at(-1);
  const series = candles.slice(0, target.index + 1);
  const mock = new MockCapital({ candles: series });
  let t = (series.at(-1).time + 900 + 5) * 1000;
  const app = createApp({ env: { CAPITAL_ENV: 'demo', ...env }, stateFile: null, clientFactory: () => mock, now: () => t });
  app.bot.updateSettings({ watchlist: [{ epic: 'GOLD', name: 'Or' }], strategy: 'scalper', tf: 'MINUTE_15', params: { minScore: 3 } });
  return { app, mock, target, setTime: (x) => { t = x; } };
}

test('le robot ignore la bougie vue au démarrage puis agit en simulation', async () => {
  const { app, mock, target } = setup();
  app.bot.updateSettings({ running: true, mode: 'paper' });
  app.store.data.lastBar.GOLD = target.time - 900; // une bougie déjà vue → la suivante est nouvelle
  await app.bot.tick();
  assert.equal(app.store.data.signals.length, 1);
  assert.equal(app.store.data.managed.length, 1);
  assert.ok(app.store.data.managed[0].paper);
  assert.ok(!mock.calls.some((c) => c[0] === 'open'), 'aucun ordre réel en simulation');
  await app.bot.tick(); // même bougie : pas de doublon
  assert.equal(app.store.data.signals.length, 1);
});

test('mode automatique sur compte démo : ordre envoyé avec SL et TP', async () => {
  const { app, mock, target } = setup();
  app.bot.updateSettings({ running: true, mode: 'auto' });
  app.store.data.lastBar.GOLD = target.time - 900;
  await app.bot.tick();
  const open = mock.calls.find((c) => c[0] === 'open');
  assert.ok(open, 'ordre attendu');
  assert.ok(open[1].stopLevel && open[1].profitLevel && open[1].size > 0);
  assert.equal(app.store.data.managed[0].dealId, 'D1');
});

test('compte réel : pas d\'automatique sans confirmation écrite', async () => {
  const { app, mock, target } = setup({ CAPITAL_ENV: 'live' });
  const s = app.bot.updateSettings({ running: true, mode: 'auto' });
  assert.equal(s.running, false);
  app.store.data.lastBar.GOLD = target.time - 900;
  await app.bot.tick();
  assert.ok(!mock.calls.some((c) => c[0] === 'open'));
  const s2 = app.bot.updateSettings({ running: true, mode: 'auto', liveConfirm: 'JE CONFIRME' });
  assert.equal(s2.running, true);
  assert.equal(app.bot.updateSettings({ mode: 'signals' }).liveConfirmed, false);
});

test('API : CSRF, trade manuel réel exige REEL, arrêt d\'urgence', async () => {
  const { app, mock, target } = setup({ CAPITAL_ENV: 'live' });
  app.bot.updateSettings({ running: true, mode: 'signals' });
  app.store.data.lastBar.GOLD = target.time - 900;
  await app.bot.tick();
  const id = app.store.data.signals[0].id;
  const call = (path, body, headers = { 'x-requested-with': 'signal-robot' }) => new Promise((resolve) => {
    const req = Object.assign(require_stream(body), { method: 'POST', url: path, headers });
    const res = { writeHead(s) { this.status = s; }, end(b) { resolve({ status: this.status, body: JSON.parse(b) }); } };
    app.handle(req, res);
  });
  assert.equal((await call('/api/trade', { signalId: id }, {})).status, 403);
  assert.equal((await call('/api/trade', { signalId: id })).status, 400);
  const ok = await call('/api/trade', { signalId: id, confirm: 'REEL' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const panic = await call('/api/panic', { all: false });
  assert.equal(panic.body.closed.length, 1);
  assert.equal(mock.positionsList.length, 0);
  assert.equal(app.bot.s.running, false);
});

import { Readable } from 'node:stream';
function require_stream(body) {
  return Readable.from([Buffer.from(JSON.stringify(body))]);
}
