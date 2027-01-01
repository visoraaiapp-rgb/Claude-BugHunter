// Courtier simulé (papier) : prix réels publics (Binance : PAXG pour l'or, BTC pour le bitcoin)
// avec repli sur une marche aléatoire hors ligne. Aucun ordre réel.

const SOURCES = { GOLD: 'PAXGUSDT', BTCUSD: 'BTCUSDT' };
const SPREAD = { GOLD: 0.35, BTCUSD: 30 };
const SEED = { GOLD: 4300, BTCUSD: 90000 };
const HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];

export class SimBroker {
  constructor({ startBalance = 10000, fetchImpl = globalThis.fetch } = {}) {
    this.name = 'sim';
    this.env = 'sim';
    this.fetch = fetchImpl;
    this.balance = startBalance;
    this.pos = [];
    this.seq = 54680000 + Math.floor(Math.random() * 9999);
    this.series = {};
    this.offline = false;
    this.lastKlines = {};
    this.orders = [];
  }

  toJSON() { return { balance: this.balance, pos: this.pos, orders: this.orders, seq: this.seq }; }
  restore(s) {
    if (!s) return;
    Object.assign(this, { balance: s.balance ?? this.balance, pos: s.pos || [], orders: s.orders || [], seq: s.seq || this.seq });
  }

  async init() { return this.account(); }

  async get(path) {
    let err;
    for (const h of HOSTS) {
      try {
        const r = await this.fetch(h + path, { signal: AbortSignal.timeout(6000) });
        if (r.ok) return r.json();
        err = new Error(`HTTP ${r.status}`);
      } catch (e) { err = e; }
    }
    throw err;
  }

  async loadKlines(epic) {
    try {
      const k = await this.get(`/api/v3/klines?symbol=${SOURCES[epic]}&interval=1m&limit=300`);
      this.series[epic] = k.map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4] }));
      this.offline = false;
    } catch {
      this.offline = true;
      if (!this.series[epic]) this.series[epic] = randomSeries(SEED[epic], epic === 'GOLD' ? 0.6 : 45);
    }
    this.lastKlines[epic] = Date.now();
  }

  async quotes(epics) {
    const out = {};
    for (const epic of epics) {
      if (!this.series[epic] || Date.now() - (this.lastKlines[epic] || 0) > 30e3) await this.loadKlines(epic);
      let mid;
      if (!this.offline) {
        try { mid = +(await this.get(`/api/v3/ticker/price?symbol=${SOURCES[epic]}`)).price; } catch { this.offline = true; }
      }
      const s = this.series[epic];
      const last = s[s.length - 1];
      if (!Number.isFinite(mid)) mid = last.c + (Math.random() - 0.5) * (epic === 'GOLD' ? 0.4 : 30);
      const minute = Math.floor(Date.now() / 60e3) * 60e3;
      if (minute > last.t) s.push({ t: minute, o: last.c, h: Math.max(last.c, mid), l: Math.min(last.c, mid), c: mid });
      else { last.c = mid; last.h = Math.max(last.h, mid); last.l = Math.min(last.l, mid); }
      if (s.length > 400) s.splice(0, s.length - 400);
      const half = SPREAD[epic] / 2;
      out[epic] = { bid: mid - half, ask: mid + half, status: 'TRADEABLE', time: Date.now() };
    }
    this.last = out;
    // déclenchement des ordres STOP simulés
    for (const o of [...this.orders]) {
      const q = out[o.epic];
      if (!q || !((o.dir > 0 && q.ask >= o.level) || (o.dir < 0 && q.bid <= o.level))) continue;
      this.orders = this.orders.filter((x) => x !== o);
      const level = o.dir > 0 ? Math.max(o.level, q.ask) : Math.min(o.level, q.bid);
      this.pos.push({ dealId: String(++this.seq), epic: o.epic, dir: o.dir, size: o.size, level, time: Date.now() });
    }
    // stops et objectifs simulés
    for (const p of [...this.pos]) {
      const q = out[p.epic];
      if (!q) continue;
      const x = p.dir > 0 ? q.bid : q.ask;
      let exit = null;
      if (Number.isFinite(p.stop) && p.dir * (x - p.stop) <= 0) exit = p.stop;
      else if (Number.isFinite(p.tp) && p.dir * (x - p.tp) >= 0) exit = p.tp;
      if (exit === null) continue;
      this.balance += p.dir * (exit - p.level) * p.size;
      this.pos = this.pos.filter((y) => y !== p);
    }
    return out;
  }

  async dailyCandles(epic, max = 80) {
    try {
      const k = await this.get(`/api/v3/klines?symbol=${SOURCES[epic]}&interval=1d&limit=${max}`);
      return k.map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4] }));
    } catch {
      const s = randomSeries(SEED[epic], epic === 'GOLD' ? 25 : 1500);
      const day = Math.floor(Date.now() / 864e5) * 864e5;
      return s.slice(-max).map((c, i, a) => ({ ...c, t: day - (a.length - 1 - i) * 864e5 }));
    }
  }

  rules() { return { minSize: 0.01, step: 0.01 }; }

  async candles(epic, max = 300, resolution = 'MINUTE') {
    const iv = { MINUTE_5: '5m', HOUR: '1h' }[resolution];
    if (iv) {
      try {
        const k = await this.get(`/api/v3/klines?symbol=${SOURCES[epic]}&interval=${iv}&limit=${max}`);
        return k.map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4] }));
      } catch {
        const ms = iv === '5m' ? 300e3 : 3600e3;
        const s = randomSeries(SEED[epic], epic === 'GOLD' ? (iv === '5m' ? 1.5 : 4) : 300);
        const end = Math.floor(Date.now() / ms) * ms;
        return s.slice(-max).map((c, i, a) => ({ ...c, t: end - (a.length - 1 - i) * ms }));
      }
    }
    if (!this.series[epic]) await this.loadKlines(epic);
    return this.series[epic].map((c) => ({ ...c }));
  }

  mark(p) {
    const q = this.last?.[p.epic];
    if (!q) return 0;
    return p.dir > 0 ? (q.bid - p.level) * p.size : (p.level - q.ask) * p.size;
  }

  async positions() {
    return this.pos.map((p) => ({ ...p, upl: this.mark(p) }));
  }

  async account() {
    const floating = this.pos.reduce((s, p) => s + this.mark(p), 0);
    const margin = this.pos.reduce((s, p) => s + p.level * p.size * (p.epic === 'GOLD' ? 0.05 : 0.5), 0);
    const equity = this.balance + floating;
    return { id: 'SIM', name: 'Simulation', currency: 'USD', balance: this.balance, equity, floating, available: equity - margin, margin };
  }

  async open(epic, dir, size, stop, tp) {
    const q = this.last?.[epic] || (await this.quotes([epic]))[epic];
    const p = { dealId: String(++this.seq), epic, dir, size, level: dir > 0 ? q.ask : q.bid, time: Date.now() };
    if (Number.isFinite(stop)) p.stop = stop;
    if (Number.isFinite(tp)) p.tp = tp;
    this.pos.push(p);
    return { dealId: p.dealId, level: p.level, size, time: p.time };
  }

  async updatePosition(dealId, stop, tp) {
    const p = this.pos.find((x) => x.dealId === dealId);
    if (!p) throw new Error('Position introuvable');
    if (Number.isFinite(stop)) p.stop = stop;
    if (Number.isFinite(tp)) p.tp = tp;
  }

  async close(dealId) {
    const i = this.pos.findIndex((p) => p.dealId === dealId);
    if (i < 0) throw new Error('Position introuvable');
    const profit = this.mark(this.pos[i]);
    this.balance += profit;
    this.pos.splice(i, 1);
    return { profit };
  }

  async workingOrders() { return this.orders.map((o) => ({ ...o })); }
  async placeStop(epic, dir, size, level) {
    const o = { orderId: `W${++this.seq}`, epic, dir, size, level };
    this.orders.push(o);
    return { orderId: o.orderId };
  }
  async updateStop(orderId, level) {
    const o = this.orders.find((x) => x.orderId === orderId);
    if (!o) throw new Error('Ordre introuvable');
    o.level = level;
  }
  async cancelStop(orderId) { this.orders = this.orders.filter((x) => x.orderId !== orderId); }

  async hedging() { return true; }
  async enableHedging() { return true; }
}

function randomSeries(start, vol) {
  const out = [];
  let p = start;
  const now = Math.floor(Date.now() / 60e3) * 60e3;
  for (let i = 299; i >= 0; i--) {
    const o = p;
    const c = o + (Math.random() - 0.5) * vol * 2;
    out.push({ t: now - i * 60e3, o, h: Math.max(o, c) + Math.random() * vol, l: Math.min(o, c) - Math.random() * vol, c });
    p = c;
  }
  return out;
}
