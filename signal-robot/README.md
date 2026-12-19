# Signal Robot — signaux IA et trading automatique sur Capital.com

Application web auto-hébergée qui :

- **émet des signaux BUY / SELL** avec entrée, **TP1 / TP2 / TP3**, **SL** et un score de confluence, au format
  des canaux de signaux Telegram ;
- dessine des **flèches d'achat et de vente** sur le graphique, comme un indicateur de scalping. Elles sont calculées
  uniquement à la clôture des bougies, donc **aucun repaint** : un signal affiché ne change jamais après coup ;
- **publie** chaque signal à l'écran (notification du navigateur) et, si tu le veux, sur ton **canal Telegram** ;
- **trade automatiquement** ton compte Capital.com (démo ou réel), avec SL et TP posés dès l'ouverture, stop remonté
  au prix d'entrée quand TP1 est atteint, et des limites de risque strictes ;
- fait commenter ou filtrer chaque signal par l'**IA Claude** (facultatif), et propose une **analyse IA** du marché ;
- **backteste** chaque stratégie sur les 1000 dernières bougies Capital.com, pour voir ce qu'elle aurait vraiment donné
  avant d'y mettre de l'argent.

> ⚠️ **À lire avant d'utiliser un compte réel.** Les CFD sont des produits à effet de levier et la majorité des comptes
> de particuliers y perdent de l'argent. Aucune stratégie, IA ou non, ne garantit un gain. Les « 90 % de réussite »
> affichés par les vendeurs de signaux ne sont presque jamais vérifiables. Utilise le backtest, puis le mode
> **Simulation**, puis le compte **démo**, plusieurs semaines, avant le réel. Ce logiciel est fourni sans garantie.

## Installation

Il faut **Node.js 20.12 ou plus récent**. Aucune dépendance n'est à installer.

```bash
cd signal-robot
cp .env.example .env      # puis complète .env
npm start                 # → http://127.0.0.1:8787
```

Pour essayer l'interface sans compte, avec des données synthétiques : `npm run demo` (→ http://127.0.0.1:8788).

### Clé API Capital.com

1. Sur capital.com : **Paramètres → API integrations → Générer une clé**. Il faut avoir activé l'authentification à deux facteurs.
2. Choisis un **mot de passe personnalisé** pour la clé. Ce n'est pas le mot de passe du compte.
3. Dans `.env`, renseigne `CAPITAL_API_KEY`, `CAPITAL_IDENTIFIER` (ton e-mail) et `CAPITAL_PASSWORD` (le mot de passe de la clé).
4. Laisse `CAPITAL_ENV=demo` pour commencer. Passe à `CAPITAL_ENV=live` **uniquement** après tes essais, puis relance le serveur.

Les identifiants restent sur le serveur et ne sont jamais envoyés au navigateur. Le fichier `.env` est exclu de Git.

### Faire tourner le robot 24h/24

Le robot tourne dans le serveur Node. Pour qu'il travaille ordinateur éteint, héberge-le sur un petit VPS
(Hetzner, OVH, Scaleway…) ou un service qui garde un processus allumé (Railway, Render en offre payante, Fly.io).
Les hébergements « serverless » qui s'endorment, comme Vercel ou Render gratuit, ne conviennent pas.

Sur un serveur exposé à Internet, **`APP_PASSWORD` est obligatoire** : sans lui, le serveur refuse de démarrer si
`HOST` n'est pas `127.0.0.1`. Place-le derrière HTTPS, par exemple avec Caddy : `caddy reverse-proxy --from ton-domaine --to 127.0.0.1:8787`.
Exemple avec pm2 : `pm2 start server.js --name signal-robot`.

## Utilisation

| Onglet | Rôle |
|---|---|
| **Tableau de bord** | Solde, marge disponible, P&L latent, résultat du jour, positions ouvertes (fermeture d'un clic), derniers signaux, bouton « Scanner maintenant » |
| **Signaux** | Flux des signaux. Chaque carte peut être **simulée** ou **exécutée**. Avant tout envoi, une fenêtre affiche la taille et la perte estimée au stop. Sur le compte réel, il faut taper `REEL` pour confirmer. |
| **Graphique** | Bougies Capital.com, EMA rapide, lente et de tendance, flèches des signaux, **analyse IA** du marché |
| **Robot** | Mode, stratégie, unité de temps, TP visé, break-even, gestion du risque, marchés surveillés (avec recherche Capital.com), IA, Telegram |
| **Backtest** | Statistiques sur les 1000 dernières bougies : taux de réussite, profit factor, résultat en R, drawdown, pire série, liste des trades |
| **Journal** | Trades du robot (réels et simulés) avec leur résultat, et l'historique d'activité |

### Les trois modes du robot

1. **Signaux seuls** : alertes à l'écran et sur Telegram, aucun ordre.
2. **Simulation** : chaque signal ouvre un trade fictif, suivi sur les prix réels (SL, TP, break-even).
3. **Automatique** : les ordres sont envoyés à Capital.com. Sur le compte **réel**, il faut en plus taper
   `JE CONFIRME`. Cette autorisation est perdue dès que tu changes de mode.

Le robot agit **à la clôture de chaque bougie**. Au démarrage, il ne prend jamais une bougie déjà clôturée : il attend la suivante.
Il ne poursuit pas le prix : si le marché a déjà touché le stop ou l'objectif du signal au moment de l'envoi, il renonce.

### Stratégies

| Stratégie | Logique | Confirmations (score sur 5) |
|---|---|---|
| **Scalper tendance** (par défaut) | Croisement EMA 9 / 21 | prix du bon côté de l'EMA 200, RSI dans le sens sans excès, MACD, ADX ≥ 18 |
| **Retournement** | Rejet d'une bande de Bollinger + croisement de la stochastique | RSI en surachat/survente, bougie de confirmation, ADX < 30 |
| **Cassure** | Clôture au-delà du plus haut/bas de 20 bougies | bougie d'expansion, EMA 200, MACD, ADX en hausse |

Niveaux : **SL = 1,5 × ATR**, **TP1 / TP2 / TP3 = 1 / 2 / 3 fois le risque**. Tout se règle dans « Paramètres avancés ».
Capital.com n'accepte qu'un TP par position : le robot envoie celui que tu choisis (TP2 par défaut). TP1 sert au break-even.

### Gestion du risque (appliquée aussi aux ordres manuels)

- taille calculée pour perdre **0,5 % du capital** au stop (5 % maximum autorisé), ou taille fixe ;
- plafond de valeur par position, nombre maximal de positions, une seule position par marché ;
- **arrêt automatique pour la journée** au-delà de 3 % de perte, et nombre maximal de trades par jour ;
- refus si le spread est trop large par rapport à l'ATR, pause de 30 minutes par marché après un trade ;
- refus si la taille calculée est **sous le minimum** du marché : le robot n'augmente jamais le risque pour passer ;
- **arrêt d'urgence** : arrête le robot et ferme ses positions, ou toutes celles du compte.

Le risque est estimé dans la devise de cotation de l'instrument. Si ton compte est en EUR et que tu trades un marché
coté en USD, le montant réel diffère du taux de change. La taille et la perte estimée sont affichées avant chaque ordre manuel.

### IA (facultatif)

Ajoute `ANTHROPIC_API_KEY` dans `.env`. L'IA ne déclenche **jamais** un trade seule. Elle peut :
- commenter chaque signal (verdict, confiance, explication), aussi envoyé sur Telegram ;
- servir de **filtre** : le robot n'exécute que les signaux qu'elle valide au-dessus de la confiance choisie ;
- produire une analyse du marché affiché sur le graphique (bouton « Analyse IA »).

### Telegram (facultatif)

Crée un bot avec @BotFather, ajoute-le comme administrateur de ton canal, puis renseigne `TELEGRAM_BOT_TOKEN` et
`TELEGRAM_CHAT_ID` (`@nom_du_canal` ou l'identifiant numérique). Le bouton « Tester Telegram » vérifie la connexion.

## Résultats du backtest (19/12/2026)

Rapport complet : [`docs/backtest-2026-12-19.md`](docs/backtest-2026-12-19.md). Il porte sur 4 mois en M15 et
plusieurs années en H1 et H4, pour BTC, ETH, l'or (via PAXG) et l'EUR/USD (via EURUSDT), avec des données Binance et
des spreads proches de Capital.com.

**Aucune configuration par défaut n'est rentable de façon fiable.** Sans frais, les signaux sont proches du hasard
(profit factor de 0,87 à 1,11). Une fois le spread payé, toutes les stratégies en M15 perdent nettement, y compris le
réglage par défaut (scalper M15, TP2). La seule piste légèrement positive est la cassure de range en H1 ou H4, avec un
profit factor de 1,01 à 1,02 : c'est l'équivalent du point mort, et elle n'est positive que sur 1 ou 2 marchés sur 4.
**N'active pas le mode automatique sur le compte réel avec ces réglages.**

Pour relancer le backtest : `python3 scripts/fetch-binance.py /tmp/bougies` puis `node scripts/backtest-report.mjs /tmp/bougies rapport.md`.

## Tests

```bash
npm test
```

Les tests couvrent les indicateurs, l'absence de repaint, le backtest, le calcul de taille, les règles de risque, le
robot en simulation et en automatique, la confirmation obligatoire sur le compte réel, la protection CSRF et l'arrêt d'urgence.
Ils utilisent un faux client Capital.com : l'intégration suit l'API REST publique de Capital.com, mais n'a pas pu
être essayée sur un vrai compte depuis l'environnement de développement. **Commence par le compte démo.**

## Structure

```
server.js            serveur HTTP, API, boucle du robot
lib/capital.js       client API REST Capital.com (session, bougies, ordres, SL/TP)
lib/indicators.js    EMA, RSI, ATR, MACD, Bollinger, stochastique, ADX
lib/signals.js       stratégies, signaux sans repaint, format Telegram
lib/backtest.js      backtest (entrée à l'ouverture suivante, spread, SL prioritaire)
lib/risk.js          taille de position et règles de risque
lib/bot.js           robot : scan, exécution, break-even, journal, arrêt d'urgence
lib/ai.js            analyse et filtre IA (API Claude)
lib/telegram.js      publication Telegram
public/              interface (HTML/CSS/JS, Lightweight Charts)
data/state.json      réglages, signaux et journal (créé au premier lancement)
```
