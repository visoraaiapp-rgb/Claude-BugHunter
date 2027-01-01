import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAuth, loadConfig, planCopy, runCopy, DEFAULT_COPY, tradingMode } from '../lib/server.js';
import { CapitalClient, roundSize, _resetSessions } from '../lib/capital.js';

const SECRET = 'x'.repeat(32);
const LEADER = '0x' + 'ab'.repeat(20);
const PILOT = ['D1', 'D2', 'D3', 'D9', 'X', 'G1', 'E1', 'N1', 'DEAL', 'B1', 'S1'];
const copyCfg = (o = {}) => ({ ...DEFAULT_COPY, enabled: true, leader: LEADER, owned: PILOT, ...o });

test('auth : refus sans secret, mauvais secret ; accepte le bon', () => {
  assert.equal(checkAuth({ headers: {} }, {}).status, 500);
  assert.equal(checkAuth({ headers: { authorization: 'Bearer nope' } }, { CRON_SECRET: SECRET }).status, 401);
  assert.equal(checkAuth({ headers: { authorization: `Bearer ${SECRET}` } }, { CRON_SECRET: SECRET }).ok, true);
});

test('config : valeurs sûres par défaut', () => {
  const c = loadConfig({});
  assert.equal(c.copy.enabled, false);
  assert.equal(c.copy.dryRun, false); // plus de mode simulation
  assert.throws(() => loadConfig({ TL_CONFIG: '{oops' }));
  assert.equal(tradingMode({ dryRun: false }, { CAPITAL_ENV: 'live' }), 'réel');
  assert.equal(tradingMode({ dryRun: false }, {}), 'démo');
  assert.equal(tradingMode({ dryRun: false }, { CAPITAL_ENV: 'live' }, true), 'simulation');
});

const now = Date.UTC(2026, 0, 1, 12, 0);
const fresh = [{ coin: 'BTC', time: now - 60e3, dir: 'Open Long' }];

test('copy : ouvre quand le leader vient d\'ouvrir', () => {
  const a = planCopy({ copy: copyCfg(), leaderPositions: [{ coin: 'BTC', size: 2, value: 2e5 }], leaderFills: fresh, mine: [], now });
  assert.deepEqual(a.map((x) => [x.type, x.epic, x.dir]), [['open', 'BTCUSD', 1]]);
});

test('copy : n\'entre pas sur une vieille position (sauf joinExisting)', () => {
  const args = { leaderPositions: [{ coin: 'BTC', size: 2, value: 2e5 }], leaderFills: [], mine: [], now };
  assert.equal(planCopy({ copy: copyCfg(), ...args })[0].type, 'skip');
  assert.equal(planCopy({ copy: copyCfg({ joinExisting: true }), ...args })[0].type, 'open');
});

test('copy : retournement et fermeture', () => {
  const mine = [{ dealId: 'D1', epic: 'BTCUSD', dir: 1, size: 0.01 }];
  const flip = planCopy({ copy: copyCfg(), leaderPositions: [{ coin: 'BTC', size: -2, value: 2e5 }], leaderFills: [{ coin: 'BTC', time: now - 1e3, dir: 'Long > Short' }], mine, now });
  assert.deepEqual(flip.map((x) => [x.type, x.dir]), [['close', 1], ['open', -1]]);
  // le leader a vraiment clôturé il y a 1 min : on ferme
  const flat = planCopy({ copy: copyCfg(), leaderPositions: [], leaderFills: [{ coin: 'BTC', time: now - 60e3, dir: 'Close Long' }], mine, now });
  assert.deepEqual(flat.map((x) => x.type), ['close']);
  // aucune position du leader mais aucune clôture récente (lecture manquée, trade manuel…) : on garde
  const keep = planCopy({ copy: copyCfg(), leaderPositions: [], leaderFills: [], mine, now });
  assert.deepEqual(keep.map((x) => x.type), ['skip']);
  assert.match(keep[0].reason, /conservée/);
  const old = planCopy({ copy: copyCfg(), leaderPositions: [], leaderFills: [{ coin: 'BTC', time: now - 10 * 60e3, dir: 'Close Long' }], mine, now });
  assert.deepEqual(old.map((x) => x.type), ['skip']);
  // une clôture d'un portefeuille qui n'est pas suivi ne compte pas
  const other = planCopy({ copy: copyCfg({ leaders: [LEADER] }), leaderPositions: [], leaderFills: [{ coin: 'BTC', time: now - 1e3, dir: 'Close Long', leader: '0x' + 'cd'.repeat(20) }], mine, now });
  assert.deepEqual(other.map((x) => x.type), ['skip']);
  const same = planCopy({ copy: copyCfg(), leaderPositions: [{ coin: 'BTC', size: 1, value: 1e5 }], leaderFills: [], mine, now });
  assert.equal(same.length, 0);
});

test('copy : limite de positions et petites positions du leader ignorées', () => {
  const mine = [{ dealId: 'D1', epic: 'BTCUSD', dir: 1, size: 0.01 }];
  const lp = [{ coin: 'BTC', size: 1, value: 1e5 }, { coin: 'ETH', size: 5, value: 2e4 }];
  const a = planCopy({ copy: copyCfg({ maxPositions: 1 }), leaderPositions: lp, leaderFills: [{ coin: 'ETH', time: now, dir: 'Open Long' }], mine, now });
  assert.deepEqual(a.map((x) => [x.type, x.epic]), [['skip', 'ETHUSD']]);
  const tiny = planCopy({ copy: copyCfg(), leaderPositions: [{ coin: 'BTC', size: 0.001, value: 100 }], leaderFills: fresh, mine: [], now });
  assert.equal(tiny.length, 0);
});

test('arrondi de taille au pas du marché', () => {
  assert.equal(roundSize(0.012345, 0.001), 0.012);
  assert.equal(roundSize(3.9, 1), 3);
});

function fakeCapital(log) {
  return {
    positions: async () => [{ dealId: 'D9', epic: 'ETHUSD', dir: -1, size: 1 }],
    market: async (epic) => ({ epic, status: 'TRADEABLE', bid: 49990, offer: 50000, minSize: 0.001, maxSize: 10 }),
    open: async (o) => { log.push(['open', o]); return { dealId: 'NEW' }; },
    close: async (id) => { log.push(['close', id]); return true; },
  };
}
const deps = (log) => ({
  hlState: async () => ({ positions: [{ coin: 'BTC', size: 1, value: 1e5 }] }),
  hlFills: async () => [...fresh, { coin: 'ETH', time: now - 30e3, dir: 'Close Short' }],
  hlOrders: async () => [],
  capital: fakeCapital(log),
});
const ENV = { CAPITAL_API_KEY: 'k', CAPITAL_IDENTIFIER: 'i', CAPITAL_PASSWORD: 'p' };

test('runCopy : l\'aperçu (forceDry) n\'envoie aucun ordre', async () => {
  const log = [];
  const r = await runCopy({ copy: copyCfg() }, { env: ENV, now, forceDry: true, deps: deps(log) });
  assert.equal(r.mode, 'simulation');
  // les clôtures passent en premier : elles libèrent des places
  assert.deepEqual(r.actions.map((a) => [a.type, a.epic]), [['close', 'ETHUSD'], ['open', 'BTCUSD']]);
  assert.equal(r.actions[1].size, 0.002); // 100 $ / 50 000 $
  assert.equal(log.length, 0);
});

test('runCopy : mode démo envoie les ordres', async () => {
  const log = [];
  const r = await runCopy({ copy: copyCfg({ dryRun: false }) }, { env: ENV, now, deps: deps(log) });
  assert.equal(r.mode, 'démo');
  assert.deepEqual(log, [['close', 'D9'], ['open', { epic: 'BTCUSD', dir: 1, size: 0.002 }]]);
  const forced = [];
  await runCopy({ copy: copyCfg({ dryRun: false }) }, { env: ENV, now, forceDry: true, deps: deps(forced) });
  assert.equal(forced.length, 0);
});

test('runCopy : montant sous le minimum → erreur, pas d\'ordre', async () => {
  const log = [];
  const r = await runCopy({ copy: copyCfg({ dryRun: false, amountUsd: 10 }) }, { env: ENV, now, deps: deps(log) });
  assert.match(r.actions.find((a) => a.type === 'open').error, /minimum/);
  assert.equal(log.filter((l) => l[0] === 'open').length, 0);
});

test('runCopy : réel impossible sans identifiants', async () => {
  const r = await runCopy({ copy: copyCfg({ dryRun: false }) }, { env: {}, now, deps: deps([]) });
  assert.equal(r.status, 'erreur');
});


test('CapitalClient : session, en-têtes et confirmation d\'ordre', async () => {
  _resetSessions();
  const calls = [];
  const fake = async (url, init) => {
    calls.push([init.method, url.replace(/^https:\/\/[^/]+/, ''), init.headers]);
    const H = (h) => ({ get: (k) => h[k] ?? null });
    const json = (b, h = {}) => ({ ok: true, status: 200, headers: H(h), text: async () => JSON.stringify(b) });
    if (url.endsWith('/session')) return json({}, { CST: 'cst', 'X-SECURITY-TOKEN': 'sec' });
    if (url.endsWith('/positions') && init.method === 'POST') return json({ dealReference: 'o_1' });
    if (url.includes('/confirms/o_1')) return json({ dealStatus: 'ACCEPTED', affectedDeals: [{ dealId: 'DEAL' }], level: 50000, size: 0.002 });
    return { ok: false, status: 404, headers: H({}), text: async () => '{"errorCode":"error.not-found"}' };
  };
  const c = new CapitalClient(ENV, fake);
  assert.match(c.base, /demo-api-capital/);
  const r = await c.open({ epic: 'BTCUSD', dir: 1, size: 0.002 });
  assert.equal(r.dealId, 'DEAL');
  assert.equal(calls[0][2]['X-CAP-API-KEY'], 'k');
  assert.equal(calls[1][2].CST, 'cst');
  await assert.rejects(c.request('GET', '/nope'), /error.not-found/);
  assert.match(new CapitalClient({ ...ENV, CAPITAL_ENV: 'live' }, fake).base, /\/\/api-capital/);
});

test('TP/SL du leader : lecture des ordres et transposition', async () => {
  const { leaderStops } = await import('../js/smartmoney.js');
  const { copyStops } = await import('../lib/server.js');
  const pos = { coin: 'BTC', size: 1, value: 100000 };
  const orders = [
    { coin: 'BTC', side: -1, triggerPx: 95000, kind: 'sl' },
    { coin: 'BTC', side: -1, triggerPx: 110000, kind: 'tp' },
    { coin: 'ETH', side: -1, triggerPx: 1, kind: 'sl' },
  ];
  const r = leaderStops(pos, orders);
  assert.equal(r.slRatio, 0.95);
  assert.equal(r.tpRatio, 1.1);
  const lv = copyStops({ stopsMode: 'leader' }, { dir: 1, price: 50000, ...r, decimals: 1 });
  assert.deepEqual(lv, { stopLevel: 47500, profitLevel: 55000 });
  // short : stop au-dessus, objectif en dessous
  const s = leaderStops({ coin: 'BTC', size: -1, value: -100000 }, [{ coin: 'BTC', side: 1, triggerPx: 104000, kind: 'sl' }, { coin: 'BTC', side: 1, triggerPx: 90000, kind: 'tp' }]);
  assert.deepEqual(copyStops({ stopsMode: 'leader' }, { dir: -1, price: 100, ...s, decimals: 2 }), { stopLevel: 104, profitLevel: 90 });
  // pas d'ordres chez le leader : repli sur les % fixes ; mode 'none' : rien
  assert.deepEqual(copyStops({ stopsMode: 'leader', slPct: 2 }, { dir: 1, price: 100, decimals: 2 }), { stopLevel: 98 });
  assert.deepEqual(copyStops({ stopsMode: 'none', slPct: 2 }, { dir: 1, price: 100, ...r }), {});
});

test('runCopy : ouvre avec le TP/SL du leader et aligne les positions existantes', async () => {
  const log = [];
  const d = {
    hlState: async () => ({ positions: [{ coin: 'BTC', size: 1, value: 1e5 }, { coin: 'ETH', size: -10, value: -2e4 }] }),
    hlFills: async () => fresh,
    hlOrders: async () => [
      { coin: 'BTC', side: -1, triggerPx: 90000, kind: 'sl' },
      { coin: 'ETH', side: 1, triggerPx: 2100, kind: 'sl' },
    ],
    capital: {
      ...fakeCapital(log),
      positions: async () => [{ dealId: 'D9', epic: 'ETHUSD', dir: -1, size: 1, bid: 1999, offer: 2000, stopLevel: 2500 }],
      updateStops: async (id, s) => { log.push(['stops', id, s]); return true; },
    },
  };
  const r = await runCopy({ copy: copyCfg({ dryRun: false }) }, { env: ENV, now, deps: d });
  assert.deepEqual(log[0], ['open', { epic: 'BTCUSD', dir: 1, size: 0.002, stopLevel: 45000 }]);
  assert.deepEqual(log[1], ['stops', 'D9', { stopLevel: 2100 }]);
  assert.ok(r.actions.some((a) => a.type === 'stops' && a.done));
});

test('runCopy : TP/SL refusés → position ouverte quand même, sans eux', async () => {
  const log = [];
  let n = 0;
  const d = { ...deps(log), hlOrders: async () => [{ coin: 'BTC', side: -1, triggerPx: 90000, kind: 'sl' }] };
  d.capital = { ...d.capital, positions: async () => [], open: async (o) => { n++; if (o.stopLevel) throw new Error('invalid stop level distance'); log.push(['open', o]); return { dealId: 'X' }; } };
  const r = await runCopy({ copy: copyCfg({ dryRun: false }) }, { env: ENV, now, deps: d });
  assert.equal(n, 2);
  assert.match(r.actions.find((a) => a.type === 'open').note, /sans eux/);
});

test('runCopy : ménage Hyperliquid — au plus 4 requêtes simultanées, ordres TP/SL seulement là où ils servent', async () => {
  const { limiter } = await import('../lib/server.js');
  let active = 0;
  let peak = 0;
  const slow = async (v) => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 5)); active--; return v; };
  const lim = limiter(4);
  await Promise.all(Array.from({ length: 20 }, (_, i) => lim(() => slow(i))));
  assert.equal(peak, 4);

  const orderCalls = [];
  const leaders = Array.from({ length: 6 }, (_, i) => '0x' + String(i + 1).repeat(40));
  await runCopy({ copy: copyCfg({ leaders, markets: { BTC: 'BTCUSD', 'xyz:GOLD': 'GOLD' } }) }, {
    env: ENV, now,
    deps: {
      ...deps([]),
      // seul le 1er leader a une position sur un marché copié, et seulement sur la plateforme principale
      hlState: async (addr, dex) => ({ positions: addr === leaders[0] && !dex ? [{ coin: 'BTC', size: 1, value: 1e5 }, { coin: 'DOGE', size: 1, value: 1e5 }] : [] }),
      hlOrders: async (addr, dex) => { orderCalls.push([addr, dex]); return []; },
    },
  });
  assert.deepEqual(orderCalls, [[leaders[0], '']]);
});

test('runCopy : plateforme HIP-3 illisible — les autres signaux sont copiés, seules ses clôtures attendent', async () => {
  const log = [];
  const r = await runCopy({ copy: copyCfg({ dryRun: false, markets: { BTC: 'BTCUSD', 'xyz:GOLD': 'GOLD', ETH: 'ETHUSD' } }) }, {
    env: ENV, now,
    deps: {
      hlState: async (_a, dex) => { if (dex === 'xyz') throw new Error('429'); return { positions: [{ coin: 'BTC', size: 1, value: 1e5 }] }; },
      hlFills: async () => [...fresh, { coin: 'ETH', time: now - 30e3, dir: 'Close Short' }, { coin: 'xyz:GOLD', time: now - 30e3, dir: 'Close Long' }],
      hlOrders: async () => [],
      capital: { ...fakeCapital(log), positions: async () => [{ dealId: 'D9', epic: 'ETHUSD', dir: -1, size: 1 }, { dealId: 'G1', epic: 'GOLD', dir: 1, size: 1 }] },
    },
  });
  assert.deepEqual(log.map((l) => l[0] === 'close' ? ['close', l[1]] : ['open', l[1].epic]), [['close', 'D9'], ['open', 'BTCUSD']]);
  assert.ok(r.diag.leaderErrors[0].partial);
  assert.match(r.actions.at(-1).reason, /1 clôture\(s\) reportée/);
});

test('cron : résumé du passage, relu depuis une réponse tronquée', async () => {
  const { summarize } = await import('../api/cron.js');
  const { extractSummary } = await import('../lib/scheduler.js');
  const log = [];
  const copy = await runCopy({ copy: copyCfg() }, { env: ENV, now, forceDry: true, deps: deps(log) });
  const s = summarize({ copy, passes: [{ at: 900 }, { at: 15400 }] });
  assert.equal(s.mode, 'simulation');
  assert.equal(s.leaders, '1/1');
  assert.equal(s.opened, 1);
  assert.equal(s.closed, 1);
  assert.equal(s.passes, 2);
  const body = JSON.stringify({ summary: s, copy });
  assert.deepEqual(extractSummary(body.slice(0, body.length - 40)), s);
  assert.equal(extractSummary('<html>erreur</html>'), null);
});

test('runCopy : un ordre refusé ne bloque plus une place, la plus récente passe en premier', async () => {
  const log = [];
  const markets = { MELANIA: 'MELANIAUSD', APEX: 'APEX', BTC: 'BTCUSD', ETH: 'ETHUSD' };
  const lp = Object.keys(markets).map((coin) => ({ coin, size: 1, value: 5e5 }));
  const fills = [
    { coin: 'MELANIA', time: now - 60e3, dir: 'Open Long' },
    { coin: 'APEX', time: now - 50e3, dir: 'Open Long' },
    { coin: 'BTC', time: now - 300e3, dir: 'Open Long' },
    { coin: 'ETH', time: now - 400e3, dir: 'Open Long' },
  ];
  const r = await runCopy({ copy: copyCfg({ dryRun: false, maxPositions: 2, markets }) }, {
    env: ENV, now,
    deps: {
      hlState: async () => ({ positions: lp }), hlFills: async () => fills, hlOrders: async () => [],
      capital: {
        ...fakeCapital(log),
        positions: async () => [],
        market: async (epic) => ({ epic, status: epic === 'APEX' ? 'CLOSED' : 'TRADEABLE', bid: 99, offer: 100, minSize: 0.01, maxSize: 1e6 }),
        open: async (o) => { if (o.epic === 'MELANIAUSD') throw new Error('Capital.com POST /positions → 400 : error.invalid.size'); log.push(o.epic); return { dealId: o.epic }; },
      },
    },
  });
  // APEX (la plus récente) puis MELANIA échouent : BTC puis ETH prennent leurs places
  assert.deepEqual(r.actions.filter((a) => a.type === 'open').map((a) => [a.epic, a.error ? 'échec' : 'ok']),
    [['APEX', 'échec'], ['MELANIAUSD', 'échec'], ['BTCUSD', 'ok'], ['ETHUSD', 'ok']]);
  assert.deepEqual(log, ['BTCUSD', 'ETHUSD']);
  assert.deepEqual(r.opened, ['BTCUSD', 'ETHUSD']); // identifiants mémorisés comme positions du pilote
});

test('runCopy : stop garanti exigé par le compte → nouvel essai avec un stop garanti', async () => {
  const sent = [];
  const d = { ...deps([]), hlOrders: async () => [] };
  d.capital = {
    ...d.capital,
    positions: async () => [],
    open: async (o) => { sent.push(o); if (!o.guaranteedStop) throw new Error('Capital.com POST /positions → 400 : error.vallidation.guaranteed-stop-loss.required'); return { dealId: 'G' }; },
  };
  const r = await runCopy({ copy: copyCfg({ dryRun: false }) }, { env: ENV, now, deps: d });
  const o = r.actions.find((a) => a.type === 'open');
  assert.equal(o.error, undefined);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].guaranteedStop, true);
  assert.equal(sent[1].stopLevel, 45000); // 10 % sous 50 000 $ sans stop prévu
  assert.match(o.note, /stop garanti/);
});

test('runCopy : passé l\'échéance, les ouvertures attendent le passage suivant', async () => {
  const log = [];
  const r = await runCopy({ copy: copyCfg({ dryRun: false }) }, { env: ENV, now, deps: deps(log), deadline: Date.now() - 1 });
  assert.deepEqual(log, [['close', 'D9']]); // les clôtures passent toujours
  assert.match(r.actions.find((a) => a.epic === 'BTCUSD').reason, /reporté/);
  assert.ok(r.diag.timing.total >= 0);
});


test('runCopy : un leader trop lent est reporté, les autres sont copiés', async () => {
  const slowLeader = '0x' + 'ee'.repeat(20);
  const log = [];
  const r = await runCopy({ copy: copyCfg({ dryRun: false, leaders: [LEADER, slowLeader] }) }, {
    env: ENV, now, readDeadline: Date.now() + 80,
    deps: {
      ...deps(log),
      hlState: async (addr) => { if (addr === slowLeader) await new Promise((res) => setTimeout(res, 2000)); return { positions: [{ coin: 'BTC', size: 1, value: 1e5 }] }; },
    },
  });
  assert.match(r.diag.leaderErrors[0].error, /trop lente/);
  assert.ok(log.some((l) => l[0] === 'open'));
  assert.ok(!log.some((l) => l[0] === 'close')); // aucune clôture tant qu'un leader est illisible
});

test('cron : withTimeout rend la main à l\'échéance', async () => {
  const { withTimeout } = await import('../api/cron.js');
  assert.equal(await withTimeout(new Promise(() => {}), 20, 'trop tard'), 'trop tard');
  assert.equal(await withTimeout(Promise.resolve('ok'), 1000, 'x'), 'ok');
});

test('hlFills : fenêtre courte lue par période (pas les 2 000 dernières), pages si besoin', async () => {
  const { hlFills } = await import('../js/smartmoney.js');
  const realFetch = globalThis.fetch;
  const calls = [];
  const t0 = Date.now() - 120e3;
  const fill = (i, time) => ({ hash: `h${i}`, tid: i, time, coin: 'BTC', px: '1', sz: '1', side: 'B', dir: 'Open Long' });
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const rows = body.startTime === t0
      ? Array.from({ length: 2000 }, (_, i) => fill(i, t0 + i)) // page pleine : il en reste
      : [fill(1999, t0 + 1999), fill(5000, t0 + 5000)];
    return new Response(JSON.stringify(rows), { status: 200 });
  };
  try {
    const f = await hlFills('0xabc', t0);
    assert.ok(calls.every((c) => c.type === 'userFillsByTime'));
    assert.equal(calls.length, 2);
    assert.equal(f.length, 2001); // doublon de la milliseconde charnière écarté
    assert.equal(f[0].time, t0 + 5000); // la plus récente est bien là
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('cron : nombre de passages limité par le budget Hyperliquid', async () => {
  const { hlPasses } = await import('../api/cron.js');
  const leaders = (n) => Array.from({ length: n }, (_, i) => `0x${String(i).padStart(40, '1')}`);
  const cfg = (n, wallets = 0) => ({ copy: { enabled: true, leaders: leaders(n), markets: { BTC: 'BTCUSD' }, stopsMode: 'leader' }, alerts: { wallets: Array.from({ length: wallets }, () => ({ platform: 'hyperliquid' })) } });
  assert.equal(hlPasses(cfg(2)), 3);
  assert.equal(hlPasses(cfg(14)), 1); // 14 leaders avec TP/SL : un seul passage par minute
  assert.equal(hlPasses(cfg(30)), 1); // jamais moins d'un passage
});

test('runCopy : historique d\'un leader en 429 → ses positions restent copiées, aucune clôture', async () => {
  const log = [];
  const r = await runCopy({ copy: copyCfg({ dryRun: false }) }, {
    env: ENV, now,
    deps: {
      ...deps(log),
      hlFills: async () => { throw new Error('Hyperliquid a refusé la requête (429).'); },
    },
  });
  assert.notEqual(r.status, 'erreur');
  assert.match(r.diag.leaderErrors[0].error, /historique illisible/);
  assert.ok(!log.some((l) => l[0] === 'close'));
});

test('Capital.com : journal d\'activité normalisé (ouvertures et clôtures)', async () => {
  const { normalizeActivity } = await import('../lib/capital.js');
  const o = normalizeActivity({ dateUTC: '2026-12-23T10:00:00', epic: 'BTCUSD', dealId: 'D1', source: 'USER', type: 'POSITION', status: 'ACCEPTED',
    details: { marketName: 'Bitcoin', direction: 'BUY', size: 0.01, level: 95000, stopLevel: 93000, profitLevel: 99000, currency: 'USD', actions: [{ actionType: 'POSITION_OPENED' }] } });
  assert.equal(o.time, Date.UTC(2026, 11, 23, 10));
  assert.ok(o.opened && !o.closed);
  assert.deepEqual([o.dir, o.size, o.level, o.stopLevel, o.profitLevel], ['BUY', 0.01, 95000, 93000, 99000]);
  const c = normalizeActivity({ dateUTC: '2026-12-23T11:00:00', epic: 'BTCUSD', details: { actions: [{ actionType: 'POSITION_CLOSED' }] } });
  assert.ok(c.closed && !c.opened);
});

test('CapitalClient : une seule connexion pour plusieurs passages, pause après un 429', async () => {
  _resetSessions();
  let logins = 0;
  let mode = 'ok';
  const H = (h) => ({ get: (k) => h[k] ?? null });
  const fake = async (url, init) => {
    if (url.endsWith('/session')) {
      logins++;
      if (mode === '429') return { ok: false, status: 429, headers: H({}), text: async () => '{"errorCode":"error.too-many.requests"}' };
      return { ok: true, status: 200, headers: H({ CST: `c${logins}`, 'X-SECURITY-TOKEN': 's' }), text: async () => '{}' };
    }
    if (mode === 'expired' && init.headers.CST === 'c1') return { ok: false, status: 401, headers: H({}), text: async () => '{"errorCode":"error.invalid.session.token"}' };
    return { ok: true, status: 200, headers: H({}), text: async () => '{"positions":[]}' };
  };
  // trois passages (trois clients) : une seule connexion
  for (let i = 0; i < 3; i++) await new CapitalClient(ENV, fake).positions();
  assert.equal(logins, 1);
  // session expirée côté Capital.com : reconnexion unique et requête rejouée
  mode = 'expired';
  await new CapitalClient(ENV, fake).positions();
  assert.equal(logins, 2);
  // refus 429 : pause, aucun nouvel essai pendant la pause
  _resetSessions();
  mode = '429';
  await assert.rejects(new CapitalClient(ENV, fake).positions(), /429.*pause de 1 min/);
  await assert.rejects(new CapitalClient(ENV, fake).positions(), /pause de sécurité/);
  assert.equal(logins, 3);
});

test('Telegram : signal copié détaillé, préférences et bot de secours', async () => {
  const { describeAction, normalizeNotify, tgEnv, parseConfig } = await import('../lib/server.js');
  const L = '0x1111111111111111111111111111111111111111';
  const msg = describeAction({ type: 'open', epic: 'BTCUSD', coin: 'BTC', dir: 1, size: 0.02, price: 95000, amountUsd: 1900, leaders: [L], stops: { stopLevel: 93000, profitLevel: 99000 } }, 'réel', { names: { [L]: 'Alpha' }, breakevenPips: 30 });
  assert.match(msg, /Signal copié : ACHAT BTCUSD/);
  assert.match(msg, /Alpha 0x1111…1111/);
  assert.match(msg, /Lot 0.02 @ 95/);
  assert.match(msg, /SL 93[\s\u202f]000/);
  assert.match(msg, /TP 99[\s\u202f]000/);
  assert.match(msg, /breakeven à 95[\s\u202f]030 \(\+30 pips\)/);
  assert.match(describeAction({ type: 'stops', epic: 'BTCUSD', breakeven: true, entry: 95000, stops: { stopLevel: 95000 } }, 'réel'), /Breakeven/);
  // préférences : tout activé par défaut, bot de secours validé
  assert.deepEqual(normalizeNotify(undefined), { leaders: true, signals: true, closes: true });
  const n = normalizeNotify({ signals: false, tg: { token: '123456:ABCdefGHIjklMNOpqrSTUvwx', chat: '987654321' } });
  assert.equal(n.signals, false);
  assert.deepEqual(n.tg, { token: '123456:ABCdefGHIjklMNOpqrSTUvwx', chat: '987654321' });
  assert.equal(normalizeNotify({ tg: { token: 'nope', chat: '1' } }).tg, undefined);
  const cfg = parseConfig({ notify: n });
  assert.equal(tgEnv(cfg, {}).TELEGRAM_CHAT_ID, '987654321');
  assert.equal(tgEnv(cfg, { TELEGRAM_BOT_TOKEN: 'v', TELEGRAM_CHAT_ID: 'c' }).TELEGRAM_BOT_TOKEN, 'v');
});

test('Telegram : nombre de leaders copiés', async () => {
  const { describeAuto } = await import('../lib/autopilot.js');
  const m = (i) => ({ address: `0x${String(i).repeat(40)}`, name: `T${i}`, roiMonth: 0.2, roiWeek: 0.05, pnlDay: 100, accountValue: 2e5 });
  assert.match(describeAuto({ searched: true, changed: true, reason: 'sélection hebdomadaire', team: [m(1), m(2), m(3)] }), /3 leaders copiés .* vote 2 sur 3/);
  assert.match(describeAuto({ searched: true, changed: true, reason: 'inactivité', team: [m(1), m(2)] }), /2 leaders copiés/);
  assert.match(describeAuto({ searched: true, changed: true, reason: 'x', team: [m(1)] }), /1 leader copié/);
});

test('stop suiveur : dès +60 pips, 50 % du gain verrouillé, jamais relâché', async () => {
  const { trailLevel } = await import('../lib/server.js');
  const long = { dir: 1, level: 90000, stopLevel: 90000, bid: 90050, offer: 90051 };
  assert.equal(trailLevel(long, 60), null); // +50 pips : pas encore
  assert.equal(trailLevel({ ...long, bid: 90100 }, 60), 90050); // +100 → stop à +50
  assert.equal(trailLevel({ ...long, bid: 90100, stopLevel: 90045 }, 60), null); // gain de 5 < 7,5 pips : pas d'appel
  assert.equal(trailLevel({ ...long, bid: 90100, stopLevel: 90060 }, 60), null); // jamais en arrière
  const short = { dir: -1, level: 1.1, stopLevel: 1.1, bid: 1.0919, offer: 1.092 }; // EUR/USD, +80 pips
  assert.equal(trailLevel(short, 60), 1.096);
  assert.equal(trailLevel({ ...long, trailing: true, bid: 91000 }, 60), null);
  // dans runCopy : le stop suiveur remonte le stop du leader
  const calls = [];
  const capital = {
    positions: async () => [{ dealId: 'D1', epic: 'BTCUSD', dir: 1, size: 0.01, level: 90000, bid: 90200, offer: 90201, stopLevel: 88000, profitLevel: null, trailing: false }],
    updateStops: async (id, u) => { calls.push([id, u]); return true; },
  };
  const r = await runCopy({ copy: { enabled: true, leaders: [LEADER], markets: { BTC: 'BTCUSD' }, owned: ['D1'] } }, { env: ENV, now, deps: { capital, hlOrders: async () => [], hlState: async () => ({ accountValue: 1e6, positions: [{ coin: 'BTC', size: 1, value: 9e4 }] }), hlFills: async () => [] } });
  assert.deepEqual(calls, [['D1', { stopLevel: 90100 }]]);
  assert.ok(r.actions.some((a) => a.trail));
});

test('cron : passages répartis à 0, 20 et 40 s, les deux derniers en arrière-plan', async () => {
  const { spreadPasses, vercelWaitUntil, summarize } = await import('../api/cron.js');
  let clock = 1_000_000;
  const t0 = clock;
  const at = [];
  const runPass = async (i) => { at.push([i, clock - t0]); clock += 3000; return true; };
  const sleep = async (ms) => { clock += ms; };
  const kept = [];
  const bgWait = (p) => kept.push(p);
  const r = await spreadPasses({ passes: 3, t0, period: 20000, end: t0 + 25000, bgEnd: t0 + 56000, bgWait, runPass, lastMs: () => 3000, now: () => clock, sleep });
  // la réponse peut partir après le premier passage : les deux suivants sont confiés à waitUntil
  assert.equal(r.background, 2);
  assert.equal(at[0][0], 0);
  await r.rest;
  assert.deepEqual(at, [[0, 0], [1, 20000], [2, 40000]]);
  assert.equal(summarize({ copy: {}, passes: [{ at: 900 }], background: 2 }).passes, 3);

  // sans waitUntil : repli sur 0 / 10 / 20 s dans les 25 s de l'appel (le 3e seulement s'il tient)
  clock = t0; at.length = 0;
  const r2 = await spreadPasses({ passes: 3, t0, period: 10000, end: t0 + 25000, bgEnd: t0 + 56000, bgWait: null, runPass, lastMs: () => 3000, now: () => clock, sleep });
  assert.equal(r2.background, 0);
  assert.deepEqual(at, [[0, 0], [1, 10000]]);

  // un passage lent ne déborde pas de la fonction (56 s) ; une erreur arrête la suite
  clock = t0; at.length = 0;
  const slow = async (i) => { at.push([i, clock - t0]); clock += 15000; return true; };
  await (await spreadPasses({ passes: 3, t0, period: 20000, end: t0 + 25000, bgEnd: t0 + 56000, bgWait, runPass: slow, lastMs: () => 15000, now: () => clock, sleep })).rest;
  assert.deepEqual(at.map((x) => x[0]), [0, 1]);
  clock = t0; at.length = 0;
  const r3 = await spreadPasses({ passes: 3, t0, period: 20000, end: t0 + 25000, bgEnd: t0 + 56000, bgWait, runPass: async (i) => { at.push(i); return false; }, now: () => clock, sleep });
  assert.equal(r3.background, 0);

  // waitUntil de Vercel détecté via le contexte de requête
  assert.equal(vercelWaitUntil(), null);
  const sym = Symbol.for('@vercel/request-context');
  const got = [];
  globalThis[sym] = { get: () => ({ waitUntil: (p) => got.push(p) }) };
  try { vercelWaitUntil()(Promise.resolve(1)); assert.equal(got.length, 1); } finally { delete globalThis[sym]; }
});

test('positions ouvertes à la main : jamais fermées (clôture ou retournement du leader) ni modifiées', async () => {
  const mine = [
    { dealId: 'D1', epic: 'BTCUSD', dir: 1, size: 0.01, level: 90000, bid: 90200, offer: 90201, stopLevel: 88000 },
    { dealId: 'MAIN1', epic: 'BTCUSD', dir: 1, size: 0.44, level: 90000, bid: 90200, offer: 90201, stopLevel: 88000 },
  ];
  const copy = copyCfg({ markets: { BTC: 'BTCUSD' }, owned: ['D1'] });
  // le leader vient de clôturer : seule la position du pilote est fermée
  let acts = planCopy({ copy, leaderPositions: [], leaderFills: [{ coin: 'BTC', time: now - 30e3, dir: 'Close Long' }], mine, now });
  assert.deepEqual(acts.filter((a) => a.type === 'close').map((a) => a.dealId), ['D1']);
  assert.ok(acts.some((a) => a.manual === 1 && /jamais fermée/.test(a.reason)));
  // le leader se retourne : idem
  acts = planCopy({ copy, leaderPositions: [{ coin: 'BTC', size: -1, value: -9e4, account: 1e6 }], leaderFills: [], mine, now });
  assert.deepEqual(acts.filter((a) => a.type === 'close').map((a) => a.dealId), ['D1']);
  // stop suiveur : seule la position du pilote est modifiée
  const log = [];
  const capital = { ...fakeCapital(log), positions: async () => mine.map((p) => ({ ...p, bid: 90100, offer: 90101 })), updateStops: async (id, u) => { log.push(['stops', id, u]); } };
  await runCopy({ copy: { ...copy, dryRun: false } }, { env: ENV, now, deps: { capital, hlOrders: async () => [], hlState: async () => ({ accountValue: 1e6, positions: [{ coin: 'BTC', size: 1, value: 9e4 }] }), hlFills: async () => [] } });
  assert.deepEqual(log.filter((l) => l[0] === 'stops').map((l) => l[1]), ['D1']);
});
