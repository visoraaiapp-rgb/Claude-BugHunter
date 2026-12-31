# AURUM X4 — robot de trading or + bitcoin pour Capital.com (web-app iOS)

Robot de trading **XAUUSD (GOLD)** et **BTCUSD** qui se connecte **directement à l'API Capital.com**,
sans MetaTrader 5. Il fonctionne avec une interface iPhone (PWA) au style d'un tableau de bord d'EA MT5 :
panneau Balance / Equity / Floating, barres de couches, profit du jour, journal en direct,
calendrier économique, graphique M1 et tableau des positions.

> ⚠️ **Risque réel.** La stratégie de couverture à lots croissants (zone recovery) gagne souvent un peu
> et peut perdre beaucoup d'un coup si le prix oscille longtemps dans la zone. Les profits affichés
> dans les vidéos promotionnelles ne prouvent rien. Teste d'abord en **simulation**, puis sur le
> **compte démo**, et garde des limites de perte basses sur le compte réel.

## Architecture

```
iPhone (PWA « Sur l'écran d'accueil »)  ⇄  serveur Node (server.js, 24 h/24)  ⇄  API Capital.com
        interface + commandes                robot + garde-fous + SSE           demo ou live
```

Le robot tourne **sur le serveur**, pas dans le téléphone : iOS met en pause les web-apps en arrière-plan,
donc un robot dans le navigateur s'arrêterait dès que l'écran se verrouille. Les identifiants Capital.com
restent sur le serveur et ne sont jamais envoyés au téléphone.

Aucune dépendance npm : Node 20+ suffit.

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

Les couvertures sont des stops **virtuels** gérés par le serveur (prix vérifié toutes les 2 s) :
si le serveur s'arrête, aucune nouvelle couche ne s'ouvre, mais les positions restent ouvertes
chez Capital.com. Au redémarrage, le robot reprend le panier enregistré dans `data/state.json`.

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
| `DATA_DIR` | facultatif : dossier de l'état (`./data`) |
| `AURUM_LICENSE` | facultatif : code d'activation LIFETIME |

Sur le compte réel, le robot ne passe aucun ordre tant que le trading réel n'est pas **armé**
dans *Settings* (confirmation « REEL »), puis chaque robot (XAUUSD, BTCUSD) se lance avec le bouton **START**.

## Déployer (Render, 24 h/24)

Le fichier `render.yaml` à la racine du dépôt contient le service `aurum-x4` (dossier `aurum-bot/`).
Sur Render : *New → Blueprint* sur ce dépôt, puis renseigne les variables ci-dessus.
L'offre gratuite **s'endort après 15 min sans visite** : pour un robot, prends une instance payante
(Starter) ou un service de ping (ex. cron-job.org sur `/api/health` toutes les 5 min).
Ajoute un **disque** monté sur `DATA_DIR` pour conserver l'état entre deux déploiements.

## Installer sur l'iPhone

Ouvre l'adresse du serveur dans **Safari** → bouton Partager → **Sur l'écran d'accueil**.
L'app s'ouvre alors en plein écran, avec son icône, comme une application native.

## Licence FREE / LIFETIME

| | FREE | LIFETIME |
|---|---|---|
| Robot XAUUSD, mode Couverture auto | ✅ | ✅ |
| Robot BTCUSD | 🔒 | ✅ |
| Mode Marché volatil | 🔒 | ✅ |
| Trading sur compte réel | 🔒 | ✅ |

Le code d'activation à vie (format `AURUM-LT-XXXX-XXXX-XXXX-XXXX`) se saisit dans **Settings → Licence**,
ou se place dans la variable `AURUM_LICENSE` du serveur (la licence survit alors aux redéploiements).
Seule l'empreinte SHA-256 du code figure dans `lib/license.js` : il ne peut pas être retrouvé depuis le dépôt.

## Fichiers

| Fichier | Rôle |
|---|---|
| `server.js` | serveur HTTP, API, flux temps réel (SSE), authentification |
| `lib/strategy.js` | moteur de stratégie pur (testé) |
| `lib/indicators.js` | ADX / DI / ATR / EMA (Wilder) |
| `lib/bot.js` | boucle de marché, exécution, garde-fous, persistance |
| `lib/capital.js` | client API Capital.com (session, prix, ordres, hedging) |
| `lib/sim.js` | courtier simulé |
| `lib/license.js` | licence FREE / LIFETIME |
| `lib/calendar.js` | calendrier économique (High Impact Guard) |
| `public/` | web-app iOS (HTML/CSS/JS, manifeste, service worker, icônes) |
