// node --test --experimental-strip-types tests/silver.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SILVER_DEFAULTS, loadSilverConfig } from '../silver/config.ts';
import { SILVER_NAME, runSilverTick } from '../silver/runTick.ts';
import { GOLD_DEFAULTS } from '../gold/config.ts';
import type { Candle } from '../gold/indicators.ts';
import { goldSignal, HOUR_MS } from '../gold/strategy.ts';

const T0 = Date.UTC(2026, 11, 8, 14, 0);   // mardi 8 déc. 2026, 14:00 UTC
const AT = new Date(T0 + 2 * 60_000);      // 2 min après la clôture de la bougie signal

function hours(closes: number[], end = T0): Candle[] {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { time: end - (closes.length - i) * HOUR_MS, open: o, high: Math.max(o, c) + 0.01, low: Math.min(o, c) - 0.01, close: c };
  });
}

/** Tendance de l'argent (~45 $) coupée juste sur un croisement MACD dans le sens de la tendance. */
function crossSeries(dir: 1 | -1) {
  const all = Array.from({ length: 600 }, (_, i) => 45 + dir * i * 0.01 + Math.sin(i / 6) * 0.15);
  for (let n = 260; n <= all.length; n++) {
    if (goldSignal(SILVER_DEFAULTS, hours(all.slice(0, n))).dir === dir) return all.slice(0, n);
  }
  throw new Error('aucun croisement trouvé');
}

test('config argent : mêmes règles que l\'or, marché et spread propres, surcharges SILVER_*', () => {
  assert.equal(SILVER_DEFAULTS.EPIC, 'SILVER');
  assert.equal(SILVER_DEFAULTS.MAX_SPREAD, 0.05);
  for (const k of ['MACD_FAST', 'MACD_SLOW', 'MACD_SIGNAL', 'TREND_EMA', 'SL_PCT', 'TP_PCT', 'MAX_HOLD_H', 'ENTRY_WINDOW_MIN'] as const) {
    assert.equal(SILVER_DEFAULTS[k], GOLD_DEFAULTS[k], k);
  }
  assert.deepEqual(Object.keys(SILVER_DEFAULTS).sort(), Object.keys(GOLD_DEFAULTS).sort());
  const c = loadSilverConfig({ SILVER_RISK_PCT: '0.25', GOLD_RISK_PCT: '1', SILVER_EPIC: 'SILVER2' });
  assert.deepEqual([c.RISK_PCT, c.EPIC], [0.25, 'SILVER2']);       // GOLD_* n'a aucun effet sur l'argent
  assert.throws(() => loadSilverConfig({ SILVER_SL_PCT: 'abc' }));
});

test('nom de l\'instrument argent dans l\'historique', () => {
  assert.ok(SILVER_NAME.test('Silver'));
  assert.ok(!SILVER_NAME.test('Gold'));
  assert.ok(!SILVER_NAME.test('Germany 40'));
});

// ── Passe complète avec une fausse API Capital.com ──────────────────────────

function fakeCapital(opts: { positions?: unknown[]; transactions?: unknown[]; spread?: number; minSize?: number; dir?: 1 | -1 } = {}) {
  const closes = crossSeries(opts.dir ?? 1);
  const h1 = hours(closes);
  const last = closes[closes.length - 1];
  const half = (opts.spread ?? 0.025) / 2;
  // la bougie en cours (ouverte à T0) est renvoyée par l'API et doit être ignorée
  const api = [...h1, { ...h1[h1.length - 1], time: T0, close: last - 0.6 }].map((b) => ({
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
    if (u.pathname.endsWith('/markets/SILVER')) {
      return json({
        snapshot: { marketStatus: 'TRADEABLE', bid: last - half, offer: last + half, decimalPlacesFactor: 3 },
        dealingRules: { minDealSize: { value: opts.minSize ?? 0.01 }, maxDealSize: { value: 5000 }, minStopOrProfitDistance: { unit: 'POINTS', value: 0.05 } },
      });
    }
    if (u.pathname.endsWith('/prices/SILVER')) {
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

const ENV = { SILVER_BOT_ENABLED: 'true', CAPITAL_ENV: 'live', CAPITAL_API_KEY: 'k', CAPITAL_IDENTIFIER: 'i', CAPITAL_PASSWORD: 'p' };
const posted = (calls: { method: string; url: string }[]) => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/positions'));
const tx = (name: string, pnl: number, t: number) => ({ transactionType: 'TRADE', instrumentName: name, size: String(pnl), dateUtc: new Date(t).toISOString().slice(0, 19) });

test('argent : arrêt si SILVER_BOT_ENABLED ≠ true (même si le bot or est activé)', async () => {
  const { calls } = fakeCapital();
  const r: any = await runSilverTick({ ...ENV, SILVER_BOT_ENABLED: 'false', GOLD_BOT_ENABLED: 'true' }, AT);
  assert.equal(r.status, 'off');
  assert.equal(calls.length, 0);
});

test('argent : achat sur le compte réel, stop 0,7 % et objectif 1,4 %, epic SILVER', async () => {
  const { calls, entry } = fakeCapital();
  const r: any = await runSilverTick(ENV, AT);
  assert.equal(r.status, 'opened', JSON.stringify(r));
  assert.equal(r.mode, 'RÉEL');
  assert.equal(r.bot, 'ARGENT');
  assert.ok(calls[0].url.startsWith('https://api-capital.backend-capital.com'));
  const order = posted(calls)[0].body;
  assert.equal(order.epic, 'SILVER');
  assert.equal(order.direction, 'BUY');
  assert.ok(Math.abs(order.stopLevel - entry * (1 - 0.007)) < 0.002);
  assert.ok(Math.abs(order.profitLevel - entry * (1 + 0.014)) < 0.002);
  assert.ok(r.order.risk <= 50.01 && r.order.risk > 45, String(r.order.risk));   // 0,5 % de 10 000
});

test('argent : vente sur croisement baissier sous l\'EMA 200', async () => {
  const { calls, bid } = fakeCapital({ dir: -1 });
  const r: any = await runSilverTick(ENV, AT);
  assert.equal(r.status, 'opened', JSON.stringify(r));
  const order = posted(calls)[0].body;
  assert.equal(order.direction, 'SELL');
  assert.ok(Math.abs(order.stopLevel - bid * 1.007) < 0.002);
});

test('argent : simulation sans ordre', async () => {
  const { calls } = fakeCapital();
  const r: any = await runSilverTick({ ...ENV, SILVER_DRY_RUN: 'true', GOLD_DRY_RUN: 'false' }, AT);
  assert.equal(r.status, 'signal');
  assert.equal(r.mode, 'RÉEL (simulation)');
  assert.equal(posted(calls).length, 0);
});

test('argent : spread trop large', async () => {
  const { calls } = fakeCapital({ spread: 0.08 });
  const r: any = await runSilverTick(ENV, AT);
  assert.match(r.message, /spread trop large/);
  assert.equal(posted(calls).length, 0);
});

test('argent : trop tard après la clôture de la bougie', async () => {
  const { calls } = fakeCapital();
  const r: any = await runSilverTick(ENV, new Date(T0 + 25 * 60_000));
  assert.equal(r.status, 'wait');
  assert.equal(posted(calls).length, 0);
});

test('argent : une seule entrée par bougie, les trades sur l\'or ne comptent pas', async () => {
  let f = fakeCapital({ transactions: [tx('Silver', -30, T0 + 60_000)] });
  let r: any = await runSilverTick(ENV, AT);
  assert.equal(r.message, 'déjà tradé sur cette bougie');
  assert.equal(posted(f.calls).length, 0);
  f = fakeCapital({ transactions: [tx('Gold', -30, T0 + 60_000), tx('Gold', -300, T0 - HOUR_MS)] });
  r = await runSilverTick(ENV, AT);
  assert.equal(r.status, 'opened', JSON.stringify(r));
});

test('argent : perte max du jour sur l\'argent bloque les entrées', async () => {
  const { calls } = fakeCapital({ transactions: [tx('Silver', -250, T0 - 3 * HOUR_MS)] });
  const r: any = await runSilverTick(ENV, AT);
  assert.equal(r.status, 'blocked');
  assert.equal(posted(calls).length, 0);
});

test('argent : position ouverte suivie, clôturée après 48 h', async () => {
  const pos = (h: number) => [{ market: { epic: 'SILVER' }, position: { dealId: 'D9', direction: 'BUY', size: 150, level: 45, createdDateUTC: new Date(T0 - h * HOUR_MS).toISOString().slice(0, 19) } }];
  let f = fakeCapital({ positions: pos(5) });
  let r: any = await runSilverTick(ENV, AT);
  assert.equal(r.status, 'managing');
  assert.ok(!f.calls.some((c) => c.method === 'DELETE'));
  f = fakeCapital({ positions: pos(48) });
  r = await runSilverTick(ENV, AT);
  assert.ok(f.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/positions/D9')));
});

test('argent : une position sur l\'or n\'empêche pas l\'argent', async () => {
  const gold = [{ market: { epic: 'GOLD' }, position: { dealId: 'G1', direction: 'BUY', size: 1, level: 4000, createdDateUTC: new Date(T0 - HOUR_MS).toISOString().slice(0, 19) } }];
  const { calls } = fakeCapital({ positions: gold });
  const r: any = await runSilverTick(ENV, AT);
  assert.equal(r.status, 'opened', JSON.stringify(r));
  assert.ok(!calls.some((c) => c.method === 'DELETE'));
});

test('argent : solde trop petit pour la taille minimale → aucun ordre, solde nécessaire indiqué', async () => {
  const { calls } = fakeCapital({ minSize: 500 });
  const r: any = await runSilverTick(ENV, AT);
  assert.equal(r.status, 'skip');
  assert.match(r.message, /solde d'environ \d+ USD/);
  assert.equal(posted(calls).length, 0);
});
