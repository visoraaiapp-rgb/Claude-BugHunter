# Bot or (XAU/USD) MACD 1 h pour Bolt.new, Capital.com et cron-job.org

Module autonome à ajouter dans un projet Bolt.new existant. Il ne touche **qu'à l'or** (`GOLD`) :
une position sur un autre actif n'est jamais lue ni modifiée. Configuré pour le **compte réel** (`CAPITAL_ENV=live`).

> ⚠️ Les CFD sont risqués et la majorité des comptes particuliers perdent de l'argent.
> Ce code n'est pas un conseil en investissement. L'avantage de la stratégie n'est pas prouvé (voir « Résultats »).

## Contenu

| Fichier | Rôle |
|---|---|
| `gold/config.ts` | **Tous les paramètres de l'or** (le seul fichier à régler) |
| `gold/strategy.ts` | Signal MACD, fenêtre d'entrée, taille de position, garde-fous, durée max |
| `gold/indicators.ts` | EMA, MACD |
| `gold/capital.ts` | Client API Capital.com |
| `gold/runTick.ts` | Une passe complète du bot, appelée chaque minute |
| `netlify/functions/gold-tick.ts` | Point d'entrée si le projet est déployé sur **Netlify** |
| `supabase/functions/gold-tick/index.ts` | Point d'entrée si le projet utilise **Supabase Edge Functions** |
| `tests/gold.test.ts` | 18 tests (`node --test --experimental-strip-types tests/gold.test.ts`) |
| `backtest/backtest_or.py` | Backtest Python de la même stratégie (voir plus bas) |
| `PROMPT_BOLT_PARTIE_1.md`, `PROMPT_BOLT_PARTIE_2.md` | Prompt à coller dans Bolt.new : remplace l'ancienne stratégie par celle-ci |
| `dax/config.ts`, `dax/runTick.ts` | **Second bot : DAX (DE40)**, même stratégie, réutilise `gold/` sans le modifier |
| `netlify/functions/dax-tick.ts`, `supabase/functions/dax-tick/index.ts` | Points d'entrée du bot DAX |
| `tests/dax.test.ts` | 13 tests du bot DAX |
| `PROMPT_BOLT_DAX.md` | Prompt Bolt.new pour ajouter le bot DAX à côté du bot or |
| `silver/config.ts`, `silver/runTick.ts` | **Troisième bot : argent (SILVER)**, même stratégie, réutilise `gold/` sans le modifier |
| `netlify/functions/silver-tick.ts`, `supabase/functions/silver-tick/index.ts` | Points d'entrée du bot argent |
| `tests/silver.test.ts` | 13 tests du bot argent |
| `bots/` | Bots GBP/USD, Nasdaq 100 et S&P 500 : moteur commun `runBot.ts` + un fichier de paramètres par marché |
| `netlify/functions/{gbpusd,us100,us500}-tick.ts`, `supabase/functions/{gbpusd,us100,us500}-tick/` | Points d'entrée de ces 3 bots |
| `tests/bots.test.ts` | 34 tests des 3 bots |
| `PROMPT_BOLT_GBPUSD_US100_US500.md` | Prompt Bolt pour ajouter les 3 bots |
| `PROMPT_BOLT_ARGENT.md` | Prompt Bolt.new pour ajouter le bot argent |
| `tools/build_prompts.py` | Recopie le code actuel dans les prompts après une modification |
| `RECHERCHE_20_TRADES.md` | Résultats de tous les backtests qui ont mené à cette stratégie |

## Stratégie

Bougies de **1 heure**, une décision à chaque clôture :

1. **Achat** : le MACD (12, 26, 9) croise sa ligne de signal vers le haut **et** la clôture est au-dessus de l'EMA 200.
2. **Vente** : le MACD croise sa ligne de signal vers le bas **et** la clôture est sous l'EMA 200.
3. **Ordre** : stop à **0,7 %** et objectif à **1,4 %** du prix d'entrée, **envoyés avec l'ordre** (ils restent chez Capital.com si le bot tombe).
4. **Sortie forcée** au bout de **48 heures**.

Le bot est appelé chaque minute, mais n'entre que dans les **10 minutes** qui suivent la clôture de la bougie signal,
et une seule fois par bougie. Une seule position à la fois : un signal inverse pendant une position est ignoré.

Garde-fous : 0,5 % du solde risqué par trade, spread max 1 $, annonces listées dans `GOLD_NEWS_BLACKOUTS`,
arrêt des entrées à −2 % sur la journée ou après 4 pertes d'affilée.

Fréquence : **environ 0,7 trade par jour** (3 à 4 par semaine).

Sans base de données : l'état est relu chaque minute chez Capital.com (positions ouvertes et transactions du jour).

## Résultats (backtests Cubrik, XAU/USD, frais compris)

| Réglage | Période | Résultat | Profit factor | Baisse max |
|---|---|---|---|---|
| Stop 0,7 % / objectif 1,4 % (**réglage du bot**) | 13 mois | +9,8 % | 1,16 | 5,1 % |
| Stop 0,5 % / objectif 1,0 % | 13 mois | +15,0 % | 1,21 | |
| Stop 1,0 % / objectif 2,0 % | 13 mois | −1,0 % | 0,98 | |

**Limites** : un seul historique de 13 mois (Cubrik n'a pas plus pour l'or), environ 190 trades, meilleure de 6 stratégies testées.
Un avantage de cette taille peut encore être dû au hasard. Commencez avec un risque réduit (`GOLD_RISK_PCT=0.25`)
et comparez vos résultats réels au tableau ci-dessus après 2 à 3 mois.

## Installation (ou remplacement de l'ancienne stratégie) dans Bolt.new

1. Collez `PROMPT_BOLT_PARTIE_1.md` dans le chat Bolt, attendez la fin, puis `PROMPT_BOLT_PARTIE_2.md`.
   Le prompt **remplace intégralement** les fichiers de l'ancien bot or (`src/gold/` et `gold-tick`) ;
   les autres fichiers du projet ne sont pas touchés.
2. Dans Netlify (ou Supabase), supprimez la variable `GOLD_PROFILE` et les anciennes variables `GOLD_SL_ATR`, `GOLD_TP_ATR`,
   `GOLD_RSI_…`, `GOLD_SESSIONS_PARIS`… si vous en aviez : elles ne servent plus (elles sont ignorées).
3. Redéployez.

À la main : copier `gold/` dans `src/gold/` et `netlify/functions/gold-tick.ts` tel quel (Netlify), ou `gold/` dans
`supabase/functions/_shared/gold/` et `supabase/functions/gold-tick/index.ts`, puis
`supabase functions deploy gold-tick --no-verify-jwt` (Supabase).

**Important** : si un autre code de votre projet trade l'or, coupez l'or de ce côté. Sinon, deux bots ouvriront des positions.

## Variables d'environnement

| Variable | Valeur |
|---|---|
| `CAPITAL_API_KEY` | Clé API (capital.com → Paramètres → API, avec la double authentification activée) |
| `CAPITAL_IDENTIFIER` | E-mail du compte |
| `CAPITAL_PASSWORD` | Mot de passe personnalisé choisi à la création de la clé |
| `CAPITAL_ENV` | `live` (compte réel) ; `demo` pour revenir au compte démo |
| `CRON_SECRET` | Longue chaîne aléatoire (ex. `openssl rand -hex 32`) |
| `GOLD_BOT_ENABLED` | `true` pour activer ; toute autre valeur arrête le bot (coupe-circuit) |
| `GOLD_DRY_RUN` | `false` pour envoyer les ordres ; `true` = le bot dit seulement ce qu'il ferait |
| `GOLD_RISK_PCT` | % du solde risqué par trade (défaut 0,5) |
| `GOLD_…` | Facultatif : remplace un paramètre de `config.ts` (ex. `GOLD_SL_PCT=0.5`, `GOLD_TP_PCT=1`) |

Si votre compte est en **euros**, réglez `GOLD_POINT_VALUE` sur le cours inverse de l'EUR/USD (≈ 0,86 si l'EUR/USD vaut 1,16).
Sinon, la taille de position sera mal calculée.

## Réglage de cron-job.org

- **URL** : `https://<votre-site>.netlify.app/api/gold-tick`
  (ou `https://<projet>.supabase.co/functions/v1/gold-tick`)
- **Fréquence** : chaque minute (le bot ne fait rien en dehors des 10 minutes qui suivent chaque heure pleine, sauf surveiller la durée max)
- **Méthode** : `POST` (ou `GET`, le bot accepte les deux)
- **En-tête** : `x-cron-secret: <votre CRON_SECRET>`
- **Délai d'attente** : 30 secondes
- **Historique** : activé. Chaque réponse JSON indique ce que le bot a fait et pourquoi (`status`, `message`, `signal`, `order`).

## Mise en route sur le compte réel

1. `CAPITAL_ENV=live`, `GOLD_DRY_RUN=true`, `GOLD_BOT_ENABLED=true` : quelques heures sans ordres, pour vérifier la clé,
   le compte et les réponses dans l'historique cron-job.org (mode affiché : `RÉEL (simulation)`).
2. `GOLD_DRY_RUN=false` avec `GOLD_RISK_PCT=0.25` le premier mois, puis 0,5.

Pour tout arrêter d'un coup : `GOLD_BOT_ENABLED=false`. Les positions ouvertes gardent leur stop et leur objectif chez Capital.com.

## Backtest (Python)

`backtest/backtest_or.py` rejoue la stratégie bougie de 1 h par bougie de 1 h, avec **les mêmes paramètres** : il lit directement
`gold/config.ts`.

```bash
pip install numpy pandas matplotlib          # matplotlib : facultatif (graphique)
cd backtest
python3 backtest_or.py --demo                # vérification rapide sur données synthétiques
python3 backtest_or.py --csv xauusd_h1.csv   # vos données (M1, M5 ou H1 : regroupées en 1 h)
python3 backtest_or.py --csv xauusd_h1.csv --set SL_PCT=0.5 --set TP_PCT=1
python3 backtest_or.py --csv xauusd_h1.csv --optimize     # SL/TP optimisés sur 70 %, vérifiés sur les 30 % restants
python3 -m unittest test_backtest_or.py      # 19 tests du moteur
python3 backtest_or.py --csv dax_h1.csv --config ../dax/config.ts --spread 1.5   # backtest du DAX
```

**Données** (deux ans ou plus conseillés) :
- Dukascopy, gratuit : `npx dukascopy-node -i xauusd -from 2021-01-01 -to 2026-12-01 -t h1 -f csv`
  (prix bid : laissez `--spread 0.35` pour simuler le spread Capital.com).
- Capital.com directement :
  `python3 backtest_or.py --download-capital --from 2026-01-01 --to 2026-12-01 --csv gold_capital_h1.csv`
  avec les variables `CAPITAL_*` définies. Le spread réel de chaque bougie est alors enregistré.

Format CSV accepté : `time` (ou `timestamp`, `date` ; ISO, secondes ou millisecondes UTC), `open`, `high`, `low`, `close`
et, si possible, `spread` en $.

Ce que simule le moteur : signal à la clôture de chaque bougie de 1 h, entrée à l'ouverture suivante (ask pour un achat,
bid pour une vente) plus le slippage, stop prioritaire quand stop et objectif sont touchés dans la même bougie,
exécution à l'ouverture en cas de gap, durée max de 48 h, une position à la fois, spread max, annonces,
pertes consécutives et perte max du jour (jour de Paris).

Résultats : résumé dans le terminal (profit factor, espérance en R, drawdown, Sharpe, résultat par mois et par sens),
et fichiers `resultats/trades.csv`, `equity.csv`, `equity.png`, `resume.json`.

## Second bot : DAX (DE40), en parallèle

Même règle MACD 1 h, appliquée sans réglage au DAX : c'est le meilleur des 8 marchés testés
(backtest Cubrik sur 13 mois : **+9,6 %**, profit factor 1,22, baisse max 4,5 %, 145 trades ; voir `RECHERCHE_20_TRADES.md`).

- Installation : coller `PROMPT_BOLT_DAX.md` dans Bolt **après** le bot or (il réutilise `src/gold/` sans le modifier).
- Variables : `DAX_BOT_ENABLED`, `DAX_DRY_RUN`, `DAX_RISK_PCT`, `DAX_POINT_VALUE` (compte en EUR : 1 ; en USD : ~1,16) et toute surcharge `DAX_…`.
  Les identifiants `CAPITAL_*`, `CAPITAL_ENV=live` et `CRON_SECRET` sont partagés avec le bot or.
- cron-job.org : une **seconde tâche** chaque minute vers `https://<votre-site>.netlify.app/api/dax-tick`, même en-tête `x-cron-secret`.
- Les deux bots sont indépendants : chacun sa position, ses limites journalières (−2 %, 4 pertes d'affilée) et son coupe-circuit.
  Les risques s'additionnent : avec 0,5 % chacun, une journée où les deux touchent leur stop coûte 1 %. Commencez à 0,25 % par bot.
- Taille minimale : le stop fait ~180 points. Si le solde est trop petit pour la taille minimale du DE40, le bot répond `skip`
  et indique le solde nécessaire.
- Spread max 4 points : pas d'entrée la nuit ou à l'ouverture quand le spread s'élargit.

## Troisième bot : argent (SILVER), en parallèle

Même règle MACD 1 h, appliquée sans réglage à l'argent. **C'est le plus fragile des trois** :
backtest Cubrik sur 13 mois : +6,4 %, profit factor 1,08, baisse max 8,4 %, 236 trades, mais avec un spread simulé de
0,5 point de base. Le spread habituel de l'argent chez Capital.com (~0,025 $ ≈ 5 points de base) coûte environ 0,06 R
de plus par trade, soit à peu près tout l'avantage mesuré : **résultat estimé proche de zéro, voire légèrement négatif**.

- Installation : coller `PROMPT_BOLT_ARGENT.md` dans Bolt après le bot or.
- Variables : `SILVER_BOT_ENABLED`, `SILVER_DRY_RUN` (le prompt propose `true` : simulation conseillée au départ),
  `SILVER_RISK_PCT` (0,25 conseillé), `SILVER_POINT_VALUE` (compte en USD : 1 ; en EUR : ~0,86) et toute surcharge `SILVER_…`.
- cron-job.org : une tâche de plus, chaque minute, vers `https://<votre-site>.netlify.app/api/silver-tick`.
- Spread max 0,05 $. Taille max 2 000 unités (le stop ne fait que ~0,30 $, il faut ~160 unités pour risquer 50 $).
- Or et argent évoluent souvent ensemble : les deux bots peuvent perdre le même jour. Avec trois bots à 0,5 %,
  une mauvaise journée peut coûter 1,5 %.

## Bots 4 à 6 : GBP/USD, Nasdaq 100 et S&P 500, en parallèle

Même règle MACD 1 h, sans aucun réglage, sur trois marchés où elle est restée positive dans les backtests Cubrik
(13 mois, frais compris) : GBP/USD +3,9 % (profit factor 1,31, baisse max 2,4 %, 101 trades), Nasdaq 100 +3,9 %
(PF 1,07, baisse max 9,2 %, 185 trades), S&P 500 +2,4 % (PF 1,06, baisse max 6,7 %, 138 trades).
But : plus de trades par jour sans descendre en unité de temps (le MACD en 15 min ne tient pas, voir `RECHERCHE_20_TRADES.md`).
Ensemble, ils ajoutent environ 1,6 trade par jour ouvré. L'avantage du Nasdaq et du S&P 500 est faible.

- Installation : coller `PROMPT_BOLT_GBPUSD_US100_US500.md` dans Bolt (un seul prompt pour les 3).
- Variables (par bot, préfixe `GBPUSD_`, `US100_` ou `US500_`) : `…_BOT_ENABLED`, `…_DRY_RUN`, `…_RISK_PCT`,
  `…_POINT_VALUE` (compte en USD : 1 ; en EUR : ~0,86) et toute surcharge des paramètres de `bots/<marché>.ts`.
- cron-job.org : trois tâches de plus, chaque minute, vers `/api/gbpusd-tick`, `/api/us100-tick` et `/api/us500-tick`.
- Spread max : 3 pips (GBP/USD), 3 points (Nasdaq 100), 1,2 point (S&P 500).
- Nasdaq 100, S&P 500 et DAX baissent souvent ensemble : trois pertes le même jour sont possibles.
  Avec six bots à 0,5 %, une très mauvaise journée peut coûter 3 % ; baissez `…_RISK_PCT` si c'est trop.

## Limites connues

- Les annonces économiques ne sont pas détectées automatiquement : ajoutez le CPI, le FOMC, le NFP, etc.
  dans `GOLD_NEWS_BLACKOUTS` (heures UTC, séparées par des virgules).
- Si cron-job.org ou Capital.com ne répond pas pendant les 10 minutes qui suivent la clôture, le signal de cette heure est perdu.
- Le P&L du jour est lu dans les transactions Capital.com dont le nom contient « gold » ; il est approximatif en cas de clôtures partielles.
- Les positions restent ouvertes la nuit et parfois le week-end (jusqu'à 48 h) : des frais de financement s'appliquent, et le prix
  peut ouvrir au-delà du stop le lundi.
- Les tests utilisent des données synthétiques : ils vérifient la mécanique, pas la rentabilité.
