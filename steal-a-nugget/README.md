# 🍗 Steal a Nugget : jeu Roblox complet

Le jeu entier est généré par le code : la carte, les 8 bases, le tapis roulant, les 28 nuggets en 3D, les effets visuels, l'éclairage et l'interface. **Tu n'as aucun asset à importer** pour le lancer.

## Installation

### Option A : Rojo (recommandée)
1. Installe [Rojo](https://rojo.space) et le plugin Rojo dans Roblox Studio.
2. Dans ce dossier, lance `rojo serve`.
3. Dans Studio, ouvre un **Baseplate** vide, clique sur **Rojo → Connect**.

### Option B : copier-coller à la main
Crée ces scripts dans Studio et colle le contenu de chaque fichier :

| Fichier | Où le créer dans Studio | Type |
|---|---|---|
| `src/shared/*.luau` | `ReplicatedStorage > Shared` (Folder) | **ModuleScript** (même nom sans `.luau`) |
| `src/server/Main.server.luau` | `ServerScriptService > Server` (Folder) | **Script** nommé `Main` |
| `src/server/` les autres | `ServerScriptService > Server` | **ModuleScript** |
| `src/client/*.client.luau` | `StarterPlayer > StarterPlayerScripts > Client` (Folder) | **LocalScript** (`UI`, `FX`) |
| `src/client/Lang.luau` | `StarterPlayer > StarterPlayerScripts > Client` | **ModuleScript** nommé `Lang` |

### Réglages Studio obligatoires
1. **Lighting → Technology = Future** : c'est ce qui donne le rendu premium. Ce réglage ne se change pas par script.
2. **Game Settings → Security → Enable Studio Access to API Services** : pour que la sauvegarde marche en test.
3. **Game Settings → Places → Max Players = 8** : il y a 8 bases.
4. Supprime la **Baseplate** par défaut : le jeu crée son propre sol.

## Tester vite
Dans `Config.luau`, mets `Config.Debug.StudioBonusCash = 1e9` pour démarrer avec beaucoup d'argent en Studio. Remets `0` avant de publier.
Pour tester les événements, réduis `Config.EventInterval` (par exemple `Min = 20, Max = 40`).

## Ce qu'il y a dans le jeu
- **Tapis roulant** : un nugget toutes les 2,5 s, à acheter avec E.
- **28 nuggets** sur 7 raretés, chacun avec son visage et ses accessoires en 3D.
- **8 mutations** (Ketchup, Mayo, Barbecue, Doré, Arc-en-ciel, Glitch, Givré), chacune avec ses effets visuels.
- **Vol** : maintenir E sur le nugget d'un autre joueur. Le voleur le porte au-dessus de la tête et marche 30 % moins vite.
- **Batte** : frapper un voleur lui fait lâcher le nugget, qui retourne chez son propriétaire.
- **Verrou de base** : barrière d'énergie pendant 60 s, que le propriétaire peut traverser.
- **Revente** avec F, à 50 % du prix.
- **Rebirths** avec un multiplicateur cumulé et des emplacements en plus.
- **4 événements serveur**, dont Minuit Doré toutes les heures.
- **Sauvegarde DataStore** : automatique toutes les 2 min, au départ du joueur et à la fermeture du serveur.
- **Game Passes et produits Robux** : remplace les `Id = 0` dans `Config.luau` par tes vrais identifiants.

## Jeu bilingue français / anglais
- Chaque joueur voit le jeu **dans la langue de son compte Roblox** : français si son compte est en français, anglais sinon.
- Le bouton **🌐** à gauche de l'écran change la langue. Le choix est sauvegardé.
- Tous les textes sont traduits : interface, notifications, étiquettes des nuggets, panneaux des bases, boutons d'action (Acheter, Voler, Vendre), batte, événements, boutique.
- **Pour modifier un texte**, tout est dans `src/shared/Locale.luau`, une section `fr` et une section `en`. Les noms des nuggets, raretés, mutations, événements et produits sont dans `Config.luau` (`Name` en français, `NameEn` en anglais).
- **Pour ajouter un texte**, crée une clé dans les deux sections, par exemple `["n.monTexte"] = "..."`. Ensuite, côté serveur, envoie-le avec `Net.Notify(player, "info", "n.monTexte")`.

## Musique officielle
Le thème du jeu est dans `marketing/audio/steal-a-nugget-theme.ogg` (boucle de 60 s, 128 BPM, composition originale générée par `marketing/music.py`).
1. Creator Hub > **Audio** > importe le fichier `.ogg` (ou `.mp3`).
2. Copie l'ID de l'audio et colle-le dans `Config.Audio.MusicId` (`src/shared/Config.luau`).
3. Le script `src/client/Music.client.luau` la joue en boucle chez chaque joueur. Le volume se règle avec `Config.Audio.MusicVolume`.

### Bruitages
Les 16 bruitages sont dans `marketing/audio/sfx/` et déjà branchés dans le jeu :
1. Creator Hub > **Audio** > importe les fichiers `.wav` (tu peux en sélectionner plusieurs d'un coup).
2. Colle chaque ID dans `Config.Audio.Sfx` : le nom du fichier = le nom de la ligne (`coin.wav` → `coin = { Id = ... }`).
3. Le volume général se règle avec `Config.Audio.SfxVolume`, et chaque son a son propre `Volume`.

| Son | Quand |
|---|---|
| `pop` | clic sur un bouton |
| `coin` / `cash` | achat d'un nugget (`cash` pour Légendaire et plus) |
| `coins` | revente |
| `whoosh` / `bonk` | coup de batte / batte qui touche un voleur (sons 3D entendus par les joueurs proches) |
| `swoosh` | tu pars avec un nugget volé |
| `glitch` | alerte : quelqu'un vole ton nugget |
| `cash` / `boing` | vol réussi / ton nugget s'est fait voler |
| `slam` / `boing` | base verrouillée / verrou terminé |
| `shimmer` | nugget rare sur le tapis, boost activé |
| `sparkle` | rebirth, achat rare d'un joueur, Game Pass |
| `boom` | début d'un événement |
| `ding` / `tick` / `pophi` | succès / erreur / info |

Tant qu'un ID vaut 0, ce son est muet. Les notifications jouent alors le petit « ping » de Roblox par défaut, donc rien ne casse.

## Abonnement « Nugget Club » (4,99 €/mois)
Un abonnement Roblox officiel, vendu dans la boutique du jeu (carte orange en haut). Avantages : **revenus ×1,5**, **+2 emplacements** dans la base et un badge **⭐ CLUB** dans le HUD.

1. Creator Hub → ton expérience → **Monétisation → Abonnements** → *Créer un abonnement*.
2. Nom « Nugget Club », type *Durable*, prix **4,99 $ / mois** (le prix affiché aux joueurs français est converti par Roblox).
3. Copie l'ID (`EXP-…`) dans `Config.Subscription.Id` (`src/shared/Config.luau`) et republie.

Tant que l’ID est vide, le bouton affiche « Produit pas encore configuré » et aucun avantage n’est donné. Roblox réserve les abonnements aux comptes et expériences éligibles : vérifie les conditions dans Creator Hub. Le paiement passe entièrement par Roblox, c'est ce qui le rend conforme à leurs règles (contrairement à un paiement Stripe hors plateforme pour des avantages en jeu).

## Console d'administration web
Le dossier `admin/` contient une application web pour piloter le jeu : statistiques, recherche et modification de joueurs, bannissements, événements en direct, annonces, multiplicateur global, suivi des abonnés du Nugget Club et journal des actions.

```bash
cd admin && npm start     # http://localhost:8080 — admin / nugget-demo en mode démo
```

La console sert aussi une **version web jouable** du jeu sur `/jeu/` (multijoueur, salles privées, installable avec l'icône) : page « 🎮 Jouer » de la console.

Tout est expliqué dans `admin/README.md` (clé Open Cloud, mot de passe, sécurité, jeu web). Côté jeu, ce sont `StatsService`, `AdminService` et `SubscriptionService` qui font le lien.

## Vrais modèles 3D des nuggets (`assets/3d/NuggetKit.glb`)
Le kit contient **26 maillages** (108 000 triangles au total, aucun au-dessus de la limite Roblox de 20 000 par MeshPart) : un corps de nugget pané et bosselé, une vraie bouche en relief, et 14 accessoires sculptés : couronne à joyaux, chapeau de sorcier, bonnet de nuit, casque de chevalier à plumet, cornes, ailes à plumes, auréole, cape à col doré, lunettes de soleil, casque audio, fromage fondu, bandeau, bandeau ninja et bandana.

**Import dans Studio (une seule fois, ~2 minutes) :**
1. Onglet **Accueil → Importer 3D** (*Import 3D*), choisis `assets/3d/NuggetKit.glb`.
2. Dans la fenêtre d'import, laisse les réglages par défaut (l'échelle et l'orientation sont recalées par le code), puis **Importer**.
3. Glisse le **Model** importé dans **ReplicatedStorage** et renomme-le exactement `NuggetKit`. Les pièces doivent garder leurs noms (`Body__Skin`, `Crown__Gold`, `Wings__Accent`…).
4. Sélectionne toutes ses MeshParts et règle `CollisionFidelity` sur **Box** (les nuggets ne collisionnent pas : ça allège le jeu).
5. Publie. Rojo ne touche pas à `ReplicatedStorage.NuggetKit` : il reste en place à chaque synchronisation.

Avec le kit, `NuggetFactory` construit chaque nugget avec ces maillages : taille selon la rareté, teinte de chaque nugget, couleurs des accessoires (`AccessoryColor`), et les mutations (Doré, Givré, Glitch…) recolorent toujours le corps. Les yeux, joues, sauces et effets restent générés par le code. Les accessoires absents du kit (cache-œil, antenne, casque spatial, crocs, flammes…) restent en version procédurale. **Sans le kit, le jeu marche exactement comme avant.**

Pour modifier les formes : édite `tools/nugget3d/generate.py` (Python 3 + numpy) puis lance `python3 tools/nugget3d/generate.py` : ça régénère le `.glb` et `src/shared/NuggetKitData.luau` (mesures utilisées par le code), à ré-importer ensuite.

## Aller encore plus loin en graphismes : tes propres modèles 3D
Les nuggets procéduraux sont propres, mais **des modèles faits dans Blender** (MeshPart + SurfaceAppearance PBR) donnent le vrai niveau « top jeu ». Le code les prend en charge automatiquement :
1. Crée un dossier `NuggetModels` dans **ReplicatedStorage**.
2. Mets-y un **Model** nommé exactement comme l'`Id` du nugget (`Nature`, `King`, `Dragon`…).
3. Nomme `Skin` les parties du corps pour que les mutations (Doré, Givré…) les recolorent.

Les nuggets qui n'ont pas de modèle personnalisé restent générés par le code.

## Logo et icônes (`marketing/logo/`)

Mascotte : le **Nugget Roi-Voleur** (nugget doré, bandeau de ninja, couronne, sac de butin). Régénérer : `cd marketing && node render-brand.js`.

Sur le lien du jeu `/jeu/`, **toi seul** (connecté à la console admin dans ce navigateur) reçois l’appli **« SaN Admin »** avec l’icône Admin ; tes amis reçoivent toujours l’appli **« Steal a Nugget »** avec l’icône classique. Pour voir leur version : `/jeu/?app=ami`. Les deux peuvent être installées côte à côte.

| Fichier | Usage |
|---|---|
| `icone-roblox-512.png` | **Icône du jeu Roblox** : Creator Hub → ton expérience → Paramètres de base → Icône (512×512) |
| `logo-steal-a-nugget.png`, `logo-horizontal.png` | Logos sur fond transparent (miniatures, réseaux, TikTok, page de groupe) |
| `icone-app-512.png`, `icone-app-192.png`, `icone-app-maskable-512.png`, `apple-touch-icon.png`, `favicon.ico` | Appli web `/jeu/` pour les amis (icône classique, déjà en place) |
| `icone-console-512.png`, `icone-console-192.png`, `icone-console-maskable-512.png`, `apple-touch-icon-console.png` | Console d'administration installée en appli (« SaN Console », fond sombre + bandeau CONSOLE) |
| `icone-admin-512.png`, `icone-admin-192.png`, `icone-admin-maskable-512.png`, `apple-touch-icon-admin.png` | Appli web côté admin : même mascotte + écusson 🔧 et bandeau « ADMIN » |

## Fichiers
```
src/shared/Config.luau          ← tout l'équilibrage (prix, raretés, events, Robux)
src/shared/NuggetFactory.luau   ← modèles 3D des nuggets + étiquettes
src/shared/Util.luau            ← format des nombres (1.2K, 3M…)
src/shared/Locale.luau          ← traductions FR / EN
src/server/Main.server.luau     ← démarrage
src/server/MapBuilder.luau      ← carte, bases, tapis, décor
src/server/LightingSetup.luau   ← éclairage premium
src/server/DataService.luau     ← sauvegarde
src/server/BaseService.luau     ← bases, socles, verrou, revente
src/server/ConveyorService.luau ← tapis et achats
src/server/StealService.luau    ← vol et batte
src/server/EconomyService.luau  ← revenus et rebirths
src/server/EventService.luau    ← événements
src/server/Monetization.luau    ← Robux
src/server/SubscriptionService.luau ← abonnement Nugget Club
src/server/StatsService.luau    ← statistiques pour la console admin
src/server/AdminService.luau    ← commandes envoyées par la console admin
src/client/UI.client.luau       ← interface
src/client/FX.client.luau       ← effets animés + traduction du monde 3D
src/client/Lang.luau            ← langue du joueur (ModuleScript)
src/client/Music.client.luau    ← musique de fond
src/client/Sfx.luau             ← bruitages (ModuleScript)
marketing/music.py              ← compose le thème et les bruitages (python3 + numpy)
marketing/render-video.js       ← rend les vidéos TikTok (node + playwright + ffmpeg)
admin/                          ← console d'administration web (Node.js, sans dépendance)
```
