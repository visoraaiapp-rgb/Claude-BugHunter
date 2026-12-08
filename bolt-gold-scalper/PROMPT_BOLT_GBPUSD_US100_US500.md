Ajoute à mon projet TROIS nouveaux bots de trading, qui tournent en parallèle de mes bots or, DAX et argent déjà installés, appelés chaque minute par cron-job.org. Ils tradent sur mon compte RÉEL Capital.com :
- un bot GBP/USD (epic Capital.com `GBPUSD`) ;
- un bot Nasdaq 100 (epic `US100`, « US Tech 100 ») ;
- un bot S&P 500 (epic `US500`, « US 500 »).

STRATÉGIE (la même que le bot or, sur chacun de ces marchés)
- Achat : le MACD (12, 26, 9) croise sa ligne de signal vers le haut et la clôture 1 h est au-dessus de l'EMA 200.
- Vente : le MACD croise sa ligne de signal vers le bas et la clôture 1 h est sous l'EMA 200.
- Stop à 0,7 %, objectif à 1,4 % du prix d'entrée, envoyés avec l'ordre ; clôture forcée au bout de 48 heures.
- Une seule position par marché, 0,5 % du solde risqué par trade, entrée seulement dans les 10 minutes qui suivent la clôture de la bougie signal.
- Chaque bot a son propre interrupteur (`GBPUSD_BOT_ENABLED`, `US100_BOT_ENABLED`, `US500_BOT_ENABLED`), son propre mode simulation (`…_DRY_RUN`) et ses propres limites journalières. Aucun ne lit ni ne modifie les positions des autres marchés.

RÈGLES IMPORTANTES
1. Ne modifie, ne supprime et ne renomme AUCUN fichier existant. En particulier, ne touche à aucun fichier des bots or, DAX et argent (`gold`, `dax`, `silver`, `gold-tick`, `dax-tick`, `silver-tick`) : les nouveaux bots importent les fichiers du dossier `gold` tels quels.
2. Copie les fichiers ci-dessous EXACTEMENT, caractère pour caractère, sans les réécrire, les simplifier ni les « améliorer ».
3. Si un autre code de mon projet ouvre des positions sur GBP/USD, le Nasdaq 100 ou le S&P 500, dis-le-moi au lieu de le modifier.
4. N'écris aucune clé API, aucun identifiant ni mot de passe dans le code : tout passe par les variables d'environnement.
5. N'installe aucune dépendance.

OÙ METTRE LES FICHIERS
- Si mon projet est déployé sur Netlify : mets les 4 fichiers du dossier `bots` dans `src/bots/` (à côté de `src/gold/`) et crée les 3 fichiers `netlify/functions/…-tick.ts`.
- Si mes bots tournent dans des Supabase Edge Functions : mets les 4 fichiers dans `supabase/functions/_shared/bots/` (à côté de `_shared/gold/`) et crée les 3 fichiers `supabase/functions/…-tick/index.ts` au lieu des fichiers Netlify.
- Les imports `../gold/…` des fichiers `bots` doivent pointer vers les fichiers du bot or existant : vérifie que le dossier `gold` est bien au même niveau que `bots`.

### Fichier `bots/runBot.ts`

```ts
// Moteur commun des bots GBP/USD, Nasdaq 100 et S&P 500 (MACD 1 h, la règle du bot or).
// Une passe par appel de cron-job.org (chaque minute). Réutilise le client Capital.com
// et la stratégie du dossier gold/ sans les modifier.
// Variables d'environnement (PREFIX = GBPUSD, US100 ou US500) :
//   CAPITAL_API_KEY, CAPITAL_IDENTIFIER, CAPITAL_PASSWORD   identifiants API Capital.com (les mêmes que le bot or)
//   CAPITAL_ENV            "live" = compte réel ; toute autre valeur = compte démo
//   <PREFIX>_BOT_ENABLED   "true" pour activer (coupe-circuit : toute autre valeur = bot arrêté)
//   <PREFIX>_DRY_RUN       "true" = calcule tout mais n'envoie aucun ordre
//   <PREFIX>_*             surcharges des paramètres (ex. US100_RISK_PCT=0.25)
import { Capital } from '../gold/capital.ts';
import type { GoldConfig } from '../gold/config.ts';
import {
  entryWindow, goldSignal, HOUR_MS, managePosition, parisMidnight, positionSize, riskGate,
} from '../gold/strategy.ts';

type Env = Record<string, string | undefined>;

export interface BotDef {
  bot: string;              // nom affiché dans la réponse (ex. « NASDAQ 100 »)
  prefix: string;           // préfixe des variables d'environnement (ex. « US100 »)
  defaults: GoldConfig;     // paramètres par défaut du marché
  nameMatch: RegExp;        // nom de l'instrument dans l'historique des transactions Capital.com
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** Applique les surcharges <PREFIX>_* lues dans l'environnement. */
export function loadBotConfig(def: BotDef, env: Env): GoldConfig {
  const cfg: Record<string, unknown> = { ...def.defaults };
  for (const [k, d] of Object.entries(def.defaults)) {
    const raw = env[`${def.prefix}_${k}`];
    if (raw === undefined || raw === '') continue;
    if (typeof d === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error(`${def.prefix}_${k} doit être un nombre (reçu « ${raw} »)`);
      cfg[k] = n;
    } else {
      cfg[k] = raw;
    }
  }
  return cfg as GoldConfig;
}

export async function runBotTick(def: BotDef, env: Env, now = new Date()) {
  const log: string[] = [];
  const report: Record<string, unknown> = { at: now.toISOString(), bot: def.bot, strategy: 'MACD 1 h', log };
  const P = def.prefix;

  if (env[`${P}_BOT_ENABLED`] !== 'true') return { ...report, status: 'off', message: `${P}_BOT_ENABLED ≠ true` };
  const dry = env[`${P}_DRY_RUN`] === 'true';
  const cfg = loadBotConfig(def, env);
  const cap = new Capital({
    apiKey: env.CAPITAL_API_KEY || '',
    identifier: env.CAPITAL_IDENTIFIER || '',
    password: env.CAPITAL_PASSWORD || '',
    live: env.CAPITAL_ENV === 'live',
  });
  report.mode = `${cap.isLive ? 'RÉEL' : 'DÉMO'}${dry ? ' (simulation)' : ''}`;

  const mkt = await cap.market(cfg.EPIC);
  const spread = mkt.offer - mkt.bid;
  report.market = { epic: cfg.EPIC, status: mkt.status, bid: mkt.bid, offer: mkt.offer, spread: round(spread, mkt.decimals + 1) };
  if (mkt.status !== 'TRADEABLE') return { ...report, status: 'closed', message: `marché ${mkt.status}` };

  // 1) Position déjà ouverte sur ce marché : seule la durée maximale est gérée ici (stop et objectif sont chez Capital.com).
  const open = await cap.positions(cfg.EPIC);
  if (open.length) {
    for (const p of open) {
      const m = managePosition(cfg, p, now);
      log.push(`${p.dealId} : ${m.reason}`);
      if (m.type === 'close' && !dry) await cap.close(p.dealId);
    }
    return { ...report, status: 'managing', positions: open };
  }

  // 2) Signal sur la dernière bougie de 1 h clôturée.
  const raw = await cap.candles(cfg.EPIC, 'HOUR', 1000);
  const h1 = raw.filter((b) => b.time + HOUR_MS <= now.getTime());
  const sig = goldSignal(cfg, h1);
  report.signal = sig.reason;
  if (!sig.dir) return { ...report, status: 'wait', message: sig.reason };

  const win = entryWindow(cfg, now, sig.barClose);
  if (!win.ok) return { ...report, status: 'wait', message: win.reason };

  // 3) Une seule entrée par bougie signal, puis garde-fous du jour (trades de ce marché seulement).
  const midnight = parisMidnight(now);
  const closed = await cap.closedTrades(Math.min(midnight, sig.barClose), def.nameMatch);
  if (closed.some((t) => t.time >= sig.barClose)) {
    return { ...report, status: 'wait', message: 'déjà tradé sur cette bougie' };
  }
  const { balance, currency } = await cap.balance();
  const today = closed.filter((t) => t.time >= midnight);
  report.today = { trades: today.length, pnl: round(today.reduce((s, t) => s + t.pnl, 0), 2), currency };
  const gate = riskGate(cfg, today, balance);
  if (!gate.ok) return { ...report, status: 'blocked', message: gate.reason };
  if (spread > cfg.MAX_SPREAD) {
    return { ...report, status: 'wait', message: `spread trop large (${spread.toFixed(mkt.decimals)} > ${cfg.MAX_SPREAD})` };
  }

  // 4) Ordre avec stop et objectif envoyés chez Capital.com.
  const entry = sig.dir > 0 ? mkt.offer : mkt.bid;
  const stopDist = Math.max(entry * cfg.SL_PCT / 100, mkt.minStopDist);
  const tpDist = Math.max(entry * cfg.TP_PCT / 100, mkt.minStopDist);
  const stopLevel = round(entry - sig.dir * stopDist, mkt.decimals);
  const profitLevel = round(entry + sig.dir * tpDist, mkt.decimals);
  const size = positionSize(cfg, balance, stopDist, mkt.minSize, mkt.maxSize);
  const order = { dir: sig.dir > 0 ? 'BUY' : 'SELL', size, entry, stopLevel, profitLevel, risk: round(size * stopDist * cfg.POINT_VALUE, 2) };
  report.order = order;
  if (!size) {
    const need = Math.ceil(mkt.minSize * stopDist * cfg.POINT_VALUE / (cfg.RISK_PCT / 100));
    return { ...report, status: 'skip', message: `taille < minimum (${mkt.minSize}) : il faut un solde d'environ ${need} ${currency} pour ${cfg.RISK_PCT} % de risque` };
  }
  if (dry) return { ...report, status: 'signal', message: 'simulation : ordre non envoyé' };

  const res = await cap.open(cfg.EPIC, sig.dir, size, stopLevel, profitLevel);
  return { ...report, status: 'opened', deal: res };
}
```

### Fichier `bots/gbpusd.ts`

```ts
// ─────────────────────────────────────────────────────────────────────────────
//  PARAMÈTRES DU BOT GBP/USD (epic Capital.com GBPUSD) : même stratégie MACD 1 h que
//  le bot or, sur un autre marché. Chaque valeur peut être remplacée par une
//  variable d'environnement préfixée par GBPUSD_ (ex. GBPUSD_RISK_PCT=0.25).
//
//  Règles (backtest Cubrik du 8 déc. 2026, +3,9 % sur 13 mois, baisse max 2,4 %, profit factor 1,31) :
//    Achat  : le MACD (12, 26, 9) croise sa ligne de signal vers le haut
//             et la clôture 1 h est au-dessus de l'EMA 200.
//    Vente  : le MACD croise sa ligne de signal vers le bas
//             et la clôture 1 h est sous l'EMA 200.
//    Sortie : stop à 0,7 %, objectif à 1,4 %, ou au bout de 48 heures.
//    Une seule position GBP/USD à la fois. Chaque bot est indépendant des autres.
// ─────────────────────────────────────────────────────────────────────────────
import type { GoldConfig } from '../gold/config.ts';
import { type BotDef, runBotTick } from './runBot.ts';

export const GBPUSD_DEFAULTS: GoldConfig = {
  // Marché
  EPIC: 'GBPUSD',               // vérifier avec GET /markets?searchTerm=gbp
  POINT_VALUE: 1,               // gain/perte en devise du compte pour 1 de variation du cours et une taille de 1 (1 livre)
                                // (compte en USD : 1 ; compte en EUR : ~0.86, l'inverse du cours EUR/USD)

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
  MAX_SPREAD: 0.0003,           // pas d'entrée si le spread dépasse 3 pips (nuit, annonces)
  NEWS_BLACKOUTS: '',           // annonces en UTC, ex. "2026-12-10T19:00,2027-01-09T13:30"
  NEWS_WINDOW_MIN: 30,          // minutes bloquées avant ET après chaque annonce

  // Gestion du risque (propre à ce bot : s'ajoute à celle des autres bots)
  RISK_PCT: 0.5,                // % du solde risqué par trade (comme dans le backtest)
  MAX_DAILY_LOSS_PCT: 2.0,      // plus d'entrée sur ce marché ce jour-là au-delà
  MAX_CONSEC_LOSSES: 4,         // plus d'entrée sur ce marché ce jour-là après 4 pertes d'affilée
  MAX_SIZE: 200000,             // taille maximale absolue (garde-fou)
};

export const GBPUSD_BOT: BotDef = { bot: 'GBP/USD', prefix: 'GBPUSD', defaults: GBPUSD_DEFAULTS, nameMatch: /gbp\s*\/?\s*usd/i };

/** Une passe du bot GBP/USD, appelée chaque minute par cron-job.org. */
export function runGbpUsdTick(env: Record<string, string | undefined>, now = new Date()) {
  return runBotTick(GBPUSD_BOT, env, now);
}
```

### Fichier `bots/us100.ts`

```ts
// ─────────────────────────────────────────────────────────────────────────────
//  PARAMÈTRES DU BOT Nasdaq 100 (epic Capital.com US100) : même stratégie MACD 1 h que
//  le bot or, sur un autre marché. Chaque valeur peut être remplacée par une
//  variable d'environnement préfixée par US100_ (ex. US100_RISK_PCT=0.25).
//
//  Règles (backtest Cubrik du 8 déc. 2026, +3,9 % sur 13 mois, baisse max 9,2 %, profit factor 1,07) :
//    Achat  : le MACD (12, 26, 9) croise sa ligne de signal vers le haut
//             et la clôture 1 h est au-dessus de l'EMA 200.
//    Vente  : le MACD croise sa ligne de signal vers le bas
//             et la clôture 1 h est sous l'EMA 200.
//    Sortie : stop à 0,7 %, objectif à 1,4 %, ou au bout de 48 heures.
//    Une seule position Nasdaq 100 à la fois. Chaque bot est indépendant des autres.
// ─────────────────────────────────────────────────────────────────────────────
import type { GoldConfig } from '../gold/config.ts';
import { type BotDef, runBotTick } from './runBot.ts';

export const US100_DEFAULTS: GoldConfig = {
  // Marché
  EPIC: 'US100',                // vérifier avec GET /markets?searchTerm=us%20tech
  POINT_VALUE: 1,               // gain/perte en devise du compte pour 1 point et une taille de 1
                                // (compte en USD : 1 ; compte en EUR : ~0.86, l'inverse du cours EUR/USD)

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
  MAX_SPREAD: 3,                // points : pas d'entrée si le spread est plus large (nuit, ouverture)
  NEWS_BLACKOUTS: '',           // annonces en UTC, ex. "2026-12-10T19:00,2027-01-09T13:30"
  NEWS_WINDOW_MIN: 30,          // minutes bloquées avant ET après chaque annonce

  // Gestion du risque (propre à ce bot : s'ajoute à celle des autres bots)
  RISK_PCT: 0.5,                // % du solde risqué par trade (comme dans le backtest)
  MAX_DAILY_LOSS_PCT: 2.0,      // plus d'entrée sur ce marché ce jour-là au-delà
  MAX_CONSEC_LOSSES: 4,         // plus d'entrée sur ce marché ce jour-là après 4 pertes d'affilée
  MAX_SIZE: 5,                  // taille maximale absolue (garde-fou)
};

export const US100_BOT: BotDef = { bot: 'NASDAQ 100', prefix: 'US100', defaults: US100_DEFAULTS, nameMatch: /us\s*tech\s*100|us100|nasdaq/i };

/** Une passe du bot Nasdaq 100, appelée chaque minute par cron-job.org. */
export function runUs100Tick(env: Record<string, string | undefined>, now = new Date()) {
  return runBotTick(US100_BOT, env, now);
}
```

### Fichier `bots/us500.ts`

```ts
// ─────────────────────────────────────────────────────────────────────────────
//  PARAMÈTRES DU BOT S&P 500 (epic Capital.com US500) : même stratégie MACD 1 h que
//  le bot or, sur un autre marché. Chaque valeur peut être remplacée par une
//  variable d'environnement préfixée par US500_ (ex. US500_RISK_PCT=0.25).
//
//  Règles (backtest Cubrik du 8 déc. 2026, +2,4 % sur 13 mois, baisse max 6,7 %, profit factor 1,06) :
//    Achat  : le MACD (12, 26, 9) croise sa ligne de signal vers le haut
//             et la clôture 1 h est au-dessus de l'EMA 200.
//    Vente  : le MACD croise sa ligne de signal vers le bas
//             et la clôture 1 h est sous l'EMA 200.
//    Sortie : stop à 0,7 %, objectif à 1,4 %, ou au bout de 48 heures.
//    Une seule position S&P 500 à la fois. Chaque bot est indépendant des autres.
// ─────────────────────────────────────────────────────────────────────────────
import type { GoldConfig } from '../gold/config.ts';
import { type BotDef, runBotTick } from './runBot.ts';

export const US500_DEFAULTS: GoldConfig = {
  // Marché
  EPIC: 'US500',                // vérifier avec GET /markets?searchTerm=us%20500
  POINT_VALUE: 1,               // gain/perte en devise du compte pour 1 point et une taille de 1
                                // (compte en USD : 1 ; compte en EUR : ~0.86, l'inverse du cours EUR/USD)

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
  MAX_SPREAD: 1.2,              // points : pas d'entrée si le spread est plus large (nuit, ouverture)
  NEWS_BLACKOUTS: '',           // annonces en UTC, ex. "2026-12-10T19:00,2027-01-09T13:30"
  NEWS_WINDOW_MIN: 30,          // minutes bloquées avant ET après chaque annonce

  // Gestion du risque (propre à ce bot : s'ajoute à celle des autres bots)
  RISK_PCT: 0.5,                // % du solde risqué par trade (comme dans le backtest)
  MAX_DAILY_LOSS_PCT: 2.0,      // plus d'entrée sur ce marché ce jour-là au-delà
  MAX_CONSEC_LOSSES: 4,         // plus d'entrée sur ce marché ce jour-là après 4 pertes d'affilée
  MAX_SIZE: 20,                 // taille maximale absolue (garde-fou)
};

export const US500_BOT: BotDef = { bot: 'S&P 500', prefix: 'US500', defaults: US500_DEFAULTS, nameMatch: /us\s*500|s&p|spx/i };

/** Une passe du bot S&P 500, appelée chaque minute par cron-job.org. */
export function runUs500Tick(env: Record<string, string | undefined>, now = new Date()) {
  return runBotTick(US500_BOT, env, now);
}
```

### Fichier `netlify/functions/gbpusd-tick.ts` (seulement si Netlify)

```ts
// Netlify Function du bot GBP/USD (projets Bolt.new déployés sur Netlify).
// URL : https://<votre-site>.netlify.app/api/gbpusd-tick
// Placer le dossier bots/ dans src/bots/, à côté de src/gold/.
import { runGbpUsdTick } from '../../src/bots/gbpusd.ts';

export default async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runGbpUsdTick(process.env as Record<string, string | undefined>);
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
};

export const config = { path: '/api/gbpusd-tick' };
```

### Fichier `netlify/functions/us100-tick.ts` (seulement si Netlify)

```ts
// Netlify Function du bot Nasdaq 100 (projets Bolt.new déployés sur Netlify).
// URL : https://<votre-site>.netlify.app/api/us100-tick
// Placer le dossier bots/ dans src/bots/, à côté de src/gold/.
import { runUs100Tick } from '../../src/bots/us100.ts';

export default async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runUs100Tick(process.env as Record<string, string | undefined>);
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
};

export const config = { path: '/api/us100-tick' };
```

### Fichier `netlify/functions/us500-tick.ts` (seulement si Netlify)

```ts
// Netlify Function du bot S&P 500 (projets Bolt.new déployés sur Netlify).
// URL : https://<votre-site>.netlify.app/api/us500-tick
// Placer le dossier bots/ dans src/bots/, à côté de src/gold/.
import { runUs500Tick } from '../../src/bots/us500.ts';

export default async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runUs500Tick(process.env as Record<string, string | undefined>);
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
};

export const config = { path: '/api/us500-tick' };
```

### Fichier `supabase/functions/gbpusd-tick/index.ts` (seulement si Supabase)

```ts
// Supabase Edge Function du bot GBP/USD (projets Bolt.new connectés à Supabase).
// URL : https://<projet>.supabase.co/functions/v1/gbpusd-tick
// Placer le dossier bots/ dans supabase/functions/_shared/bots/, à côté de _shared/gold/.
// Déployer sans vérification JWT : `supabase functions deploy gbpusd-tick --no-verify-jwt`
// (la protection se fait par l'en-tête x-cron-secret).
import { runGbpUsdTick } from '../_shared/bots/gbpusd.ts';

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runGbpUsdTick(Deno.env.toObject());
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
});
```

### Fichier `supabase/functions/us100-tick/index.ts` (seulement si Supabase)

```ts
// Supabase Edge Function du bot Nasdaq 100 (projets Bolt.new connectés à Supabase).
// URL : https://<projet>.supabase.co/functions/v1/us100-tick
// Placer le dossier bots/ dans supabase/functions/_shared/bots/, à côté de _shared/gold/.
// Déployer sans vérification JWT : `supabase functions deploy us100-tick --no-verify-jwt`
// (la protection se fait par l'en-tête x-cron-secret).
import { runUs100Tick } from '../_shared/bots/us100.ts';

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runUs100Tick(Deno.env.toObject());
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
});
```

### Fichier `supabase/functions/us500-tick/index.ts` (seulement si Supabase)

```ts
// Supabase Edge Function du bot S&P 500 (projets Bolt.new connectés à Supabase).
// URL : https://<projet>.supabase.co/functions/v1/us500-tick
// Placer le dossier bots/ dans supabase/functions/_shared/bots/, à côté de _shared/gold/.
// Déployer sans vérification JWT : `supabase functions deploy us500-tick --no-verify-jwt`
// (la protection se fait par l'en-tête x-cron-secret).
import { runUs500Tick } from '../_shared/bots/us500.ts';

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runUs500Tick(Deno.env.toObject());
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
});
```

ENSUITE
1. Si tu as utilisé Supabase au lieu de Netlify, ne crée pas les fichiers Netlify, et indique-moi les commandes de déploiement : `supabase functions deploy gbpusd-tick --no-verify-jwt` (puis `us100-tick` et `us500-tick`).
2. Ajoute dans `.env.example` (sans valeurs réelles), sous les variables des autres bots, avec un commentaire pour chacune :
   GBPUSD_BOT_ENABLED=false      # coupe-circuit du bot GBP/USD : true pour le lancer
   GBPUSD_DRY_RUN=false          # true = aucun ordre GBP/USD envoyé (simulation)
   GBPUSD_RISK_PCT=0.5           # % du solde risqué par trade GBP/USD
   US100_BOT_ENABLED=false       # coupe-circuit du bot Nasdaq 100
   US100_DRY_RUN=false           # true = aucun ordre Nasdaq 100 envoyé (simulation)
   US100_RISK_PCT=0.5            # % du solde risqué par trade Nasdaq 100
   US500_BOT_ENABLED=false       # coupe-circuit du bot S&P 500
   US500_DRY_RUN=false           # true = aucun ordre S&P 500 envoyé (simulation)
   US500_RISK_PCT=0.5            # % du solde risqué par trade S&P 500
   (les variables CAPITAL_API_KEY, CAPITAL_IDENTIFIER, CAPITAL_PASSWORD, CAPITAL_ENV=live et CRON_SECRET du bot or servent aussi à ces 3 bots ; compte en EUR : on peut ajouter GBPUSD_POINT_VALUE, US100_POINT_VALUE et US500_POINT_VALUE=0.86)
3. Si mon projet a une interface avec des cartes « Bot or » / « Bot DAX », ajoute à côté trois cartes en lecture seule « Bot GBP/USD », « Bot Nasdaq 100 » et « Bot S&P 500 » qui affichent : la stratégie (« MACD 1 h »), le marché (epic), le mode (RÉEL ou DÉMO, simulation ou non), le risque par trade, le stop 0,7 %, l'objectif 1,4 %, la durée max 48 h et la perte max du jour. Elles ne doivent jamais appeler les URL `/api/…-tick` ni afficher de secret. Si le projet n'a pas d'interface, n'en crée pas.
4. Ne lance aucun ordre et ne modifie pas les variables d'environnement de production : je les règlerai moi-même dans Netlify (ou Supabase).
5. Termine par un résumé : liste des fichiers créés et les 3 URL finales des fonctions (`https://<mon-site>.netlify.app/api/gbpusd-tick`, `/api/us100-tick`, `/api/us500-tick`).
