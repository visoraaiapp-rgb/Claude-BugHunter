Ajoute à mon projet existant un bot de trading automatique dédié uniquement à l'or (epic Capital.com `GOLD`), appelé chaque minute par cron-job.org.

RÈGLES IMPORTANTES
1. Ne modifie, ne supprime et ne renomme AUCUN fichier existant, sauf pour le point 3.
2. Copie les fichiers ci-dessous EXACTEMENT, caractère pour caractère, sans les réécrire, les simplifier ni les « améliorer ».
3. Si mon code actuel ouvre déjà des positions sur l'or (epic GOLD, XAUUSD ou instrument « Gold »), retire uniquement l'or de ses actifs tradés, pour que deux bots ne passent jamais d'ordres sur l'or en même temps. Ne change rien d'autre dans l'ancien bot. Dis-moi précisément ce que tu as modifié.
4. N'écris aucune clé API, aucun identifiant ni mot de passe dans le code : tout passe par les variables d'environnement.
5. N'installe aucune dépendance : le code n'utilise que `fetch` et `Intl`.

OÙ METTRE LES FICHIERS
- Si mon projet est déployé sur Netlify (cas par défaut de Bolt.new) : mets les 5 fichiers du dossier `gold` dans `src/gold/`, et crée `netlify/functions/gold-tick.ts` (donné dans la partie 2).
- Si mon bot actuel tourne dans des Supabase Edge Functions : mets les 5 fichiers dans `supabase/functions/_shared/gold/` et crée `supabase/functions/gold-tick/index.ts` (donné dans la partie 2) au lieu du fichier Netlify.
- Si `tsconfig.json` refuse les imports qui finissent par `.ts`, ajoute `"allowImportingTsExtensions": true` et `"noEmit": true` dans `compilerOptions`, sans rien changer d'autre.

Voici la PARTIE 1 (3 fichiers). Crée-les, puis attends la partie 2 avant de déployer.

### Fichier `gold/config.ts`

```ts
// ─────────────────────────────────────────────────────────────────────────────
//  PARAMÈTRES OR (XAU/USD) — le seul fichier à modifier pour régler le bot.
//  Toutes les distances sont en dollars ($) sur le prix de l'once.
//  Chaque valeur peut être remplacée par une variable d'environnement
//  du même nom préfixée par GOLD_ (ex. GOLD_RISK_PCT=0.3).
// ─────────────────────────────────────────────────────────────────────────────

export const GOLD_DEFAULTS = {
  // Marché
  EPIC: 'GOLD',                 // vérifier avec GET /markets?searchTerm=gold
  POINT_VALUE: 1,               // gain/perte en devise du compte pour 1 $ de mouvement et une taille de 1
                                // (compte en USD : 1 ; compte en EUR : ~0.86, à ajuster au cours EUR/USD)

  // Tendance (bougies M5)
  TREND_EMA_FAST: 50,
  TREND_EMA_SLOW: 200,

  // Entrée (bougies M1)
  EMA_PULLBACK: 20,             // zone de repli : entre l'EMA 20…
  EMA_SUPPORT: 50,              // …et l'EMA 50
  PULLBACK_LOOKBACK: 5,         // le repli doit avoir eu lieu dans les 5 dernières bougies
  RSI_PERIOD: 14,
  RSI_LONG: 40,                 // achat : le RSI a touché ≤ 40 pendant le repli puis repasse au-dessus
  RSI_SHORT: 60,                // vente : le RSI a touché ≥ 60 pendant le repli puis repasse en dessous
  ATR_PERIOD: 14,

  // Sorties (multiples de l'ATR M1)
  SL_ATR: 1.2,
  TP_ATR: 1.8,
  BREAKEVEN_ATR: 1.0,           // quand le gain atteint 1 × ATR, le stop passe au prix d'entrée
  BREAKEVEN_BUFFER: 0.10,       // $ ajoutés au prix d'entrée pour couvrir le spread
  MAX_HOLD_MIN: 45,             // clôture forcée au bout de 45 minutes

  // Filtres de marché
  MAX_SPREAD: 0.60,             // $ : pas d'entrée si le spread est plus large
  MIN_ATR: 0.40,                // $ : marché trop calme en dessous
  MAX_ATR: 6.00,                // $ : marché trop agité au-dessus
  SESSIONS_PARIS: '09:00-11:00,14:00-17:30',   // heures de Paris, séparées par des virgules
  TRADE_DAYS: '1,2,3,4,5',      // 1 = lundi … 5 = vendredi
  FRIDAY_STOP: '16:00',         // le vendredi, plus d'entrée après cette heure (Paris)
  NEWS_BLACKOUTS: '',           // annonces en UTC, ex. "2026-12-10T19:00,2027-01-09T13:30"
  NEWS_WINDOW_MIN: 30,          // minutes bloquées avant ET après chaque annonce
  NFP_AUTO: true,               // bloque 13:00-15:00 Paris le premier vendredi du mois (NFP)

  // Gestion du risque
  RISK_PCT: 0.5,                // % du solde risqué par trade
  MAX_TRADES_DAY: 6,
  MAX_DAILY_LOSS_PCT: 2.0,      // arrêt du bot pour la journée au-delà
  MAX_CONSEC_LOSSES: 3,         // arrêt pour la journée après 3 pertes d'affilée
  COOLDOWN_MIN: 5,              // pause après chaque clôture
  MAX_SIZE: 5,                  // taille maximale absolue (garde-fou)
};

export type GoldConfig = typeof GOLD_DEFAULTS;

// ─────────────────────────────────────────────────────────────────────────────
//  PROFILS — choisis avec la variable GOLD_PROFILE (défaut : « prudent »).
//  Un profil ne remplace que les valeurs qu'il liste ; les variables GOLD_*
//  restent prioritaires sur le profil.
// ─────────────────────────────────────────────────────────────────────────────

export const GOLD_PROFILES: Record<string, Partial<GoldConfig>> = {
  // Profil d'origine : peu de trades (quelques-uns par semaine), filtres stricts.
  prudent: {},

  // Objectif : 20 trades par jour ou plus. Règles plus souples, positions courtes,
  // journée de trading élargie, risque par trade réduit pour encaisser les séries de pertes.
  rapide: {
    TREND_EMA_FAST: 20,         // tendance M5 plus réactive (EMA 20 / 50)
    TREND_EMA_SLOW: 50,
    EMA_PULLBACK: 9,            // repli sur l'EMA 9…
    EMA_SUPPORT: 21,            // …sans clôturer sous l'EMA 21
    PULLBACK_LOOKBACK: 3,
    RSI_PERIOD: 7,
    RSI_LONG: 60,               // seuils larges : c'est le réglage qui fait monter la fréquence
    RSI_SHORT: 40,
    SL_ATR: 1.2,
    TP_ATR: 1.5,
    BREAKEVEN_ATR: 0.7,
    BREAKEVEN_BUFFER: 0.05,
    MAX_HOLD_MIN: 15,
    MIN_ATR: 0.30,
    SESSIONS_PARIS: '08:00-12:00,13:00-21:00',
    FRIDAY_STOP: '19:00',
    RISK_PCT: 0.2,              // 20 trades × 0,2 % : une mauvaise journée reste sous le plafond de 3 %
    MAX_TRADES_DAY: 40,
    MAX_DAILY_LOSS_PCT: 3.0,
    MAX_CONSEC_LOSSES: 6,
    COOLDOWN_MIN: 1,
  },
};

/** Profil puis surcharges GOLD_* lues dans l'environnement. */
export function loadGoldConfig(env: Record<string, string | undefined>): GoldConfig {
  const name = (env.GOLD_PROFILE || 'prudent').toLowerCase();
  const profile = GOLD_PROFILES[name];
  if (!profile) throw new Error(`GOLD_PROFILE inconnu : « ${name} » (choix : ${Object.keys(GOLD_PROFILES).join(', ')})`);
  const cfg: Record<string, unknown> = { ...GOLD_DEFAULTS, ...profile };
  for (const [k, def] of Object.entries(GOLD_DEFAULTS)) {
    const raw = env[`GOLD_${k}`];
    if (raw === undefined || raw === '') continue;
    if (typeof def === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error(`GOLD_${k} doit être un nombre (reçu « ${raw} »)`);
      cfg[k] = n;
    } else if (typeof def === 'boolean') {
      cfg[k] = /^(1|true|oui|yes)$/i.test(raw);
    } else {
      cfg[k] = raw;
    }
  }
  return cfg as GoldConfig;
}
```

### Fichier `gold/indicators.ts`

```ts
export interface Candle {
  time: number;   // ms UTC (ouverture de la bougie)
  open: number;
  high: number;
  low: number;
  close: number;
}

/** EMA classique, initialisée sur la SMA des `period` premières valeurs. */
export function ema(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length < period) return out;
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** RSI de Wilder. */
export function rsi(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d > 0) gain += d; else loss -= d;
  }
  gain /= period;
  loss /= period;
  out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** ATR de Wilder. */
export function atr(c: Candle[], period: number): number[] {
  const out = new Array<number>(c.length).fill(NaN);
  if (c.length <= period) return out;
  const tr = c.map((b, i) => (i === 0
    ? b.high - b.low
    : Math.max(b.high - b.low, Math.abs(b.high - c[i - 1].close), Math.abs(b.low - c[i - 1].close))));
  let prev = tr.slice(1, period + 1).reduce((a, b) => a + b, 0) / period;
  out[period] = prev;
  for (let i = period + 1; i < c.length; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}
```

### Fichier `gold/strategy.ts`

```ts
// Logique de décision pure (aucun appel réseau) : testable et identique en démo et en réel.
import type { GoldConfig } from './config.ts';
import { atr, ema, rsi, type Candle } from './indicators.ts';

export type Dir = 1 | -1;

// ── Horaires ────────────────────────────────────────────────────────────────

const PARIS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris', weekday: 'short', hour: '2-digit', minute: '2-digit', day: '2-digit', hourCycle: 'h23',
});
const WD: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function parisClock(now: Date) {
  const p = Object.fromEntries(PARIS.formatToParts(now).map((x) => [x.type, x.value]));
  return { weekday: WD[p.weekday], minutes: Number(p.hour) * 60 + Number(p.minute), day: Number(p.day) };
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.trim().split(':').map(Number);
  return h * 60 + (m || 0);
};

/** Le bot a-t-il le droit d'ouvrir une position maintenant ? */
export function entryWindow(cfg: GoldConfig, now: Date): { ok: boolean; reason: string } {
  const { weekday, minutes, day } = parisClock(now);
  const days = cfg.TRADE_DAYS.split(',').map(Number);
  if (!days.includes(weekday)) return { ok: false, reason: 'jour non tradé' };
  if (weekday === 5 && cfg.FRIDAY_STOP && minutes >= toMin(cfg.FRIDAY_STOP)) {
    return { ok: false, reason: 'vendredi après l\'heure limite' };
  }
  const inSession = cfg.SESSIONS_PARIS.split(',').filter(Boolean).some((s) => {
    const [a, b] = s.split('-');
    return minutes >= toMin(a) && minutes < toMin(b);
  });
  if (!inSession) return { ok: false, reason: 'hors des sessions autorisées' };
  if (cfg.NFP_AUTO && weekday === 5 && day <= 7 && minutes >= 13 * 60 && minutes < 15 * 60) {
    return { ok: false, reason: 'fenêtre NFP (1er vendredi du mois)' };
  }
  const win = cfg.NEWS_WINDOW_MIN * 60_000;
  for (const s of cfg.NEWS_BLACKOUTS.split(',').map((x) => x.trim()).filter(Boolean)) {
    const t = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
    if (Number.isFinite(t) && Math.abs(now.getTime() - t) <= win) {
      return { ok: false, reason: `annonce économique (${s} UTC)` };
    }
  }
  return { ok: true, reason: 'ok' };
}

// ── Signal ──────────────────────────────────────────────────────────────────

export interface Signal {
  dir: Dir | 0;
  atr: number;
  reason: string;
}

/**
 * m1 et m5 ne doivent contenir que des bougies CLÔTURÉES (la dernière = la plus récente).
 * Tendance en M5 (EMA 50/200), entrée en M1 sur un repli vers l'EMA 20-50 confirmé par le RSI.
 */
export function goldSignal(cfg: GoldConfig, m1: Candle[], m5: Candle[]): Signal {
  const c5 = m5.map((b) => b.close);
  const f5 = ema(c5, cfg.TREND_EMA_FAST);
  const s5 = ema(c5, cfg.TREND_EMA_SLOW);
  const k = c5.length - 1;
  if (!(k >= 0 && Number.isFinite(s5[k]))) return { dir: 0, atr: NaN, reason: `pas assez de bougies M5 (${m5.length})` };

  const c1 = m1.map((b) => b.close);
  const e20 = ema(c1, cfg.EMA_PULLBACK);
  const e50 = ema(c1, cfg.EMA_SUPPORT);
  const r = rsi(c1, cfg.RSI_PERIOD);
  const a = atr(m1, cfg.ATR_PERIOD);
  const i = m1.length - 1;
  const L = cfg.PULLBACK_LOOKBACK;
  if (i - L < 1 || !Number.isFinite(e50[i - L]) || !Number.isFinite(r[i - L]) || !Number.isFinite(a[i])) {
    return { dir: 0, atr: NaN, reason: `pas assez de bougies M1 (${m1.length})` };
  }
  const vol = a[i];
  if (vol < cfg.MIN_ATR) return { dir: 0, atr: vol, reason: `ATR trop faible (${vol.toFixed(2)})` };
  if (vol > cfg.MAX_ATR) return { dir: 0, atr: vol, reason: `ATR trop élevé (${vol.toFixed(2)})` };

  const up = f5[k] > s5[k] && c5[k] > f5[k];
  const down = f5[k] < s5[k] && c5[k] < f5[k];
  if (!up && !down) return { dir: 0, atr: vol, reason: 'pas de tendance M5 nette' };

  const span = Array.from({ length: L }, (_, n) => i - L + n);   // bougies du repli (avant la bougie signal)
  const bar = m1[i];

  if (up) {
    const touched = span.some((j) => m1[j].low <= e20[j]);
    const held = [...span, i].every((j) => m1[j].close >= e50[j]);
    const dipped = Math.min(...span.map((j) => r[j])) <= cfg.RSI_LONG;
    const trigger = bar.close > e20[i] && bar.close > bar.open && r[i] > cfg.RSI_LONG && r[i] > r[i - 1];
    if (touched && held && dipped && trigger) return { dir: 1, atr: vol, reason: 'achat : repli sur EMA 20-50 en tendance haussière' };
    return { dir: 0, atr: vol, reason: `tendance haussière, attente (repli:${touched} support:${held} rsi:${dipped} déclencheur:${trigger})` };
  }

  const touched = span.some((j) => m1[j].high >= e20[j]);
  const held = [...span, i].every((j) => m1[j].close <= e50[j]);
  const spiked = Math.max(...span.map((j) => r[j])) >= cfg.RSI_SHORT;
  const trigger = bar.close < e20[i] && bar.close < bar.open && r[i] < cfg.RSI_SHORT && r[i] < r[i - 1];
  if (touched && held && spiked && trigger) return { dir: -1, atr: vol, reason: 'vente : rebond sur EMA 20-50 en tendance baissière' };
  return { dir: 0, atr: vol, reason: `tendance baissière, attente (rebond:${touched} résistance:${held} rsi:${spiked} déclencheur:${trigger})` };
}

// ── Taille de position ──────────────────────────────────────────────────────

export function positionSize(
  cfg: GoldConfig, balance: number, stopDist: number, minSize: number, maxSize: number,
): number {
  const risk = balance * (cfg.RISK_PCT / 100);
  const raw = risk / (stopDist * cfg.POINT_VALUE);
  const decimals = minSize > 0 ? (String(minSize).split('.')[1] || '').length : 2;
  const f = 10 ** decimals;
  const size = Math.floor(Math.min(raw, maxSize, cfg.MAX_SIZE) * f) / f;
  return size >= minSize ? size : 0;   // jamais arrondi vers le haut : on ne risque pas plus que prévu
}

// ── Garde-fous journaliers ──────────────────────────────────────────────────

export interface ClosedTrade { time: number; pnl: number }

export function riskGate(
  cfg: GoldConfig, closedToday: ClosedTrade[], openedToday: number, balance: number, now: Date,
): { ok: boolean; reason: string } {
  const pnl = closedToday.reduce((s, t) => s + t.pnl, 0);
  if (pnl <= -balance * (cfg.MAX_DAILY_LOSS_PCT / 100)) {
    return { ok: false, reason: `perte max du jour atteinte (${pnl.toFixed(2)})` };
  }
  if (openedToday >= cfg.MAX_TRADES_DAY) return { ok: false, reason: `${openedToday} trades aujourd'hui (max ${cfg.MAX_TRADES_DAY})` };
  const sorted = [...closedToday].sort((a, b) => b.time - a.time);
  let streak = 0;
  for (const t of sorted) { if (t.pnl < 0) streak++; else break; }
  if (streak >= cfg.MAX_CONSEC_LOSSES) return { ok: false, reason: `${streak} pertes d'affilée : arrêt pour aujourd'hui` };
  if (sorted[0] && now.getTime() - sorted[0].time < cfg.COOLDOWN_MIN * 60_000) {
    return { ok: false, reason: 'pause après la dernière clôture' };
  }
  return { ok: true, reason: 'ok' };
}

// ── Suivi d'une position ouverte ────────────────────────────────────────────

export interface OpenPos { dir: Dir; level: number; stopLevel: number | null; openedAt: number }

export type Manage =
  | { type: 'none'; reason: string }
  | { type: 'close'; reason: string }
  | { type: 'breakeven'; stopLevel: number; reason: string };

/** `price` = prix auquel la position se fermerait (bid pour un achat, ask pour une vente). */
export function managePosition(cfg: GoldConfig, p: OpenPos, price: number, vol: number, now: Date): Manage {
  if (now.getTime() - p.openedAt >= cfg.MAX_HOLD_MIN * 60_000) {
    return { type: 'close', reason: `durée max (${cfg.MAX_HOLD_MIN} min) atteinte` };
  }
  const gain = (price - p.level) * p.dir;
  const be = p.level + p.dir * cfg.BREAKEVEN_BUFFER;
  const already = p.stopLevel !== null && (p.stopLevel - be) * p.dir >= -1e-9;
  if (Number.isFinite(vol) && !already && gain >= cfg.BREAKEVEN_ATR * vol && (price - be) * p.dir > 0) {
    return { type: 'breakeven', stopLevel: be, reason: `gain ${gain.toFixed(2)} $ ≥ ${cfg.BREAKEVEN_ATR} ATR : stop au prix d'entrée` };
  }
  return { type: 'none', reason: `position suivie (gain ${gain.toFixed(2)} $)` };
}
```
