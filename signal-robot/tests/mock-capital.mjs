// Faux client Capital.com pour les tests et la démonstration hors ligne.

export function synthCandles(n = 600, { start = 2000, tfSec = 900, seed = 7, endTime = Math.floor(Date.now() / 1000) } = {}) {
  let a = seed >>> 0;
  const rnd = () => { // mulberry32
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [];
  let p = start, drift = 0;
  const t0 = Math.floor(endTime / tfSec) * tfSec - (n - 1) * tfSec;
  for (let i = 0; i < n; i++) {
    if (i % 60 === 0) drift = (rnd() - 0.5) * 0.003;
    const o = p, c = o * (1 + drift + (rnd() - 0.5) * 0.006);
    const h = Math.max(o, c) * (1 + rnd() * 0.002), l = Math.min(o, c) * (1 - rnd() * 0.002);
    out.push({ time: t0 + i * tfSec, open: o, high: h, low: l, close: c, spread: 0.3, volume: 100 });
    p = c;
  }
  return out;
}

export class MockCapital {
  constructor({ candles = synthCandles(), balance = 10000 } = {}) {
    this.candles = candles;
    this.balance = balance;
    this.positionsList = [];
    this.calls = [];
    this.n = 0;
  }
  async accounts() { return [{ id: 'A1', name: 'Démo', currency: 'USD', preferred: true, balance: this.balance, available: this.balance, pnl: 0 }]; }
  async prices() { this.calls.push('prices'); return this.candles; }
  get last() { return this.candles.at(-1).close; }
  async market(epic) { return { epic, status: 'TRADEABLE', bid: this.last - 0.15, offer: this.last + 0.15, decimals: 2, minSize: 0.01, maxSize: 1000, minStopDistance: 0 }; }
  async positions() { return this.positionsList; }
  async search(q) { return [{ epic: q.toUpperCase(), name: q, type: 'COMMODITIES' }]; }
  async open(o) {
    this.calls.push(['open', o]);
    const dealId = `D${++this.n}`;
    const level = o.dir > 0 ? this.last + 0.15 : this.last - 0.15;
    this.positionsList.push({ dealId, epic: o.epic, dir: o.dir, size: o.size, level, bid: this.last - 0.15, offer: this.last + 0.15, stopLevel: o.stopLevel, profitLevel: o.profitLevel });
    return { dealId, level, size: o.size };
  }
  async updateStops(dealId, s) { this.calls.push(['updateStops', dealId, s]); return true; }
  async close(dealId) { this.calls.push(['close', dealId]); this.positionsList = this.positionsList.filter((p) => p.dealId !== dealId); return true; }
  async ping() { return {}; }
}
