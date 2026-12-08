PARTIE 2 du bot or : crée ces fichiers en suivant exactement les mêmes règles que pour la partie 1 (copie exacte, aucun fichier existant modifié).

### Fichier `gold/capital.ts`

```ts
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
```

### Fichier `gold/runTick.ts`

```ts
// Une passe du bot or, appelée chaque minute par cron-job.org.
// Variables d'environnement :
//   CAPITAL_API_KEY, CAPITAL_IDENTIFIER, CAPITAL_PASSWORD   identifiants API Capital.com
//   CAPITAL_ENV          "demo" (défaut) ou "live" pour le compte réel
//   GOLD_BOT_ENABLED     "true" pour activer (coupe-circuit : tout autre valeur = bot arrêté)
//   GOLD_DRY_RUN         "true" = calcule tout mais n'envoie aucun ordre
//   GOLD_PROFILE         "prudent" (défaut) ou "rapide" (20+ trades par jour) — voir config.ts
//   GOLD_*               surcharges des paramètres de config.ts
import { Capital } from './capital.ts';
import { loadGoldConfig } from './config.ts';
import type { Candle } from './indicators.ts';
import { atr } from './indicators.ts';
import { entryWindow, goldSignal, managePosition, parisClock, positionSize, riskGate } from './strategy.ts';

type Env = Record<string, string | undefined>;

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** Retire la bougie encore en cours de formation. */
function closedOnly(c: Candle[], periodMs: number, now: number) {
  return c.filter((b) => b.time + periodMs <= now);
}

export async function runGoldTick(env: Env, now = new Date()) {
  const log: string[] = [];
  const report: Record<string, unknown> = { at: now.toISOString(), log };

  if (env.GOLD_BOT_ENABLED !== 'true') return { ...report, status: 'off', message: 'GOLD_BOT_ENABLED ≠ true' };
  const dry = env.GOLD_DRY_RUN === 'true';
  const cfg = loadGoldConfig(env);
  const cap = new Capital({
    apiKey: env.CAPITAL_API_KEY || '',
    identifier: env.CAPITAL_IDENTIFIER || '',
    password: env.CAPITAL_PASSWORD || '',
    live: env.CAPITAL_ENV === 'live',
  });
  report.mode = `${cap.isLive ? 'RÉEL' : 'DÉMO'}${dry ? ' (simulation)' : ''}`;
  report.profile = (env.GOLD_PROFILE || 'prudent').toLowerCase();

  const mkt = await cap.market(cfg.EPIC);
  const spread = mkt.offer - mkt.bid;
  report.market = { status: mkt.status, bid: mkt.bid, offer: mkt.offer, spread: round(spread, 3) };
  if (mkt.status !== 'TRADEABLE') return { ...report, status: 'closed', message: `marché ${mkt.status}` };

  const [m1raw, m5raw] = await Promise.all([
    cap.candles(cfg.EPIC, 'MINUTE', 300),
    cap.candles(cfg.EPIC, 'MINUTE_5', 1000),   // 1000 bougies : EMA 200 stabilisée
  ]);
  const m1 = closedOnly(m1raw, 60_000, now.getTime());
  const m5 = closedOnly(m5raw, 300_000, now.getTime());
  const a = atr(m1, cfg.ATR_PERIOD);
  const vol = a[a.length - 1];
  report.atr = Number.isFinite(vol) ? round(vol, 3) : null;

  // 1) Position déjà ouverte : on la gère, on n'en ouvre pas d'autre.
  const open = await cap.positions(cfg.EPIC);
  if (open.length) {
    for (const p of open) {
      const exitPrice = p.dir > 0 ? mkt.bid : mkt.offer;
      const m = managePosition(cfg, p, exitPrice, vol, now);
      log.push(`${p.dealId} : ${m.reason}`);
      if (dry || m.type === 'none') continue;
      if (m.type === 'close') await cap.close(p.dealId);
      if (m.type === 'breakeven') await cap.updateStops(p.dealId, round(m.stopLevel, mkt.decimals), p.profitLevel);
    }
    return { ...report, status: 'managing', positions: open };
  }

  // 2) Filtres horaires et garde-fous du jour.
  const win = entryWindow(cfg, now);
  if (!win.ok) return { ...report, status: 'wait', message: win.reason };

  const { balance, currency } = await cap.balance();
  const midnight = now.getTime() - parisClock(now).minutes * 60_000 - now.getUTCSeconds() * 1000;
  const closed = await cap.closedTrades(midnight);
  report.today = { trades: closed.length, pnl: round(closed.reduce((s, t) => s + t.pnl, 0), 2), currency };
  const gate = riskGate(cfg, closed, closed.length, balance, now);
  if (!gate.ok) return { ...report, status: 'blocked', message: gate.reason };

  if (spread > cfg.MAX_SPREAD) return { ...report, status: 'wait', message: `spread trop large (${spread.toFixed(2)} $)` };

  // 3) Signal.
  const sig = goldSignal(cfg, m1, m5);
  report.signal = sig.reason;
  if (!sig.dir) return { ...report, status: 'wait', message: sig.reason };

  const entry = sig.dir > 0 ? mkt.offer : mkt.bid;
  const stopDist = Math.max(cfg.SL_ATR * sig.atr, mkt.minStopDist);
  const tpDist = Math.max(cfg.TP_ATR * sig.atr, mkt.minStopDist);
  const stopLevel = round(entry - sig.dir * stopDist, mkt.decimals);
  const profitLevel = round(entry + sig.dir * tpDist, mkt.decimals);
  const size = positionSize(cfg, balance, stopDist, mkt.minSize, mkt.maxSize);
  const order = { dir: sig.dir > 0 ? 'BUY' : 'SELL', size, entry, stopLevel, profitLevel, risk: round(size * stopDist * cfg.POINT_VALUE, 2) };
  report.order = order;
  if (!size) return { ...report, status: 'skip', message: `taille < minimum (${mkt.minSize}) pour ${cfg.RISK_PCT} % de risque` };
  if (dry) return { ...report, status: 'signal', message: 'simulation : ordre non envoyé' };

  const res = await cap.open(cfg.EPIC, sig.dir, size, stopLevel, profitLevel);
  return { ...report, status: 'opened', deal: res };
}
```

### Fichier `netlify/functions/gold-tick.ts`

```ts
// Netlify Function (projets Bolt.new déployés sur Netlify).
// URL : https://<votre-site>.netlify.app/api/gold-tick
// Placer le dossier gold/ dans src/gold/ du projet.
import { runGoldTick } from '../../src/gold/runTick.ts';

export default async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runGoldTick(process.env as Record<string, string | undefined>);
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
};

export const config = { path: '/api/gold-tick' };
```

### Fichier `supabase/functions/gold-tick/index.ts (seulement si Supabase)`

```ts
// Supabase Edge Function (projets Bolt.new connectés à Supabase).
// URL : https://<projet>.supabase.co/functions/v1/gold-tick
// Placer le dossier gold/ dans supabase/functions/_shared/gold/.
// Déployer sans vérification JWT : `supabase functions deploy gold-tick --no-verify-jwt`
// (la protection se fait par l'en-tête x-cron-secret).
import { runGoldTick } from '../_shared/gold/runTick.ts';

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runGoldTick(Deno.env.toObject());
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
});
```

APRÈS AVOIR CRÉÉ LES FICHIERS
1. Si tu as utilisé Supabase au lieu de Netlify, ne crée pas le fichier Netlify, et indique-moi la commande de déploiement : `supabase functions deploy gold-tick --no-verify-jwt`.
2. Ajoute dans `.env.example` (sans valeurs réelles) les variables suivantes, avec un commentaire pour chacune :
   CAPITAL_API_KEY=
   CAPITAL_IDENTIFIER=
   CAPITAL_PASSWORD=
   CAPITAL_ENV=demo
   CRON_SECRET=
   GOLD_BOT_ENABLED=false
   GOLD_DRY_RUN=true
   GOLD_PROFILE=prudent      # ou rapide (20+ trades par jour)
   GOLD_POINT_VALUE=1
3. Si mon projet a déjà une interface (tableau de bord), ajoute-y une petite carte « Bot or » en lecture seule qui affiche :
   - le mode (DÉMO ou RÉEL, simulation ou non) et le profil (prudent ou rapide) ;
   - les principaux paramètres de `config.ts` (risque par trade, stop et objectif en ATR, sessions, perte max du jour).
   Cette carte ne doit jamais appeler `/api/gold-tick` ni afficher de secret. Si le projet n'a pas d'interface, n'en crée pas.
4. Ne lance aucun ordre et ne modifie pas les variables d'environnement de production : je les règlerai moi-même dans Netlify (ou Supabase).
5. Termine par un résumé : liste des fichiers créés, éventuelle modification de l'ancien bot pour retirer l'or, et URL finale de la fonction (`https://<mon-site>.netlify.app/api/gold-tick`).
