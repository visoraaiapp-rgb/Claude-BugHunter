Remplace la stratégie de mon bot or (epic Capital.com `GOLD`, appelé chaque minute par cron-job.org) par une nouvelle stratégie MACD en bougies de 1 heure. Le bot trade sur mon compte RÉEL Capital.com.

NOUVELLE STRATÉGIE (elle remplace entièrement la précédente)
- Achat : le MACD (12, 26, 9) croise sa ligne de signal vers le haut et la clôture 1 h est au-dessus de l'EMA 200.
- Vente : le MACD croise sa ligne de signal vers le bas et la clôture 1 h est sous l'EMA 200.
- Stop à 0,7 %, objectif à 1,4 % du prix d'entrée, envoyés avec l'ordre ; clôture forcée au bout de 48 heures.
- Une seule position à la fois, 0,5 % du solde risqué par trade, entrée seulement dans les 10 minutes qui suivent la clôture de la bougie signal.
- Environ 0,7 trade par jour en moyenne.

RÈGLES IMPORTANTES
1. Si les fichiers du bot or existent déjà (`src/gold/` ou `supabase/functions/_shared/gold/`, et `gold-tick`), REMPLACE intégralement leur contenu par les versions ci-dessous : ne fusionne pas avec l'ancien code, ne garde aucune ancienne fonction (plus de RSI, d'ATR, de profils ni de bougies M1/M5). S'ils n'existent pas, crée-les.
2. Ne modifie, ne supprime et ne renomme AUCUN autre fichier existant, sauf pour le point 4.
3. Copie les fichiers ci-dessous EXACTEMENT, caractère pour caractère, sans les réécrire, les simplifier ni les « améliorer ».
4. Si un autre code de mon projet ouvre des positions sur l'or (epic GOLD, XAUUSD ou instrument « Gold »), retire uniquement l'or de ses actifs tradés, pour que deux bots ne passent jamais d'ordres sur l'or en même temps. Ne change rien d'autre. Dis-moi précisément ce que tu as modifié.
5. N'écris aucune clé API, aucun identifiant ni mot de passe dans le code : tout passe par les variables d'environnement.
6. N'installe aucune dépendance : le code n'utilise que `fetch` et `Intl`.

OÙ METTRE LES FICHIERS
- Si mon projet est déployé sur Netlify (cas par défaut de Bolt.new) : mets les 5 fichiers du dossier `gold` dans `src/gold/`, et `netlify/functions/gold-tick.ts` (donné dans la partie 2).
- Si mon bot tourne dans des Supabase Edge Functions : mets les 5 fichiers dans `supabase/functions/_shared/gold/` et `supabase/functions/gold-tick/index.ts` (donné dans la partie 2) au lieu du fichier Netlify.
- Si `tsconfig.json` refuse les imports qui finissent par `.ts`, ajoute `"allowImportingTsExtensions": true` et `"noEmit": true` dans `compilerOptions`, sans rien changer d'autre.

Voici la PARTIE 1 (3 fichiers). Remplace-les ou crée-les, puis attends la partie 2 avant de déployer.

### Fichier `gold/config.ts`

```ts
// ─────────────────────────────────────────────────────────────────────────────
//  PARAMÈTRES DU BOT OR (XAU/USD) — stratégie MACD en bougies de 1 heure.
//  Chaque valeur peut être remplacée par une variable d'environnement du même
//  nom préfixée par GOLD_ (ex. GOLD_SL_PCT=0.5).
//
//  Règles (identiques au backtest Cubrik du 8 déc. 2026, +9,8 % sur 13 mois) :
//    Achat  : le MACD (12, 26, 9) croise sa ligne de signal vers le haut
//             et la clôture est au-dessus de l'EMA 200.
//    Vente  : le MACD croise sa ligne de signal vers le bas
//             et la clôture est sous l'EMA 200.
//    Sortie : stop à 0,7 %, objectif à 1,4 %, ou au bout de 48 heures.
//    Une seule position à la fois ; un signal inverse pendant une position est ignoré.
// ─────────────────────────────────────────────────────────────────────────────

export const GOLD_DEFAULTS = {
  // Marché
  EPIC: 'GOLD',                 // vérifier avec GET /markets?searchTerm=gold
  POINT_VALUE: 1,               // gain/perte en devise du compte pour 1 $ de mouvement et une taille de 1
                                // (compte en USD : 1 ; compte en EUR : ~0.86, à ajuster au cours EUR/USD)

  // Signal (bougies de 1 heure)
  MACD_FAST: 12,
  MACD_SLOW: 26,
  MACD_SIGNAL: 9,
  TREND_EMA: 200,
  ENTRY_WINDOW_MIN: 10,         // n'entre que dans les 10 min qui suivent la clôture de la bougie signal

  // Sorties (en % du prix d'entrée)
  SL_PCT: 0.7,
  TP_PCT: 1.4,
  MAX_HOLD_H: 48,               // clôture forcée au bout de 48 heures

  // Filtres
  MAX_SPREAD: 1.0,              // $ : pas d'entrée si le spread est plus large
  NEWS_BLACKOUTS: '',           // annonces en UTC, ex. "2026-12-10T19:00,2027-01-09T13:30"
  NEWS_WINDOW_MIN: 30,          // minutes bloquées avant ET après chaque annonce

  // Gestion du risque
  RISK_PCT: 0.5,                // % du solde risqué par trade (comme dans le backtest)
  MAX_DAILY_LOSS_PCT: 2.0,      // plus d'entrée ce jour-là au-delà
  MAX_CONSEC_LOSSES: 4,         // plus d'entrée ce jour-là après 4 pertes d'affilée
  MAX_SIZE: 5,                  // taille maximale absolue (garde-fou)
};

export type GoldConfig = typeof GOLD_DEFAULTS;

/** Applique les surcharges GOLD_* lues dans l'environnement. */
export function loadGoldConfig(env: Record<string, string | undefined>): GoldConfig {
  const cfg: Record<string, unknown> = { ...GOLD_DEFAULTS };
  for (const [k, def] of Object.entries(GOLD_DEFAULTS)) {
    const raw = env[`GOLD_${k}`];
    if (raw === undefined || raw === '') continue;
    if (typeof def === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error(`GOLD_${k} doit être un nombre (reçu « ${raw} »)`);
      cfg[k] = n;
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

/** MACD : ligne = EMA rapide − EMA lente ; signal = EMA de la ligne. */
export function macd(values: number[], fast: number, slow: number, signal: number) {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line = values.map((_, i) => f[i] - s[i]);           // NaN tant que l'EMA lente n'existe pas
  const start = slow - 1;
  const sig = new Array<number>(values.length).fill(NaN);
  if (values.length > start) {
    const part = ema(line.slice(start), signal);
    part.forEach((v, j) => { sig[start + j] = v; });
  }
  return { line, signal: sig };
}
```

### Fichier `gold/strategy.ts`

```ts
// Logique de décision pure (aucun appel réseau) : testable, identique en démo et en réel.
import type { GoldConfig } from './config.ts';
import { ema, macd, type Candle } from './indicators.ts';

export type Dir = 1 | -1;
export const HOUR_MS = 3_600_000;

// ── Signal ──────────────────────────────────────────────────────────────────

export interface Signal {
  dir: Dir | 0;
  reason: string;
  barClose: number;   // ms UTC : clôture de la bougie signal
}

/** `h1` ne doit contenir que des bougies de 1 h CLÔTURÉES (la dernière = la plus récente). */
export function goldSignal(cfg: GoldConfig, h1: Candle[]): Signal {
  const i = h1.length - 1;
  const barClose = i >= 0 ? h1[i].time + HOUR_MS : NaN;
  const c = h1.map((b) => b.close);
  const trend = ema(c, cfg.TREND_EMA);
  const { line, signal } = macd(c, cfg.MACD_FAST, cfg.MACD_SLOW, cfg.MACD_SIGNAL);
  if (i < 1 || ![trend[i], line[i], signal[i], line[i - 1], signal[i - 1]].every(Number.isFinite)) {
    return { dir: 0, reason: `pas assez de bougies 1 h (${h1.length}, il en faut ${cfg.TREND_EMA + 1})`, barClose };
  }
  const crossUp = line[i - 1] <= signal[i - 1] && line[i] > signal[i];
  const crossDown = line[i - 1] >= signal[i - 1] && line[i] < signal[i];
  const above = c[i] > trend[i];
  const below = c[i] < trend[i];
  if (crossUp && above) return { dir: 1, reason: 'achat : MACD croise son signal vers le haut, au-dessus de l\'EMA 200', barClose };
  if (crossDown && below) return { dir: -1, reason: 'vente : MACD croise son signal vers le bas, sous l\'EMA 200', barClose };
  if (crossUp) return { dir: 0, reason: 'croisement haussier ignoré : prix sous l\'EMA 200', barClose };
  if (crossDown) return { dir: 0, reason: 'croisement baissier ignoré : prix au-dessus de l\'EMA 200', barClose };
  return { dir: 0, reason: 'pas de croisement MACD sur la dernière bougie', barClose };
}

// ── Fenêtre d'entrée ────────────────────────────────────────────────────────

/** Entrée autorisée seulement juste après la clôture de la bougie signal, hors annonces. */
export function entryWindow(cfg: GoldConfig, now: Date, barClose: number): { ok: boolean; reason: string } {
  const age = now.getTime() - barClose;
  if (!(age >= 0 && age <= cfg.ENTRY_WINDOW_MIN * 60_000)) {
    return { ok: false, reason: `bougie signal clôturée il y a ${Math.round(age / 60_000)} min (max ${cfg.ENTRY_WINDOW_MIN})` };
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

/** Minuit (heure de Paris) du jour en cours, en ms UTC. */
export function parisMidnight(now: Date): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((x) => [x.type, x.value]));
  const elapsed = (Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second)) * 1000;
  return now.getTime() - elapsed - now.getUTCMilliseconds();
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

export function riskGate(cfg: GoldConfig, closedToday: ClosedTrade[], balance: number): { ok: boolean; reason: string } {
  const pnl = closedToday.reduce((s, t) => s + t.pnl, 0);
  if (pnl <= -balance * (cfg.MAX_DAILY_LOSS_PCT / 100)) {
    return { ok: false, reason: `perte max du jour atteinte (${pnl.toFixed(2)})` };
  }
  let streak = 0;
  for (const t of [...closedToday].sort((a, b) => b.time - a.time)) { if (t.pnl < 0) streak++; else break; }
  if (streak >= cfg.MAX_CONSEC_LOSSES) return { ok: false, reason: `${streak} pertes d'affilée : plus d'entrée aujourd'hui` };
  return { ok: true, reason: 'ok' };
}

// ── Suivi d'une position ouverte ────────────────────────────────────────────

export interface OpenPos { dir: Dir; level: number; openedAt: number }

export type Manage = { type: 'none'; reason: string } | { type: 'close'; reason: string };

/** Stop et objectif sont chez Capital.com ; le bot ne gère que la durée maximale. */
export function managePosition(cfg: GoldConfig, p: OpenPos, now: Date): Manage {
  const held = now.getTime() - p.openedAt;
  if (held >= cfg.MAX_HOLD_H * HOUR_MS) return { type: 'close', reason: `durée max (${cfg.MAX_HOLD_H} h) atteinte` };
  return { type: 'none', reason: `position suivie depuis ${Math.floor(held / 60_000)} min` };
}
```
