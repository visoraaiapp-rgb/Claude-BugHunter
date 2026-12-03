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
  assert.throws(() => manualCopy({ copy: { leader: LEADER, markets: { BTC: 'BTCUSD' }, amountUsd: 5000 } }, {}), /plafond/);
  const ok = manualCopy({ copy: { leader: LEADER, markets: { BTC: 'BTCUSD' }, amountUsd: 5000, dryRun: false } }, { COPY_MAX_USD: '10000' });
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
