// Backtest d'AURUM X4 : fait tourner le VRAI robot (lib/bot.js + lib/strategy.js) sur un historique
// de bougies M1, avec un courtier simulé (écart achat/vente, ordres STOP, marge).
//
//   node scripts/backtest.js --epic GOLD --mode auto --data ./data/PAXGUSDT --balance 2000
//
// --data : dossier de fichiers CSV Binance (klines 1m). Pour l'or, PAXG/USDT sert d'approximation
// de XAU/USD ; les heures de fermeture de l'or (week-end, pause quotidienne) sont retirées.

import fs from 'node:fs';
import path from 'node:path';
import { Bot } from '../lib/bot.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith('--') ? [...a, [x.slice(2), all[i + 1]]] : a), []));
const EPIC = args.epic || 'GOLD';
const MODE = args.mode || 'auto';
const START = +(args.balance || 2000);
const SPREAD = +(args.spread || (EPIC === 'GOLD' ? 0.4 : 50));
const MARGIN = EPIC === 'GOLD' ? 0.05 : 0.5; // levier 1:20 or, 1:2 crypto (particuliers UE)
const TICKS = +(args.ticks || 4); // cycles du robot par minute (4 ≈ app ouverte, 1 = ping chaque minute)
const OUT = args.out;

// ---------- données ----------
function loadBars(dir) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.csv')).sort();
  const bars = [];
  for (const f of files) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      const c = line.split(',');
      if (c.length < 5 || !/^\d/.test(c[0])) continue;
      let t = +c[0];
      if (t > 1e14) t = Math.floor(t / 1000); // horodatage en microsecondes (fichiers 2025+)
      bars.push({ t, o: +c[1], h: +c[2], l: +c[3], c: +c[4] });
    }
  }
  bars.sort((a, b) => a.t - b.t);
  return bars.filter((b, i) => !i || b.t !== bars[i - 1].t);
}
// Heures d'ouverture de l'or (UTC, approximation sans heure d'été) : fermé du vendredi 21 h au
// dimanche 22 h, et chaque jour de 21 h à 22 h.
function goldOpen(t) {
  const d = new Date(t);
  const wd = d.getUTCDay(), h = d.getUTCHours();
  if (wd === 6) return false;
  if (wd === 5 && h >= 21) return false;
  if (wd === 0 && h < 22) return false;
  return h !== 21;
}

// ---------- courtier de backtest ----------
let NOW = 0;
Date.now = () => NOW;

class BacktestBroker {
  constructor(epic, bars) {
    this.name = 'sim'; this.env = 'sim';
    this.epic = epic; this.bars = bars; this.idx = 0; this.mid = bars[0].o;
    this.balance = START; this.pos = []; this.orders = []; this.seq = 1;
    this.stats = { maxMargin: 0, maxNotional: 0, maxPositions: 0, slippage: 0, fills: 0, rejected: 0, stopOuts: 0 };
  }
  q() { return { bid: this.mid - SPREAD / 2, ask: this.mid + SPREAD / 2, status: 'TRADEABLE' }; }
  // Déplace le prix ; les STOP franchis sont exécutés au niveau, ou au prix si le marché a sauté.
  move(mid, gap = false) {
    const prev = this.q();
    this.mid = mid;
    const q = this.q();
    for (const o of [...this.orders]) {
      const hit = o.dir > 0 ? q.ask >= o.level : q.bid <= o.level;
      if (!hit) continue;
      const crossed = o.dir > 0 ? prev.ask < o.level : prev.bid > o.level;
      const level = !gap && crossed ? o.level : o.dir > 0 ? q.ask : q.bid;
      this.orders = this.orders.filter((x) => x !== o);
      if (!this.afford(level * o.size * MARGIN)) { this.stats.rejected++; continue; } // refus : marge insuffisante
      this.stats.slippage += Math.abs(level - o.level) * o.size;
      this.stats.fills++;
      this.pos.push({ dealId: String(++this.seq), epic: o.epic, dir: o.dir, size: o.size, level, time: NOW });
    }
    this.track();
    // Clôture forcée par le courtier quand les capitaux tombent sous 50 % de la marge utilisée.
    const m = this.margin();
    if (m > 0 && this.equity() < m * 0.5) {
      this.stats.stopOuts++;
      for (const p of [...this.pos]) { this.balance += this.mark(p); }
      this.pos = [];
    }
  }
  equity() { return this.balance + this.pos.reduce((a, p) => a + this.mark(p), 0); }
  afford(extra) { return this.equity() - this.margin() - extra >= 0; }
  mark(p) { const q = this.q(); return p.dir > 0 ? (q.bid - p.level) * p.size : (p.level - q.ask) * p.size; }
  margin() { return this.pos.reduce((a, p) => a + p.level * p.size * MARGIN, 0); }
  track() {
    const notional = this.pos.reduce((a, p) => a + p.level * p.size, 0);
    this.stats.maxMargin = Math.max(this.stats.maxMargin, this.margin());
    this.stats.maxNotional = Math.max(this.stats.maxNotional, notional);
    this.stats.maxPositions = Math.max(this.stats.maxPositions, this.pos.length);
  }
  rules() { return { minSize: EPIC === 'GOLD' ? 0.01 : 0.0001, step: EPIC === 'GOLD' ? 0.01 : 0.0001 }; }
  async init() { return this.account(); }
  async quotes() { return { [this.epic]: this.q() }; }
  async candles(epic) {
    if (epic !== this.epic) return [];
    let i = this.idx; // bougies closes uniquement
    while (i > 0 && this.bars[i - 1].t + 60e3 > NOW) i--;
    return this.bars.slice(Math.max(0, i - 300), i).map((b) => ({ ...b }));
  }
  async positions() { return this.pos.map((p) => ({ ...p, upl: this.mark(p) })); }
  async account() {
    const floating = this.pos.reduce((a, p) => a + this.mark(p), 0);
    const margin = this.margin();
    const equity = this.balance + floating;
    return { id: 'BT', name: 'Backtest', currency: 'USD', balance: this.balance, equity, floating, available: equity - margin, margin };
  }
  async open(epic, dir, size) {
    const q = this.q();
    if (!this.afford((dir > 0 ? q.ask : q.bid) * size * MARGIN)) { this.stats.rejected++; throw new Error('Marge insuffisante'); }
    const p = { dealId: String(++this.seq), epic, dir, size, level: dir > 0 ? q.ask : q.bid, time: NOW };
    this.pos.push(p); this.track();
    return { dealId: p.dealId, level: p.level, size, time: NOW };
  }
  async close(dealId) {
    const i = this.pos.findIndex((p) => p.dealId === dealId);
    if (i < 0) throw new Error('Position introuvable');
    const profit = this.mark(this.pos[i]);
    this.balance += profit; this.pos.splice(i, 1);
    return { profit };
  }
  async workingOrders() { return this.orders.map((o) => ({ ...o })); }
  async placeStop(epic, dir, size, level) { const o = { orderId: `W${++this.seq}`, epic, dir, size, level }; this.orders.push(o); return { orderId: o.orderId }; }
  async updateStop(id, level) { const o = this.orders.find((x) => x.orderId === id); if (!o) throw new Error('Ordre introuvable'); o.level = level; }
  async cancelStop(id) { this.orders = this.orders.filter((x) => x.orderId !== id); }
  async hedging() { return true; }
  async enableHedging() { return true; }
  toJSON() { return null; }
  restore() {}
}

const calendar = { refresh: async () => {}, block: () => null, upcoming: () => [], nextHigh: () => null, error: null, toJSON: () => null, restore() {} };

// ---------- simulation ----------
let bars = loadBars(args.data);
if (EPIC === 'GOLD') bars = bars.filter((b) => goldOpen(b.t));
const WARM = 300;
const broker = new BacktestBroker(EPIC, bars);
const bot = new Bot({ broker, calendar });
bot.setConfig(EPIC, { mode: MODE });
if (args.cfg) bot.setConfig(EPIC, JSON.parse(args.cfg));
bot.setConfig(EPIC, { newsGuard: false }); // pas d'historique du calendrier économique
bot.setEnabled(EPIC, true);

let peak = START, maxDD = 0, maxDDpct = 0, minEquity = START, marginCalls = 0, belowZero = false, ruinDate = null, halfDate = null;
const daily = new Map();
const t0 = process.hrtime.bigint();
for (let i = WARM; i < bars.length; i++) {
  const b = bars[i];
  broker.idx = i;
  const gap = i > 0 && b.t - bars[i - 1].t > 60e3;
  // chemin intra-minute : ouverture, extrême le plus proche, autre extrême, clôture
  const path = b.c >= b.o ? [b.o, b.l, b.h, b.c] : [b.o, b.h, b.l, b.c];
  const pts = TICKS >= 4 ? path : TICKS === 1 ? [b.c] : [b.o, b.c];
  for (let k = 0; k < path.length; k++) {
    NOW = b.t + 5e3 + k * 15e3;
    broker.move(path[k], gap && k === 0);
    if (pts.includes(path[k]) || TICKS >= 4) {
      if (TICKS === 1 && k !== path.length - 1) continue;
      await bot.tick();
    }
  }
  const a = await broker.account();
  if (a.equity > peak) peak = a.equity;
  const dd = peak - a.equity;
  if (dd > maxDD) maxDD = dd;
  if (peak > 0 && dd / peak > maxDDpct) maxDDpct = dd / peak;
  if (a.equity < minEquity) minEquity = a.equity;
  if (a.margin > 0 && a.equity < a.margin * 0.5) marginCalls++; // seuil de clôture forcée à 50 %
  daily.set(new Date(b.t).toISOString().slice(0, 10), a.balance);
  if (!halfDate && a.equity <= START / 2) halfDate = new Date(b.t).toISOString().slice(0, 10);
  // compte vidé : plus de quoi ouvrir le moindre lot
  if (a.equity < START * 0.05) { belowZero = true; ruinDate = new Date(b.t).toISOString().slice(0, 10); break; }
}
const secs = Number(process.hrtime.bigint() - t0) / 1e9;

// ---------- résultats ----------
const h = bot.history.filter((x) => x.epic === EPIC);
const wins = h.filter((x) => x.profit > 0);
const losses = h.filter((x) => x.profit <= 0);
const gp = wins.reduce((a, x) => a + x.profit, 0);
const gl = -losses.reduce((a, x) => a + x.profit, 0);
const byLayers = {};
for (const x of h) { byLayers[x.layers] ||= { n: 0, pnl: 0 }; byLayers[x.layers].n++; byLayers[x.layers].pnl += x.profit; }
const reasons = {};
for (const x of h) reasons[x.reason] = (reasons[x.reason] || 0) + 1;
const months = {};
let prevBal = START;
for (const [d, bal] of daily) { const m = d.slice(0, 7); months[m] = (months[m] || 0) + (bal - prevBal); prevBal = bal; }
const days = [...daily.values()];
const dayPnl = days.map((v, i) => v - (i ? days[i - 1] : START));
const res = {
  epic: EPIC, mode: MODE, from: new Date(bars[WARM].t).toISOString().slice(0, 10), to: new Date(bars[bars.length - 1].t).toISOString().slice(0, 10),
  bars: bars.length - WARM, ticksPerMin: TICKS, spread: SPREAD, start: START,
  end: +(broker.balance).toFixed(2), net: +(broker.balance - START).toFixed(2), openAtEnd: broker.pos.length,
  baskets: h.length, winRate: h.length ? +(wins.length / h.length * 100).toFixed(1) : 0,
  avgWin: wins.length ? +(gp / wins.length).toFixed(2) : 0, avgLoss: losses.length ? +(-gl / losses.length).toFixed(2) : 0,
  profitFactor: gl ? +(gp / gl).toFixed(2) : null, worst: h.length ? +Math.min(...h.map((x) => x.profit)).toFixed(2) : 0,
  maxDD: +maxDD.toFixed(2), maxDDpct: +(maxDDpct * 100).toFixed(1), minEquity: +minEquity.toFixed(2),
  maxMargin: +broker.stats.maxMargin.toFixed(0), maxNotional: +broker.stats.maxNotional.toFixed(0), maxPositions: broker.stats.maxPositions,
  marginCallMinutes: marginCalls, ruined: belowZero, ruinDate, halfDate, rejected: broker.stats.rejected, stopOuts: broker.stats.stopOuts, haltedDays: dayPnl.filter((v) => v <= -bot.global.dailyLossUsd).length,
  greenDays: dayPnl.filter((v) => v > 0).length, redDays: dayPnl.filter((v) => v < 0).length,
  reasons, byLayers: Object.fromEntries(Object.entries(byLayers).map(([k, v]) => [k, { n: v.n, pnl: +v.pnl.toFixed(2) }])),
  months: Object.fromEntries(Object.entries(months).map(([k, v]) => [k, +v.toFixed(2)])),
  slippage: +broker.stats.slippage.toFixed(2), secs: +secs.toFixed(1),
};
console.log(JSON.stringify(res));
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ ...res, equity: days }));
