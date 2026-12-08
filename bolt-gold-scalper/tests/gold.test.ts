// node --test --experimental-strip-types tests/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GOLD_DEFAULTS, loadGoldConfig } from '../gold/config.ts';
import { atr, ema, rsi, type Candle } from '../gold/indicators.ts';
import { entryWindow, goldSignal, managePosition, positionSize, riskGate } from '../gold/strategy.ts';
import { runGoldTick } from '../gold/runTick.ts';

const cfg = { ...GOLD_DEFAULTS };
const T0 = Date.UTC(2026, 11, 8, 14, 0);   // mardi 8 déc. 2026, 15:00 à Paris

function series(closes: number[], stepMs: number, end = T0): Candle[] {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { time: end - (closes.length - i) * stepMs, open: o, high: Math.max(o, c) + 0.3, low: Math.min(o, c) - 0.3, close: c };
  });
}

/** Tendance haussière, repli de 5 bougies jusqu'à l'EMA 20, puis bougie de reprise. */
function longSetup() {
  const up = Array.from({ length: 290 }, (_, i) => 4000 + i * 0.25 + Math.sin(i / 3) * 0.4);
  const last = up[up.length - 1];
  const pull = [last - 1.5, last - 3, last - 4.2, last - 5, last - 5.3];   // RSI ≈ 37, reste au-dessus de l'EMA 50
  const m1 = series([...up, ...pull, last - 3], 60_000);                   // reprise au-dessus de l'EMA 20
  const m5 = series(Array.from({ length: 260 }, (_, i) => 3900 + i * 0.6), 300_000);
  return { m1, m5 };
}

test('indicateurs : valeurs de base', () => {
  assert.deepEqual(ema([1, 2, 3, 4], 2).map((x) => (Number.isNaN(x) ? null : x)), [null, 1.5, 2.5, 3.5]);
  assert.equal(rsi([1, 2, 3, 4, 5, 6], 3)[5], 100);
  const c = series(Array.from({ length: 30 }, () => 10), 60_000);
  assert.ok(Math.abs(atr(c, 14)[29] - 0.6) < 1e-9);
});

test('config : surcharges GOLD_*', () => {
  const c = loadGoldConfig({ GOLD_RISK_PCT: '0.25', GOLD_NFP_AUTO: 'false', GOLD_EPIC: 'GOLD2' });
  assert.equal(c.RISK_PCT, 0.25);
  assert.equal(c.NFP_AUTO, false);
  assert.equal(c.EPIC, 'GOLD2');
  assert.throws(() => loadGoldConfig({ GOLD_SL_ATR: 'abc' }));
});

test('config : profil rapide, puis surcharges GOLD_* prioritaires', () => {
  const r = loadGoldConfig({ GOLD_PROFILE: 'rapide' });
  assert.equal(r.RISK_PCT, 0.2);
  assert.equal(r.MAX_TRADES_DAY, 40);
  assert.equal(r.EPIC, 'GOLD');                       // valeur non listée : défaut conservé
  assert.equal(loadGoldConfig({ GOLD_PROFILE: 'Rapide', GOLD_RISK_PCT: '0.1' }).RISK_PCT, 0.1);
  assert.equal(loadGoldConfig({}).RISK_PCT, 0.5);
  assert.throws(() => loadGoldConfig({ GOLD_PROFILE: 'turbo' }));
});

test('signal : achat sur repli en tendance haussière', () => {
  const { m1, m5 } = longSetup();
  const s = goldSignal(cfg, m1, m5);
  assert.equal(s.dir, 1, s.reason);
});

test('signal : vente sur le miroir du scénario', () => {
  const { m1, m5 } = longSetup();
  const flip = (c: Candle[]) => c.map((b) => ({ time: b.time, open: 8000 - b.open, close: 8000 - b.close, high: 8000 - b.low, low: 8000 - b.high }));
  const s = goldSignal(cfg, flip(m1), flip(m5));
  assert.equal(s.dir, -1, s.reason);
});

test('signal : rien sans tendance M5 ou sans historique', () => {
  const { m1 } = longSetup();
  const flat = series(Array.from({ length: 260 }, () => 4000), 300_000);
  assert.equal(goldSignal(cfg, m1, flat).dir, 0);
  assert.equal(goldSignal(cfg, m1.slice(-10), flat).dir, 0);
});

test('horaires : sessions, week-end, vendredi, NFP, annonces', () => {
  assert.ok(entryWindow(cfg, new Date(T0)).ok);                                   // mardi 15:00 Paris
  assert.ok(!entryWindow(cfg, new Date(Date.UTC(2026, 11, 8, 11, 0))).ok);       // 12:00 Paris
  assert.ok(!entryWindow(cfg, new Date(Date.UTC(2026, 11, 12, 14, 0))).ok);      // samedi
  assert.ok(!entryWindow(cfg, new Date(Date.UTC(2026, 11, 11, 15, 30))).ok);     // vendredi 16:30
  assert.ok(!entryWindow(cfg, new Date(Date.UTC(2026, 11, 4, 13, 0))).ok);       // 1er vendredi, 14:00 Paris
  const news = { ...cfg, NEWS_BLACKOUTS: '2026-12-08T14:20' };
  assert.ok(!entryWindow(news, new Date(T0)).ok);
  assert.ok(entryWindow(news, new Date(T0 - 31 * 60_000)).ok);
  // heure d'été : 15:00 Paris = 13:00 UTC
  assert.ok(entryWindow(cfg, new Date(Date.UTC(2026, 6, 7, 13, 0))).ok);
});

test('taille : risque respecté, jamais arrondi vers le haut', () => {
  assert.equal(positionSize(cfg, 1_000, 2, 0.01, 100), 2.5);        // 5 / 2 $
  assert.equal(positionSize(cfg, 1_000, 3, 0.01, 100), 1.66);       // 5 / 3 = 1.666…
  assert.equal(positionSize(cfg, 100, 3, 1, 100), 0);               // sous le minimum
  assert.equal(positionSize(cfg, 1e6, 1, 0.01, 100), cfg.MAX_SIZE);
});

test('garde-fous journaliers', () => {
  const now = new Date(T0);
  const t = (min: number, pnl: number) => ({ time: T0 - min * 60_000, pnl });
  assert.ok(riskGate(cfg, [], 0, 10_000, now).ok);
  assert.ok(!riskGate(cfg, [t(60, -201)], 1, 10_000, now).ok);                     // -2 %
  assert.ok(!riskGate(cfg, [t(90, -10), t(60, -10), t(30, -10)], 3, 10_000, now).ok);
  assert.ok(!riskGate(cfg, [t(2, 15)], 1, 10_000, now).ok);                        // pause
  assert.ok(!riskGate(cfg, [], 6, 10_000, now).ok);
  assert.ok(riskGate(cfg, [t(90, -10), t(60, 30), t(30, -10)], 3, 10_000, now).ok);
});

test('suivi : stop au prix d\'entrée puis clôture au bout du délai', () => {
  const p = { dir: 1 as const, level: 4000, stopLevel: 3998, openedAt: T0 - 10 * 60_000 };
  const m = managePosition(cfg, p, 4001.5, 1.2, new Date(T0));
  assert.equal(m.type, 'breakeven');
  assert.equal(m.type === 'breakeven' && m.stopLevel, 4000.1);
  assert.equal(managePosition(cfg, { ...p, stopLevel: 4000.1 }, 4001.5, 1.2, new Date(T0)).type, 'none');
  assert.equal(managePosition(cfg, p, 4000.5, 1.2, new Date(T0)).type, 'none');
  assert.equal(managePosition(cfg, p, 4000.5, 1.2, new Date(T0 + 40 * 60_000)).type, 'close');
  const s = { dir: -1 as const, level: 4000, stopLevel: 4002, openedAt: T0 };
  const ms = managePosition(cfg, s, 3998.5, 1.2, new Date(T0));
  assert.equal(ms.type === 'breakeven' && ms.stopLevel, 3999.9);
});

// ── Passe complète avec une fausse API Capital.com ──────────────────────────

function fakeCapital(opts: { positions?: unknown[]; transactions?: unknown[] } = {}) {
  const { m1, m5 } = longSetup();
  const now = T0 + 5_000;
  // la dernière bougie est « en cours » et doit être ignorée
  const toApi = (c: Candle[], step: number) => [...c, { ...c[c.length - 1], time: T0 }].map((b) => ({
    snapshotTimeUTC: new Date(b.time).toISOString().slice(0, 19),
    openPrice: { bid: b.open - 0.15, ask: b.open + 0.15 },
    highPrice: { bid: b.high - 0.15, ask: b.high + 0.15 },
    lowPrice: { bid: b.low - 0.15, ask: b.low + 0.15 },
    closePrice: { bid: b.close - 0.15, ask: b.close + 0.15 },
  }));
  const calls: { method: string; url: string; body?: any }[] = [];
  const last = m1[m1.length - 1].close;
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
      return json({ prices: u.searchParams.get('resolution') === 'MINUTE' ? toApi(m1, 60_000) : toApi(m5, 300_000) });
    }
    if (u.pathname.endsWith('/positions') && method === 'GET') return json({ positions: opts.positions || [] });
    if (u.pathname.endsWith('/positions') && method === 'POST') return json({ dealReference: 'ref1' });
    if (u.pathname.includes('/confirms/')) return json({ dealStatus: 'ACCEPTED', dealId: 'D1', level: last + 0.15, affectedDeals: [{ dealId: 'D1' }] });
    if (u.pathname.includes('/positions/') && method === 'PUT') return json({ dealReference: 'ref2' });
    if (u.pathname.endsWith('/accounts')) return json({ accounts: [{ preferred: true, currency: 'USD', balance: { balance: 10_000 } }] });
    if (u.pathname.endsWith('/history/transactions')) return json({ transactions: opts.transactions || [] });
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  return { calls, now: new Date(now) };
}

const ENV = { GOLD_BOT_ENABLED: 'true', CAPITAL_API_KEY: 'k', CAPITAL_IDENTIFIER: 'i', CAPITAL_PASSWORD: 'p' };

test('passe complète : arrêt si le bot est désactivé', async () => {
  const { calls, now } = fakeCapital();
  const r: any = await runGoldTick({ ...ENV, GOLD_BOT_ENABLED: 'false' }, now);
  assert.equal(r.status, 'off');
  assert.equal(calls.length, 0);
});

test('passe complète : simulation n\'envoie aucun ordre', async () => {
  const { calls, now } = fakeCapital();
  const r: any = await runGoldTick({ ...ENV, GOLD_DRY_RUN: 'true' }, now);
  assert.equal(r.status, 'signal', JSON.stringify(r));
  assert.equal(r.order.dir, 'BUY');
  assert.ok(r.order.stopLevel < r.order.entry && r.order.profitLevel > r.order.entry);
  assert.ok(r.order.risk <= 50.01);
  assert.ok(!calls.some((c) => c.method === 'POST' && c.url.endsWith('/positions')));
  assert.ok(calls[0].url.startsWith('https://demo-api'));
});

test('passe complète : ouverture avec stop et take profit', async () => {
  const { calls, now } = fakeCapital();
  const r: any = await runGoldTick(ENV, now);
  assert.equal(r.status, 'opened', JSON.stringify(r));
  const order = calls.find((c) => c.method === 'POST' && c.url.endsWith('/positions'))!.body;
  assert.equal(order.epic, 'GOLD');
  assert.equal(order.direction, 'BUY');
  assert.ok(order.stopLevel && order.profitLevel && order.size > 0);
});

test('passe complète : position ouverte → pas de nouvel ordre, stop remonté', async () => {
  const { calls, now } = fakeCapital({
    positions: [{ market: { epic: 'GOLD' }, position: { dealId: 'D9', direction: 'BUY', size: 1, level: 4000, stopLevel: 3990, profitLevel: 4200, createdDateUTC: new Date(T0 - 5 * 60_000).toISOString().slice(0, 19) } }],
  });
  const r: any = await runGoldTick(ENV, now);
  assert.equal(r.status, 'managing');
  assert.ok(!calls.some((c) => c.method === 'POST' && c.url.endsWith('/positions')));
  const put = calls.find((c) => c.method === 'PUT');
  assert.deepEqual(put?.body, { stopLevel: 4000.1, profitLevel: 4200 });
});

test('passe complète : perte max du jour bloque les entrées', async () => {
  const { calls, now } = fakeCapital({
    transactions: [{ transactionType: 'TRADE', instrumentName: 'Gold', size: '-250', dateUtc: new Date(T0 - 3600_000).toISOString().slice(0, 19) }],
  });
  const r: any = await runGoldTick(ENV, now);
  assert.equal(r.status, 'blocked');
  assert.ok(!calls.some((c) => c.method === 'POST' && c.url.endsWith('/positions')));
});
