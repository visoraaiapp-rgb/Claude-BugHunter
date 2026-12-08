// node --test --experimental-strip-types tests/gold.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GOLD_DEFAULTS, loadGoldConfig } from '../gold/config.ts';
import { ema, macd, type Candle } from '../gold/indicators.ts';
import {
  entryWindow, goldSignal, HOUR_MS, managePosition, parisMidnight, positionSize, riskGate,
} from '../gold/strategy.ts';
import { runGoldTick } from '../gold/runTick.ts';

const cfg = { ...GOLD_DEFAULTS };
const T0 = Date.UTC(2026, 11, 8, 14, 0);   // mardi 8 déc. 2026, 14:00 UTC

function hours(closes: number[], end = T0): Candle[] {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { time: end - (closes.length - i) * HOUR_MS, open: o, high: Math.max(o, c) + 1, low: Math.min(o, c) - 1, close: c };
  });
}

/** Tendance (haussière si dir = 1) avec oscillations, coupée juste sur un croisement MACD dans le sens de la tendance. */
function crossSeries(dir: 1 | -1) {
  const all = Array.from({ length: 600 }, (_, i) => 4000 + dir * i * 0.8 + Math.sin(i / 6) * 12);
  for (let n = 260; n <= all.length; n++) {
    const s = goldSignal(cfg, hours(all.slice(0, n)));
    if (s.dir === dir) return all.slice(0, n);
  }
  throw new Error('aucun croisement trouvé');
}

test('indicateurs : EMA et MACD', () => {
  assert.deepEqual(ema([1, 2, 3, 4], 2).slice(1), [1.5, 2.5, 3.5]);
  const flat = macd(Array(60).fill(100), 12, 26, 9);
  assert.equal(flat.line[59], 0);
  assert.equal(flat.signal[59], 0);
  assert.ok(Number.isNaN(flat.signal[32]));            // signal défini à partir de la bougie 26 + 9 − 1 = 34 (index 33)
  assert.ok(Number.isFinite(flat.signal[33]));
  const up = macd(Array.from({ length: 80 }, (_, i) => 100 + i), 12, 26, 9);
  assert.ok(up.line[79] > 0);
});

test('config : surcharges GOLD_*', () => {
  const c = loadGoldConfig({ GOLD_SL_PCT: '0.5', GOLD_TP_PCT: '1', GOLD_EPIC: 'GOLD2' });
  assert.deepEqual([c.SL_PCT, c.TP_PCT, c.EPIC, c.MACD_FAST], [0.5, 1, 'GOLD2', 12]);
  assert.throws(() => loadGoldConfig({ GOLD_SL_PCT: 'abc' }));
});

test('signal : achat sur croisement haussier au-dessus de l\'EMA 200', () => {
  const s = goldSignal(cfg, hours(crossSeries(1)));
  assert.equal(s.dir, 1, s.reason);
  assert.equal(s.barClose, T0);
});

test('signal : vente sur croisement baissier sous l\'EMA 200', () => {
  assert.equal(goldSignal(cfg, hours(crossSeries(-1))).dir, -1);
});

test('signal : croisement contre la tendance ignoré, historique insuffisant refusé', () => {
  const c = crossSeries(1);
  // même oscillation (donc même croisement haussier) mais tendance de fond baissière : prix sous l'EMA 200
  const against = c.map((x, i) => x - i * 1.6);
  const s = goldSignal(cfg, hours(against));
  assert.equal(s.dir, 0, s.reason);
  assert.match(goldSignal(cfg, hours(c.slice(-150))).reason, /pas assez de bougies/);
});

test('signal : aucune entrée sans croisement sur la dernière bougie', () => {
  const c = crossSeries(1);
  assert.equal(goldSignal(cfg, hours([...c, c[c.length - 1] + 3])).dir, 0);
});

test('fenêtre d\'entrée : 10 min après la clôture, annonces bloquées', () => {
  assert.ok(entryWindow(cfg, new Date(T0 + 60_000), T0).ok);
  assert.ok(entryWindow(cfg, new Date(T0 + 10 * 60_000), T0).ok);
  assert.ok(!entryWindow(cfg, new Date(T0 + 11 * 60_000), T0).ok);
  assert.ok(!entryWindow(cfg, new Date(T0 - 60_000), T0).ok);
  const news = { ...cfg, NEWS_BLACKOUTS: '2026-12-08T14:20' };
  assert.ok(!entryWindow(news, new Date(T0 + 60_000), T0).ok);
});

test('minuit à Paris (hiver et été)', () => {
  assert.equal(parisMidnight(new Date(T0)), Date.UTC(2026, 11, 7, 23, 0));
  assert.equal(parisMidnight(new Date(Date.UTC(2026, 6, 7, 12, 0))), Date.UTC(2026, 6, 6, 22, 0));
});

test('taille : risque respecté, jamais arrondi vers le haut', () => {
  assert.equal(positionSize(cfg, 1_000, 2, 0.01, 100), 2.5);      // 5 / 2 $
  assert.equal(positionSize(cfg, 1_000, 3, 0.01, 100), 1.66);
  assert.equal(positionSize(cfg, 100, 30, 1, 100), 0);             // sous le minimum
  assert.equal(positionSize(cfg, 1e6, 1, 0.01, 100), cfg.MAX_SIZE);
});

test('garde-fous journaliers', () => {
  const t = (min: number, pnl: number) => ({ time: T0 - min * 60_000, pnl });
  assert.ok(riskGate(cfg, [], 10_000).ok);
  assert.ok(!riskGate(cfg, [t(60, -201)], 10_000).ok);
  assert.ok(!riskGate(cfg, [t(240, -10), t(180, -10), t(120, -10), t(60, -10)], 10_000).ok);
  assert.ok(riskGate(cfg, [t(240, -10), t(180, -10), t(120, 30), t(60, -10)], 10_000).ok);
});

test('durée maximale de 48 h', () => {
  const p = { dir: 1 as const, level: 4000, openedAt: T0 };
  assert.equal(managePosition(cfg, p, new Date(T0 + 47 * HOUR_MS)).type, 'none');
  assert.equal(managePosition(cfg, p, new Date(T0 + 48 * HOUR_MS)).type, 'close');
});

// ── Passe complète avec une fausse API Capital.com ──────────────────────────

function fakeCapital(opts: { positions?: unknown[]; transactions?: unknown[] } = {}) {
  const closes = crossSeries(1);
  const h1 = hours(closes);
  const last = closes[closes.length - 1];
  // la bougie en cours (ouverte à T0) est renvoyée par l'API et doit être ignorée
  const api = [...h1, { ...h1[h1.length - 1], time: T0, close: last - 50 }].map((b) => ({
    snapshotTimeUTC: new Date(b.time).toISOString().slice(0, 19),
    openPrice: { bid: b.open - 0.15, ask: b.open + 0.15 },
    highPrice: { bid: b.high - 0.15, ask: b.high + 0.15 },
    lowPrice: { bid: b.low - 0.15, ask: b.low + 0.15 },
    closePrice: { bid: b.close - 0.15, ask: b.close + 0.15 },
  }));
  const calls: { method: string; url: string; body?: any }[] = [];
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const method = init.method || 'GET';
    calls.push({ method, url, body: init.body ? JSON.parse(init.body) : undefined });
    const u = new URL(url);
    const json = (j: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(j), { headers });
    if (u.pathname.endsWith('/session')) return json({}, { CST: 'c', 'X-SECURITY-TOKEN': 's' });
    if (u.pathname.endsWith('/markets/GOLD')) {
      return json({
        snapshot: { marketStatus: 'TRADEABLE', bid: last - 0.15, offer: last + 0.15, decimalPlacesFactor: 2 },
        dealingRules: { minDealSize: { value: 0.01 }, maxDealSize: { value: 100 }, minStopOrProfitDistance: { unit: 'POINTS', value: 0.5 } },
      });
    }
    if (u.pathname.endsWith('/prices/GOLD')) {
      assert.equal(u.searchParams.get('resolution'), 'HOUR');
      return json({ prices: api });
    }
    if (u.pathname.endsWith('/positions') && method === 'GET') return json({ positions: opts.positions || [] });
    if (u.pathname.endsWith('/positions') && method === 'POST') return json({ dealReference: 'ref1' });
    if (u.pathname.includes('/positions/') && method === 'DELETE') return json({ dealReference: 'ref2' });
    if (u.pathname.includes('/confirms/')) return json({ dealStatus: 'ACCEPTED', dealId: 'D1', level: last + 0.15, affectedDeals: [{ dealId: 'D1' }] });
    if (u.pathname.endsWith('/accounts')) return json({ accounts: [{ preferred: true, currency: 'USD', balance: { balance: 10_000 } }] });
    if (u.pathname.endsWith('/history/transactions')) return json({ transactions: opts.transactions || [] });
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  return { calls, entry: last + 0.15 };
}

const ENV = { GOLD_BOT_ENABLED: 'true', CAPITAL_ENV: 'live', CAPITAL_API_KEY: 'k', CAPITAL_IDENTIFIER: 'i', CAPITAL_PASSWORD: 'p' };
const AT = new Date(T0 + 2 * 60_000);   // 2 min après la clôture de la bougie signal
const posted = (calls: { method: string; url: string }[]) => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/positions'));

test('passe complète : arrêt si le bot est désactivé', async () => {
  const { calls } = fakeCapital();
  const r: any = await runGoldTick({ ...ENV, GOLD_BOT_ENABLED: 'false' }, AT);
  assert.equal(r.status, 'off');
  assert.equal(calls.length, 0);
});

test('passe complète : ouverture sur le compte réel avec stop 0,7 % et objectif 1,4 %', async () => {
  const { calls, entry } = fakeCapital();
  const r: any = await runGoldTick(ENV, AT);
  assert.equal(r.status, 'opened', JSON.stringify(r));
  assert.equal(r.mode, 'RÉEL');
  assert.ok(calls[0].url.startsWith('https://api-capital.backend-capital.com'));
  const order = posted(calls)[0].body;
  assert.equal(order.direction, 'BUY');
  assert.ok(Math.abs(order.stopLevel - entry * (1 - 0.007)) < 0.01);
  assert.ok(Math.abs(order.profitLevel - entry * (1 + 0.014)) < 0.01);
  assert.ok(r.order.risk <= 50.01 && r.order.risk > 45);         // 0,5 % de 10 000
});

test('passe complète : simulation sans ordre', async () => {
  const { calls } = fakeCapital();
  const r: any = await runGoldTick({ ...ENV, GOLD_DRY_RUN: 'true' }, AT);
  assert.equal(r.status, 'signal');
  assert.equal(r.mode, 'RÉEL (simulation)');
  assert.equal(posted(calls).length, 0);
});

test('passe complète : trop tard après la clôture de la bougie', async () => {
  const { calls } = fakeCapital();
  const r: any = await runGoldTick(ENV, new Date(T0 + 25 * 60_000));
  assert.equal(r.status, 'wait');
  assert.equal(posted(calls).length, 0);
});

test('passe complète : une seule entrée par bougie signal', async () => {
  const { calls } = fakeCapital({
    transactions: [{ transactionType: 'TRADE', instrumentName: 'Gold', size: '-30', dateUtc: new Date(T0 + 60_000).toISOString().slice(0, 19) }],
  });
  const r: any = await runGoldTick(ENV, AT);
  assert.equal(r.message, 'déjà tradé sur cette bougie');
  assert.equal(posted(calls).length, 0);
});

test('passe complète : position ouverte → pas de nouvel ordre, clôture après 48 h', async () => {
  const pos = (h: number) => [{ market: { epic: 'GOLD' }, position: { dealId: 'D9', direction: 'BUY', size: 1, level: 4000, createdDateUTC: new Date(T0 - h * HOUR_MS).toISOString().slice(0, 19) } }];
  let f = fakeCapital({ positions: pos(5) });
  let r: any = await runGoldTick(ENV, AT);
  assert.equal(r.status, 'managing');
  assert.equal(posted(f.calls).length, 0);
  assert.ok(!f.calls.some((c) => c.method === 'DELETE'));
  f = fakeCapital({ positions: pos(48) });
  r = await runGoldTick(ENV, AT);
  assert.ok(f.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/positions/D9')));
});

test('passe complète : perte max du jour bloque les entrées', async () => {
  const { calls } = fakeCapital({
    transactions: [{ transactionType: 'TRADE', instrumentName: 'Gold', size: '-250', dateUtc: new Date(T0 - 3 * HOUR_MS).toISOString().slice(0, 19) }],
  });
  const r: any = await runGoldTick(ENV, AT);
  assert.equal(r.status, 'blocked');
  assert.equal(posted(calls).length, 0);
});
