// Client REST Capital.com minimal (fetch standard : marche sous Node, Netlify, Deno/Supabase).
import type { Candle } from './indicators.ts';

const HOSTS = {
  demo: 'https://demo-api-capital.backend-capital.com',
  live: 'https://api-capital.backend-capital.com',
};

export interface CapitalCreds {
  apiKey: string;
  identifier: string;
  password: string;
  live: boolean;
}

export interface MarketInfo {
  status: string;
  bid: number;
  offer: number;
  decimals: number;
  minSize: number;
  maxSize: number;
  minStopDist: number;   // distance minimale stop / take profit, en $
}

export interface Position {
  dealId: string;
  dir: 1 | -1;
  size: number;
  level: number;
  stopLevel: number | null;
  profitLevel: number | null;
  openedAt: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const num = (v: unknown) => (v === undefined || v === null || v === '' ? null : Number(v));
const utc = (s: string) => Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);

export class Capital {
  private base: string;
  private tokens: Record<string, string> | null = null;
  private creds: CapitalCreds;

  constructor(creds: CapitalCreds) {
    this.creds = creds;
    this.base = `${creds.live ? HOSTS.live : HOSTS.demo}/api/v1`;
  }

  get isLive() { return this.creds.live; }

  async login() {
    const r = await fetch(`${this.base}/session`, {
      method: 'POST',
      headers: { 'X-CAP-API-KEY': this.creds.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: this.creds.identifier, password: this.creds.password, encryptedPassword: false }),
    });
    if (!r.ok) throw new Error(`Connexion Capital.com refusée (${r.status}) : ${await r.text()}`);
    const cst = r.headers.get('CST');
    const sec = r.headers.get('X-SECURITY-TOKEN');
    if (!cst || !sec) throw new Error('Jetons de session Capital.com absents');
    this.tokens = { CST: cst, 'X-SECURITY-TOKEN': sec };
  }

  private async req(method: string, path: string, body?: unknown) {
    if (!this.tokens) await this.login();
    const r = await fetch(`${this.base}${path}`, {
      method,
      headers: { ...this.tokens!, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const txt = await r.text();
    if (!r.ok) throw new Error(`Capital.com ${method} ${path} → ${r.status} : ${txt.slice(0, 300)}`);
    return txt ? JSON.parse(txt) : {};
  }

  async balance(): Promise<{ balance: number; currency: string }> {
    const j = await this.req('GET', '/accounts');
    const accs = j.accounts || [];
    const a = accs.find((x: any) => x.preferred) || accs[0];
    if (!a) throw new Error('Aucun compte Capital.com');
    return { balance: Number(a.balance?.balance ?? 0), currency: a.currency };
  }

  async market(epic: string): Promise<MarketInfo> {
    const j = await this.req('GET', `/markets/${encodeURIComponent(epic)}`);
    const rules = j.dealingRules || {};
    const bid = Number(j.snapshot?.bid);
    const ms = rules.minStopOrProfitDistance;
    const minStopDist = !ms ? 0 : ms.unit === 'PERCENTAGE' ? bid * Number(ms.value) / 100 : Number(ms.value);
    return {
      status: j.snapshot?.marketStatus,
      bid,
      offer: Number(j.snapshot?.offer),
      decimals: Number.isInteger(j.snapshot?.decimalPlacesFactor) ? j.snapshot.decimalPlacesFactor : 2,
      minSize: Number(rules.minDealSize?.value ?? 0.01),
      maxSize: Number(rules.maxDealSize?.value ?? Infinity),
      minStopDist,
    };
  }

  /** Bougies en prix médian (bid+ask)/2, la plus ancienne en premier. */
  async candles(epic: string, resolution: 'MINUTE' | 'MINUTE_5', max: number): Promise<Candle[]> {
    const j = await this.req('GET', `/prices/${encodeURIComponent(epic)}?resolution=${resolution}&max=${max}`);
    const mid = (p: any) => (Number(p?.bid) + Number(p?.ask ?? p?.bid)) / 2;
    return (j.prices || []).map((p: any) => ({
      time: utc(p.snapshotTimeUTC || p.snapshotTime),
      open: mid(p.openPrice),
      high: mid(p.highPrice),
      low: mid(p.lowPrice),
      close: mid(p.closePrice),
    })).filter((c: Candle) => Number.isFinite(c.time) && Number.isFinite(c.close));
  }

  async positions(epic: string): Promise<Position[]> {
    const j = await this.req('GET', '/positions');
    return (j.positions || [])
      .filter((x: any) => x.market?.epic === epic)
      .map(({ position: p }: any) => ({
        dealId: p.dealId,
        dir: p.direction === 'BUY' ? 1 : -1,
        size: Number(p.size),
        level: Number(p.level),
        stopLevel: num(p.stopLevel),
        profitLevel: num(p.profitLevel),
        openedAt: utc(p.createdDateUTC || p.createdDate),
      }));
  }

  /** Résultats réalisés depuis `fromMs` (transactions de type TRADE sur l'or). */
  async closedTrades(fromMs: number, nameMatch = /gold|xau/i): Promise<{ time: number; pnl: number }[]> {
    const iso = (t: number) => new Date(t).toISOString().slice(0, 19);
    const j = await this.req('GET', `/history/transactions?from=${iso(fromMs)}&to=${iso(Date.now() + 60_000)}`);
    return (j.transactions || [])
      .filter((t: any) => String(t.transactionType || '').toUpperCase() === 'TRADE' && nameMatch.test(t.instrumentName || ''))
      .map((t: any) => ({ time: utc(t.dateUtc || t.dateUTC || t.date), pnl: Number(t.size ?? 0) }))
      .filter((t: any) => Number.isFinite(t.time));
  }

  private async confirm(ref: string) {
    for (let k = 0; k < 5; k++) {
      try {
        const c = await this.req('GET', `/confirms/${encodeURIComponent(ref)}`);
        if (c.dealStatus) return c;
      } catch (e) { if (k === 4) throw e; }
      await sleep(300 * (k + 1));
    }
    throw new Error(`Confirmation introuvable (${ref})`);
  }

  async open(epic: string, dir: 1 | -1, size: number, stopLevel: number, profitLevel: number) {
    const j = await this.req('POST', '/positions', {
      epic, direction: dir > 0 ? 'BUY' : 'SELL', size, guaranteedStop: false, stopLevel, profitLevel,
    });
    const c = await this.confirm(j.dealReference);
    if (c.dealStatus !== 'ACCEPTED') throw new Error(`Ordre refusé : ${c.reason || c.dealStatus}`);
    return { dealId: c.affectedDeals?.[0]?.dealId || c.dealId, level: Number(c.level) };
  }

  async updateStops(dealId: string, stopLevel: number, profitLevel: number | null) {
    const body: Record<string, unknown> = { stopLevel };
    if (profitLevel !== null) body.profitLevel = profitLevel;   // renvoyé pour ne pas perdre le take profit
    await this.req('PUT', `/positions/${encodeURIComponent(dealId)}`, body);
  }

  async close(dealId: string) {
    const j = await this.req('DELETE', `/positions/${encodeURIComponent(dealId)}`);
    if (j.dealReference) {
      const c = await this.confirm(j.dealReference);
      if (c.dealStatus !== 'ACCEPTED') throw new Error(`Clôture refusée : ${c.reason || c.dealStatus}`);
    }
  }
}
