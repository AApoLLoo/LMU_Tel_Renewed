# Serveur d'équipe en Rust : spec

Chantier 2 sur 3 (1 : bridge, fait, branche `bridge-rs` ; 2 : serveur ; 3 : site).
Spec du bridge, dont ce document prolonge le contrat : `2026-12-11-bridge-rust-tauri-design.md` (sections 5.2 et 6).

## 1. Intention

Le serveur fait le lien entre les bridges des pilotes et le site des ingénieurs. Le serveur actuel
(`lmu-server/server.js`, Node + socket.io) relaie les données brutes, et chaque navigateur recalcule
la course de son côté. On le réécrit en mieux, en partant de l'idée : **le serveur devient la référence
de l'état de la course**. Il calcule une seule fois les tours, les relais, les moyennes et le pilote
actif, les garde en base, et envoie le même état à tous les écrans. En endurance, les ingénieurs sur
plusieurs écrans doivent voir les mêmes chiffres, et un rafraîchissement de page ne doit rien perdre.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Recevoir le bridge Rust (protocole `protocol`, version 1) sur `/ws/bridge` et les tours d'analyse sur `POST /api/laps`.
- Tenir l'état de course de chaque équipe (section 5.3) et le diffuser au site sur `/ws/site`.
- Servir le site : comptes, équipes et rôles, stratégie partagée, chat, analyse (section 5.5).
- Survivre à un redémarrage : tout ce qui n'est pas « direct » (tours, relais, stratégie, chat) est en base.
- Corriger les failles du serveur actuel (section 5.6).

**Non-objectifs (version 1)**
- Reprise des données de la base actuelle : on part d'une base neuve.
- Compatibilité avec le site actuel ou avec l'ancien bridge Python : le site sera refait au chantier 3 sur l'API de ce document.
- Réinitialisation de mot de passe par e-mail (un admin la fait en ligne de commande), suppression de compte par l'utilisateur, plusieurs voitures par équipe.

**Anti-objectifs**
- Un serveur qui accepte des données d'un non-membre, ou qui laisse un compte prendre une équipe qui ne lui appartient pas.
- Des secrets (mot de passe de la base, clé des jetons) dans le code ou dans le dépôt.
- Un serveur qui renvoie au site plus de données qu'un écran ne peut afficher (la voiture du bridge arrive à 20 Hz, le site n'en a pas besoin).
- Un état de course que deux écrans voient différemment.

## 3. Contraintes

- Rust stable, dans le workspace `bridge-rs/`, réutilisant le crate `protocol`.
- PostgreSQL : base gérée **OVH Cloud DB**, séparée du VPS, connexion TLS. Base neuve.
- Le serveur tourne sur le VPS, derrière Cloudflare (qui termine le TLS ; l'erreur 530 vue en production le laisse penser). Domaine : `api.racetelemetrybyfbt.com`. Le WebSocket passe par Cloudflare.
- Le bridge déjà écrit est le client de référence : ses comportements (section 6) sont un contrat.
- Les tests tournent sur le poste de dev Windows, **sans Docker**.
- Textes renvoyés à l'utilisateur en français.

## 4. Approches envisagées

- **A. Rust (axum + tokio + sqlx), dans le workspace du bridge — choisie.** Le crate `protocol` est
  partagé : un message qui change d'un côté sans l'autre casse la compilation au lieu de casser en
  course. Un seul exécutable sur le VPS, peu de mémoire. La logique d'état se teste avec un faux bridge
  et un faux site. Coût : plus de code qu'en Node, Rust nécessaire pour retoucher le serveur.
- **B. Node + TypeScript (Fastify, WebSocket natif).** Plus rapide à écrire et proche du site, mais le
  protocole serait défini deux fois (types générés + validation zod à la main) et pourrait diverger.
- **Écartées** : corriger `server.js` (le modèle « le serveur tient l'état » change son cœur) ; un
  troisième langage (Go, Elixir) sans gain par rapport à A.

Choix de l'utilisateur : A. Il a aussi choisi : le serveur tient l'état de la course (et non le site),
base neuve, et le périmètre de la section 5.5.

## 5. Architecture

```
bridge (Tauri) ──/ws/bridge──┐                       ┌──/ws/site── navigateurs
bridge ──POST /api/laps──┐   │                       │
                         ▼   ▼                       │
                   ┌───────────────────────────────────┐
                   │  nmfs-server (axum)                │
                   │   TeamHub : une tâche par équipe   │──► PostgreSQL (OVH)
                   │   active, qui possède son état     │
                   └───────────────────────────────────┘
```

Un nouveau crate `bridge-rs/server` (binaire `nmfs-server`). Le dossier `bridge-rs` garde son nom
(décision de Claude, section 9). Le crate `protocol` gagne un module `site` (messages serveur ↔ site)
et exporte ses types TypeScript pour le site.

### 5.1 Modules

- `config` : lecture des variables d'environnement (section 5.7). Une variable obligatoire absente arrête le démarrage avec un message clair.
- `db` : pool sqlx, migrations SQL embarquées et appliquées au démarrage.
- `auth` : mots de passe en argon2id, jetons JWT signés (HS256, clé d'au moins 32 octets, validité 30 jours), extracteur axum « utilisateur connecté », vérification d'appartenance et de rôle.
- `http` : routes REST (section 5.5).
- `ws_bridge`, `ws_site` : les deux WebSockets.
- `hub` : le registre des équipes actives ; pour chaque équipe, une tâche tokio qui possède l'état de course (section 5.3), reçoit les messages par un canal et diffuse aux sites abonnés.
- `cli` : sous-commandes d'administration (section 5.7).

### 5.2 Protocole bridge (existant, à respecter)

Le bridge envoie d'abord `hello { protocol_version, bridge_version, team_id, token }`, puis
`presence` (1 Hz), et, s'il est le pilote actif, `car` (20 Hz), `field` (2 Hz), `env` (5 s), plus
`session_started` et `lap_completed`. Le serveur répond :

- `welcome { active_driver }` si le jeton est valide, le compte membre de l'équipe et la version de protocole égale à 1 ;
- `rejected { reason: bad_token }` puis fermeture avec la raison `bad_token` si le jeton est invalide ou expiré ;
- `rejected { reason: not_member | bad_version }` puis fermeture ;
- `rejected { reason: not_active_driver }` la première fois qu'un bridge non actif envoie `car`/`field`/`env` (les messages sont ignorés, la connexion reste ouverte) ;
- `active_driver_changed { active_driver }` à tous les bridges de l'équipe quand le pilote actif change.

`active_driver` est le **pseudo du compte** (le bridge le compare au pseudo reçu à la connexion).
Pas de `hello` dans les 10 s : fermeture. Message illisible : `error { message }`, connexion gardée.
Frame de plus de 256 Ko : fermeture.

### 5.3 État de course (le cœur)

Une tâche par équipe active (au moins un bridge ou un site connecté ; arrêtée 10 min après le
départ du dernier). Elle possède :

- **Présence** : pour chaque bridge connecté, dernier `presence` reçu (état, pseudo, heure). Une présence plus vieille que 15 s est retirée.
- **Pilote actif** : parmi les présences en état `driving` ou `pit`, celle reçue le plus récemment (règle actuelle de `server.js`). Recalculé à chaque `presence` et toutes les 5 s.
- **Session en cours** : créée par `session_started` du pilote actif (`session_id`, type, circuit, heure). Une nouvelle `session_started` remplace la session courante.
- **Tours** : un tour par `lap_completed` du pilote actif (`lap`, `lap_time`, `fuel_used`, `ve_used`, `invalidated`, `pit_lap`, pilote). Un tour déjà connu pour `(session, lap)` est ignoré.
- **Relais** : le relais courant (pilote, premier tour, nombre de tours). Un nouveau relais commence quand le pilote actif change, ou au premier tour qui suit un tour `pit_lap`.
- **Moyennes** : conso de carburant, d'énergie et temps au tour, calculés sur les **5 derniers tours valides** (non invalidés, non `pit_lap`, valeur présente). `null` tant qu'il n'y a pas de tour valide.
- **Direct** : dernier `car`, `field` et `env` du pilote actif, avec l'heure de réception. Jamais en base.

Écriture en base : session, tour et relais au moment où ils arrivent, avant la diffusion. Au
démarrage d'une tâche d'équipe, l'état est rechargé depuis la base (dernière session de l'équipe,
ses tours et relais) ; le direct repart vide.

**Diffusion au site** (abonnés de l'équipe) :
- à l'abonnement : `snapshot` complet (présence, pilote actif, session, tours de la session, relais, moyennes, stratégie, dernier direct) ;
- `car` au plus 10 Hz par écran (le plus récent gagne, pas de file) ; `field` à 2 Hz ; `env` quand il change ;
- `lap`, `stint`, `presence`, `active_driver`, `session` dès qu'ils changent ;
- un écran trop lent (son canal plein) perd des messages de direct mais jamais un `lap`/`stint` : s'il ne suit pas, le serveur le déconnecte et le site se reconnecte et reçoit un nouveau `snapshot`.

### 5.4 Protocole site (nouveau, dans `protocol::site`)

Même style que le bridge : JSON, champ `t` en snake_case, mêmes unités, `PROTOCOL_VERSION` du site
à 1, types TS générés.

- Site → serveur : `hello { protocol_version, token, team_id }`, `strategy_edit { base_version, plan }`, `chat_send { text }`.
- Serveur → site : `welcome { role }`, `rejected { reason, message }`, `snapshot { … }`, `car`, `field`, `env` (les structures du bridge), `lap`, `stint`, `averages`, `presence { drivers }`, `active_driver { name }`, `session`, `strategy { version, plan, edited_by }`, `strategy_conflict { current }`, `chat { from, text, at }`, `error { message }`.

Le jeton passe dans `hello`, jamais dans l'URL.

### 5.5 Périmètre fonctionnel (validé par l'utilisateur)

1. **Comptes** : `POST /api/auth/register` et `POST /api/auth/login` → `{ token, user: { username } }`. Pseudo 3–32 caractères, mot de passe 8 caractères minimum. Pseudo déjà pris : refus. Rôle d'admin global donné uniquement par la ligne de commande.
2. **Équipes** :
   - `POST /api/teams` (le créateur devient chef ; **un identifiant déjà pris est refusé**) avec mot de passe d'équipe facultatif ;
   - `POST /api/teams/:id/join` (avec le mot de passe s'il y en a un) ;
   - `GET /api/my-lineups` (route gardée pour le bridge : `[{ id, carCategory, myRole }]`, `myRole` = `leader` ou `member`) ;
   - `GET /api/teams/:id/members`, `PATCH .../members/:user` (rôle chef ou membre), `DELETE .../members/:user` (retrait), `DELETE /api/teams/:id` — chef ou admin seulement. Une équipe garde toujours au moins un chef.
3. **Direct** : section 5.3.
4. **Stratégie partagée** : un plan par équipe, document JSON libre (sa forme sera définie par le site au chantier 3), 256 Ko au plus, avec un numéro de version. Une modification porte la version sur laquelle elle a été faite ; si ce n'est plus la version courante, elle est refusée (`strategy_conflict` avec le plan courant) au lieu d'écraser une modification d'un autre. Modifiable par tout membre ; chaque version acceptée est diffusée à l'équipe.
5. **Chat d'équipe** : messages de 1 000 caractères au plus, 1 message par seconde par compte, les 100 derniers envoyés à l'abonnement, conservés en base.
6. **Analyse** :
   - `POST /api/laps` (bridge, section 6) ;
   - `GET /api/teams/:id/sessions`, `GET /api/sessions/:id/laps` (liste sans échantillons), `GET /api/sessions/:id/laps/:lap` (avec échantillons) — membres de l'équipe ;
   - `DELETE /api/sessions/:id` — chef ou admin.
   - Les échantillons sont stockés **compressés** (JSON gzip en `bytea`) : un tour fait jusqu'à ~3 Mo en JSON, soit de l'ordre de 1 Go pour 24 h d'une voiture sans compression.
   - **Conservation** : la taille de la base OVH n'est pas connue. Les échantillons d'un tour sont supprimés après `LAP_SAMPLES_RETENTION_DAYS` jours (défaut 30 ; 0 = jamais) ; le résumé du tour (temps, conso, pilote) est gardé. Nettoyage une fois par heure, avec une ligne de journal indiquant ce qui a été supprimé.
7. **Retiré** : la table des cartes de circuit (jamais remplie) ; le site dessinera le circuit à partir d'un tour enregistré.

Admin global : voit toutes les équipes, peut supprimer une équipe ou une session, changer les rôles.

### 5.6 Sécurité (corrige le serveur actuel)

- Secrets uniquement en variables d'environnement ; le serveur refuse de démarrer sans eux.
- Recréer une équipe existante est refusé (aujourd'hui elle est écrasée et le créateur en devient chef).
- Plus de code « manager » à l'inscription.
- Toutes les routes d'analyse et d'équipe vérifient l'appartenance (aujourd'hui elles sont ouvertes).
- CORS limité à l'origine du site (`SITE_ORIGIN`) ; les WebSockets du site vérifient l'en-tête `Origin`.
- Limites : 10 tentatives de connexion par minute et par IP ; corps HTTP 8 Mo pour `/api/laps`, 256 Ko ailleurs.
- **IP du client** selon `PROXY_MODE` (l'exposition du VPS derrière Cloudflare n'est pas connue) :
  - `cloudflare-tunnel` : le serveur écoute en local (`cloudflared` sur le VPS) et prend l'IP de `CF-Connecting-IP` ;
  - `cloudflare-proxy` : le serveur écoute sur un port public et ne croit `CF-Connecting-IP` que si la connexion vient d'une plage d'adresses de Cloudflare (liste intégrée, remplaçable par `CLOUDFLARE_IP_RANGES`) ; sinon il prend l'IP de la connexion ;
  - `direct` (défaut) : l'IP de la connexion, en-têtes ignorés.
  Le serveur indique au démarrage le mode retenu.
- Mots de passe argon2id ; les messages d'erreur ne disent pas si c'est le pseudo ou le mot de passe qui est faux.
- Journal : jamais de jeton, de mot de passe ni de corps de requête.

### 5.7 Exploitation

- Variables : `DATABASE_URL` (avec TLS), `JWT_SECRET`, `SITE_ORIGIN`, `LISTEN_ADDR` (défaut `127.0.0.1:8080`), `PROXY_MODE`, `CLOUDFLARE_IP_RANGES` (facultatif), `LAP_SAMPLES_RETENTION_DAYS`, `RUST_LOG`.
- Un exécutable Linux x86_64 **statique** (musl), pour ne pas dépendre de la distribution du VPS (inconnue), lancé par systemd ; Cloudflare devant. Le README de déploiement couvre les deux modes Cloudflare.
- `nmfs-server serve` (défaut), `nmfs-server admin grant <pseudo>`, `nmfs-server admin revoke <pseudo>`, `nmfs-server admin reset-password <pseudo>` (affiche un mot de passe temporaire).
- `GET /health` → 200 si la base répond.
- Journaux structurés (tracing) sur la sortie standard, lus par journald.

## 6. Contrat avec le bridge existant

- `POST /api/laps` avec `Bearer` : corps `LapUpload`. L'équipe est déduite du `session_id` (format `<équipe>_<TYPE>_<unix>`, découpé par la droite) ; si la session n'existe pas encore (bridge resté hors ligne toute la session), elle est créée. Réponses : `201` enregistré, `200` déjà reçu (idempotent sur `(session, lap)`), `401` jeton invalide, `422` refusé pour une autre raison (pas membre, session illisible, tour sans échantillons).
- **Changement à faire dans le bridge** (petit, dans ce chantier) : aujourd'hui il traite 401, 403 et 404 comme « jeton refusé » et arrête d'envoyer. Avec ce serveur, seul 401 signifie « jeton refusé » ; un `422` supprime le tour de la file avec une ligne dans les logs (le renvoyer ne servirait à rien) ; 404 sur la connexion reste « identifiants refusés » mais le nouveau serveur répond 401.
- `/api/auth/login` répond 401 sur un mauvais pseudo ou mot de passe.

## 7. Tests

- **Logique d'état** (`hub`) testée sans réseau ni base, par des messages envoyés à la tâche d'équipe : pilote actif, relais, moyennes (tours au stand et invalidés exclus), doublon de tour ignoré, nouvelle session.
- **Bout en bout** : le serveur lancé dans le test sur un port libre avec une vraie PostgreSQL ; un faux bridge (le client `link` du bridge si possible, sinon un client WebSocket de test) et un faux site. Cas : hello refusé (jeton, non-membre, version), non-actif rejeté, changement de pilote actif, snapshot après reconnexion, conflit de stratégie, tour reçu deux fois, redémarrage du serveur sans perte des tours.
- **PostgreSQL pour les tests**, sans Docker : une PostgreSQL locale (installée par winget) ou une PostgreSQL embarquée téléchargée par le test ; une base neuve par test.
- **Sécurité** : chaque route refuse un non-membre ; recréer une équipe existante est refusé ; limite de connexion.

## 8. Laissé au développeur

- Les versions des crates, le découpage exact des tables et des index.
- La bibliothèque de PostgreSQL de test (locale ou embarquée), tant que `cargo test` marche sur le poste Windows sans Docker.
- La forme détaillée de `snapshot` et des messages site, en suivant la section 5.4.
- La façon de construire l'exécutable Linux (sur le VPS, ou par GitHub Actions).

## 9. Décisions prises par Claude (à vérifier)

- Le serveur est un crate du workspace `bridge-rs/`, sans renommer le dossier (la branche est déjà poussée).
- Moyennes sur les 5 derniers tours valides.
- Voiture envoyée au site à 10 Hz au plus.
- Plan de stratégie stocké comme un document JSON libre versionné, en attendant que le site en fixe la forme.
- Jetons valables 30 jours (le bridge revient à l'écran de connexion à l'expiration).
- Échantillons des tours compressés en base.
- Petit changement du bridge pour les réponses de `/api/laps` (section 6).
- argon2id plutôt que bcrypt, possible puisque la base est neuve.
- Une tâche d'équipe est arrêtée 10 min après le départ du dernier client ; l'état est rechargé depuis la base au besoin.
- Conservation des échantillons 30 jours par défaut, réglable (taille de la base inconnue).
- `PROXY_MODE` à trois valeurs, `direct` par défaut (exposition derrière Cloudflare inconnue).
- Exécutable Linux statique (distribution du VPS inconnue).
