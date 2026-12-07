# Bot or (XAU/USD) pour Bolt.new, Capital.com et cron-job.org

Module autonome à ajouter dans un projet Bolt.new existant. Il ne touche **qu'à l'or** (`GOLD`) :
une position sur un autre actif n'est jamais lue ni modifiée.

> ⚠️ Les CFD sont risqués et la majorité des comptes particuliers perdent de l'argent.
> Ce code n'est pas un conseil en investissement. Faites-le tourner **en démo, puis en simulation sur le réel**,
> avant d'envoyer de vrais ordres.

## Contenu

| Fichier | Rôle |
|---|---|
| `gold/config.ts` | **Tous les paramètres de l'or** (le seul fichier à régler) |
| `gold/strategy.ts` | Signal, horaires, taille de position, garde-fous, suivi des positions |
| `gold/indicators.ts` | EMA, RSI, ATR |
| `gold/capital.ts` | Client API Capital.com |
| `gold/runTick.ts` | Une passe complète du bot, appelée chaque minute |
| `netlify/functions/gold-tick.ts` | Point d'entrée si le projet est déployé sur **Netlify** |
| `supabase/functions/gold-tick/index.ts` | Point d'entrée si le projet utilise **Supabase Edge Functions** |
| `tests/gold.test.ts` | 14 tests (`node --test --experimental-strip-types tests/gold.test.ts`) |
| `backtest/backtest_or.py` | Backtest Python de la même stratégie (voir plus bas) |
| `PROMPT_BOLT_PARTIE_1.md`, `PROMPT_BOLT_PARTIE_2.md` | Prompt à coller dans Bolt.new pour installer le bot |

## Stratégie

1. **Tendance (M5)** : EMA 50 au-dessus de l'EMA 200 et prix au-dessus de l'EMA 50 → achats seulement (inverse pour les ventes).
2. **Repli (M1)** : dans les 5 dernières bougies, le prix touche l'EMA 20 sans clôturer sous l'EMA 50, et le RSI(14) descend à 40 ou moins.
3. **Déclencheur** : bougie haussière qui clôture au-dessus de l'EMA 20, RSI au-dessus de 40 et en hausse.
4. **Ordre** : stop à 1,2 × ATR, take profit à 1,8 × ATR, **envoyés avec l'ordre** (ils restent chez Capital.com si le bot tombe).
5. **Suivi** : à +1 × ATR, le stop passe au prix d'entrée (+0,10 $) ; clôture forcée après 45 minutes.

Filtres : sessions 9h–11h et 14h–17h30 (heure de Paris), pas d'entrée le vendredi après 16h, pas le premier vendredi du mois entre 13h et 15h (NFP),
annonces listées dans `GOLD_NEWS_BLACKOUTS`, spread max 0,60 $, ATR entre 0,40 $ et 6 $.

Garde-fous : 0,5 % du solde risqué par trade, une seule position à la fois, 6 trades par jour au maximum, arrêt à −2 % sur la journée
ou après 3 pertes d'affilée, 5 minutes de pause après chaque clôture.

Sans base de données : l'état est relu chaque minute chez Capital.com (positions ouvertes et transactions du jour).

## Installation dans Bolt.new

### Option A : coller ce message dans le chat Bolt

```
Ajoute à mon projet un bot dédié à l'or, sans modifier mes autres stratégies ni mes autres actifs.
1. Crée le dossier src/gold/ avec les fichiers config.ts, indicators.ts, strategy.ts, capital.ts et runTick.ts
   que je colle ci-dessous, sans les modifier.
2. Crée netlify/functions/gold-tick.ts (code ci-dessous). Si mon projet utilise Supabase Edge Functions
   au lieu de Netlify, mets les fichiers dans supabase/functions/_shared/gold/ et crée
   supabase/functions/gold-tick/index.ts à la place.
3. Si mon bot actuel trade déjà l'or (epic GOLD), désactive l'or dans l'ancien code pour que
   les deux bots ne passent jamais d'ordres en même temps.
4. N'écris aucune clé API dans le code : tout passe par les variables d'environnement.
[coller ici le contenu des fichiers]
```

### Option B : à la main

- **Netlify** : copier `gold/` dans `src/gold/` et `netlify/functions/gold-tick.ts` tel quel.
- **Supabase** : copier `gold/` dans `supabase/functions/_shared/gold/` et `supabase/functions/gold-tick/index.ts`,
  puis déployer avec `supabase functions deploy gold-tick --no-verify-jwt`.

**Important** : si votre bot existant trade déjà l'or, coupez l'or dans l'ancien bot. Sinon, les deux ouvriront des positions.

## Variables d'environnement

| Variable | Valeur |
|---|---|
| `CAPITAL_API_KEY` | Clé API (capital.com → Paramètres → API, avec la double authentification activée) |
| `CAPITAL_IDENTIFIER` | E-mail du compte |
| `CAPITAL_PASSWORD` | Mot de passe personnalisé choisi à la création de la clé |
| `CAPITAL_ENV` | `demo` d'abord, puis `live` |
| `CRON_SECRET` | Longue chaîne aléatoire (ex. `openssl rand -hex 32`) |
| `GOLD_BOT_ENABLED` | `true` pour activer ; toute autre valeur arrête le bot (coupe-circuit) |
| `GOLD_DRY_RUN` | `true` = aucun ordre envoyé, le bot dit seulement ce qu'il ferait |
| `GOLD_…` | Facultatif : remplace un paramètre de `config.ts` (ex. `GOLD_RISK_PCT=0.3`) |

Si votre compte est en **euros**, réglez `GOLD_POINT_VALUE` sur le cours inverse de l'EUR/USD (≈ 0,86 si l'EUR/USD vaut 1,16).
Sinon, la taille de position sera mal calculée.

## Réglage de cron-job.org

- **URL** : `https://<votre-site>.netlify.app/api/gold-tick`
  (ou `https://<projet>.supabase.co/functions/v1/gold-tick`)
- **Fréquence** : chaque minute, du lundi au vendredi
- **Méthode** : `POST` (ou `GET`, le bot accepte les deux)
- **En-tête** : `x-cron-secret: <votre CRON_SECRET>`
- **Délai d'attente** : 30 secondes
- **Historique** : activé. Chaque réponse JSON indique ce que le bot a fait et pourquoi (`status`, `message`, `signal`, `order`).

## Passage au réel, étape par étape

1. `CAPITAL_ENV=demo`, `GOLD_DRY_RUN=true` : vérifier dans l'historique cron-job.org que les réponses sont cohérentes.
2. `CAPITAL_ENV=demo`, `GOLD_DRY_RUN=false` : au moins 4 semaines en démo.
3. `CAPITAL_ENV=live`, `GOLD_DRY_RUN=true` : une journée sur le réel sans ordres (vérifie la clé et le compte).
4. `CAPITAL_ENV=live`, `GOLD_DRY_RUN=false`, avec `GOLD_RISK_PCT=0.25` le premier mois.

Pour tout arrêter d'un coup : `GOLD_BOT_ENABLED=false`. Les positions ouvertes gardent leur stop et leur take profit chez Capital.com.

## Backtest (Python)

`backtest/backtest_or.py` rejoue la stratégie minute par minute, avec **les mêmes paramètres** : il lit directement
`gold/config.ts`. Un test vérifie qu'il produit les mêmes signaux que le bot.

```bash
pip install numpy pandas matplotlib          # matplotlib : facultatif (graphique)
cd backtest
python3 backtest_or.py --demo                # vérification rapide sur données synthétiques
python3 backtest_or.py --csv xauusd_m1.csv   # vos données
python3 backtest_or.py --csv xauusd_m1.csv --set TP_ATR=2.5 --set RISK_PCT=0.3
python3 backtest_or.py --csv xauusd_m1.csv --optimize     # SL/TP optimisés sur 70 %, vérifiés sur les 30 % restants
python3 -m unittest test_backtest_or.py      # 15 tests du moteur
```

**Données M1 de l'or** (un an minimum conseillé) :
- Dukascopy, gratuit : `npx dukascopy-node -i xauusd -from 2025-12-01 -to 2026-12-01 -t m1 -f csv`
  (prix bid : laissez `--spread 0.35` pour simuler le spread Capital.com).
- Capital.com directement (historique M1 plus court) :
  `python3 backtest_or.py --download-capital --from 2026-11-01 --to 2026-12-01 --csv gold_capital.csv`
  avec les variables `CAPITAL_*` définies. Le spread réel de chaque bougie est alors enregistré.

Format CSV accepté : `time` (ou `timestamp`, `date` ; ISO, secondes ou millisecondes UTC), `open`, `high`, `low`, `close`
et, si possible, `spread` en $.

Ce que simule le moteur : décision à la clôture de chaque bougie M1, entrée à l'ouverture suivante (ask pour un achat,
bid pour une vente) plus le slippage, stop prioritaire quand stop et take profit sont touchés dans la même bougie,
exécution à l'ouverture en cas de gap, stop au prix d'entrée, durée max, horaires de Paris (heure d'été comprise),
NFP, pause, pertes consécutives, perte max du jour.

Résultats : résumé dans le terminal (profit factor, espérance en R, drawdown, Sharpe, résultat par heure et par mois),
et fichiers `resultats/trades.csv`, `equity.csv`, `equity.png`, `resume.json`.

À lire avec prudence : visez **au moins 100 trades**, et ne retenez que des réglages qui tiennent hors échantillon
(`--optimize`). Les règles d'entrée sont strictes : si le backtest donne trop peu de trades, essayez par exemple
`--set RSI_LONG=45 --set RSI_SHORT=55 --set PULLBACK_LOOKBACK=8`, puis reportez les valeurs retenues dans `gold/config.ts`
ou dans les variables `GOLD_*` du bot.

## Limites connues

- Le bot réagit au mieux une fois par minute (limite de cron-job.org) : ce n'est pas du scalping à la seconde.
- Les annonces économiques autres que le NFP ne sont pas détectées automatiquement : ajoutez le CPI, le FOMC, etc.
  dans `GOLD_NEWS_BLACKOUTS` (heures UTC, séparées par des virgules).
- Le P&L du jour est lu dans les transactions Capital.com dont le nom contient « gold » ; il est approximatif en cas de clôtures partielles.
- Les tests utilisent des données synthétiques : ils vérifient la mécanique, pas la rentabilité. Faites un backtest sur de vraies données avant le réel.
- En direct, les moyennes M1 sont calculées sur les 300 dernières bougies et la tendance M5 sur 1 000 ; le backtest utilise tout l'historique. Les écarts sont négligeables.
