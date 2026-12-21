# Steal a Nugget — Console d'administration

Application web pour gérer ton jeu sans ouvrir Roblox Studio :

| Page | Ce que tu peux faire |
|---|---|
| **Tableau de bord** | joueurs en ligne, visites, favoris, % d'avis positifs ; entrées, nouveaux joueurs, Robux, vols et renaissances sur 7 jours ; graphiques des 14 derniers jours (avec vue tableau) |
| **Joueurs** | chercher un pseudo, voir sa base (nuggets, mutations, revenu), changer son argent ou ses renaissances, lui donner ou retirer un nugget, réinitialiser, expulser, bannir (1 h → définitif), débannir |
| **Live ops** | lancer un événement (Pluie de Frites, Friteuse en Folie, Nugget Royal, Minuit Doré) sur tous les serveurs, envoyer une annonce FR/EN, activer un multiplicateur d'argent global (×1,5 à ×5), fermer tous les serveurs |
| **Nugget Club** | abonnés actifs, renouvellements, résiliations, revenu mensuel brut estimé, liste des membres |
| **Journal** | qui a fait quoi et quand |
| **Réglages** | état des branchements et pas-à-pas |

Aucune dépendance : il suffit de **Node.js 22 ou plus**.

## Essayer tout de suite (mode démo)

```bash
cd admin
npm start
```

Ouvre http://localhost:8080 et connecte-toi avec `admin` / `nugget-demo`.
Un bandeau jaune rappelle que les données sont inventées.

## Brancher ton vrai jeu

1. **Clé API** : Creator Hub → Open Cloud → API Keys → *Create API Key*.
   Ajoute ton expérience avec ces permissions :
   - *DataStores* : lecture, création et mise à jour d'entrées ;
   - *Messaging Service* : publication ;
   - *User Restrictions* : lecture et écriture.
   Limite les adresses IP autorisées si tu connais celle de ton serveur.
2. `cp .env.example .env`, puis remplis `ROBLOX_API_KEY`, `UNIVERSE_ID` (et `PLACE_ID`).
3. Mot de passe : `npm run hash-password -- "un-long-mot-de-passe"` → colle la ligne dans `.env`.
4. `SESSION_SECRET` : une longue chaîne aléatoire, par exemple
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
5. Studio → *Game Settings → Security* → active **Enable Studio Access to API Services**, puis publie.
6. `npm start`. Le bandeau démo disparaît.

Les noms `DATASTORE_NAME`, `ADMIN_DATASTORE` et `ADMIN_TOPIC` doivent rester identiques à ceux de `src/shared/Config.luau`.

## Comment ça marche

```
Console web ──Open Cloud──► DataStore « StealANugget_v1 »   (sauvegardes joueurs u_<id>)
            ──Open Cloud──► DataStore « StealANugget_Admin » (stats day-…, club, live)
            ──Open Cloud──► MessagingService « NuggetAdmin »  ──► AdminService.luau (tous les serveurs)
            ──Open Cloud──► User Restrictions                 (bannissements officiels Roblox)
Jeu ── StatsService.luau ──► DataStore admin (toutes les 60 s)
```

- Les statistiques sont comptées **par le jeu** (`StatsService`) à partir de sa mise en ligne : le tableau de bord est vide tant que la nouvelle version n'a pas tourné.
- Modifier un joueur écrit sa sauvegarde puis envoie `reload` : s'il est connecté, son serveur recharge sa base aussitôt. Évite de le modifier pile pendant qu'il quitte le jeu (sa dernière sauvegarde pourrait passer après).
- Le revenu du Nugget Club est une **estimation brute** (abonnés × prix). Les montants réels, après la part Roblox, sont dans Creator Hub → Analytique.

## Sécurité

- Mot de passe haché (scrypt), session signée (HMAC) en cookie `HttpOnly`, `SameSite=Strict`, 12 h.
- 5 essais ratés → blocage 15 min par adresse IP.
- Protection CSRF (en-tête dédié + contrôle de l'origine), Content-Security-Policy stricte, aucune donnée injectée en HTML.
- En ligne : sers-la **uniquement en HTTPS** et mets `COOKIE_SECURE=1` (et `TRUST_PROXY=1` derrière un proxy comme Render).
- La clé API ne quitte jamais le serveur. Ne commite jamais `.env`.

## Jeu web jouable (`/jeu/`)

Le même serveur sert une **version web multijoueur** de Steal a Nugget, installable comme une appli (PWA avec l'icône du jeu) :

- Lien à partager : `https://<ton-service>.onrender.com/jeu/` — aucun compte nécessaire.
- Salle privée : `/jeu/?salle=potes` (8 joueurs max, des bots complètent les parties).
- Même contenu que `Config.luau` : 28 nuggets, raretés, mutations, événements, verrou, vol, batte, renaissances.
- Serveur autoritaire (`lib/game/engine.js`) en WebSocket (`lib/ws.js`, sans dépendance) : l'argent et les nuggets sont calculés côté serveur.
- Sauvegarde dans le navigateur, **signée HMAC** (`SESSION_SECRET`) : impossible de la modifier pour tricher. Changer `SESSION_SECRET` efface les sauvegardes web.
- Connecté à la console admin, le bouton 🛠️ en jeu ouvre les outils de test (argent, événement, nugget, bots, reset). Les événements, annonces et multiplicateurs lancés depuis *Live ops* s'appliquent aussi aux parties web.
- Page **🎮 Jouer** de la console : lancer le jeu, copier/partager le lien, créer une salle privée, voir qui joue.

Icônes : un admin connecté installe l'appli « SaN Admin » (icône avec écusson et bandeau ADMIN), les amis installent « Steal a Nugget » (icône classique). Sur le lien du jeu (`/jeu/`, salles privées comprises), l’admin connecté à la console reçoit l’appli « SaN Admin » avec l’icône Admin (`jeu/admin.webmanifest`) ; les amis reçoivent toujours l’icône classique. `/jeu/?app=ami` force la version classique pour l’admin.

Installer l'appli : Android/Chrome → « Installer l'appli » ; iPhone/Safari → Partager → « Sur l'écran d'accueil ».

### Nuggets en 3D
Les nuggets du jeu web (pour tes amis comme en admin) utilisent les **mêmes modèles 3D que le jeu Roblox** (`assets/3d/NuggetKit.glb`) : même visage, teinte, matière et accessoires que dans `Config.luau`, et chaque mutation (Ketchup, Mayo, Barbecue, Doré, Arc-en-ciel, Glitch, Givré). Ce sont des images pré-rendues (`public/jeu/nuggets3d/*.webp`, 231 images, ~3 Mo, chargées seulement quand elles apparaissent), le jeu reste léger sur téléphone. Si une image manque, le nugget dessiné d'avant s'affiche.
Après une modification du kit 3D ou d'une apparence : `node marketing/render-game-sprites.js` (dans le zip du projet).

## Sur téléphone et en appli

La console s'adapte au téléphone : barre du haut fixe, onglets défilants, tableaux affichés en fiches, champs tactiles, encoche de l'iPhone prise en compte. Elle s'installe comme une appli (« SaN Console », `public/console.webmanifest`) : Android/Chrome → « Installer l'appli » ; iPhone/Safari → Partager → « Sur l'écran d'accueil ».

## Tests

```bash
npm test
```

13 tests en mode démo : connexion, sessions falsifiées, CSRF, modification de sauvegarde, bannissement, multiplicateur, validation des entrées, fichiers statiques, et le jeu web en WebSocket réel (achat, vol, batte, verrou, sauvegarde signée, commandes admin).
