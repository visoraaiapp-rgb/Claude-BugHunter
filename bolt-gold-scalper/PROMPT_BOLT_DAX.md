Ajoute à mon projet un SECOND bot de trading, dédié uniquement au DAX allemand (epic Capital.com `DE40`, « Germany 40 »), qui tourne en parallèle de mon bot or déjà installé, appelé chaque minute par cron-job.org. Il trade sur mon compte RÉEL Capital.com.

STRATÉGIE (la même que le bot or, sur le DAX)
- Achat : le MACD (12, 26, 9) croise sa ligne de signal vers le haut et la clôture 1 h est au-dessus de l'EMA 200.
- Vente : le MACD croise sa ligne de signal vers le bas et la clôture 1 h est sous l'EMA 200.
- Stop à 0,7 %, objectif à 1,4 % du prix d'entrée, envoyés avec l'ordre ; clôture forcée au bout de 48 heures.
- Une seule position DAX à la fois, 0,5 % du solde risqué par trade, entrée seulement dans les 10 minutes qui suivent la clôture de la bougie signal.
- Le bot DAX a son propre interrupteur (`DAX_BOT_ENABLED`), son propre mode simulation (`DAX_DRY_RUN`) et ses propres limites journalières. Il ne lit et ne modifie jamais les positions sur l'or, et le bot or ne touche jamais au DAX.

RÈGLES IMPORTANTES
1. Ne modifie, ne supprime et ne renomme AUCUN fichier existant. En particulier, ne touche à aucun fichier du bot or (`src/gold/` ou `supabase/functions/_shared/gold/`, et `gold-tick`) : le bot DAX les importe tels quels.
2. Copie les fichiers ci-dessous EXACTEMENT, caractère pour caractère, sans les réécrire, les simplifier ni les « améliorer ».
3. Si un autre code de mon projet ouvre des positions sur le DAX (epic DE40, GER40, « Germany 40 »), dis-le-moi au lieu de le modifier.
4. N'écris aucune clé API, aucun identifiant ni mot de passe dans le code : tout passe par les variables d'environnement.
5. N'installe aucune dépendance.

OÙ METTRE LES FICHIERS
- Si mon projet est déployé sur Netlify : mets les 2 fichiers du dossier `dax` dans `src/dax/` (à côté de `src/gold/`) et crée `netlify/functions/dax-tick.ts`.
- Si mon bot or tourne dans des Supabase Edge Functions : mets les 2 fichiers dans `supabase/functions/_shared/dax/` (à côté de `_shared/gold/`) et crée `supabase/functions/dax-tick/index.ts` au lieu du fichier Netlify.
- Les imports `../gold/…` des fichiers DAX doivent pointer vers les fichiers du bot or existant : vérifie que le dossier `gold` est bien au même niveau que `dax`.

### Fichier `dax/config.ts`

```ts
// ─────────────────────────────────────────────────────────────────────────────
//  PARAMÈTRES DU BOT DAX (Germany 40, epic Capital.com DE40) — même stratégie
//  MACD 1 h que le bot or, sur un autre marché. Chaque valeur peut être remplacée
//  par une variable d'environnement préfixée par DAX_ (ex. DAX_RISK_PCT=0.25).
//
//  Règles (backtest Cubrik du 8 déc. 2026 sur GER30, +9,6 % sur 13 mois, baisse max 4,5 %) :
//    Achat  : le MACD (12, 26, 9) croise sa ligne de signal vers le haut
//             et la clôture 1 h est au-dessus de l'EMA 200.
//    Vente  : le MACD croise sa ligne de signal vers le bas
//             et la clôture 1 h est sous l'EMA 200.
//    Sortie : stop à 0,7 %, objectif à 1,4 %, ou au bout de 48 heures.
//    Une seule position DAX à la fois. Le bot or et le bot DAX sont indépendants.
// ─────────────────────────────────────────────────────────────────────────────
import type { GoldConfig } from '../gold/config.ts';

export const DAX_DEFAULTS: GoldConfig = {
  // Marché
  EPIC: 'DE40',                 // vérifier avec GET /markets?searchTerm=germany
  POINT_VALUE: 1,               // gain/perte en devise du compte pour 1 point et une taille de 1
                                // (compte en EUR : 1 ; compte en USD : ~1.16, le cours EUR/USD)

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
  MAX_SPREAD: 4,                // points : pas d'entrée si le spread est plus large (nuit, ouverture)
  NEWS_BLACKOUTS: '',           // annonces en UTC, ex. "2026-12-10T19:00,2027-01-09T13:30"
  NEWS_WINDOW_MIN: 30,          // minutes bloquées avant ET après chaque annonce

  // Gestion du risque (propre au bot DAX : s'ajoute à celle du bot or)
  RISK_PCT: 0.5,                // % du solde risqué par trade (comme dans le backtest)
  MAX_DAILY_LOSS_PCT: 2.0,      // plus d'entrée DAX ce jour-là au-delà
  MAX_CONSEC_LOSSES: 4,         // plus d'entrée DAX ce jour-là après 4 pertes d'affilée
  MAX_SIZE: 5,                  // taille maximale absolue (garde-fou)
};

/** Applique les surcharges DAX_* lues dans l'environnement. */
export function loadDaxConfig(env: Record<string, string | undefined>): GoldConfig {
  const cfg: Record<string, unknown> = { ...DAX_DEFAULTS };
  for (const [k, def] of Object.entries(DAX_DEFAULTS)) {
    const raw = env[`DAX_${k}`];
    if (raw === undefined || raw === '') continue;
    if (typeof def === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error(`DAX_${k} doit être un nombre (reçu « ${raw} »)`);
      cfg[k] = n;
    } else {
      cfg[k] = raw;
    }
  }
  return cfg as GoldConfig;
}
```

### Fichier `dax/runTick.ts`

```ts
// Une passe du bot DAX (MACD 1 h), appelée chaque minute par cron-job.org.
// Réutilise le client Capital.com et la stratégie du dossier gold/ (sans les modifier).
// Variables d'environnement :
//   CAPITAL_API_KEY, CAPITAL_IDENTIFIER, CAPITAL_PASSWORD   identifiants API Capital.com (les mêmes que le bot or)
//   CAPITAL_ENV         "live" = compte réel ; toute autre valeur = compte démo
//   DAX_BOT_ENABLED     "true" pour activer (coupe-circuit : toute autre valeur = bot arrêté)
//   DAX_DRY_RUN         "true" = calcule tout mais n'envoie aucun ordre
//   DAX_*               surcharges des paramètres de dax/config.ts
import { Capital } from '../gold/capital.ts';
import {
  entryWindow, goldSignal, HOUR_MS, managePosition, parisMidnight, positionSize, riskGate,
} from '../gold/strategy.ts';
import { loadDaxConfig } from './config.ts';

type Env = Record<string, string | undefined>;

/** Nom de l'instrument dans l'historique des transactions Capital.com (« Germany 40 »). */
export const DAX_NAME = /germany|de40|dax/i;

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

export async function runDaxTick(env: Env, now = new Date()) {
  const log: string[] = [];
  const report: Record<string, unknown> = { at: now.toISOString(), bot: 'DAX', strategy: 'MACD 1 h', log };

  if (env.DAX_BOT_ENABLED !== 'true') return { ...report, status: 'off', message: 'DAX_BOT_ENABLED ≠ true' };
  const dry = env.DAX_DRY_RUN === 'true';
  const cfg = loadDaxConfig(env);
  const cap = new Capital({
    apiKey: env.CAPITAL_API_KEY || '',
    identifier: env.CAPITAL_IDENTIFIER || '',
    password: env.CAPITAL_PASSWORD || '',
    live: env.CAPITAL_ENV === 'live',
  });
  report.mode = `${cap.isLive ? 'RÉEL' : 'DÉMO'}${dry ? ' (simulation)' : ''}`;

  const mkt = await cap.market(cfg.EPIC);
  const spread = mkt.offer - mkt.bid;
  report.market = { epic: cfg.EPIC, status: mkt.status, bid: mkt.bid, offer: mkt.offer, spread: round(spread, 2) };
  if (mkt.status !== 'TRADEABLE') return { ...report, status: 'closed', message: `marché ${mkt.status}` };

  // 1) Position DAX déjà ouverte : seule la durée maximale est gérée ici (stop et objectif sont chez Capital.com).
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

  // 3) Une seule entrée par bougie signal, puis garde-fous du jour (trades DAX seulement).
  const midnight = parisMidnight(now);
  const closed = await cap.closedTrades(Math.min(midnight, sig.barClose), DAX_NAME);
  if (closed.some((t) => t.time >= sig.barClose)) {
    return { ...report, status: 'wait', message: 'déjà tradé sur cette bougie' };
  }
  const { balance, currency } = await cap.balance();
  const today = closed.filter((t) => t.time >= midnight);
  report.today = { trades: today.length, pnl: round(today.reduce((s, t) => s + t.pnl, 0), 2), currency };
  const gate = riskGate(cfg, today, balance);
  if (!gate.ok) return { ...report, status: 'blocked', message: gate.reason };
  if (spread > cfg.MAX_SPREAD) return { ...report, status: 'wait', message: `spread trop large (${spread.toFixed(1)} points)` };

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

### Fichier `netlify/functions/dax-tick.ts`

```ts
// Netlify Function du bot DAX (projets Bolt.new déployés sur Netlify).
// URL : https://<votre-site>.netlify.app/api/dax-tick
// Placer le dossier dax/ dans src/dax/, à côté de src/gold/.
import { runDaxTick } from '../../src/dax/runTick.ts';

export default async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runDaxTick(process.env as Record<string, string | undefined>);
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
};

export const config = { path: '/api/dax-tick' };
```

### Fichier `supabase/functions/dax-tick/index.ts (seulement si Supabase)`

```ts
// Supabase Edge Function du bot DAX (projets Bolt.new connectés à Supabase).
// URL : https://<projet>.supabase.co/functions/v1/dax-tick
// Placer le dossier dax/ dans supabase/functions/_shared/dax/, à côté de _shared/gold/.
// Déployer sans vérification JWT : `supabase functions deploy dax-tick --no-verify-jwt`
// (la protection se fait par l'en-tête x-cron-secret).
import { runDaxTick } from '../_shared/dax/runTick.ts';

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runDaxTick(Deno.env.toObject());
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
});
```

APRÈS AVOIR CRÉÉ LES FICHIERS
1. Si tu as utilisé Supabase au lieu de Netlify, ne crée pas le fichier Netlify, et indique-moi la commande de déploiement : `supabase functions deploy dax-tick --no-verify-jwt`.
2. Ajoute dans `.env.example` (sans valeurs réelles), sous les variables du bot or, avec un commentaire pour chacune :
   DAX_BOT_ENABLED=false         # coupe-circuit du bot DAX : true pour le lancer
   DAX_DRY_RUN=false             # true = aucun ordre DAX envoyé (simulation)
   DAX_RISK_PCT=0.5              # % du solde risqué par trade DAX
   DAX_POINT_VALUE=1             # compte en EUR : 1 ; compte en USD : ~1.16
   (les variables CAPITAL_API_KEY, CAPITAL_IDENTIFIER, CAPITAL_PASSWORD, CAPITAL_ENV=live et CRON_SECRET du bot or servent aussi au bot DAX)
3. Si mon projet a une interface avec une carte « Bot or », ajoute à côté une carte « Bot DAX » en lecture seule qui affiche : la stratégie (« MACD 1 h »), le marché (DE40), le mode (RÉEL ou DÉMO, simulation ou non), le risque par trade, le stop 0,7 %, l'objectif 1,4 %, la durée max 48 h et la perte max du jour. Elle ne doit jamais appeler `/api/dax-tick` ni afficher de secret. Si le projet n'a pas d'interface, n'en crée pas.
4. Ne lance aucun ordre et ne modifie pas les variables d'environnement de production : je les règlerai moi-même dans Netlify (ou Supabase).
5. Termine par un résumé : liste des fichiers créés et URL finale de la fonction (`https://<mon-site>.netlify.app/api/dax-tick`).
