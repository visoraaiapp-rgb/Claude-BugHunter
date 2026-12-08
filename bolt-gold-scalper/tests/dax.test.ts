// node --test --experimental-strip-types tests/dax.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAX_DEFAULTS, loadDaxConfig } from '../dax/config.ts';
import { DAX_NAME, runDaxTick } from '../dax/runTick.ts';
import { GOLD_DEFAULTS } from '../gold/config.ts';
import type { Candle } from '../gold/indicators.ts';
import { goldSignal, HOUR_MS } from '../gold/strategy.ts';

const T0 = Date.UTC(2026, 11, 8, 14, 0);   // mardi 8 déc. 2026, 14:00 UTC
const AT = new Date(T0 + 2 * 60_000);      // 2 min après la clôture de la bougie signal

function hours(closes: number[], end = T0): Candle[] {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { time: end - (closes.length - i) * HOUR_MS, open: o, high: Math.max(o, c) + 5, low: Math.min(o, c) - 5, close: c };
  });
}

/** Tendance du DAX (~24 000 points) coupée juste sur un croisement MACD dans le sens de la tendance. */
function crossSeries(dir: 1 | -1) {
  const all = Array.from({ length: 600 }, (_, i) => 24_000 + dir * i * 5 + Math.sin(i / 6) * 70);
  for (let n = 260; n <= all.length; n++) {
    if (goldSignal(DAX_DEFAULTS, hours(all.slice(0, n))).dir === dir) return all.slice(0, n);
  }
  throw new Error('aucun croisement trouvé');
}

test('config DAX : mêmes règles que l\'or, marché et spread propres, surcharges DAX_*', () => {
  assert.equal(DAX_DEFAULTS.EPIC, 'DE40');
  assert.equal(DAX_DEFAULTS.MAX_SPREAD, 4);
  for (const k of ['MACD_FAST', 'MACD_SLOW', 'MACD_SIGNAL', 'TREND_EMA', 'SL_PCT', 'TP_PCT', 'MAX_HOLD_H', 'ENTRY_WINDOW_MIN'] as const) {
    assert.equal(DAX_DEFAULTS[k], GOLD_DEFAULTS[k], k);
  }
  assert.deepEqual(Object.keys(DAX_DEFAULTS).sort(), Object.keys(GOLD_DEFAULTS).sort());
  const c = loadDaxConfig({ DAX_RISK_PCT: '0.25', GOLD_RISK_PCT: '1', DAX_EPIC: 'DE40X' });
  assert.deepEqual([c.RISK_PCT, c.EPIC], [0.25, 'DE40X']);       // GOLD_* n'a aucun effet sur le DAX
  assert.throws(() => loadDaxConfig({ DAX_SL_PCT: 'abc' }));
});

test('nom de l\'instrument DAX dans l\'historique', () => {
  assert.ok(DAX_NAME.test('Germany 40'));
  assert.ok(!DAX_NAME.test('Gold'));
});

// ── Passe complète avec une fausse API Capital.com ──────────────────────────

function fakeCapital(opts: { positions?: unknown[]; transactions?: unknown[]; spread?: number; minSize?: number; dir?: 1 | -1 } = {}) {
  const closes = crossSeries(opts.dir ?? 1);
  const h1 = hours(closes);
  const last = closes[closes.length - 1];
  const half = (opts.spread ?? 1.4) / 2;
  // la bougie en cours (ouverte à T0) est renvoyée par l'API et doit être ignorée
  const api = [...h1, { ...h1[h1.length - 1], time: T0, close: last - 300 }].map((b) => ({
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
    if (u.pathname.endsWith('/markets/DE40')) {
      return json({
        snapshot: { marketStatus: 'TRADEABLE', bid: last - half, offer: last + half, decimalPlacesFactor: 1 },
        dealingRules: { minDealSize: { value: opts.minSize ?? 0.01 }, maxDealSize: { value: 200 }, minStopOrProfitDistance: { unit: 'POINTS', value: 5 } },
      });
    }
    if (u.pathname.endsWith('/prices/DE40')) {
      assert.equal(u.searchParams.get('resolution'), 'HOUR');
      return json({ prices: api });
    }
    if (u.pathname.endsWith('/positions') && method === 'GET') return json({ positions: opts.positions || [] });
    if (u.pathname.endsWith('/positions') && method === 'POST') return json({ dealReference: 'ref1' });
    if (u.pathname.includes('/positions/') && method === 'DELETE') return json({ dealReference: 'ref2' });
    if (u.pathname.includes('/confirms/')) return json({ dealStatus: 'ACCEPTED', dealId: 'D1', level: last + half, affectedDeals: [{ dealId: 'D1' }] });
    if (u.pathname.endsWith('/accounts')) return json({ accounts: [{ preferred: true, currency: 'EUR', balance: { balance: 10_000 } }] });
    if (u.pathname.endsWith('/history/transactions')) return json({ transactions: opts.transactions || [] });
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  return { calls, entry: last + half, bid: last - half };
}

const ENV = { DAX_BOT_ENABLED: 'true', CAPITAL_ENV: 'live', CAPITAL_API_KEY: 'k', CAPITAL_IDENTIFIER: 'i', CAPITAL_PASSWORD: 'p' };
const posted = (calls: { method: string; url: string }[]) => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/positions'));
const tx = (name: string, pnl: number, t: number) => ({ transactionType: 'TRADE', instrumentName: name, size: String(pnl), dateUtc: new Date(t).toISOString().slice(0, 19) });

test('DAX : arrêt si DAX_BOT_ENABLED ≠ true (même si le bot or est activé)', async () => {
  const { calls } = fakeCapital();
  const r: any = await runDaxTick({ ...ENV, DAX_BOT_ENABLED: 'false', GOLD_BOT_ENABLED: 'true' }, AT);
  assert.equal(r.status, 'off');
  assert.equal(calls.length, 0);
});

test('DAX : achat sur le compte réel, stop 0,7 % et objectif 1,4 %, epic DE40', async () => {
  const { calls, entry } = fakeCapital();
  const r: any = await runDaxTick(ENV, AT);
  assert.equal(r.status, 'opened', JSON.stringify(r));
  assert.equal(r.mode, 'RÉEL');
  assert.equal(r.bot, 'DAX');
  assert.ok(calls[0].url.startsWith('https://api-capital.backend-capital.com'));
  const order = posted(calls)[0].body;
  assert.equal(order.epic, 'DE40');
  assert.equal(order.direction, 'BUY');
  assert.ok(Math.abs(order.stopLevel - entry * (1 - 0.007)) < 0.1);
  assert.ok(Math.abs(order.profitLevel - entry * (1 + 0.014)) < 0.1);
  assert.ok(r.order.risk <= 50.01 && r.order.risk > 45, String(r.order.risk));   // 0,5 % de 10 000
});

test('DAX : vente sur croisement baissier sous l\'EMA 200', async () => {
  const { calls, bid } = fakeCapital({ dir: -1 });
  const r: any = await runDaxTick(ENV, AT);
  assert.equal(r.status, 'opened', JSON.stringify(r));
  const order = posted(calls)[0].body;
  assert.equal(order.direction, 'SELL');
  assert.ok(Math.abs(order.stopLevel - bid * 1.007) < 0.1);
});

test('DAX : simulation sans ordre', async () => {
  const { calls } = fakeCapital();
  const r: any = await runDaxTick({ ...ENV, DAX_DRY_RUN: 'true', GOLD_DRY_RUN: 'false' }, AT);
  assert.equal(r.status, 'signal');
  assert.equal(r.mode, 'RÉEL (simulation)');
  assert.equal(posted(calls).length, 0);
});

test('DAX : spread trop large', async () => {
  const { calls } = fakeCapital({ spread: 6 });
  const r: any = await runDaxTick(ENV, AT);
  assert.match(r.message, /spread trop large/);
  assert.equal(posted(calls).length, 0);
});

test('DAX : trop tard après la clôture de la bougie', async () => {
  const { calls } = fakeCapital();
  const r: any = await runDaxTick(ENV, new Date(T0 + 25 * 60_000));
  assert.equal(r.status, 'wait');
  assert.equal(posted(calls).length, 0);
});

test('DAX : une seule entrée par bougie, les trades sur l\'or ne comptent pas', async () => {
  let f = fakeCapital({ transactions: [tx('Germany 40', -30, T0 + 60_000)] });
  let r: any = await runDaxTick(ENV, AT);
  assert.equal(r.message, 'déjà tradé sur cette bougie');
  assert.equal(posted(f.calls).length, 0);
  f = fakeCapital({ transactions: [tx('Gold', -30, T0 + 60_000), tx('Gold', -300, T0 - HOUR_MS)] });
  r = await runDaxTick(ENV, AT);
  assert.equal(r.status, 'opened', JSON.stringify(r));
});

test('DAX : perte max du jour sur le DAX bloque les entrées', async () => {
  const { calls } = fakeCapital({ transactions: [tx('Germany 40', -250, T0 - 3 * HOUR_MS)] });
  const r: any = await runDaxTick(ENV, AT);
  assert.equal(r.status, 'blocked');
  assert.equal(posted(calls).length, 0);
});

test('DAX : position ouverte suivie, clôturée après 48 h', async () => {
  const pos = (h: number) => [{ market: { epic: 'DE40' }, position: { dealId: 'D9', direction: 'BUY', size: 0.3, level: 24000, createdDateUTC: new Date(T0 - h * HOUR_MS).toISOString().slice(0, 19) } }];
  let f = fakeCapital({ positions: pos(5) });
  let r: any = await runDaxTick(ENV, AT);
  assert.equal(r.status, 'managing');
  assert.ok(!f.calls.some((c) => c.method === 'DELETE'));
  f = fakeCapital({ positions: pos(48) });
  r = await runDaxTick(ENV, AT);
  assert.ok(f.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/positions/D9')));
});

test('DAX : une position sur l\'or n\'empêche pas le DAX', async () => {
  const gold = [{ market: { epic: 'GOLD' }, position: { dealId: 'G1', direction: 'BUY', size: 1, level: 4000, createdDateUTC: new Date(T0 - HOUR_MS).toISOString().slice(0, 19) } }];
  const { calls } = fakeCapital({ positions: gold });
  const r: any = await runDaxTick(ENV, AT);
  assert.equal(r.status, 'opened', JSON.stringify(r));
  assert.ok(!calls.some((c) => c.method === 'DELETE'));
});

test('DAX : solde trop petit pour la taille minimale → aucun ordre, solde nécessaire indiqué', async () => {
  const { calls } = fakeCapital({ minSize: 1 });
  const r: any = await runDaxTick(ENV, AT);
  assert.equal(r.status, 'skip');
  assert.match(r.message, /solde d'environ \d+ EUR/);
  assert.equal(posted(calls).length, 0);
});
