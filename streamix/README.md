<p align="center"><img src="assets/logo.svg" alt="STREAMIX" width="420"></p>

# STREAMIX

Application web de streaming de **films, séries, dessins animés et documentaires**, avec :

- une **connexion gratuite** par Google ou par e-mail (mot de passe, ou lien de connexion reçu par e-mail) ;
- **5 packs Premium** payés en une fois, sans abonnement : 1 mois **2,99 €**, 3 mois **9,99 €**, 6 mois **14,99 €**, 12 mois **24,99 €**, à vie **49,99 €** ;
- un lecteur HLS adaptatif, jusqu'à la meilleure qualité fournie par la source ;
- une application installable (PWA) avec un logo et une icône dédiés.

> **Contenus diffusés.** STREAMIX ne lit que des vidéos dont la diffusion est autorisée : des œuvres du **domaine public** (collections d'Internet Archive), des **films sous licence libre** (Blender Foundation, CC BY) et **vos propres vidéos**, ou celles dont vous détenez les droits. L'application ne contient aucune source de copie non autorisée et n'a pas été conçue pour en lire.

## Fonctionnalités

| | Gratuit (compte Google ou e-mail) | Premium (packs) |
|---|---|---|
| Catalogue complet en streaming | ✓ | ✓ |
| Qualité d'image | jusqu'à 720p (ou la version HD la plus proche si la source n'a pas de 720p) | maximale (1080p et plus quand la source le permet) |
| Annonce avant la lecture | annonce STREAMIX de 5 s | aucune |
| Ma liste | 30 titres | illimitée |
| Profils | 1 | jusqu'à 5, dont des profils enfants |
| Téléchargements hors ligne | — | ✓ |
| Thèmes de couleur et avatars exclusifs | — | ✓ |
| Badge Premium, support prioritaire | — | ✓ |

Ces fonctions sont incluses dans les deux formules :

- **Accueil** : bannière à la une, Reprendre la lecture, Ma liste, Top 10 de la semaine, recommandations selon l'historique, rangées par genre.
- **Rubriques** Films, Séries, Animation et Documentaires : filtres par genre, par époque, et 7 ordres de tri. Les titres se chargent au fil du défilement.
- **Recherche instantanée** par titre, genre ou année, avec les recherches récentes. La touche `/` ouvre la recherche.
- **Fiche d'un titre** : synopsis, épisodes avec la progression de chacun, crédits, licence et page source, titres similaires, « J'aime » ou « Je n'aime pas », partage.
- **Lecteur** :
  - HLS adaptatif (hls.js) et MP4 multi-qualité ;
  - choix de la qualité, des sous-titres (taille et fond réglables), de la piste audio et de la vitesse ;
  - image dans l'image, plein écran et raccourcis clavier ;
  - reprise automatique, épisode suivant avec compte à rebours, double appui sur mobile pour avancer ou reculer de 10 s ;
  - infos techniques (touche `I`) et commandes système (Media Session).
- **Comptes** : historique, Ma liste, progression et réglages synchronisés entre appareils (Supabase).

Discord, la watch party et les collections ne sont pas inclus, comme demandé.

## Essayer en local (mode démo)

```bash
cd streamix
python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```

Sans configuration serveur, l'application passe en **mode démo**. Les comptes e-mail sont enregistrés dans le navigateur et les achats de packs sont simulés : aucun paiement réel n'est effectué. La connexion Google demande Supabase (voir plus bas).

Tests : `npm test` (node ≥ 18, aucune dépendance à installer).

## Mise en production

### 1. Supabase (comptes et données)

1. Créez un projet sur supabase.com.
2. Dans **SQL Editor**, exécutez `supabase/schema.sql`. Le script crée les tables `entitlements`, `payments` et `user_state`, avec les règles d'accès RLS.
3. Dans **Authentication > URL Configuration**, renseignez l'adresse du site dans *Site URL* et dans *Redirect URLs* (par exemple `https://streamix.example/`).
4. Dans **Authentication > Providers** :
   - **Email** : activez-le, avec la confirmation d'adresse recommandée ;
   - **Google** : créez un identifiant OAuth « Application Web » dans Google Cloud Console (API et services > Identifiants), ajoutez l'URI de redirection `https://<votre-projet>.supabase.co/auth/v1/callback`, puis collez l'ID client et le secret dans Supabase.

### 2. Stripe (paiements des packs)

1. Récupérez votre **clé secrète** dans Développeurs > Clés API.
2. Dans Développeurs > Webhooks, ajoutez l'URL `https://<votre-domaine>/api/stripe-webhook` avec les événements `checkout.session.completed` et `checkout.session.async_payment_succeeded`. Notez le **secret de signature** (`whsec_…`).
3. Les montants sont définis dans `js/plans.js` : vous n'avez aucun produit à créer dans Stripe.

L'accès Premium n'est accordé qu'à la réception du webhook signé. Un même paiement n'est jamais compté deux fois. Si un pack est acheté pendant une période active, sa durée s'ajoute à la date de fin.

### 3. Vercel (hébergement)

1. Importez le dépôt dans Vercel, avec **Root Directory = `streamix`** et le preset « Other ». Aucune commande de build n'est nécessaire.
2. Dans Settings > Environment Variables, ajoutez les variables de `.env.example` :
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY` et `SUPABASE_SERVICE_ROLE_KEY` ;
   - `STRIPE_SECRET_KEY` et `STRIPE_WEBHOOK_SECRET` ;
   - éventuellement `SITE_URL`.
3. Déployez. `GET /api/config` indique au navigateur que Supabase et les paiements sont actifs.

Test de bout en bout : utilisez les clés de test Stripe et la carte `4242 4242 4242 4242`.

### 4. Avant d'ouvrir au public

- Complétez les champs entre crochets de la page **Informations légales** (`js/views/legal.js`) : éditeur, contact, médiateur de la consommation.
- **Hébergez vous-même les vidéos du domaine public** que vous mettez en avant : téléchargez-les et servez-les depuis Bunny Stream, Cloudflare Stream, Mux ou un stockage S3 avec CDN. Internet Archive est une bibliothèque à but non lucratif ; le streaming direct depuis ses serveurs convient pour démarrer, pas pour un service commercial à fort trafic. Vérifiez aussi le statut de chaque œuvre dans les pays où vous la diffusez.
- **Limites de l'offre gratuite.** Pour les vidéos publiques (domaine public, licences libres), le plafond de qualité, l'annonce et les téléchargements sont appliqués par l'application, dans le navigateur. Pour des contenus dont vous vendez l'accès, servez-les par des **URL signées** (jetons Bunny ou Mux), délivrées par une fonction serveur qui vérifie la table `entitlements`.

## Ajouter vos vidéos

Le fichier `data/catalog.json` contient le catalogue maison. Chaque entrée accepte les champs suivants :

```json
{
  "id": "mon-film",
  "kind": "film",
  "title": "Mon film",
  "year": 2025,
  "duration": 5400,
  "genres": ["Drame"],
  "synopsis": "…",
  "tagline": "Exclusivité STREAMIX",
  "credits": { "Réalisation": "…" },
  "license": { "name": "Tous droits réservés", "url": "", "attribution": "© Votre société" },
  "poster": "https://…/affiche.jpg",
  "backdrop": "https://…/banniere.jpg",
  "palette": ["#14283c", "#e0782c"],
  "featured": true,
  "kids": false,
  "sources": [
    { "type": "hls", "src": "https://…/master.m3u8" },
    { "type": "mp4", "src": "https://…/film-1080.mp4", "height": 1080 },
    { "type": "mp4", "src": "https://…/film-720.mp4", "height": 720 }
  ]
}
```

- `kind` prend la valeur `film`, `serie`, `animation` ou `documentaire`.
- Pour une série, remplacez `sources` par `"episodes": [{ "title": "…", "duration": 1500, "sources": [...] }]`.
- Avec `"ia": "<identifiant>"` et sans `sources`, les fichiers sont lus depuis un élément d'Internet Archive.
- Les sources HLS ou MP4 doivent autoriser les requêtes d'une autre origine (en-tête CORS `Access-Control-Allow-Origin`) pour le HLS et les téléchargements.
- Les titres marqués `featured` apparaissent dans la bannière d'accueil.

## Rubrique Nouveautés (Netflix et Prime Video)

La page **Nouveautés** présente les films, séries, animations et documentaires du moment sur Netflix et Prime Video en France. On y filtre par plateforme et par catégorie, et on trie par popularité ou par date. Une rangée lui est aussi consacrée sur l'accueil. Chaque fiche affiche :

- le résumé, le casting, la note, l'âge conseillé et la durée ;
- la bande-annonce officielle (YouTube) ;
- un bouton **« Regarder sur Netflix »** ou **« Regarder sur Prime Video »**, qui renvoie vers la plateforme qui diffuse le titre.

STREAMIX ne lit **aucune vidéo** de ces plateformes : leurs films restent à regarder chez elles.

**Mise en route**

1. Créez un compte gratuit sur themoviedb.org.
2. Dans *Paramètres > API*, demandez une clé API, puis copiez la clé ou le jeton de lecture (*API Read Access Token*, qui commence par `eyJ`).
3. Dans Vercel, ajoutez la variable `TMDB_API_KEY` (type *Sensitive*), puis redéployez.

Tant que la clé manque, la page affiche « Bientôt disponible » et la rangée de l'accueil reste masquée.

Les données passent par la fonction serveur `api/tmdb.js`. La clé n'est donc jamais visible dans le navigateur, et les réponses sont gardées une heure dans le cache de Vercel.

**Conditions d'utilisation des données**

- **TMDB :** l'API est gratuite pour un usage non commercial. Un service payant doit signer une licence commerciale avec TMDB. Leurs règles demandent aussi d'afficher le logo TMDB : téléchargez-le depuis leur page de marque et ajoutez-le près des mentions.
- **JustWatch :** les disponibilités par plateforme viennent de JustWatch, via TMDB, et doivent lui être attribuées. Pour un usage commercial, voyez leur offre partenaire.
- **Mentions :** elles figurent sur la page Nouveautés, sur chaque fiche, en pied de page et dans *Sources et licences*. Netflix et Prime Video sont des marques de leurs propriétaires ; le site précise que STREAMIX ne leur est pas affilié.

## Logo et icônes

| Fichier | Usage |
|---|---|
| `assets/logo.svg` | logo horizontal, fond sombre |
| `assets/logo-light.svg` | logo horizontal, fond clair |
| `assets/emblem.svg` | emblème seul (fond transparent) |
| `icons/icon.svg`, `icon-192.png`, `icon-512.png` | icône d'application |
| `icons/icon-maskable.svg`, `icon-maskable-512.png` | icône Android adaptative |
| `icons/apple-touch-icon.png`, `favicon.svg`, `favicon-32.png` | iOS et onglet du navigateur |
| `assets/og-image.png` | image de partage (1200 × 630) |

L'emblème est un bouton lecture taillé en cristal (trois facettes) et traversé par une orbite. Le dégradé va du cyan `#00F0FF` au violet `#6C5CFF` puis au magenta `#FF3DCB`. Le mot-symbole est vectorisé, ce qui évite d'installer une police. Pour régénérer les PNG après une modification des SVG : `npm run icons` (Playwright requis).

## Structure

```
streamix/
├── index.html, manifest.webmanifest, sw.js, vercel.json
├── css/app.css
├── js/
│   ├── app.js          démarrage, routeur, en-tête, profils
│   ├── auth.js         Supabase Auth (Google, e-mail), droits Premium, mode démo
│   ├── catalog.js      catalogue maison + Internet Archive (domaine public)
│   ├── player.js       lecteur vidéo
│   ├── plans.js        packs, prix, durées, limites gratuit / Premium (partagé avec l'API)
│   ├── store.js        Ma liste, progression, historique, profils, réglages
│   ├── downloads.js    téléchargements hors ligne (IndexedDB)
│   ├── tmdb-core.js    Nouveautés : requêtes TMDB et mise en forme (partagé avec l'API)
│   ├── tmdb.js         Nouveautés : client du relais /api/tmdb
│   └── views/          pages : accueil, rubriques, fiche, nouveautés, bibliothèque, compte, premium, légal
├── api/                fonctions Vercel : config, checkout (Stripe), stripe-webhook, tmdb (Nouveautés)
├── data/catalog.json   catalogue maison
├── supabase/schema.sql
├── vendor/             hls.js 1.7.5 (Apache-2.0), supabase-js 2.121.0 (MIT)
└── tests/              tests node:test
```
