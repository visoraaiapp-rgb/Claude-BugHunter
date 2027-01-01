import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchHlCoin } from '../js/data.js';
import { filterSmartMoney, normalizeLeaderboard, fillStats, diffNew, normalizeHlFill, normalizePmLeaderboard } from '../js/smartmoney.js';

test('smart money : filtre de régularité', () => {
  const rows = normalizeLeaderboard({
    leaderboardRows: [
      { ethAddress: '0xa', accountValue: '500000', windowPerformances: [['day', { pnl: '1', roi: '0', vlm: '1' }], ['week', { pnl: '10', roi: '0.1', vlm: '2e6' }], ['month', { pnl: '100000', roi: '0.3', vlm: '5e6' }], ['allTime', { pnl: '1e6', roi: '2', vlm: '1e8' }]] },
      { ethAddress: '0xb', accountValue: '500000', windowPerformances: [['week', { pnl: '-10', roi: '-0.1', vlm: '2e6' }], ['month', { pnl: '200000', roi: '0.5', vlm: '5e6' }], ['allTime', { pnl: '1e6', roi: '2', vlm: '1e8' }]] },
      { ethAddress: '0xc', accountValue: '5000', windowPerformances: [['week', { pnl: '10', roi: '1', vlm: '2e6' }], ['month', { pnl: '9e5', roi: '9', vlm: '5e6' }], ['allTime', { pnl: '1e6', roi: '9', vlm: '1e8' }]] },
    ],
  });
  assert.deepEqual(filterSmartMoney(rows, {}).map((r) => r.address), ['0xa']);
  assert.deepEqual(filterSmartMoney(rows, { consistent: false }).map((r) => r.address), ['0xb', '0xa']);
});

test('smart money : stats et détection des nouveautés', () => {
  const raw = [
    { coin: 'BTC', px: '100', sz: '2', side: 'B', time: 1, hash: 'h1', tid: 1, dir: 'Open Long', closedPnl: '0', fee: '1' },
    { coin: 'BTC', px: '110', sz: '2', side: 'A', time: 2, hash: 'h2', tid: 2, dir: 'Close Long', closedPnl: '20', fee: '1' },
    { coin: 'ETH', px: '10', sz: '1', side: 'A', time: 3, hash: 'h3', tid: 3, dir: 'Close Long', closedPnl: '-5', fee: '0' },
  ];
  const fills = raw.map(normalizeHlFill);
  const st = fillStats(fills);
  assert.equal(st.winRate, 0.5);
  assert.equal(st.net, 13);
  assert.equal(st.coins[0].coin, 'BTC');
  assert.deepEqual(diffNew(fills, new Set([fills[0].id])).map((f) => f.time), [2, 3]);
});

test('Hyperliquid : résolution du nom exact, insensible à la casse', () => {
  const main = ['BTC', 'ETH', 'kPEPE', 'HYPE'];
  assert.equal(matchHlCoin('btc', main).name, 'BTC');
  assert.equal(matchHlCoin('KPEPE', main).name, 'kPEPE');
  assert.equal(matchHlCoin('BTC-USDC', main).name, 'BTC');
  assert.equal(matchHlCoin('PEPE', main).name, null);
  assert.deepEqual(matchHlCoin('PEPE', main).suggestions, ['kPEPE']);
  const xyz = ['xyz:CL', 'xyz:XYZ100', 'xyz:GOLD'];
  assert.equal(matchHlCoin('XYZ:CL', xyz).name, 'xyz:CL');
  assert.equal(matchHlCoin('xyz:gold', xyz).name, 'xyz:GOLD');
});

test('Polymarket : classement v1 et v2 lus de façon tolérante', () => {
  const v1 = normalizePmLeaderboard([{ rank: '1', proxyWallet: '0xaa', userName: 'A', pnl: 10, vol: 20 }]);
  assert.deepEqual(v1[0], { address: '0xaa', name: 'A', pnl: 10, volume: 20, rank: 1 });
  const v2 = normalizePmLeaderboard({ data: [{ user_id: '0xbb', username: 'B', pnl: '5.5', volume: '9' }] });
  assert.deepEqual(v2[0], { address: '0xbb', name: 'B', pnl: 5.5, volume: 9, rank: 1 });
  assert.deepEqual(normalizePmLeaderboard({ error: 'x' }), []);
});

test('Polymarket API v2 : positions, ordres et noms par défaut', async () => {
  const { normalizePmPosition, normalizePmTrade, pmName } = await import('../js/smartmoney.js');
  // formats réels de data-api.polymarket.com/v2 (la v1 répond 410 « retired »)
  const pos = normalizePmPosition({ title: 'Will X win?', outcome: 'No', current_size: 100, avg_price: 0.5, current_price: 0.8, current_value: 80, unrealized_pnl: 30, percent_pnl: 60, event_slug: 'x' });
  assert.deepEqual(pos, { title: 'Will X win?', outcome: 'No', size: 100, avg: 0.5, cur: 0.8, value: 80, pnl: 30, pnlPct: 60, slug: 'x' });
  const t = normalizePmTrade({ transaction_hash: '0xh', token_id: '7', side: 'BUY', size: 10, price: 0.4, timestamp: 1797456234, title: 'T', outcome: 'Yes', event_slug: 'e' });
  assert.equal(t.id, '0xh-7-BUY');
  assert.equal(t.time, 1797456234000);
  assert.equal(t.notional, 4);
  assert.equal(pmName('0x2c335066FE58fe9237c3d3Dc7b275C2a034a0563-1759935795465'), '');
  assert.equal(pmName('xtxpleasecallme'), 'xtxpleasecallme');
  assert.equal(normalizePmLeaderboard({ data: [{ user_id: '0xcc', user_name: '0x2c335066FE58fe9237c3d3Dc7b275C2a034a0563-1759935795465' }] })[0].name, '');
});
