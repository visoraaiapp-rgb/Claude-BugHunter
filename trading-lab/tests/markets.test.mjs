import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseName, epicCandidates, existingEpics, matchMarkets } from '../lib/markets.js';
import { normalizeMarketList } from '../lib/capital.js';
import { normalizeCopy, manualCopy, runCopy, DEFAULT_COPY } from '../lib/server.js';
import { scanStrategy } from '../js/backtest.js';
import { demoCandles } from '../js/data.js';

const LEADER = '0x' + 'ab'.repeat(20);

test('noms Hyperliquid -> epics candidats', () => {
  assert.equal(baseName('kPEPE'), 'PEPE');
  assert.equal(baseName('xyz:TSLA'), 'TSLA');
  assert.deepEqual(epicCandidates('ETH'), ['ETHUSD', 'ETH']);
  assert.deepEqual(epicCandidates('xyz:TSLA'), ['TSLA', 'TSLAUSD']);
  assert.equal(epicCandidates('xyz:CL')[0], 'OIL_CRUDE');
  assert.equal(epicCandidates('xyz:GOLD')[0], 'GOLD');
  assert.equal(epicCandidates('xyz:XYZ100')[0], 'US100');
});

// faux Capital.com : refuse tout lot contenant un epic inconnu (pire cas)
function fakeClient(known) {
  const calls = [];
  return {
    calls,
    async marketsByEpics(epics) {
      calls.push(epics.length);
      if (epics.some((e) => !known.includes(e))) throw new Error('404 epic not found');
      return epics.map((e) => ({ epic: e, name: e, type: 'X', status: 'TRADEABLE' }));
    },
  };
}

test('existingEpics isole les epics inconnus par découpage', async () => {
  const c = fakeClient(['BTCUSD', 'GOLD', 'TSLA']);
  const epics = ['BTCUSD', 'NOPE1', 'GOLD', 'NOPE2', 'TSLA', 'NOPE3'];
  const { found, partial } = await existingEpics(c, epics, { pause: 0 });
  assert.deepEqual([...found.keys()].sort(), ['BTCUSD', 'GOLD', 'TSLA']);
  assert.equal(partial, false);
});

test('matchMarkets : premier candidat existant par actif', async () => {
  const c = fakeClient(['BTCUSD', 'OIL_CRUDE', 'TSLA', 'PEPEUSD']);
  const { matches } = await matchMarkets(c, ['BTC', 'xyz:CL', 'xyz:TSLA', 'kPEPE', 'FOO'], { pause: 0 });
  assert.deepEqual(matches.map((m) => [m.coin, m.epic]), [['BTC', 'BTCUSD'], ['xyz:CL', 'OIL_CRUDE'], ['xyz:TSLA', 'TSLA'], ['kPEPE', 'PEPEUSD']]);
});

test('normalizeMarketList : formats epics et recherche', () => {
  assert.deepEqual(normalizeMarketList({ marketDetails: [{ instrument: { epic: 'GOLD', name: 'Gold', type: 'COMMODITIES' }, snapshot: { marketStatus: 'TRADEABLE' } }] }),
    [{ epic: 'GOLD', name: 'Gold', type: 'COMMODITIES', status: 'TRADEABLE' }]);
  assert.deepEqual(normalizeMarketList({ markets: [{ epic: 'TSLA', instrumentName: 'Tesla', instrumentType: 'SHARES', marketStatus: 'CLOSED' }] }),
    [{ epic: 'TSLA', name: 'Tesla', type: 'SHARES', status: 'CLOSED' }]);
});

test('normalizeCopy / manualCopy : validation des réglages envoyés par la page', () => {
  const c = normalizeCopy({ markets: { BTC: 'btcusd', 'bad coin': 'X', ETH: 'ET H' }, maxPositions: 999 });
  assert.deepEqual(c.markets, { BTC: 'BTCUSD' });
  assert.equal(c.maxPositions, 50);
  assert.equal(c.dryRun, true);
  assert.throws(() => manualCopy({ copy: { leader: 'x', markets: { BTC: 'BTCUSD' } } }), /leader/);
  assert.throws(() => manualCopy({ copy: { leader: LEADER, markets: {} } }), /marché/);
  const base = { leader: LEADER, markets: { BTC: 'BTCUSD' } };
  // plafond absolu de 100 000 $, même si COPY_MAX_USD est plus haut ou capUsd trafiqué
  assert.throws(() => manualCopy({ copy: { ...base, amountUsd: 100001 } }, {}), /plafond/);
  assert.throws(() => manualCopy({ copy: { ...base, amountUsd: 150000, capUsd: 1e9 } }, { COPY_MAX_USD: '1e9' }), /100000 \$/);
  assert.equal(manualCopy({ copy: { ...base, amountUsd: 100000 } }, {}).capUsd, 100000);
  // plafond choisi dans l'application
  assert.throws(() => manualCopy({ copy: { ...base, amountUsd: 5000, capUsd: 1000 } }, {}), /plafond choisi de 1000/);
  // plafond serveur plus bas
  assert.throws(() => manualCopy({ copy: { ...base, amountUsd: 5000 } }, { COPY_MAX_USD: '2000' }), /COPY_MAX_USD/);
  const ok = manualCopy({ copy: { ...base, amountUsd: 5000, capUsd: 10000, dryRun: false } }, {});
  assert.equal(ok.enabled, true);
  assert.equal(ok.dryRun, false);
});

test('runCopy : positions HIP-3 lues sur leur plateforme', async () => {
  const asked = [];
  const r = await runCopy({ copy: { ...DEFAULT_COPY, enabled: true, leader: LEADER, joinExisting: true, markets: { 'xyz:GOLD': 'GOLD' } } }, {
    env: {}, now: Date.now(),
    deps: {
      hlState: async (_a, dex = '') => { asked.push(dex); return { positions: dex === 'xyz' ? [{ coin: 'xyz:GOLD', size: 2, value: 8000 }] : [] }; },
      hlFills: async () => [],
    },
  });
  assert.deepEqual(asked.sort(), ['', 'xyz']);
  assert.deepEqual(r.actions.map((a) => [a.type, a.epic, a.dir]), [['open', 'GOLD', 1]]);
});

test('scanStrategy : score hors échantillon, avec et sans optimisation', () => {
  const c = demoCandles(800);
  const tuned = scanStrategy(c, 'maCross', {}, false, { tune: true, steps: 3 });
  assert.ok(Number.isFinite(tuned.oos.sharpe) && Number.isFinite(tuned.ins.sharpe));
  assert.ok(tuned.params.fast < tuned.params.slow);
  const plain = scanStrategy(c, 'rsiReversion', {}, true, { tune: false });
  assert.equal(plain.params.period, 14);
});

import { buildJob, CronJobClient } from '../lib/scheduler.js';
import { parseConfig } from '../lib/server.js';

test('parseConfig : config envoyée par le planificateur, nettoyée', () => {
  const c = parseConfig({
    alerts: { minNotional: '5000', wallets: [{ address: LEADER, platform: 'x', label: 'a'.repeat(99) }, { address: 'bad' }] },
    copy: { enabled: true, dryRun: false, leader: LEADER, markets: { BTC: 'BTCUSD' } },
  });
  assert.equal(c.alerts.minNotional, 5000);
  assert.equal(c.alerts.wallets.length, 1);
  assert.equal(c.alerts.wallets[0].platform, 'hyperliquid');
  assert.equal(c.alerts.wallets[0].label.length, 40);
  assert.equal(c.copy.dryRun, false);
});

test('buildJob : POST chaque minute, secret et contournement en en-têtes, config dans le corps', () => {
  const j = buildJob({ url: 'https://x.app/api/cron', secret: 'S'.repeat(32), bypass: 'B', config: { copy: { enabled: true } } });
  assert.equal(j.requestMethod, 1);
  assert.deepEqual(j.schedule.minutes, [-1]);
  assert.equal(j.extendedData.headers.Authorization, `Bearer ${'S'.repeat(32)}`);
  assert.equal(j.extendedData.headers['x-vercel-protection-bypass'], 'B');
  assert.deepEqual(JSON.parse(j.extendedData.body), { scheduled: true, config: { copy: { enabled: true } } });
  assert.equal(buildJob({ url: 'u', secret: 's', config: {} }).extendedData.headers['x-vercel-protection-bypass'], undefined);
});

test('CronJobClient : création puis mise à jour de la même tâche', async () => {
  const calls = [];
  const jobs = [];
  const fake = async (url, init) => {
    calls.push([init.method, url.replace('https://api.cron-job.org', ''), init.headers.Authorization]);
    const body = init.body ? JSON.parse(init.body) : null;
    let out = {};
    if (init.method === 'GET') out = { jobs };
    if (init.method === 'PUT') { jobs.push({ jobId: 7, url: body.job.url, title: body.job.title }); out = { jobId: 7 }; }
    return { ok: true, status: 200, text: async () => JSON.stringify(out) };
  };
  const c = new CronJobClient('KEY', fake);
  const job = buildJob({ url: 'https://x.app/api/cron', secret: 's', config: {} });
  assert.deepEqual(await c.upsert(job, (await c.find(job.url))?.jobId), { jobId: 7, created: true });
  assert.deepEqual(await c.upsert(job, (await c.find(job.url))?.jobId), { jobId: 7, created: false });
  assert.deepEqual(calls.map((x) => `${x[0]} ${x[1]}`), ['GET /jobs', 'PUT /jobs', 'GET /jobs', 'PATCH /jobs/7']);
  assert.equal(calls[0][2], 'Bearer KEY');
  const bad = new CronJobClient('K', async () => ({ ok: false, status: 401, text: async () => '' }));
  await assert.rejects(bad.find('u'), /clé API refusée/);
});

test('runCopy : la valeur de l\'ordre envoyé reste sous le plafond', async () => {
  const log = [];
  const r = await runCopy({ copy: { ...DEFAULT_COPY, enabled: true, dryRun: false, leader: LEADER, joinExisting: true, amountUsd: 100, capUsd: 100, markets: { BTC: 'BTCUSD' } } }, {
    env: { CAPITAL_API_KEY: 'k', CAPITAL_IDENTIFIER: 'i', CAPITAL_PASSWORD: 'p' }, now: Date.now(),
    deps: {
      hlState: async () => ({ positions: [{ coin: 'BTC', size: 1, value: 1e5 }] }),
      hlFills: async () => [],
      capital: { positions: async () => [], market: async () => ({ status: 'TRADEABLE', bid: 5e4, offer: 5e4, minSize: 0.001, maxSize: 10 }), open: async (o) => { log.push(o); return {}; } },
    },
  });
  assert.equal(log.length, 1);
  assert.ok(log[0].size * 5e4 <= 100);
  assert.ok(!r.actions[0].error);
});
