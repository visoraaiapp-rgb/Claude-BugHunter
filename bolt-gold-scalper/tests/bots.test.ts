// node --test --experimental-strip-types tests/bots.test.ts
// Bots GBP/USD, Nasdaq 100 et S&P 500 : mêmes tests de bout en bout pour chacun, avec une fausse API Capital.com.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GBPUSD_BOT, GBPUSD_DEFAULTS, runGbpUsdTick } from '../bots/gbpusd.ts';
import { loadBotConfig } from '../bots/runBot.ts';
import { runUs100Tick, US100_BOT, US100_DEFAULTS } from '../bots/us100.ts';
import { runUs500Tick, US500_BOT, US500_DEFAULTS } from '../bots/us500.ts';
import { GOLD_DEFAULTS } from '../gold/config.ts';
import type { Candle } from '../gold/indicators.ts';
import { goldSignal, HOUR_MS } from '../gold/strategy.ts';

const T0 = Date.UTC(2026, 11, 8, 14, 0);   // mardi 8 déc. 2026, 14:00 UTC
const AT = new Date(T0 + 2 * 60_000);      // 2 min après la clôture de la bougie signal

const MARKETS = [
  { run: runGbpUsdTick, bot: GBPUSD_BOT, d: GBPUSD_DEFAULTS, epic: 'GBPUSD', name: 'GBP/USD', price: 1.27, spread: 0.00014, wide: 0.0005, decimals: 5, minSize: 100, bigMin: 100_000, minStop: 0.0005 },
  { run: runUs100Tick, bot: US100_BOT, d: US100_DEFAULTS, epic: 'US100', name: 'US Tech 100', price: 24_000, spread: 1.8, wide: 5, decimals: 1, minSize: 0.01, bigMin: 1, minStop: 5 },
  { run: runUs500Tick, bot: US500_BOT, d: US500_DEFAULTS, epic: 'US500', name: 'US 500', price: 6_500, spread: 0.5, wide: 2, decimals: 2, minSize: 0.01, bigMin: 5, minStop: 2 },
];

function hours(closes: number[], wick: number): Candle[] {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { time: T0 - (closes.length - i) * HOUR_MS, open: o, high: Math.max(o, c) + wick, low: Math.min(o, c) - wick, close: c };
  });
}

/** Tendance coupée juste sur un croisement MACD dans le sens de la tendance, à l'échelle du marché. */
function crossSeries(m: typeof MARKETS[number], dir: 1 | -1) {
  const p = m.price;
  const all = Array.from({ length: 600 }, (_, i) => p + dir * i * p * 0.0002 + Math.sin(i / 6) * p * 0.003);
  for (let n = 260; n <= all.length; n++) {
    if (goldSignal(m.d, hours(all.slice(0, n), p * 0.0002)).dir === dir) return all.slice(0, n);
  }
  throw new Error('aucun croisement trouvé');
}

function fakeCapital(m: typeof MARKETS[number], opts: { positions?: unknown[]; transactions?: unknown[]; spread?: number; minSize?: number; dir?: 1 | -1 } = {}) {
  const closes = crossSeries(m, opts.dir ?? 1);
  const h1 = hours(closes, m.price * 0.0002);
  const last = closes[closes.length - 1];
  const half = (opts.spread ?? m.spread) / 2;
  // la bougie en cours (ouverte à T0) est renvoyée par l'API et doit être ignorée
  const api = [...h1, { ...h1[h1.length - 1], time: T0, close: last * 0.98 }].map((b) => ({
    snapshotTimeUTC: new Date(b.time).toISOString().slice(0, 19),
    openPrice: { bid: b.open - half, ask: b.open + half },
    highPrice: { bid: b.high - half, ask: b.high + half },
    lowPrice: { bid: b.low - half, ask: b.low + half },
    closePrice: { bid: b.close - half, ask: b.close + half },
  }));
  const calls: { method: string; url: string; body?: any }[] = [];
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const method = init.method || 'GET';
    calls.push({ method, url, body: init.body ? JSON.parse(init.body) : undefined });
    const u = new URL(url);
    const json = (j: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(j), { headers });
    if (u.pathname.endsWith('/session')) return json({}, { CST: 'c', 'X-SECURITY-TOKEN': 's' });
    if (u.pathname.endsWith(`/markets/${m.epic}`)) {
      return json({
        snapshot: { marketStatus: 'TRADEABLE', bid: last - half, offer: last + half, decimalPlacesFactor: m.decimals },
        dealingRules: { minDealSize: { value: opts.minSize ?? m.minSize }, maxDealSize: { value: 1e7 }, minStopOrProfitDistance: { unit: 'POINTS', value: m.minStop } },
      });
    }
    if (u.pathname.endsWith(`/prices/${m.epic}`)) {
      assert.equal(u.searchParams.get('resolution'), 'HOUR');
      return json({ prices: api });
    }
    if (u.pathname.endsWith('/positions') && method === 'GET') return json({ positions: opts.positions || [] });
    if (u.pathname.endsWith('/positions') && method === 'POST') return json({ dealReference: 'ref1' });
    if (u.pathname.includes('/positions/') && method === 'DELETE') return json({ dealReference: 'ref2' });
    if (u.pathname.includes('/confirms/')) return json({ dealStatus: 'ACCEPTED', dealId: 'D1', level: last + half, affectedDeals: [{ dealId: 'D1' }] });
    if (u.pathname.endsWith('/accounts')) return json({ accounts: [{ preferred: true, currency: 'USD', balance: { balance: 10_000 } }] });
    if (u.pathname.endsWith('/history/transactions')) return json({ transactions: opts.transactions || [] });
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  return { calls, entry: last + half, bid: last - half };
}

const CREDS = { CAPITAL_ENV: 'live', CAPITAL_API_KEY: 'k', CAPITAL_IDENTIFIER: 'i', CAPITAL_PASSWORD: 'p' };
const posted = (calls: { method: string; url: string }[]) => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/positions'));
const tx = (name: string, pnl: number, t: number) => ({ transactionType: 'TRADE', instrumentName: name, size: String(pnl), dateUtc: new Date(t).toISOString().slice(0, 19) });
const pos = (epic: string, level: number, h: number, id = 'D9') => ({ market: { epic }, position: { dealId: id, direction: 'BUY', size: 1, level, createdDateUTC: new Date(T0 - h * HOUR_MS).toISOString().slice(0, 19) } });

test('noms des instruments dans l\'historique : chaque bot ne compte que ses propres trades', () => {
  const names = ['GBP/USD', 'US Tech 100', 'US 500'];
  const bots = [GBPUSD_BOT, US100_BOT, US500_BOT];
  bots.forEach((b, i) => names.forEach((n, j) => assert.equal(b.nameMatch.test(n), i === j, `${b.prefix} / ${n}`)));
  for (const b of bots) for (const n of ['Gold', 'Germany 40', 'Silver', 'EUR/USD']) assert.ok(!b.nameMatch.test(n), `${b.prefix} / ${n}`);
});

for (const m of MARKETS) {
  const P = m.bot.prefix;
  const ENV = { ...CREDS, [`${P}_BOT_ENABLED`]: 'true' };

  test(`${P} : config = règles du bot or, marché propre, surcharges ${P}_* uniquement`, () => {
    assert.equal(m.d.EPIC, m.epic);
    for (const k of ['MACD_FAST', 'MACD_SLOW', 'MACD_SIGNAL', 'TREND_EMA', 'SL_PCT', 'TP_PCT', 'MAX_HOLD_H', 'ENTRY_WINDOW_MIN', 'RISK_PCT'] as const) {
      assert.equal(m.d[k], GOLD_DEFAULTS[k], k);
    }
    assert.deepEqual(Object.keys(m.d).sort(), Object.keys(GOLD_DEFAULTS).sort());
    assert.ok(m.spread < m.d.MAX_SPREAD && m.wide > m.d.MAX_SPREAD);   // spread habituel accepté, spread de nuit refusé
    const c = loadBotConfig(m.bot, { [`${P}_RISK_PCT`]: '0.25', GOLD_RISK_PCT: '1', DAX_EPIC: 'X' });
    assert.deepEqual([c.RISK_PCT, c.EPIC], [0.25, m.epic]);
    assert.throws(() => loadBotConfig(m.bot, { [`${P}_SL_PCT`]: 'abc' }));
  });

  test(`${P} : arrêt si ${P}_BOT_ENABLED ≠ true (même si les autres bots sont activés)`, async () => {
    const { calls } = fakeCapital(m);
    const r: any = await m.run({ ...CREDS, GOLD_BOT_ENABLED: 'true', DAX_BOT_ENABLED: 'true' }, AT);
    assert.equal(r.status, 'off');
    assert.equal(calls.length, 0);
  });

  test(`${P} : achat sur le compte réel, stop 0,7 %, objectif 1,4 %, 0,5 % de risque`, async () => {
    const { calls, entry } = fakeCapital(m);
    const r: any = await m.run(ENV, AT);
    assert.equal(r.status, 'opened', JSON.stringify(r));
    assert.equal(r.mode, 'RÉEL');
    assert.equal(r.bot, m.bot.bot);
    assert.ok(calls[0].url.startsWith('https://api-capital.backend-capital.com'));
    const order = posted(calls)[0].body;
    assert.equal(order.epic, m.epic);
    assert.equal(order.direction, 'BUY');
    const tol = 2 * 10 ** -m.decimals;
    assert.ok(Math.abs(order.stopLevel - entry * 0.993) < tol, `${order.stopLevel} vs ${entry * 0.993}`);
    assert.ok(Math.abs(order.profitLevel - entry * 1.014) < tol, `${order.profitLevel} vs ${entry * 1.014}`);
    assert.ok(r.order.risk <= 50.01 && r.order.risk > 45, String(r.order.risk));   // 0,5 % de 10 000
  });

  test(`${P} : vente sur croisement baissier sous l'EMA 200`, async () => {
    const { calls, bid } = fakeCapital(m, { dir: -1 });
    const r: any = await m.run(ENV, AT);
    assert.equal(r.status, 'opened', JSON.stringify(r));
    const order = posted(calls)[0].body;
    assert.equal(order.direction, 'SELL');
    assert.ok(Math.abs(order.stopLevel - bid * 1.007) < 2 * 10 ** -m.decimals);
  });

  test(`${P} : simulation sans ordre`, async () => {
    const { calls } = fakeCapital(m);
    const r: any = await m.run({ ...ENV, [`${P}_DRY_RUN`]: 'true' }, AT);
    assert.equal(r.status, 'signal');
    assert.equal(r.mode, 'RÉEL (simulation)');
    assert.equal(posted(calls).length, 0);
  });

  test(`${P} : spread trop large → pas d'ordre`, async () => {
    const { calls } = fakeCapital(m, { spread: m.wide });
    const r: any = await m.run(ENV, AT);
    assert.match(r.message, /spread trop large/);
    assert.equal(posted(calls).length, 0);
  });

  test(`${P} : trop tard après la clôture de la bougie`, async () => {
    const { calls } = fakeCapital(m);
    const r: any = await m.run(ENV, new Date(T0 + 25 * 60_000));
    assert.equal(r.status, 'wait');
    assert.equal(posted(calls).length, 0);
  });

  test(`${P} : une seule entrée par bougie, les trades des autres marchés ne comptent pas`, async () => {
    let f = fakeCapital(m, { transactions: [tx(m.name, -30, T0 + 60_000)] });
    let r: any = await m.run(ENV, AT);
    assert.equal(r.message, 'déjà tradé sur cette bougie');
    assert.equal(posted(f.calls).length, 0);
    f = fakeCapital(m, { transactions: [tx('Gold', -30, T0 + 60_000), tx('Germany 40', -300, T0 - HOUR_MS)] });
    r = await m.run(ENV, AT);
    assert.equal(r.status, 'opened', JSON.stringify(r));
  });

  test(`${P} : perte max du jour sur ce marché bloque les entrées`, async () => {
    const { calls } = fakeCapital(m, { transactions: [tx(m.name, -250, T0 - 3 * HOUR_MS)] });
    const r: any = await m.run(ENV, AT);
    assert.equal(r.status, 'blocked');
    assert.equal(posted(calls).length, 0);
  });

  test(`${P} : position suivie, clôturée après 48 h ; celle d'un autre marché ignorée`, async () => {
    let f = fakeCapital(m, { positions: [pos(m.epic, m.price, 5)] });
    let r: any = await m.run(ENV, AT);
    assert.equal(r.status, 'managing');
    assert.ok(!f.calls.some((c) => c.method === 'DELETE'));
    f = fakeCapital(m, { positions: [pos(m.epic, m.price, 48)] });
    r = await m.run(ENV, AT);
    assert.ok(f.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/positions/D9')));
    f = fakeCapital(m, { positions: [pos('GOLD', 4000, 60, 'G1')] });
    r = await m.run(ENV, AT);
    assert.equal(r.status, 'opened', JSON.stringify(r));
    assert.ok(!f.calls.some((c) => c.method === 'DELETE'));
  });

  test(`${P} : solde trop petit pour la taille minimale → aucun ordre, solde nécessaire indiqué`, async () => {
    const { calls } = fakeCapital(m, { minSize: m.bigMin });
    const r: any = await m.run(ENV, AT);
    assert.equal(r.status, 'skip', JSON.stringify(r));
    assert.match(r.message, /solde d'environ \d+ USD/);
    assert.equal(posted(calls).length, 0);
  });
}
