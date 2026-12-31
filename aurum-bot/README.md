# AURUM X4 — robot de trading or + bitcoin pour Capital.com (web-app iOS)

Robot de trading **XAUUSD (GOLD)** et **BTCUSD** qui se connecte **directement à l'API Capital.com**,
sans MetaTrader 5. Il fonctionne avec une interface iPhone (PWA) au style d'un tableau de bord d'EA MT5 :
panneau Balance / Equity / Floating, barres de couches, profit du jour, journal en direct,
calendrier économique, graphique M1 et tableau des positions.

> ⚠️ **Risque réel.** La stratégie de couverture à lots croissants (zone recovery) gagne souvent un peu
> et peut perdre beaucoup d'un coup si le prix oscille longtemps dans la zone. Les profits affichés
> dans les vidéos promotionnelles ne prouvent rien. Teste d'abord en **simulation**, puis sur le
> **compte démo**, et garde des limites de perte basses sur le compte réel.

## Architecture (Vercel)

```
iPhone (PWA)  ⇄  Vercel : public/ + fonction api/index.js  ⇄  API Capital.com
                         ⇅ état + verrou                     (ordres STOP de couverture
                       Supabase (table aurum_x4_state)         posés chez le courtier)
     cron-job.org ──► /api/tick chaque minute
```

Vercel n'exécute pas de programme en continu : le robot avance par **cycles** (`tick`).
Un cycle lit les prix, applique la stratégie et enregistre l'état dans Supabase, sous verrou
(jamais deux cycles en même temps, donc jamais d'ordre en double). Il est déclenché :

- **chaque minute** par un ping externe gratuit (cron-job.org → `/api/tick?key=CRON_SECRET`) ;
- **toutes les 2,5 s** quand l'app est ouverte sur le téléphone.

Les couvertures sont de **vrais ordres STOP chez Capital.com** : elles se déclenchent chez le
courtier à la seconde près, même entre deux cycles. Le robot détecte ensuite la nouvelle position,
l'ajoute au panier et pose le STOP suivant. L'objectif du panier et la perte max. sont vérifiés
à chaque cycle (donc au plus une minute d'écart quand l'app est fermée).

Aucune dépendance npm. En local, `npm start` lance un serveur qui fait tourner les cycles toutes les 2 s
(état dans `data/state.json`).

## La stratégie (lib/strategy.js)

1. **Signal radar** : à chaque bougie M1 close, ADX(14) ≥ seuil et écart DI+/DI- suffisant → direction du DI dominant
   (filtre EMA 50 facultatif).
2. **L1** s'ouvre dans le sens du signal. Une **couverture opposée** (stop virtuel) est placée à une distance
   « zone » = ATR × multiplicateur, bornée par une zone min. et max.
3. Si le prix touche la zone, la couche suivante s'ouvre **en sens inverse** avec un lot plus gros
   (lot × multiplicateur^n), en alternant les deux bords de la zone jusqu'au nombre max. de couches.
4. **Objectif du panier** : dès que le flottant atteint l'objectif (FIXED = montant fixe, SCALED = montant × couches),
   toutes les couches sont clôturées.
5. **Zone adaptative** : tant que seule L1 est ouverte, la couverture suit la volatilité (« Zone shifted »).
6. **Layer-Guard** : vérifie à chaque cycle que la couverture suivante existe et la repose si besoin.
7. **High Impact Guard** : aucune nouvelle entrée 15 min avant / après une annonce USD à fort impact
   (calendrier Forex Factory).

| Mode | ADX min. | Écart DI | Zone | Couches | Mult. lot | Objectif |
|---|---|---|---|---|---|---|
| Couverture auto | 15 | 2 | ATR × 1,6 | 6 | 2 | +2 USD |
| Marché volatil | 22 | 5 | ATR × 2,8 | 4 | 1,8 | +4 USD + filtre EMA |

**Garde-fous** : perte max. par panier (clôture forcée, 150 USD par défaut), perte journalière max.
(plus de nouveau panier, 300 USD), spread max. à l'entrée, repos entre paniers, lot max. par couche,
compte réel **désarmé par défaut** (il faut taper « REEL » dans les Réglages), mode couverture du compte vérifié.

Les couvertures sont des ordres STOP posés chez Capital.com (repli sur une surveillance virtuelle
si le courtier refuse le niveau). Une position ouverte à la main sur le même marché, dans le sens
d'une couverture attendue, pourrait être prise pour cette couverture : utilise un compte dédié au robot.

## Lancer en local (simulation, sans compte)

```bash
cd aurum-bot
npm start            # http://localhost:8080
npm test             # tests du moteur
```

Sans identifiants Capital.com, l'application démarre en **SIMULATION** : vrais prix publics
(Binance : PAXG pour l'or, BTC pour le bitcoin), ordres fictifs, solde virtuel de 10 000 USD.

## Relier ton compte Capital.com

1. Sur capital.com : **Paramètres → API** → génère une clé API et choisis son mot de passe personnalisé.
2. Dans l'application Capital.com, active le **mode couverture (hedging)** du compte
   (ou utilise le bouton « Activer » dans les Réglages de l'app).
3. Définis les variables d'environnement du serveur :

| Variable | Valeur |
|---|---|
| `CAPITAL_API_KEY` | la clé API |
| `CAPITAL_IDENTIFIER` | l'e-mail du compte |
| `CAPITAL_PASSWORD` | le mot de passe **de la clé API** |
| `CAPITAL_ENV` | `demo` (par défaut) puis `live` pour le compte réel, `sim` pour forcer la simulation |
| `CAPITAL_ACCOUNT_ID` | facultatif : identifiant du sous-compte à utiliser |
| `APP_PASSWORD` | **obligatoire** dès que Capital.com est relié : mot de passe de l'interface |
| `DATA_DIR` | facultatif, local : dossier de l'état (`./data`) |

Sur le compte réel, le robot ne passe aucun ordre tant que le trading réel n'est pas **armé**
dans *Settings* (confirmation « REEL »), puis chaque robot (XAUUSD, BTCUSD) se lance avec le bouton **START**.

## Déployer sur Vercel

Projet Vercel `aurum-x4`, dossier racine `aurum-bot/` (voir `vercel.json` : région `fra1`, fonction `api/index.js`).
Variables d'environnement :

| Variable | Valeur |
|---|---|
| `SUPABASE_URL`, `SUPABASE_KEY` | URL et clé publique du projet Supabase |
| `AURUM_DB_SECRET` | secret des fonctions `aurum_x4_*` (table `aurum_x4_secret`) |
| `CRON_SECRET` | clé du ping `/api/tick` |
| `CAPITAL_*`, `APP_PASSWORD` | voir plus haut |

Ping : sur cron-job.org, crée une tâche **toutes les minutes** sur
`https://<ton-domaine>/api/tick?key=<CRON_SECRET>`.

## Installer sur l'iPhone

Ouvre l'adresse du serveur dans **Safari** → bouton Partager → **Sur l'écran d'accueil**.
L'app s'ouvre alors en plein écran, avec son icône, comme une application native.

## Édition

AURUM X4 **LIFETIME** : toutes les fonctionnalités sont débloquées, sans code d'activation
(robots XAUUSD et BTCUSD, modes Couverture auto et Marché volatil, compte réel).

## Fichiers

| Fichier | Rôle |
|---|---|
| `api/index.js` | fonction Vercel (toute l'API) |
| `server.js` | serveur local (web-app + API + cycles toutes les 2 s) |
| `lib/app.js` | routes de l'API, authentification, verrou, cycles |
| `lib/store.js` | stockage de l'état (fichier ou Supabase) |
| `lib/strategy.js` | moteur de stratégie pur (testé) |
| `lib/indicators.js` | ADX / DI / ATR / EMA (Wilder) |
| `lib/bot.js` | boucle de marché, exécution, garde-fous, persistance |
| `lib/capital.js` | client API Capital.com (session, prix, ordres, hedging) |
| `lib/sim.js` | courtier simulé |
| `lib/calendar.js` | calendrier économique (High Impact Guard) |
| `public/` | web-app iOS (HTML/CSS/JS, manifeste, service worker, icônes) |
