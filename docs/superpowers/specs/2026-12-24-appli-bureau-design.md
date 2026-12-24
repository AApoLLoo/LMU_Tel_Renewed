# L'appli de bureau : le bridge et le site dans une seule fenêtre

Rédigé le 2026-12-24, à valider avant l'exécution. Premier de trois chantiers : l'appli, puis la stratégie, puis la télémétrie détaillée. Les points marqués **(choix de Claude)** sont à valider ou à corriger.

## Intention

Pilotes et ingénieurs ouvrent aujourd'hui le bridge d'un côté et le site dans un navigateur de l'autre. Ils veulent une seule appli sur le bureau. Le site reste servi par un serveur : l'appli l'affiche, elle n'en contient pas de copie. Les chantiers suivants, faits dans le site, y apparaîtront donc sans réinstaller l'appli.

## Buts

1. Une fenêtre avec le site et le bridge.
2. Une seule connexion, faite dans le bridge.
3. La télémétrie continue de partir si le site ne charge pas ou plante.
4. La même appli pour un pilote et pour un ingénieur sans le jeu : le bridge affiche alors « Jeu non lancé » et reste en attente.
5. Tout fonctionne en local.

## Non-buts

- Mise en ligne du serveur et du site, nouveau domaine, publication d'une version.
- Changements dans la stratégie ou la télémétrie : chantiers 2 et 3.
- Démarrer le serveur ou la base depuis l'appli.
- Affichage du site sans serveur.

## Anti-buts

- Le site peut commander le bridge ou lire les réglages du PC.
- Une panne du site coupe l'envoi des données.
- Les bridges déjà installés ne peuvent plus se mettre à jour vers cette version.

## Approches

- **A. Une fenêtre, deux contenus. Retenue par l'utilisateur.** Le bridge et le site sont deux pages séparées dans la même fenêtre. Cela demande l'option `unstable` de Tauri, dont l'interface peut changer d'une version à l'autre.
- **B. Deux fenêtres dans la même appli.** Plus simple et sans option expérimentale, mais moins « tout en un ». C'est le repli si l'essai de A échoue.
- **C. Le site copié dans l'appli.** Écartée : chaque changement du site demanderait une mise à jour de l'appli.

## Conception

### La fenêtre

1280 × 800 à l'ouverture, 900 × 600 au minimum, redimensionnable. Le bridge a deux tailles **(choix de Claude)** :

```
Replié : un bandeau de 48 px               Ouvert : une colonne de 420 px
┌───────────────────────────────────┐      ┌──────────┬────────────────────────┐
│ ● Jeu ● Serveur Tour 42 ⟳ [Bridge]│      │ Bridge   │                        │
├───────────────────────────────────┤      │ Course   │                        │
│                                   │      │ Journal  │         site           │
│               site                │      │ Réglages │                        │
│                                   │      │          │                        │
└───────────────────────────────────┘      └──────────┴────────────────────────┘
```

- La colonne reprend les écrans actuels du bridge, faits pour 420 px. Leur disposition ne change pas.
- Le bandeau montre l'état du jeu, l'état du serveur, le tour, la mise à jour disponible, « Recharger le site » et « Bridge ».
- Sans compte connecté ou sans équipe choisie, la colonne s'ouvre et ne se replie pas. Le site affiche son accueil à côté, où l'on crée son compte.
- Une fois l'équipe choisie, le bridge se replie et le site s'ouvre sur `/equipe/<id>`.
- Fermer la fenêtre la cache toujours près de l'horloge, et le bridge continue.

### La connexion unique

- Le bridge garde le jeton dans le Gestionnaire d'identification Windows, comme aujourd'hui. Le site utilise les mêmes comptes et le même type de jeton.
- À la création de la page du site, l'appli dépose ce jeton là où le site le cherche déjà (`localStorage`, clé `fbt.token`), avant que le site démarre. Le code du site ne change pas.
- Connexion, déconnexion, session expirée ou changement d'équipe : la page du site est recréée, avec le bon jeton ou sans jeton.
- Le jeton n'est déposé que si la page vient de l'adresse du site.
- Limite acceptée : se déconnecter depuis le site ne déconnecte pas le bridge, et le site se reconnecte au prochain rechargement. La vraie déconnexion est celle du bridge.

### Sécurité

- Les droits Tauri vont à la page du bridge seulement. Tauri refuse par défaut les commandes venant d'une page distante ; l'essai le vérifie.
- La page du site ne peut naviguer que sur l'adresse du site.

### Les adresses

- Nouveau réglage `site_url`, à côté de `server_url`, dans « Avancé ». Même contrôle : `http` ou `https`.
- Pour l'instant, les valeurs par défaut sont locales **(choix de Claude)** : serveur `http://127.0.0.1:8080`, site `http://127.0.0.1:4173`. Le domaine `racetelemetrybyfbt.com` n'existe pas dans le DNS au 2026-12-24. Il faudra de vraies adresses avant de distribuer l'appli.
- Un `config.json` existant garde son `server_url` : sur ce PC, l'ancienne adresse sera à remplacer dans les réglages.
- Les écrans Connexion et Choix d'équipe citent ce domaine ; ils parleront du « site, à côté ».
- Le serveur local doit être lancé avec `SITE_ORIGIN=http://127.0.0.1:4173`, sinon il refuse le site.

### Ce que ça touche

- `bridge-rs/app/src-tauri` : `lib.rs` (fenêtre, icône près de l'horloge), `commands.rs`, `config.rs`, `tauri.conf.json`, `capabilities/default.json`, `Cargo.toml`.
- `lib.rs` retrouve la fenêtre avec `get_webview_window("main")`, qui ne marche plus avec deux pages : passer à `get_window`.
- `bridge-rs/app/ui` : bandeau, bouton pour replier, réglage du site, textes, types générés et tests.
- `bridge-rs/README.md` : lancer l'ensemble en local.
- Le nom « FBT Bridge » et l'identifiant `com.fbt.bridge` restent, pour ne pas casser les mises à jour.

## Vérification

1. **L'essai d'abord**, jetable et hors du dépôt : redimensionner, cacher et rouvrir, jeton lu par le site, commande du bridge refusée au site. S'il échoue, on revient vers l'utilisateur avec B.
2. Tests automatiques : calcul des deux tailles, contrôle de `site_url`, écrans du bridge.
3. À la main, en local : une seule connexion ; site arrêté puis relancé pendant que le bridge envoie ; déconnexion ; changement d'équipe.

## Contrainte

Compiler demande le linker et les bibliothèques C++ de Microsoft et le SDK Windows. Ils sont absents du PC au 2026-12-24.

## Laissé à l'exécutant

Le dessin exact du bandeau, dans le style actuel du bridge, et le découpage du code.
