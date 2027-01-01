# Trading Lab

Application web de **copy-trading automatique** : elle choisit les meilleurs traders du classement officiel
Hyperliquid et recopie leurs positions sur ton compte **Capital.com**, 24h/24, avec des **alertes Telegram**
(leaders copiés, chaque signal copié, clôtures et stop suiveur) et une surveillance de portefeuilles.

> ⚠️ C'est un outil d'analyse, pas un conseil en investissement. Un trader rentable par le passé ne garantit
> rien pour la suite. Les CFD sont des produits à effet de levier.

## Lancer l'application

Les modules ES ne se chargent pas depuis `file://`. Il faut donc un petit serveur local :

```bash
cd trading-lab
python3 -m http.server 8000     # ou : npm start
# puis ouvre http://localhost:8000
```

Sur Vercel, les fonctions du dossier `api/` sont déployées automatiquement. Elles sont nécessaires pour
charger les classements sur mobile. En local, l'application télécharge le classement directement, ce qui ne
fonctionne que si le navigateur l'autorise.

Il n'y a aucune dépendance à installer.

## Interface

- **Accueil** (tableau de bord) : mode (démo ou réel), état du serveur 24h/24, pilote, protection,
  traders copiés, étapes de mise en route et accès rapides.
- **Copy-trading** en 4 étapes guidées (barre d'étapes) : 1. Traders (pilote), 2. Réglages, 3. Activer
  (lancement et serveur 24h/24), 4. Suivi (journal).
- **Connexions ⚙** (bouton en haut à droite) : CRON_SECRET, clé API cron-job.org, contournement Vercel,
  bot Telegram et configuration avancée (variables Vercel, TL_CONFIG). Les clés ne s'affichent plus dans les
  pages : la carte « Lancer le copy-trading » montre seulement une pastille d'état.
- Thème « HOLO » : verre fumé, coins de visée, titres Orbitron, palette cyan / violet / magenta.
- Sur téléphone, la navigation est une barre d'icônes en bas de l'écran. Les effets lumineux (aurore,
  liserés néon, dégradés animés) restent légers sur mobile et s'arrêtent si « réduire les animations »
  est activé sur l'appareil.

## 1. Surveillance et alertes

Ajoute des portefeuilles (adresse dans « Ajouter un portefeuille » ou depuis le Podium), puis démarre la surveillance. Chaque nouvel ordre au-dessus du montant
minimum s'affiche dans le flux et, selon tes réglages, déclenche une **notification du navigateur** et/ou un **message Telegram**.

Pour Telegram :
1. crée un bot avec [@BotFather](https://t.me/BotFather) et copie son jeton ;
2. écris un message à ton bot, puis récupère ton chat ID (par exemple avec [@userinfobot](https://t.me/userinfobot)) ;
3. colle les deux dans **Connexions ⚙ → Alertes Telegram** et clique sur « Tester depuis ce téléphone » ou « Tester depuis le serveur ».

### Surveillance 24h/24 avec `watcher.py`

Les alertes de la page s'arrêtent quand l'onglet est fermé. Pour une surveillance permanente sur un serveur ou un Raspberry Pi :

```bash
# 1. Onglet Surveillance → « Exporter la liste » → watchlist.json
export TELEGRAM_BOT_TOKEN="123456:ABC..."
export TELEGRAM_CHAT_ID="123456789"
python3 watcher.py watchlist.json            # boucle infinie
python3 watcher.py watchlist.json --once     # une seule passe (pour cron)
```

Le script n'utilise que la bibliothèque standard de Python 3.9 ou plus. Au premier passage, il mémorise l'historique
existant sans envoyer d'alerte. Son état est conservé dans `.watcher-state.json`.

## 2. Serveur 24h/24 et copy-trading vers Capital.com

### Activer le fonctionnement 24h/24 (téléphone éteint)

Dans l'onglet Copy-trading, carte **Arrière-plan 24h/24** :
1. crée un compte gratuit sur [cron-job.org](https://cron-job.org), puis **Settings → API → Create API key** ;
2. colle la clé dans l'application et clique sur **« Activer le fonctionnement 24h/24 »**.

L'application crée (ou met à jour) une tâche cron-job.org qui appelle le serveur **chaque minute**, avec tes réglages
(portefeuilles surveillés et copy-trading) dans le corps de la requête : rien à recopier dans Vercel.
« Vérifier les exécutions » affiche les derniers appels. « Mettre en pause » désactive la tâche.
Après une modification des réglages, clique à nouveau sur « Activer » pour les envoyer.

Pour le **compte réel** : `CAPITAL_ENV=live` sur Vercel (puis Redeploy). Il n'y a plus de mode simulation.
Une erreur persistante n'est signalée sur Telegram qu'à :00 et :30, pour ne pas t'inonder de messages.

### Fonctionnement

La fonction `api/cron.js` s'exécute **sans navigateur ouvert**. Elle doit être appelée chaque minute par un planificateur,
par exemple [cron-job.org](https://cron-job.org) (gratuit), avec l'en-tête `Authorization: Bearer <CRON_SECRET>`.
À chaque appel, elle :

1. envoie sur Telegram les mouvements de la minute écoulée des portefeuilles suivis ;
2. aligne tes positions Capital.com sur la **direction** des positions d'un portefeuille Hyperliquid « leader »,
   avec un montant fixe par trade, sur les marchés que tu associes (par ex. `BTC=BTCUSD`).

L'onglet **Copy-trading** génère la configuration et liste les étapes.

- **Marchés copiables** : « Détecter tous les marchés compatibles » passe en revue tous les perps Hyperliquid et garde
  ceux qui ont un epic Capital.com (cryptos, actions, or, pétrole, indices…). Tu coches ceux à copier. Une recherche
  Capital.com permet d'ajouter un marché à la main.
- **Lancer le copy-trading** : le bouton calcule les ordres sans rien envoyer, les affiche, puis demande une confirmation
  qui précise le mode (simulation, démo ou **réel**). Seuls les nouveaux signaux sont copiés : les positions déjà ouvertes du leader ne sont pas rejointes.
  La passe de chaque minute prend ensuite le relais avec `TL_CONFIG` : copie la nouvelle valeur sur Vercel après un lancement. Les variables Vercel nécessaires :

| Variable | Rôle |
|---|---|
| `CRON_SECRET` | clé d'accès (16 caractères minimum). Sans elle, toutes les routes serveur refusent. |
| `TL_CONFIG` | JSON généré par l'application : réglages et portefeuilles suivis |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | alertes |
| `CAPITAL_API_KEY`, `CAPITAL_IDENTIFIER`, `CAPITAL_PASSWORD` | accès API Capital.com, stockés uniquement sur Vercel |
| `CAPITAL_ENV` | `demo` par défaut ; `live` pour le compte réel |
| `CRONJOB_API_KEY` | facultatif : clé API cron-job.org, si tu préfères ne pas la saisir dans l'application |

**Plusieurs leaders en même temps :** colle jusqu'à 20 adresses Hyperliquid (une par ligne), ou clique sur
« Ajouter tous les portefeuilles suivis ». Le serveur lit tous les leaders à chaque minute. Ton compte n'ayant qu'une
position par marché, il suit la **majorité** des leaders positionnés sur ce marché :
- « Accord minimum » = nombre de leaders qui doivent être dans le même sens pour ouvrir (1 par défaut) ;
- en cas d'égalité, rien n'est ouvert et une position existante est conservée ;
- si un leader est illisible pendant un passage, aucune position n'est fermée par précaution ;
- la taille suit le leader le plus convaincu (mode « conviction ») ; pense à relever « Positions max. ».

**Taille et protection :**
- **Montant fixe** ou **selon la conviction du leader** : 10 % de son compte engagé = montant de base, jusqu'à ×3
  (réglable) quand il engage beaucoup plus, ×0,25 au minimum.
- **TP / SL identiques aux leaders** (par défaut) : le serveur lit les ordres take-profit et stop-loss posés par le
  leader sur Hyperliquid, les transpose à la même distance du prix sur Capital.com à l'ouverture, puis les réaligne
  (5 positions max. par passage) si le leader les déplace. Si Capital.com refuse les niveaux (distance minimale),
  la position est ouverte sans eux et c'est signalé. Ce réglage est **fixe** pour toutes les copies.

**Clôtures :** une position copiée n'est fermée que si un leader suivi **vient réellement de clôturer** ce marché
(exécution de clôture de moins de 3 minutes) ou s'il **se retourne**. Une position sans leader en face mais sans
clôture récente (lecture Hyperliquid manquée, trade passé à la main, réglage différent) est **conservée**.

**Débit Hyperliquid :** l'API limite le nombre de requêtes par adresse IP (partagée sur Vercel). Le serveur fait au
plus 4 requêtes simultanées, ne lit les ordres TP/SL que pour les positions qui comptent, lit les 2000 dernières
exécutions de chaque leader (un leader très actif n'est plus « en retard »), et une plateforme HIP-3 illisible
n'empêche plus de copier ses autres signaux.

**Toujours actif :** la tâche tourne sur cron-job.org et Vercel ; fermer l'application, effacer la page ou éteindre le
téléphone n'arrête rien. À l'activation, une seconde tâche « gardien » (une fois par heure) réactive la tâche principale
si cron-job.org l'a désactivée après des échecs ; « Mettre en pause » arrête les deux. À l'ouverture, l'application
reprend les réglages enregistrés dans la tâche (jamais l'inverse : rouvrir l'app ne modifie pas la tâche), même si iOS a
effacé le stockage de la page — il suffit que le CRON_SECRET et la clé cron-job.org soient encore renseignés.

**Places et ordres refusés :** les ouvertures sont classées (la plus récente d'abord, puis le nombre de leaders
d'accord, puis la taille). Un ordre refusé (marché fermé, minimum, stop…) ne bloque plus une place : un candidat de
réserve le remplace dans le même passage. Si le compte Capital.com exige un **stop garanti**, l'ordre est renvoyé avec
un stop garanti (stop du leader, sinon le stop-loss %, sinon 10 %). Passé 22 s, les ordres restants attendent le
passage suivant pour ne pas dépasser les 30 s de cron-job.org.

**Rapport du serveur :** « Vérifier les exécutions » affiche ce que le serveur a réellement fait au dernier passage
automatique (mode, leaders lisibles, positions vues, ordres ouverts ou refusés, raisons des positions non copiées) et
signale une tâche désactivée par cron-job.org après des échecs.

**Réactivité :** cron-job.org appelle le serveur une fois par minute ; chaque appel fait 1 à 3 vérifications
(« Vérification » : toutes les 60, 30 ou 20 s), sans jamais dépasser 25 s au total (alertes lues en parallèle, délais sur Hyperliquid, Capital.com et Telegram) pour rester sous les 30 s de cron-job.org ; une erreur passagère est renvoyée en HTTP 200 avec son message pour ne pas faire désactiver la tâche. Hyperliquid limite chaque adresse IP à 1 200 points de requêtes par minute (IP Vercel partagée) : le serveur ne lit que les exécutions de la période utile (≈ 20 points par leader au lieu de 120) et réduit le nombre de passages par minute pour rester sous 800 points avec tous tes leaders et portefeuilles d'alertes. Une copie strictement instantanée n'est pas possible sans serveur
permanent ; le délai typique est de 10 à 30 s. À l'activation, les autres tâches cron-job.org qui appellent aussi
`/api/cron` (anciennes tâches, autres réglages) sont mises en pause : elles pouvaient fermer les positions.

**Journal de performance** : résultats réels du compte (gains et pertes réalisés, frais de nuit) par marché sur 7, 30
ou 90 jours, comparés à la copie théorique du leader sur la même période.

**Garde-fous :**
- **Aucun plafond par trade** et **plus de mode simulation** : les ordres partent sur le compte démo tant que
  `CAPITAL_ENV` ne vaut pas `live`, sur le compte réel ensuite. Le bouton « Lancer le copy-trading » montre toujours
  un aperçu avant d'envoyer quoi que ce soit.
- Le copy-trading n'entre pas sur une position ouverte par le leader depuis plus de N minutes. Il respecte un nombre
  maximal de positions et envoie au plus 10 actions par passage.
- Il refuse un ordre dont la taille serait sous le minimum du marché, au lieu de l'augmenter.
- Chaque ordre est confirmé via `/confirms`.
- Toutes les positions ouvertes sur un epic associé sont gérées par le copy-trading : **utilise un compte dédié**.

Sans base de données, les alertes portent sur la minute pleine précédente. Une minute sautée par le planificateur
n'est pas rattrapée.

### Pilote automatique : choix des traders copiés

Activé par défaut (carte « Pilote automatique » de l'onglet Copy-trading). Source : le classement
officiel Hyperliquid. Deux stratégies :

- **Pro · 30 jours (recommandée, par défaut)** : score = 60 % ROI 30 jours + 25 % ROI 7 jours
  + 15 % ROI depuis le début (plafonné à 300 %). Seuls les traders avec un ROI positif sur 7 jours,
  30 jours et depuis le début, un ROI 30 jours entre +10 % et +150 % (au-delà : levier excessif),
  un compte d'au moins 100 000 $, 1 M$ de volume sur 30 jours et pas de scalping (plus de
  400 trades sur la période) sont retenus. Nouvelle sélection chaque semaine (heure de Paris) :
  le trader en place est gardé si aucun candidat ne fait 20 % de mieux. Remplacement immédiat
  si son ROI 7 jours devient négatif ou s'il ne trade plus pendant 24 h (contrôle chaque heure).
- **Meilleur du jour** : le trader qui a le plus gagné sur 24 h, nouvelle recherche chaque jour,
  après chaque trade perdant et après 2 h d'inactivité.

Le pilote copie 1 trader, ou 3 avec un vote à la majorité (une position n'est ouverte que si
2 des 3 sont dans le même sens). Toutes leurs positions sont copiées, y compris celles déjà
ouvertes ; au changement d'équipe, les positions qu'elle n'a pas sont fermées. L'équipe et
l'historique sont enregistrés dans la tâche cron-job.org : après une mise à jour, clique une fois
sur « Activer le fonctionnement 24h/24 ». Chaque changement est signalé sur Telegram.

### Alertes Telegram du serveur

Dans **Connexions ⚙ → Alertes Telegram**, trois interrupteurs :

- **Leaders copiés** : à l'activation du 24h/24 (« ✅ Copy-trading 24h/24 activé — 3 leaders copiés »), puis à chaque
  sélection, changement ou retrait (« 👥 2 leaders copiés (inactivité) … »).
- **Signal copié** : chaque ouverture sur Capital.com, avec le leader, le lot, le prix, le SL, le TP et le niveau
  de déclenchement du stop suiveur.
- **Clôtures et stop suiveur** : position clôturée, stop remonté par le stop suiveur.

Les échecs d'ordre sont toujours signalés. Le serveur utilise `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` de Vercel ;
sinon, le bot renseigné dans Connexions (enregistré dans la tâche cron-job.org). « Tester depuis le serveur »
vérifie l'envoi. Clique ensuite sur « Activer le fonctionnement 24h/24 » pour envoyer les préférences.

### Taille, TP/SL et stop suiveur

- **Taille proportionnelle au capital** (par défaut) : même part du capital que le leader. S'il
  engage 6 % de son compte, la position copiée vaut 6 % de ton capital Capital.com (solde + P&L
  du compte préféré), sans plafond. Le capital est compté tel quel, sans
  conversion EUR/USD.
- **TP/SL comme le leader** : mêmes distances au prix que ses ordres TP/SL, réalignées s'il les
  déplace.
- **Stop suiveur** (toutes les copies, y compris avec 3 leaders) : dès **60 pips** de gain, le serveur remonte
  le stop pour **verrouiller 50 % du gain maximal atteint** (donc déjà +30 pips au déclenchement), puis le suit à
  chaque vérification (mise à jour seulement si elle gagne au moins 7,5 pips). Il ne recule jamais et le TP du
  leader reste en place. C'est un stop suiveur géré par le serveur, pas celui de Capital.com, qui remplacerait le
  SL du leader. 1 pip = 0,0001 sous 10, 0,01 de 10 à 1 000, 1 au-delà (60 pips = 60 $ sur BTC ou l'or).
- **Plus de breakeven à 30 pips** : le stop suiveur le rend inutile. Dès qu'il se déclenche, le stop est déjà
  au-delà du prix d'entrée ; entre 0 et +60 pips, un breakeven à 30 pips (30 $ sur BTC, quelques secondes de bruit)
  fermait surtout à zéro des trades gagnants avant qu'ils se développent. Le trade garde le SL du leader, qui
  connaît sa propre marge de respiration.
- **Vérification toutes les 20 s** (fixe) : 3 passages par minute, **répartis à 0, 20 et 40 s**. cron-job.org
  appelle le serveur chaque minute et abandonne au bout de 30 s : le serveur répond après le premier passage et
  fait les deux suivants en arrière-plan (`waitUntil` de Vercel, fonction limitée à 60 s). Un signal est donc pris
  en 20 s au plus (contre 40 s avec trois passages serrés en début de minute). La fonction reste active ~50 s par
  minute : surveille l'onglet Usage de Vercel ; `CRON_SPREAD=0` dans les variables Vercel revient aux passages
  serrés. Une vérification toutes les 5 s dépasserait la limite de débit Hyperliquid (1 200 points par minute). Le serveur ne réduit ce rythme que si la limite
  de débit Hyperliquid est menacée (beaucoup de portefeuilles surveillés en plus des 3 leaders).

L'onglet **Podium** (animé : marches qui montent de la 3e à la 1re, médailles qui pivotent, couronne ; toucher une
marche lance une célébration propre à sa place : confettis dorés pour le 1er, étincelles argent, braises bronze) affiche les 3 meilleurs traders (puis les suivants) par gain moyen par jour, sur le jour,
la semaine, le mois, depuis le début, ou en moyenne des trois, ainsi que l'historique des traders copiés.

## 3. Application mobile

Le site s'installe comme une application :
- **iOS** (Safari) : Partager → « Sur l'écran d'accueil » ;
- **Android** (Chrome) : menu ⋮ → « Installer l'application ».

Le manifeste et les icônes sont dans `manifest.webmanifest` et `icons/`. Le service worker `sw.js` charge toujours
la dernière version en ligne et ne se sert du cache qu'hors connexion.

Le bouton en haut à droite bascule entre les thèmes automatique, clair et sombre.

## Tests

```bash
npm test     # node --test : données Hyperliquid/Polymarket, pilote, serveur, copy-trading, Telegram, client Capital.com
```

## Structure

```
index.html            interface (Accueil, Copy-trading, Podium, Surveillance) + panneau Connexions
css/style.css         thème HOLO clair/sombre, responsive
js/data.js            API Hyperliquid : univers des perps, noms exacts des actifs
js/smartmoney.js      classements, portefeuilles, détection des nouveaux ordres, Telegram
js/copysim.js         simulation réaliste de la copie d'un leader, taille selon la conviction
js/app.js             logique de l'interface
api/hl-leaderboard.js fonction Vercel : classement Hyperliquid filtré côté serveur (fichier énorme, sans CORS)
api/polymarket.js     fonction Vercel : relais en lecture seule vers l'API Polymarket (CORS)
api/cron.js           fonction Vercel : passe automatique (GET) et lancement manuel du copy-trading (POST)
api/scheduler.js      fonction Vercel : création et suivi de la tâche cron-job.org (arrière-plan 24h/24)
api/capital.js        fonction Vercel : état du compte, détection et recherche de marchés Capital.com
lib/                  code serveur : client Capital.com, copy-trading, correspondance des marchés
watcher.py            surveillance sans navigateur
```

## Limites à connaître

- L'intégration Capital.com suit leur API REST publique mais n'a pas pu être testée sur un vrai compte depuis
  l'environnement de développement : commence par le compte démo.
- Copier un portefeuille se fait toujours **en retard** et à un moins bon prix. Une baleine peut aussi couvrir
  ailleurs une position visible ici.
- Les points d'accès publics (classement Hyperliquid, `data-api` Polymarket) ne sont pas versionnés et peuvent changer.
  Si un classement ne charge plus, l'analyse d'une adresse précise reste possible.
