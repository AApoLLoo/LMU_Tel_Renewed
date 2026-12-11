# Bridge FBT en Rust + Tauri : conception

Date : 11/12/2026. Statut : en attente de validation.

Ce document est le premier des trois chantiers de la refonte : **bridge** (ce document), puis **serveur**, puis **site**. Il décrit aussi le **format des données** commun, que le serveur et le site reprendront.

## 1. Intention

Le bridge tourne sur le PC de chaque pilote. Il lit les données de Le Mans Ultimate (LMU) et les envoie au serveur de l'équipe, qui les relaie au site de stratégie (Le-Mans-Strat) utilisé par l'ingénieur de course.

L'actuel bridge Python (`LMU_BridgeV2-main/`) fonctionne mais :
- il faut Python ou un exe PyInstaller (souvent signalé par les antivirus, bug de certificats CA au dernier build) ;
- son format de données s'est construit par ajouts : clés en double, valeurs factices (`RulesData`, `ExtendedData`, `aero_damage` sont des constantes), unités mélangées. Le site compense avec du code défensif (`pickFromPaths` dans `gameUpdate.ts`) ;
- l'utilisateur tape l'ID de son équipe à la main, le mot de passe est stocké, et les tours enregistrés pour l'analyse sont perdus si la connexion coupe.

Le propriétaire veut tout refaire « en mieux », avec un code plus performant et plus modulaire. Il a choisi Rust + Tauri et la refonte complète, format des données compris.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Un exe Windows autonome, sans Python, d'environ 15 Mo au plus.
- Connexion avec le compte du site, puis choix de l'équipe dans une liste.
- Un écran qui montre ce qui est réellement envoyé et l'état de chaque lien (jeu, serveur, pilote actif, âge du dernier paquet).
- Un format de données propre, versionné, défini une seule fois en Rust, avec les types TypeScript générés pour le serveur et le site.
- Aucun tour d'analyse perdu si internet coupe : file d'attente sur disque, renvoi au retour.
- Mise à jour automatique signée.
- Le code de lecture du jeu, le format des données et l'application sont trois briques séparées, testables seules.

**Non-objectifs (version 1)**
- Mode local sans serveur (le bridge qui sert directement le site sur le réseau local).
- Overlay en jeu.
- Gestion des réglages (setups) à distance. Le site appelle aujourd'hui l'API REST de LMU directement ou un proxy du VPS qui n'existe pas ; le bridge n'y participe pas. Le format prévoit des commandes serveur → bridge pour l'ajouter plus tard.
- Signature Authenticode de l'exe (certificat payant). SmartScreen affichera une alerte à la première installation.
- Démarrage automatique avec Windows, service Windows.
- Compatibilité avec l'ancien format : le serveur de production est hors ligne (réponse 530 le 11/12/2026), personne ne l'utilise.

**Anti-objectifs** (échec même si « ça marche »)
- Le bridge fait baisser les FPS du jeu ou consomme plus de 1 % d'un cœur CPU en course.
- Des données partent vers la mauvaise équipe ou sous le mauvais pilote.
- Le mot de passe du compte est stocké sur le disque.
- Une valeur inventée est envoyée comme si elle venait du jeu. Une donnée absente est envoyée comme absente (`null`), jamais comme 0.

## 3. Contraintes

- **Windows uniquement.** LMU expose une seule mémoire partagée nommée `LMU_Data` (structure `SharedMemoryLayout`, alignement 4 octets, 104 véhicules au plus). Le header officiel est fourni avec le jeu : `SharedMemoryInterface.hpp`, `InternalsPlugin.hpp` et `PluginObjects.hpp` dans `Le Mans Ultimate\Support\SharedMemoryInterface` (présent sur la machine de dev, dans `C:\Program Files (x86)\Steam\steamapps\common\`). `pyLMUSharedMemory/lmu_data.py` en est une traduction Python, utile comme référence.
- **API REST de LMU** sur `localhost:6397`. Routes utilisées aujourd'hui (`adapter/rf2_restapi.py`) : `/rest/sessions`, `/rest/sessions/weather`, `/rest/sessions/setting/SESSSET_race_timescale`, `/rest/sessions/setting/SESSSET_private_qual`, `/rest/garage/getPlayerGarageData`, `/rest/garage/UIScreen/RepairAndRefuel`, `/rest/strategy/pitstop-estimate`, `/rest/strategy/usage`.
- **Serveur** : le serveur actuel (`lmu-server/server.js`, Node + socket.io + PostgreSQL) sera reconstruit dans le chantier 2. Le bridge v1 parle uniquement le nouveau format ; il est testé contre un faux serveur tant que le chantier 2 n'est pas fait.
- **Machine de développement** : Node et WebView2 sont installés. Rust ne l'est pas ; il faut rustup (toolchain MSVC) et les outils C++ de Visual Studio (Build Tools).
- **Le bridge Python reste dans le repo comme référence** jusqu'à ce que le nouveau bridge ait été validé en course réelle, puis il est supprimé.

## 4. Approches envisagées

| | Description | Pour | Contre |
|---|---|---|---|
| A | Une seule application Tauri | Le plus simple au départ | Tout mélangé ; format non réutilisable par le serveur ; lecture du jeu non testable seule |
| **B (choisie)** | Workspace Rust en trois briques : `lmu-reader`, `protocol`, `bridge-app` | Modularité réelle ; `protocol` partagé avec serveur et site ; chaque brique testable | Une demi-journée de mise en place en plus |
| C | Service Windows + interface Tauri séparée | Tourne interface fermée | Deux programmes, droits admin, communication interne : trop lourd ; Tauri sait déjà se réduire dans la zone de notification |

Le propriétaire a choisi **B**.

## 5. Architecture

Nouveau dossier `bridge-rs/` à la racine du repo :

```
bridge-rs/
  Cargo.toml              workspace
  crates/
    lmu-reader/           lecture du jeu, sans interface, sans réseau vers le serveur
    protocol/             format des données + génération des types TS
  app/
    src-tauri/            application Tauri (Rust) : orchestration, réseau, stockage
    ui/                   interface React + TypeScript + Tailwind (Vite)
```

Dépendances : `lmu-reader` et `protocol` ne dépendent de rien d'autre dans le workspace. `bridge-app` dépend des deux. Aucune dépendance de `lmu-reader` vers `protocol` : la conversion des données du jeu vers le format réseau se fait dans `bridge-app`, ce qui permet de faire évoluer le format sans toucher à la lecture.

Socle technique : Rust stable, `tokio`, `serde`, `reqwest` et `tokio-tungstenite` avec rustls et les certificats de Windows (`rustls-native-certs`), ce qui supprime le problème de certificats CA de l'exe Python. `windows` (crate officielle) pour la mémoire partagée. `ts-rs` pour générer les types TypeScript. `keyring` pour le stockage du jeton dans le Gestionnaire d'identification Windows. Tauri 2 avec les plugins updater et tray.

### 5.1 `lmu-reader`

Rôle : donner des instantanés cohérents des données du jeu, et rien d'autre.

- Ouvre `LMU_Data` en lecture seule (`OpenFileMappingW` + `MapViewOfFile`). Si le jeu n'est pas lancé, renvoie une erreur typée `GameNotRunning`, pas une panique.
- Structures Rust générées avec `bindgen` à partir du header officiel du jeu, **à la compilation** (`build.rs`), depuis le dossier du jeu (`LMU_SDK_DIR`, par défaut le dossier Steam). Ni le header ni le code généré ne sont commités : la licence du header interdit sa redistribution et sa modification. Les tests de disposition mémoire générés par bindgen vérifient chaque structure.
- Suit le mode d'emploi du header (`SharedMemoryInterface.hpp`, exemple en tête de fichier) :
  1. attendre une nouvelle image avec les événements `LMU_Data_HoldEvent` puis `LMU_Data_DataEvent` (attente de 200 ms au plus, pour pouvoir s'arrêter proprement) ;
  2. prendre le verrou partagé du jeu (mémoire `LMU_SharedMemoryLockData` + événement `LMU_SharedMemoryLockEvent`, même algorithme que `SharedMemoryLock`) ;
  3. copier toute la zone dans un tampon local (`read_unaligned`), relâcher le verrou aussitôt ;
  4. lire les champs sur la copie uniquement. Jamais de référence directe vers un champ d'une structure packed.
- Pour ne jamais bloquer le jeu : le verrou est pris en mode « essai » (comme `TryLockSpin`) ; s'il n'est pas obtenu, l'image est sautée, pas attendue.
- Si les événements n'existent pas (version de LMU antérieure à cette interface), repli sur une lecture toutes les 50 ms sans attente d'événement, et un avertissement dans les logs.
- Détecte un jeu en pause ou dans les menus : plus de nouvelle image pendant plus d'une seconde.
- Client de l'API REST de LMU, avec un délai court (1 s) et des intervalles par route (comme aujourd'hui : 0,1 s à 1 s selon la route).
- Expose des types Rust « jeu » (unités du jeu, noms proches du header), sans arrondi, plus un trait `GameSource` implémenté par le vrai lecteur et par un faux lecteur de test qui rejoue des instantanés enregistrés.
- Une commande de développement `capture` enregistre des instantanés binaires de `LMU_Data` et des réponses REST dans un fichier, pour les tests.

### 5.2 `protocol`

Rôle : définir une fois pour toutes ce qui circule entre bridge, serveur et site.

Règles du format :
- JSON en texte sur WebSocket, chaque message avec un champ de type `t` (enum serde « tagged »).
- `PROTOCOL_VERSION: u16`, envoyé dans le premier message ; le serveur refuse une version qu'il ne connaît pas avec un message clair.
- Unités fixes, documentées sur chaque champ : secondes, km/h, °C, kPa, litres, énergie virtuelle en fraction 0–1, distances en mètres.
- Roues toujours dans un tableau de 4, ordre AVG, AVD, ARG, ARD (`[FL, FR, RL, RR]`).
- Valeur absente ou non finie (NaN, infini) : `null` (`Option<T>`), jamais 0.
- Pas de doublons : une donnée n'apparaît que dans un seul message.

Messages bridge → serveur (WebSocket) :

| Message | Fréquence | Contenu |
|---|---|---|
| `hello` | à la connexion | version du protocole, version du bridge, équipe choisie, jeton |
| `presence` | 1 Hz, toujours | état du pilote (inactif, au volant, aux stands, spectateur), nom en jeu, index du véhicule, type de session |
| `car` | 20 Hz, seulement si pilote actif | télémétrie de la voiture du pilote : rapport, régime, vitesse, entrées, carburant, énergie virtuelle, pneus (temp, pression, usure, composé), freins, électronique LMU, dommages, accélérations |
| `field` | 2 Hz, seulement si pilote actif | session (type, temps écoulé et restant, phase, drapeaux), circuit, tout le plateau (position, classe, tours, écarts, stands, relais en cours) |
| `env` | toutes les 5 s, seulement si pilote actif | météo actuelle, prévisions, menu des stands, estimation de l'arrêt, données REST (énergie, dommages aéro, pénalités, consommation attendue) |
| `session_started` | à chaque changement de session | identifiant de session (généré par le bridge : `<équipe>_<type>_<horodatage unix>`, comme aujourd'hui), type, circuit, nom du pilote |
| `lap_completed` | à chaque fin de tour | n° de tour, temps, carburant et énergie utilisés, tour invalidé, tour avec passage aux stands |

Messages serveur → bridge : `welcome` (pilote actif de l'équipe), `active_driver_changed`, `rejected` (raison : non membre, pas le pilote actif, version), `error`. Une enveloppe `command` est réservée pour plus tard (réglages à distance), non implémentée en v1.

Les moyennes de consommation ne sont plus calculées par le bridge : il envoie chaque `lap_completed`, le site fait les moyennes à partir de l'historique des tours.

Données lourdes de tour (enregistrement pour l'analyse) : envoyées en HTTP, pas sur la WebSocket, voir 5.3.

Génération TypeScript : `cargo test -p protocol` écrit les types dans `crates/protocol/bindings/`. Un test vérifie que les fichiers committés sont à jour.

### 5.3 `bridge-app`

**Cycle de vie**

```
Démarrage → jeton valide ? ── non → écran Connexion
                │ oui
                ▼
     équipe choisie ? ── non → écran Choix d'équipe
                │ oui
                ▼
          écran Course : boucle de lecture + liaison serveur
```

**Boucle de lecture** (tâche dédiée, cadence 20 Hz) : lit un instantané via `GameSource`, détermine l'état du pilote, convertit vers `protocol`, et pousse les messages vers la liaison serveur selon leur cadence (20 Hz / 2 Hz / 5 s / 1 Hz). Si le jeu n'est pas lancé : nouvel essai toutes les 2 s. Les cadences sont des constantes en un seul endroit.

**Liaison serveur** (tâche dédiée) :
- Connexion WebSocket avec reconnexion automatique : attente de 1 s, doublée à chaque échec, plafond 30 s.
- Les messages temps réel (`car`, `field`, `env`, `presence`) ne sont jamais mis en file : pendant une coupure ils sont perdus, et c'est voulu (une donnée vieille n'a pas de valeur en direct).
- Si le serveur répond `rejected` avec « pas le pilote actif », le bridge n'envoie plus que `presence` jusqu'à `active_driver_changed`. Ça évite d'envoyer 20 paquets par seconde pour rien.

**Enregistrement des tours pour l'analyse** (option activable, comme aujourd'hui) :
- Échantillonnage comme `TelemetryRecorder` (`lap_tracking.py`) : un point tous les 2 m, tous les 0,5 m quand le volant est tourné, rien sous 5 km/h ni aux stands, mêmes canaux.
- À la fin du tour, le fichier du tour est écrit dans `%APPDATA%\FBT Bridge\laps\` avant tout envoi, puis envoyé en `POST` HTTP avec le jeton. Le serveur traite `(session, n° de tour)` comme clé unique : un renvoi ne crée pas de doublon.
- Fichier supprimé quand le serveur confirme. Sinon, nouvel essai avec la même attente croissante. Plafond de la file : 500 Mo ou 7 jours ; au-delà, les plus anciens tours sont supprimés et un message l'indique dans les logs.

**Compte et stockage**
- Connexion avec `POST /api/auth/login` (pseudo + mot de passe). Seul le **jeton** est conservé, dans le Gestionnaire d'identification Windows (`keyring`). Le mot de passe n'est jamais écrit sur le disque.
- Jeton expiré ou refusé : retour à l'écran Connexion.
- Réglages (équipe choisie, enregistrement des tours on/off, mode debug, URL du serveur) dans `%APPDATA%\FBT Bridge\config.json`.

**Mise à jour** : plugin updater de Tauri, mises à jour signées avec une clé dédiée, publiées sur les Releases GitHub du repo. Vérification au démarrage, installation sur confirmation de l'utilisateur, jamais pendant que le pilote roule.

**Zone de notification** : fermer la fenêtre réduit l'app près de l'horloge ; « Quitter » est dans le menu de l'icône.

### 5.4 Interface

Style repris du site : thème sombre, typo italique « racing », bandeau tricolore. Textes en français (le site passera à une seule langue dans le chantier 3 ; à aligner à ce moment-là).

Écrans :
1. **Connexion** : pseudo, mot de passe, bouton « Se connecter », lien vers le site pour créer un compte.
2. **Choix d'équipe** : liste des équipes du compte (`GET /api/my-lineups`), avec catégorie et rôle. Lien vers le site pour en rejoindre une.
3. **Course** (écran principal) :

```
┌──────────────────────────────────────────────┐
│ ⚡ FBT BRIDGE        Équipe : FBT-24H   ⚙  ⎋ │
├──────────────────────────────────────────────┤
│ ● Jeu      En course · Le Mans · Course      │
│ ● Serveur  Connecté · dernier paquet 0,2 s   │
│ ● Pilote   Toi (actif)                       │
├──────────────────────────────────────────────┤
│  P3 (HY)    Tour 47     Relais : 12 tours    │
│  Carburant 41,2 L   Énergie 63 %             │
│  Dernier tour 3:31.442   Conso 2,9 L         │
├──────────────────────────────────────────────┤
│ Analyse : ON · 2 tours en attente d'envoi    │
├──────────────────────────────────────────────┤
│ [ Course ]  [ Logs ]                         │
└──────────────────────────────────────────────┘
```

   Chaque voyant a trois couleurs (vert OK, orange en attente, rouge erreur) **et** un texte, pour ne pas dépendre de la couleur seule.
4. **Logs** : journal filtrable, avec un bouton pour copier. En mode debug, le dernier message de chaque type peut être affiché en JSON.
5. **Réglages** (⚙) : enregistrement des tours, mode debug, changer d'équipe, URL du serveur (section « avancé »), version et mise à jour.

L'interface ne lit jamais le jeu elle-même : elle reçoit de `bridge-app` un état résumé, au plus 4 fois par seconde (événements Tauri), pour ne pas coûter de CPU.

## 6. Contrat avec le serveur (à implémenter dans le chantier 2)

- `POST /api/auth/login` → `{ token, user }` (existe aujourd'hui).
- `GET /api/my-lineups` avec `Authorization: Bearer` → liste des équipes du compte (existe aujourd'hui).
- WebSocket `/ws/bridge` : messages de la section 5.2, authentification par le jeton envoyé dans `hello` (pas dans l'URL, pour qu'il n'apparaisse pas dans les logs).
- `POST /api/laps` avec `Authorization: Bearer` : un tour d'analyse, idempotent sur `(session, n° de tour)`.
- Le serveur reste la référence pour l'appartenance à l'équipe et le pilote actif (règle actuelle de `server.js` : le plus récent des pilotes au volant).

## 7. Tests

- `lmu-reader` : tailles des structures comparées au header ; décodage d'instantanés enregistrés avec `capture` ; client REST testé contre des réponses enregistrées.
- `protocol` : aller-retour JSON de chaque message ; types TS à jour.
- `bridge-app` : la logique (état du pilote, cadences, détection de fin de tour, file des tours, réaction à `rejected`) est testée avec le faux `GameSource` et un faux serveur WebSocket/HTTP lancé dans le test.
- Validation finale, manuelle : une vraie session LMU (essais puis course), en comparant l'écran du bridge avec ce qu'affiche le jeu, et en vérifiant la consommation CPU dans le Gestionnaire des tâches.

## 8. Laissé au développeur

- La liste exacte des champs de `car`, `field` et `env`, à partir du header et de ce que le site affiche aujourd'hui (`Le-Mans-Strat-main/src/types/index.ts`, `engine/gameUpdate.ts`), en appliquant les règles de 5.2.
- Les versions des crates et le détail de la mise en page de l'interface, dans le style décrit en 5.4.
- Le moyen fiable d'obtenir le temps du tour qui vient de finir (le bridge Python réessaie pendant 0,5 s car le scoring est mis à jour après la télémétrie), sans bloquer la boucle de lecture.

## 9. Décisions prises par Claude (à vérifier)

- Dossier `bridge-rs/` à la racine, ancien bridge conservé jusqu'à validation en course.
- JSON plutôt qu'un format binaire : 8,5 ko à 2 Hz pour 12 voitures (mesuré dans `TECH_REVIEW.md`), largement supportable, et lisible pour déboguer.
- Les tours d'analyse passent en HTTP avec file sur disque, le temps réel en WebSocket sans file.
- Les moyennes de consommation passent du bridge au site.
- Plus d'envoi de `car`/`field`/`env` quand le serveur dit que tu n'es pas le pilote actif.
- Jeton seul dans le Gestionnaire d'identification Windows, plus de mot de passe sauvegardé.
- Réglages à distance, mode local, overlay, signature Authenticode : hors version 1.
- Lecture de la mémoire partagée avec le verrou du jeu en mode « essai » : on saute une image plutôt que de risquer de ralentir le jeu.
- Interface du bridge en français. La revue UX du site recommande l'anglais pour le site ; si tu veux le même choix pour le bridge, c'est un changement de textes seulement.
