// Backtest en masse du moteur de signaux sur des bougies stockées en JSON.
// Usage : node scripts/backtest-report.mjs <dossier des bougies> [rapport.md]
// Chaque fichier <MARCHÉ>_<UT>.json contient [{ time, open, high, low, close }].

import fs from 'node:fs';
import path from 'node:path';
import { backtest, stats } from '../lib/backtest.js';
import { STRATEGIES } from '../lib/signals.js';

const dir = process.argv[2];
const out = process.argv[3];
if (!dir) { console.error('Usage : node scripts/backtest-report.mjs <dossier> [rapport.md]'); process.exit(1); }

// coût aller-retour approché d'un CFD Capital.com, en % du prix (spread uniquement,
// sans les frais de financement de nuit)
const COST_PCT = { BTC: 0.06, ETH: 0.08, GOLD: 0.03, EURUSD: 0.008 };
const RISK_PCT = 0.5; // risque par trade par défaut de l'application

const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
const rows = [];
for (const f of files) {
  const [market, tf] = path.basename(f, '.json').split('_');
  const candles = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const closes = candles.map((c) => c.close).sort((a, b) => a - b);
  const spread = closes[closes.length >> 1] * (COST_PCT[market] ?? 0.05) / 100;
  for (const strategy of Object.keys(STRATEGIES)) {
    for (const target of [1, 2, 3]) {
      const { trades, stats: s } = backtest(candles, { strategy, target, breakeven: true, spread });
      rows.push({ market, tf, strategy, target, ...s, trades, n: s.trades, from: candles[0].time, to: candles.at(-1).time, bars: candles.length });
    }
  }
}

const f2 = (v) => (Number.isFinite(v) ? v.toFixed(2) : '∞');
const pct = (v) => `${(v * 100).toFixed(1)} %`;
const line = (cells) => `| ${cells.join(' | ')} |`;

// Agrégat par stratégie / UT / objectif, tous marchés confondus
const groups = new Map();
for (const r of rows) {
  const k = `${r.strategy}|${r.tf}|${r.target}`;
  if (!groups.has(k)) groups.set(k, { strategy: r.strategy, tf: r.tf, target: r.target, trades: [], positive: 0, n: 0 });
  const g = groups.get(k);
  g.trades.push(...r.trades);
  g.n++;
  if (r.totalR > 0) g.positive++;
}
const agg = [...groups.values()].map((g) => ({ ...stats(g.trades), ...g })).sort((a, b) => b.avgR - a.avgR);

let md = `# Backtest de signal-robot\n\n`;
md += `Paramètres par défaut de l'application (SL 1,5 × ATR, TP à 1/2/3 R, break-even à TP1, score minimal 3/5). `;
md += `Entrée à l'ouverture de la bougie suivant le signal, spread payé, SL prioritaire quand SL et TP sont dans la même bougie. `;
md += `Frais de financement de nuit non inclus. « Rendement » = résultat en R × ${RISK_PCT} % de risque par trade, sans intérêts composés.\n\n`;
md += `## Tous marchés confondus\n\n`;
md += line(['Stratégie', 'UT', 'TP', 'Trades', 'Réussite', 'Résultat (R)', 'R / trade', 'Profit factor', 'Drawdown (R)', 'Marchés positifs', 'Rendement ≈']) + '\n';
md += line(Array(11).fill('---')) + '\n';
for (const g of agg) {
  md += line([STRATEGIES[g.strategy].label, g.tf, `TP${g.target}`, g.trades.length, pct(g.winRate), f2(g.totalR), f2(g.avgR), f2(g.profitFactor), f2(g.maxDrawdownR), `${g.positive}/${g.n}`, `${(g.totalR * RISK_PCT).toFixed(1)} %`]) + '\n';
}
md += `\n## Détail par marché\n\n`;
md += line(['Marché', 'UT', 'Période', 'Stratégie', 'TP', 'Trades', 'Réussite', 'Résultat (R)', 'Profit factor', 'Drawdown (R)', 'Pire série']) + '\n';
md += line(Array(11).fill('---')) + '\n';
const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
for (const r of rows) {
  md += line([r.market, r.tf, `${day(r.from)} → ${day(r.to)}`, r.strategy, `TP${r.target}`, r.trades.length, pct(r.winRate), f2(r.totalR), f2(r.profitFactor), f2(r.maxDrawdownR), r.worstLosingStreak]) + '\n';
}

if (out) fs.writeFileSync(out, md);
console.log(md.split('\n## Détail')[0]);
