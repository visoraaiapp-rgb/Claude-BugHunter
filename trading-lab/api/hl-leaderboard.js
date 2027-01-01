// Fonction serveur Vercel : classement officiel Hyperliquid.
//
//   GET  /api/hl-leaderboard?window=month&minAccount=…   classement filtré (Smart money)
//   GET  /api/hl-leaderboard?mode=podium&period=week     podium : gain moyen par jour
//        period = day | week | month | allTime | avg (moyenne jour, semaine et mois)
//   POST /api/hl-leaderboard?mode=best  { markets: [...] } meilleur trader du jour,
//        actif dans les 2 h et copiable (même règle que le pilote automatique)
//
// Le classement public pèse plusieurs dizaines de Mo et n'est pas servi avec les
// en-têtes CORS : un navigateur (surtout mobile) ne peut pas le charger directement.

import { filterSmartMoney } from '../js/smartmoney.js';
import { officialLeaderboard, findBestTrader } from '../lib/autopilot.js';

const num = (v, d) => (v === undefined || v === '' || Number.isNaN(+v) ? d : +v);
const DAYS = { day: 1, week: 7, month: 30 };

/** Gain moyen par jour sur la période (ou moyenne des trois périodes pour « avg »). */
export function avgDaily(row, period) {
  if (period === 'avg') {
    const v = ['day', 'week', 'month'].map((w) => row.perf[w] ? row.perf[w].pnl / DAYS[w] : null).filter((x) => x !== null);
    return v.length === 3 ? v.reduce((a, b) => a + b, 0) / 3 : null;
  }
  const p = row.perf[period];
  if (!p) return null;
  return period === 'allTime' ? p.pnl : p.pnl / DAYS[period];
}

export function podium(rows, { period = 'week', minAccount = 10000, limit = 10 } = {}) {
  return rows
    .map((r) => ({ r, score: avgDaily(r, period) }))
    .filter(({ r, score }) => score > 0 && r.accountValue >= minAccount
      && (period === 'avg' ? ['day', 'week', 'month'].every((w) => r.perf[w]?.pnl > 0) : (r.perf[period]?.vlm || 0) > 0))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ r, score }, i) => ({ rank: i + 1, address: r.address, name: r.name, accountValue: r.accountValue, score, perf: r.perf }));
}

export default async function handler(req, res) {
  try {
    const q = req.query || {};
    if (q.mode === 'best') {
      let body = req.body;
      if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
      const coins = (Array.isArray(body?.markets) ? body.markets : String(q.markets || '').split(','))
        .map((s) => String(s).trim()).filter((s) => /^[A-Za-z0-9:_.-]{1,40}$/.test(s)).slice(0, 400);
      const markets = Object.fromEntries(coins.map((c) => [c, c]));
      const a = body?.auto && typeof body.auto === 'object' ? body.auto : {};
      const auto = {
        strategy: a.strategy === 'day' ? 'day' : 'pro', count: +a.count === 3 ? 3 : 1,
        inactiveH: a.inactiveH, minAccount: body?.minAccount ?? a.minAccount ?? q.minAccount,
      };
      const r = await findBestTrader({ markets, auto, deadline: Date.now() + 20000 });
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(r);
      return;
    }
    const all = await officialLeaderboard();
    if (q.mode === 'podium') {
      const period = ['day', 'week', 'month', 'allTime', 'avg'].includes(q.period) ? q.period : 'week';
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
      res.status(200).json({ total: all.length, period, rows: podium(all, { period, minAccount: num(q.minAccount, 10000), limit: Math.min(20, num(q.limit, 10)) }) });
      return;
    }
    const rows = filterSmartMoney(all, {
      window: ['day', 'week', 'month', 'allTime'].includes(q.window) ? q.window : 'month',
      minAccount: num(q.minAccount, 100000),
      minRoi: num(q.minRoi, 0.1),
      minVolume: num(q.minVolume, 1e6),
      consistent: q.consistent !== '0',
      sortBy: ['pnl', 'roi', 'vlm', 'account'].includes(q.sortBy) ? q.sortBy : 'pnl',
      limit: Math.min(200, num(q.limit, 100)),
    });
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    res.status(200).json({ total: all.length, rows });
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
}
