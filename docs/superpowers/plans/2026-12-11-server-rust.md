# Serveur d'équipe Rust : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un serveur `nmfs-server` (Rust) qui reçoit les bridges, tient l'état de course de chaque équipe, le diffuse au site, et sert comptes, équipes, stratégie, chat et analyse.

**Architecture:** Nouveau crate `bridge-rs/server` dans le workspace existant. axum pour HTTP et les deux WebSockets ; une tâche tokio par équipe active possède l'état de course (logique pure dans `hub/state.rs`, testée sans réseau) ; PostgreSQL via sqlx avec migrations embarquées. Le crate `protocol` gagne un module `site`.

**Tech Stack:** Rust stable (edition 2024), axum (ws), tokio, sqlx (postgres, rustls, migrate), argon2, jsonwebtoken, flate2, tower-http (cors, limit), clap, ipnet, tracing ; tests : postgresql_embedded (ou `TEST_DATABASE_URL`), tokio-tungstenite, reqwest.

**Spec:** `docs/superpowers/specs/2026-12-11-server-rust-design.md` (prolonge `2026-12-11-bridge-rust-tauri-design.md`, sections 5.2 et 6).

## Global Constraints

- Branche `server-rs` (partie de `bridge-rs`). Rien n'est poussé sans accord.
- Secrets uniquement en variables d'environnement : `DATABASE_URL`, `JWT_SECRET` (≥ 32 octets), `SITE_ORIGIN`, `LISTEN_ADDR` (défaut `127.0.0.1:8080`), `PROXY_MODE` (`direct` défaut, `cloudflare-tunnel`, `cloudflare-proxy`), `CLOUDFLARE_IP_RANGES` (facultatif), `LAP_SAMPLES_RETENTION_DAYS` (défaut 30, 0 = jamais), `RUST_LOG`. Variable obligatoire absente ou invalide : arrêt avec un message clair.
- Base neuve ; le schéma vient des migrations du crate.
- Textes renvoyés à l'utilisateur en français. Les erreurs de connexion ne disent pas si c'est le pseudo ou le mot de passe qui est faux.
- Jamais de jeton, de mot de passe ni de corps de requête dans les journaux.
- `active_driver` = pseudo du compte authentifié (le nom en jeu de `presence` n'identifie personne).
- Cadences : présence expirée après 15 s, pilote actif recalculé à chaque `presence` et toutes les 5 s ; `hello` attendu dans les 10 s ; frame WebSocket ≤ 256 Ko ; voiture au site ≤ 10 Hz, classement 2 Hz ; tâche d'équipe arrêtée 10 min après le dernier client.
- Limites : 10 connexions par minute et par IP ; corps 8 Mo pour `/api/laps`, 256 Ko ailleurs ; plan de stratégie ≤ 256 Ko ; chat ≤ 1 000 caractères, 1 message/s par compte, 100 derniers à l'abonnement.
- Moyennes sur les 5 derniers tours valides (ni invalidés, ni `pit_lap`, valeur présente).
- Jetons JWT HS256 valables 30 jours ; mots de passe argon2id ; pseudo 3–32 caractères, mot de passe ≥ 8.
- `cargo test` tourne sur le poste Windows sans Docker.

## Review Focus

1. **Même compte, deux connexions bridge** (reconnexion qui chevauche l'ancienne) : fermer l'ancienne ne doit ni retirer la présence ni changer le pilote actif. Test en Task 7 (`reconnect_overlap_keeps_active_driver`).
2. **Bridge actif coupé net** (pas de fermeture propre) : après 15 s le pilote actif est recalculé et les sites et bridges sont prévenus. Test en Task 6 (`presence_expires_and_active_driver_changes`).
3. **`lap_completed` d'une ancienne session** arrivé après un nouveau `session_started` : ignoré, jamais compté dans la nouvelle session. Test en Task 5 (`lap_of_other_session_is_ignored`).
4. **Identifiant d'équipe contenant `_`** dans `POST /api/laps` : `nmfs_24h_RACE_1765400000` → équipe `nmfs_24h`. Test en Task 9 (`team_id_with_underscore_is_parsed`).
5. **Écran du site qui ne lit plus** : la mémoire du serveur reste bornée, il est déconnecté, les autres écrans continuent. Test en Task 8 (`slow_site_is_dropped_others_continue`).

---

### Task 1 : Messages du site dans `protocol`

**Files:**
- Create : `bridge-rs/crates/protocol/src/site.rs`
- Modify : `crates/protocol/src/lib.rs` (module, `SITE_PROTOCOL_VERSION`, `export_all`), `crates/protocol/src/tests.rs`
- Generated : `crates/protocol/bindings/*.ts`

**Interfaces:**
- Produces (tous `Serialize, Deserialize, TS, Debug, Clone, PartialEq`, tag `"t"` snake_case comme `BridgeMessage`) :
  - `pub const SITE_PROTOCOL_VERSION: u16 = 1;`
  - `SiteRequest` (site → serveur) : `Hello { protocol_version: u16, token: String, team_id: String }`, `StrategyEdit { base_version: i64, plan: serde_json::Value }`, `ChatSend { text: String }`.
  - `SiteEvent` (serveur → site) : `Welcome { role: TeamRole }`, `Rejected { reason: SiteRejectReason, message: String }`, `Snapshot(Snapshot)`, `Car(Car)`, `Field(Field)`, `Env(Env)`, `Lap(LapRecord)`, `Stints { stints: Vec<Stint> }`, `Averages(Averages)`, `Presence { drivers: Vec<PresenceEntry> }`, `ActiveDriver { name: Option<String> }`, `Session(SessionSummary)`, `Strategy(StrategyDoc)`, `StrategyConflict { current: StrategyDoc }`, `Chat(ChatLine)`, `Error { message: String }`.
  - `TeamRole { Leader, Member }`, `SiteRejectReason { BadToken, NotMember, BadVersion, BadOrigin }`.
  - `LapRecord { session_id, lap: u32, driver: String, lap_time: Option<f64>, fuel_used: Option<f64>, ve_used: Option<f64>, invalidated: bool, pit_lap: bool }`.
  - `Stint { driver: String, first_lap: u32, last_lap: u32, laps: u32 }`.
  - `Averages { fuel_per_lap: Option<f64>, ve_per_lap: Option<f64>, lap_time: Option<f64>, laps_used: u32 }`.
  - `PresenceEntry { user: String, state: DriverState, in_game_name: String, last_seen_ms: u64 }` (`#[ts(type = "number")]` sur les `u64`).
  - `SessionSummary { session_id, kind: SessionKind, track: String, started_at_ms: u64 }`.
  - `StrategyDoc { version: i64, plan: serde_json::Value, edited_by: Option<String> }` (version 0 = jamais modifié, plan `{}`).
  - `ChatLine { from: String, text: String, at_ms: u64 }`.
  - `Snapshot { session: Option<SessionSummary>, laps: Vec<LapRecord>, stints: Vec<Stint>, averages: Averages, presence: Vec<PresenceEntry>, active_driver: Option<String>, strategy: StrategyDoc, chat: Vec<ChatLine>, car: Option<Car>, field: Option<Field>, env: Option<Env> }`.

- [ ] **Step 1 : Tests** dans `tests.rs` : `site_hello_serializes_with_tag` (`{"t":"hello","protocol_version":1,…}`), `roundtrip_every_site_message` (chaque variante de `SiteRequest` et `SiteEvent`), `empty_strategy_is_version_0` (`StrategyDoc::default()` → version 0, plan `{}`). Le test existant `bindings_are_up_to_date` couvre les nouveaux fichiers.
- [ ] **Step 2 : Lancer** `cargo test -p protocol`. Attendu : FAIL (module absent).
- [ ] **Step 3 : Implémenter** `site.rs`, l'ajouter à `export_all`, régénérer avec `cargo test -p protocol -- --ignored export_bindings`.
- [ ] **Step 4 : Lancer** `cargo test -p protocol`. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 2 : Squelette du serveur, configuration, base et banc de test

**Files:**
- Modify : `bridge-rs/Cargo.toml` (membre `server`)
- Create : `server/Cargo.toml` (package `nmfs-server`, lib `nmfs_server` + bin), `server/migrations/0001_init.sql`, `server/src/{main.rs, lib.rs, config.rs, db.rs, error.rs}`, `server/tests/common/mod.rs`, `server/tests/health.rs`

**Interfaces:**
- Produces :
  - `config::Config { database_url: String, jwt_secret: Vec<u8>, site_origin: String, listen_addr: SocketAddr, proxy_mode: ProxyMode, cloudflare_ranges: Vec<ipnet::IpNet>, retention_days: u32 }`, `Config::from_env() -> Result<Config, ConfigError>` et `Config::from_vars(impl Fn(&str) -> Option<String>)` (testable). `ProxyMode { Direct, CloudflareTunnel, CloudflareProxy }`.
  - `db::connect(url) -> Result<PgPool, sqlx::Error>` (applique `sqlx::migrate!("./migrations")`).
  - `error::ApiError` → réponse JSON `{ "error": "<texte français>" }` avec le code HTTP ; variantes `BadRequest(String)`, `Unauthorized`, `Forbidden`, `NotFound`, `Conflict(String)`, `Unprocessable(String)`, `TooManyRequests`, `Internal` (journalise la cause, renvoie un texte générique).
  - `lib::AppState { db: PgPool, config: Arc<Config>, hub: Hub (Task 6), limiter: LoginLimiter (Task 3) }` ; `lib::router(state) -> axum::Router` ; `lib::serve(config) -> anyhow::Result<()>`.
  - `GET /health` → 200 `{"ok":true}` si `SELECT 1` répond, sinon 503.
  - `router` applique : CORS limité à `SITE_ORIGIN` (méthodes GET, POST, PATCH, DELETE ; en-têtes `Authorization`, `Content-Type`) ; limite de corps 256 Ko par défaut (Task 9 la remonte à 8 Mo pour `/api/laps`) → 413.
  - Schéma `0001_init.sql` : `users(id bigserial pk, username text not null, password_hash text not null, is_admin bool not null default false, created_at timestamptz default now())` + index unique sur `lower(username)` ; `teams(id text pk, car_category text not null default '', password_hash text, created_at)` ; `team_members(team_id → teams on delete cascade, user_id → users on delete cascade, role text check (role in ('leader','member')), pk(team_id,user_id))` ; `sessions(id text pk, team_id → teams cascade, kind text, track text, started_at timestamptz)` ; `laps(session_id → sessions cascade, lap int, driver text, lap_time float8, fuel_used float8, ve_used float8, invalidated bool, pit_lap bool, recorded_at timestamptz default now(), pk(session_id, lap))` ; `lap_traces(session_id → sessions cascade, lap int, uploaded_by bigint → users, driver_name text, lap_time float8, invalidated bool, avg_speed_kmh float8, sample_count int, samples_gz bytea, received_at timestamptz default now(), pk(session_id, lap))` ; `strategies(team_id pk → teams cascade, version bigint not null, plan jsonb not null, edited_by text, updated_at timestamptz)` ; `chat_messages(id bigserial pk, team_id → teams cascade, author text, text text, at timestamptz default now())` + index `(team_id, id desc)`.
  - Banc de test `tests/common/mod.rs` : `TestApp::spawn() -> TestApp { base: String, ws: String, db: PgPool }` qui crée une base neuve (nom aléatoire) sur une PostgreSQL de test et lance `router` sur `127.0.0.1:0`. PostgreSQL de test : `TEST_DATABASE_URL` si défini (CI), sinon une instance `postgresql_embedded` démarrée une fois par binaire de test (gardée dans un `OnceLock`, sur un thread dédié pour survivre aux runtimes des tests). `TestApp::config_vars()` fournit des valeurs de test (`JWT_SECRET` fixe de 32 octets, `SITE_ORIGIN=http://site.test`).

- [ ] **Step 1 : Tests** : unitaires dans `config.rs` — `missing_database_url_is_error` (message cite `DATABASE_URL`), `short_jwt_secret_is_error`, `defaults` (`LISTEN_ADDR` 127.0.0.1:8080, `PROXY_MODE` direct, rétention 30), `proxy_mode_values` (`cloudflare-tunnel`, `cloudflare-proxy`, valeur inconnue → erreur), `cloudflare_ranges_override` ; `tests/health.rs` — `health_ok_and_migrations_applied` (200, et les 8 tables existent dans `information_schema.tables`), `cors_allows_only_site_origin` (préflight depuis `http://site.test` → en-tête `Access-Control-Allow-Origin` ; depuis `http://evil.test` → absent), `body_over_256k_is_413`.
- [ ] **Step 2 : Lancer** `cargo test -p nmfs-server`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter.** `main.rs` : clap avec `serve` (défaut) ; les sous-commandes `admin` arrivent en Task 4. Journaux `tracing-subscriber` (format compact, `RUST_LOG`, défaut `info`). Le serveur journalise au démarrage l'adresse d'écoute et le mode proxy, jamais l'URL de la base.
- [ ] **Step 4 : Lancer** `cargo test -p nmfs-server`. Attendu : PASS (premier lancement : téléchargement de PostgreSQL embarqué).
- [ ] **Step 5 : Commit.**

### Task 3 : Comptes, jetons, limite de connexion et IP du client

**Files:**
- Create : `server/src/auth.rs`, `server/src/client_ip.rs`, `server/src/http/{mod.rs, accounts.rs}`
- Test : `server/tests/accounts.rs`, unitaires dans `client_ip.rs`

**Interfaces:**
- Produces :
  - `auth::hash_password(&str) -> String`, `auth::verify_password(&str, &str) -> bool` (argon2id).
  - `auth::Claims { sub: i64, name: String, exp: usize }` ; `auth::issue(&Config, user_id, username) -> String` (30 jours) ; `auth::decode(&Config, token) -> Option<Claims>`.
  - `auth::AuthUser { id: i64, username: String, is_admin: bool }` : extracteur axum (en-tête `Authorization: Bearer`), relit l'utilisateur en base (compte supprimé → 401) ; `auth::user_from_token(&AppState, &str) -> Option<AuthUser>` (réutilisé par les WebSockets).
  - `client_ip::client_ip(mode, &ranges, peer: SocketAddr, headers) -> IpAddr` ; `LoginLimiter::check(ip, now) -> bool` (10 par fenêtre glissante de 60 s, entrées purgées).
  - `POST /api/auth/register { username, password }` → 201 `{ token, user: { username } }` ; 400 si pseudo hors 3–32 caractères ou mot de passe < 8 ; 409 si le pseudo existe (comparaison insensible à la casse).
  - `POST /api/auth/login { username, password }` → 200 `{ token, user: { username } }` ; 401 `{"error":"Pseudo ou mot de passe incorrect"}` ; 429 après 10 essais/min/IP.

- [ ] **Step 1 : Tests** — `client_ip.rs` : `direct_ignores_headers`, `tunnel_uses_cf_header`, `proxy_trusts_header_only_from_cloudflare_range` (pair `173.245.48.1` → en-tête pris ; pair `8.8.8.8` → IP du pair) ; `accounts.rs` : `register_then_login`, `duplicate_username_any_case_is_409`, `short_password_is_400`, `wrong_password_and_unknown_user_same_401`, `login_rate_limited_after_10`, `token_of_deleted_user_is_401` (route protégée de Task 4 ou une route de test interne `GET /api/me`), `password_never_in_response`.
- [ ] **Step 2 : Lancer** `cargo test -p nmfs-server`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter.** Ajouter `GET /api/me` → `{ username, is_admin }` (utile au site et aux tests). Liste Cloudflare intégrée : les plages IPv4 et IPv6 publiées sur `https://www.cloudflare.com/ips/` à la date du jour, en constante commentée avec cette date.
- [ ] **Step 4 : Lancer** `cargo test -p nmfs-server`. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 4 : Équipes, rôles, admin en ligne de commande

**Files:**
- Create : `server/src/http/teams.rs`, `server/src/teams.rs` (requêtes et règles), `server/src/cli.rs`
- Test : `server/tests/teams.rs`, `server/tests/cli.rs`

**Interfaces:**
- Produces :
  - `teams::membership(&PgPool, team_id, user_id) -> Option<TeamRole>` ; `teams::can_manage(&AuthUser, Option<TeamRole>) -> bool` (chef ou admin). Utilisés par toutes les routes et WebSockets.
  - `POST /api/teams { id, car_category, password? }` → 201 ; id 2–40 caractères `[A-Za-z0-9_-]` sinon 400 ; id déjà pris → 409 « Ce nom d'équipe est déjà pris » (jamais d'écrasement). Le créateur devient `leader`. Crée la ligne `strategies` (version 0, plan `{}`).
  - `POST /api/teams/:id/join { password? }` → 200 ; déjà membre → 200 ; mot de passe requis absent → 401 `{"error":"Mot de passe d'équipe requis","require_password":true}` ; faux → 403 ; équipe inconnue → 404.
  - `GET /api/my-lineups` → `[{ id, carCategory, myRole }]` (`leader`/`member`), format attendu par le bridge.
  - `GET /api/teams` (admin : toutes ; sinon celles du compte) ; `GET /api/teams/:id/members` → `[{ username, role }]` (membres ou admin) ; `PATCH /api/teams/:id/members/:username { role }`, `DELETE /api/teams/:id/members/:username`, `DELETE /api/teams/:id` (chef ou admin ; sinon 403). Retirer ou rétrograder le dernier chef → 409 « Une équipe garde toujours au moins un chef ». Un membre peut se retirer lui-même (`DELETE …/members/<son pseudo>`), sauf s'il est le dernier chef.
  - `cli` : `nmfs-server admin grant <pseudo>`, `admin revoke <pseudo>`, `admin reset-password <pseudo>` (imprime un mot de passe temporaire de 16 caractères ; pseudo inconnu → code de sortie 1 et message). Fonctions testables `cli::grant(&PgPool, &str)`, `cli::revoke`, `cli::reset_password -> Result<String, CliError>`.

- [ ] **Step 1 : Tests** `teams.rs` : `create_team_makes_leader`, `recreate_existing_team_is_409_and_keeps_owner` (un autre compte tente de recréer : 409, le chef d'origine reste chef, l'autre n'est pas membre), `join_with_and_without_password`, `my_lineups_shape_for_bridge` (clés exactes `id`, `carCategory`, `myRole`), `member_cannot_manage` (PATCH/DELETE → 403), `last_leader_cannot_leave_or_be_demoted`, `admin_can_delete_any_team`, `non_member_cannot_list_members` ; `cli.rs` : `grant_then_admin_sees_all_teams`, `reset_password_allows_login_with_new_one`, `unknown_user_is_error`.
- [ ] **Step 2 : Lancer** `cargo test -p nmfs-server`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Lancer** `cargo test -p nmfs-server`. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 5 : Logique pure de l'état de course

**Files:**
- Create : `server/src/hub/{mod.rs, state.rs}`
- Test : unitaires dans `state.rs`

**Interfaces:**
- Consumes : types de `protocol` (Task 1 et bridge).
- Produces (aucune E/S, aucune horloge interne : `now_ms` est passé) :
  - `RaceState::new(team_id) ` ; `RaceState::restore(session: Option<SessionSummary>, laps: Vec<LapRecord>) -> RaceState`.
  - `fn presence(&mut self, user: &str, p: &Presence, now_ms: u64) -> Vec<Change>` ; `fn expire(&mut self, now_ms: u64) -> Vec<Change>` (présences > 15 s retirées) ; `fn remove_user(&mut self, user: &str) -> Vec<Change>`.
  - `fn active_driver(&self) -> Option<&str>` : parmi les présences `Driving`/`Pit`, la plus récente.
  - `fn session_started(&mut self, user, s: &SessionStarted, now_ms) -> Vec<Change>` et `fn lap_completed(&mut self, user, l: &LapCompleted) -> Vec<Change>` : ignorés si `user` n'est pas le pilote actif ; un tour dont `session_id` n'est pas la session courante est ignoré ; un tour déjà connu est ignoré.
  - `fn stints(&self) -> Vec<Stint>` : dérivés des tours (pas de table des relais : ils se recalculent depuis les tours en base, ce qui satisfait « relais écrits en base » de la spec 5.3 sans risque de divergence) (nouveau relais quand le pilote change ou au tour qui suit un `pit_lap`) ; `fn averages(&self) -> Averages` (5 derniers tours valides) ; `fn snapshot_parts(&self)`.
  - `enum Change { ActiveDriver(Option<String>), Presence, Session(SessionSummary), Lap(LapRecord) }` : ce que la tâche d'équipe doit écrire en base (`Session`, `Lap`) puis diffuser.

- [ ] **Step 1 : Tests** : `active_driver_is_latest_driving`, `spectate_and_idle_never_active`, `presence_expires_after_15s`, `laps_only_from_active_driver`, `duplicate_lap_ignored`, `lap_of_other_session_is_ignored` (Review Focus 3), `new_session_resets_laps`, `stint_splits_on_driver_change_and_after_pit_lap`, `averages_skip_pit_invalid_and_null` (6 tours dont 1 pit, 1 invalidé, 1 `fuel_used` null → moyenne des 5 derniers tours valides, `laps_used` exact), `averages_null_without_valid_lap`, `restore_rebuilds_stints_and_averages`.
- [ ] **Step 2 : Lancer** `cargo test -p nmfs-server hub::state`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Lancer** la même commande. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 6 : Tâche d'équipe, registre, persistance

**Files:**
- Create : `server/src/hub/team.rs` ; modifier `hub/mod.rs`, `lib.rs` (`Hub` dans `AppState`)
- Test : `server/tests/hub.rs`

**Interfaces:**
- Consumes : `RaceState` (Task 5), `PgPool`.
- Produces :
  - `Hub::new(db) ` ; `Hub::team(&self, team_id: &str) -> TeamHandle` (démarre la tâche à la demande ; la tâche recharge depuis la base la dernière session de l'équipe et ses tours, la stratégie, les 100 derniers messages de chat) ; `Hub::with_timings(db, Timings)` pour les tests (`Timings { presence_ttl, tick, idle_stop }`, défauts 15 s / 5 s / 10 min).
  - `TeamHandle` (clonable, contient `mpsc::Sender<TeamCmd>`) avec méthodes async :
    - `bridge_join(user: String, out: mpsc::Sender<ServerMessage>) -> (ConnId, Option<String> /*active*/)`, `bridge_message(conn, BridgeMessage)`, `bridge_leave(conn)`.
    - `site_join(user: String, out: SiteOut) -> (ConnId, Snapshot)`, `site_leave(conn)`.
    - `strategy_edit(user, base_version, plan) -> Result<StrategyDoc, StrategyDoc /*conflit : courant*/>` (plan > 256 Ko → `Err` avec la version courante et un `Error` envoyé), `chat(user, text) -> Result<(), String>` (longueur, 1/s).
  - `SiteOut { events: mpsc::Sender<SiteEvent> /*capacité 256*/, car: watch::Sender<Option<Car>>, field: watch::Sender<Option<Field>> }` : la tâche y dépose le direct (le plus récent gagne) et les événements ; `events` plein → l'écran est retiré (son canal fermé).
  - Règles de la tâche : présences indexées par **compte** avec un compteur de connexions (fermer une connexion d'un compte qui en a une autre ne retire rien) ; `car`/`field`/`env` acceptés du pilote actif seulement, sinon un `Rejected{NotActiveDriver}` à la première occurrence par connexion ; changement de pilote actif → `ActiveDriverChanged` à tous les bridges et `ActiveDriver` + `Stints` aux sites ; `Session` et `Lap` écrits en base **avant** diffusion (`INSERT … ON CONFLICT DO NOTHING`) ; pour `Session`, si la ligne existe déjà avec un circuit vide (créée par un envoi de tour, Task 9), le circuit et le type sont complétés ; échec d'écriture → journalisé, rien n'est diffusé pour ce tour ; minuterie `tick` → `expire`.

- [ ] **Step 1 : Tests** (`tests/hub.rs`, base de test, sans WebSocket, `Timings` courts) : `laps_persist_and_reload_after_restart` (deux `Hub` successifs sur la même base : le second rend les mêmes tours, relais et moyennes), `presence_expires_and_active_driver_changes` (Review Focus 2 : TTL 300 ms ; le bridge actif se tait ; l'autre bridge reçoit `ActiveDriverChanged`, le site `ActiveDriver`), `non_active_car_rejected_once`, `strategy_conflict_returns_current`, `chat_rate_limited_and_history_reloaded`, `idle_team_task_stops_and_restarts`.
- [ ] **Step 2 : Lancer** `cargo test -p nmfs-server --test hub`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Lancer** `cargo test -p nmfs-server`. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 7 : WebSocket bridge

**Files:**
- Create : `server/src/ws/{mod.rs, bridge.rs}` ; route `GET /ws/bridge`
- Test : `server/tests/ws_bridge.rs` (faux bridge en `tokio-tungstenite`, helper dans `tests/common`)

**Interfaces:**
- Consumes : `auth::user_from_token`, `teams::membership`, `Hub`.
- Produces : comportement de la spec 5.2. Premier message ≠ `hello` ou pas de `hello` en 10 s → fermeture. Jeton invalide → `Rejected{BadToken}` puis fermeture avec la raison `bad_token` (le bridge s'y fie). Non-membre → `Rejected{NotMember}` puis fermeture ; `protocol_version != 1` → `Rejected{BadVersion}` puis fermeture ; sinon `Welcome{active_driver}`. Message illisible → `Error{message}`, connexion gardée. Frame > 256 Ko → fermeture. À la fermeture : `bridge_leave`.
- Helper test : `FakeBridge::connect(app, token, team) -> FakeBridge` avec `send(BridgeMessage)`, `recv() -> ServerMessage` (timeout 2 s), `expect_closed_with(reason)`.

- [ ] **Step 1 : Tests** : `bad_token_rejected_and_closed_with_reason`, `not_member_rejected`, `bad_version_rejected`, `no_hello_closes_after_timeout` (timeout réglable en test), `welcome_gives_active_driver`, `second_driver_gets_active_driver_changed`, `reconnect_overlap_keeps_active_driver` (Review Focus 1 : même compte, nouvelle connexion puis fermeture de l'ancienne → pas de `ActiveDriverChanged`), `garbage_gives_error_and_keeps_connection`, `oversized_frame_closes`.
- [ ] **Step 2 : Lancer** `cargo test -p nmfs-server --test ws_bridge`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Lancer** `cargo test -p nmfs-server`. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 8 : WebSocket site

**Files:**
- Create : `server/src/ws/site.rs` ; route `GET /ws/site`
- Test : `server/tests/ws_site.rs`

**Interfaces:**
- Consumes : `Hub`, `SiteOut`, `SiteRequest`/`SiteEvent` (Task 1).
- Produces : en-tête `Origin` ≠ `SITE_ORIGIN` → `Rejected{BadOrigin}` et fermeture ; `hello` (10 s) → jeton, appartenance, version comme le bridge ; puis `Welcome{role}` suivi de `Snapshot`. Écriture : une boucle qui envoie les `events` dans l'ordre, la voiture au plus toutes les 100 ms et le classement au plus toutes les 500 ms quand ils ont changé. Lecture : `StrategyEdit` → `Strategy` diffusé à toute l'équipe ou `StrategyConflict` à l'auteur ; `ChatSend` → `Chat` diffusé ou `Error` à l'auteur.

- [ ] **Step 1 : Tests** : `bad_origin_rejected`, `snapshot_after_hello_has_laps_and_strategy`, `car_throttled_to_10hz` (le faux bridge envoie 40 `car` en 1 s ; le site en reçoit entre 8 et 12, le dernier reçu est le dernier envoyé), `lap_reaches_every_site_once`, `strategy_conflict_to_author_only`, `chat_broadcast_and_too_long_rejected`, `slow_site_is_dropped_others_continue` (Review Focus 5 : un site ne lit plus ; après plus de 256 événements il est fermé ; un second site reçoit toujours les tours), `reconnect_gets_fresh_snapshot`.
- [ ] **Step 2 : Lancer** `cargo test -p nmfs-server --test ws_site`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Lancer** `cargo test -p nmfs-server`. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 9 : Analyse des tours et conservation

**Files:**
- Create : `server/src/http/laps.rs`, `server/src/retention.rs`
- Test : `server/tests/laps.rs`

**Interfaces:**
- Consumes : `LapUpload` (`protocol`), `teams::membership`.
- Produces :
  - `laps::parse_session_id(&str) -> Option<(team_id: &str, kind: SessionKind, unix: u64)>` (découpe par la droite : `rsplitn(3, '_')`).
  - `POST /api/laps` (Bearer, corps ≤ 8 Mo) : `201` enregistré, `200` déjà reçu (`ON CONFLICT DO NOTHING` sur `(session_id, lap)`), `401` jeton, `422` pas membre / `session_id` illisible / `samples` vide. Session inconnue → créée (`kind` du `session_id`, `track` vide, `started_at` = l'heure unix du `session_id`). Échantillons : JSON → gzip → `bytea`.
  - `GET /api/teams/:id/sessions` → `[{ id, kind, track, started_at_ms, laps }]` (récentes d'abord) ; `GET /api/sessions/:id/laps` → `[{ lap, driver_name, lap_time, invalidated, avg_speed_kmh, sample_count, has_samples }]` ; `GET /api/sessions/:id/laps/:lap` → `LapUpload` décompressé, ou 410 « Échantillons supprimés (conservation N jours) » ; membres ou admin, sinon 403 ; `DELETE /api/sessions/:id` chef ou admin.
  - `retention::sweep(&PgPool, days, now) -> u64` (met `samples_gz` à NULL au-delà de `days` ; 0 → rien) ; lancé au démarrage puis toutes les heures, journalise le nombre de tours touchés.

- [ ] **Step 1 : Tests** : `parse_session_id` unitaire (`nmfs-24h_RACE_1765400000`, `team_id_with_underscore_is_parsed` → `nmfs_24h` (Review Focus 4), `nounderscore` → None, type inconnu → None) ; `upload_201_then_200`, `upload_not_member_422`, `upload_creates_unknown_session`, `upload_empty_samples_422`, `get_lap_roundtrip_samples`, `non_member_cannot_read_analysis`, `member_cannot_delete_session_leader_can`, `retention_clears_old_samples_keeps_summary` (puis le GET du tour → 410), `retention_zero_keeps_everything`.
- [ ] **Step 2 : Lancer** `cargo test -p nmfs-server --test laps`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Lancer** `cargo test -p nmfs-server`. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 10 : Adapter le bridge aux réponses du nouveau serveur

**Files:**
- Modify : `bridge-rs/app/src-tauri/src/api.rs`, `src/lap_queue.rs`
- Test : `app/src-tauri/src/api.rs` (tests existants), `app/src-tauri/tests/uploader.rs`

**Interfaces:**
- Produces : `ApiError::Rejected(String)` (réponse 422, texte de `error`). `check()` : `401` → `Unauthorized` ; `422` → `Rejected` ; autre non-2xx → `Server(code, texte)`. (403 et 404 ne veulent plus dire « jeton refusé ».) `run_uploader` : `Rejected` → le tour est retiré de la file, ligne `warn` « Tour refusé par le serveur : <raison>, supprimé de la file » ; on passe au suivant sans attente.

- [ ] **Step 1 : Tests** : dans `api.rs`, `status_mapping` (401 → Unauthorized, 403 → Server(403), 404 → Server(404), 422 → Rejected avec le texte) ; dans `tests/uploader.rs`, `rejected_lap_is_dropped_and_next_sent` (wiremock : premier tour 422, second 201 → file vide, une ligne warn).
- [ ] **Step 2 : Lancer** `cargo test -p nmfs-bridge`. Attendu : FAIL (variant absent). Ajuster les tests existants qui attendaient 403/404 → Unauthorized.
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Lancer** `cargo test -p nmfs-bridge` et `cargo test -p nmfs-server`. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 11 : Déploiement : build Linux statique, CI, documentation

**Files:**
- Create : `.github/workflows/server.yml`, `bridge-rs/server/deploy/nmfs-server.service`, `bridge-rs/server/deploy/nmfs-server.env.example`, `bridge-rs/server/README.md`

**Interfaces:**
- Produces :
  - Workflow (déclenché sur `push` et `pull_request` touchant `bridge-rs/server/**` ou `bridge-rs/crates/protocol/**`, et manuellement) : job `test` sur `ubuntu-latest` avec un service `postgres:16`, `TEST_DATABASE_URL` défini, `cargo test -p nmfs-server -p protocol` ; job `build` : cible `x86_64-unknown-linux-musl` (`musl-tools`), `cargo build -p nmfs-server --release --target x86_64-unknown-linux-musl`, artefact `nmfs-server`. Ne compile jamais `lmu-reader` ni l'app (en-tête LMU absent en CI).
  - Unité systemd : utilisateur dédié `nmfs`, `EnvironmentFile=/etc/nmfs-server.env` (droits 600), `Restart=always`, `NoNewPrivileges`, `ProtectSystem=strict`.
  - `nmfs-server.env.example` : toutes les variables avec des valeurs factices et un commentaire chacune (`DATABASE_URL=postgres://USER:PASSWORD@HOST:PORT/DB?sslmode=require`).
  - README : variables ; mise en route sur le VPS (utilisateur, binaire, env, `systemctl enable --now`) ; **les deux modes Cloudflare** (tunnel : `cloudflared` vers `127.0.0.1:8080`, `PROXY_MODE=cloudflare-tunnel` ; proxy DNS : `LISTEN_ADDR=0.0.0.0:8080`, `PROXY_MODE=cloudflare-proxy`, pare-feu limité aux IP Cloudflare) ; OVH Cloud DB (`sslmode=require` au minimum, `verify-full` avec le certificat OVH si disponible ; l'ancien serveur désactivait la vérification) ; premier admin (`nmfs-server admin grant`) ; sauvegarde ; mise à jour du binaire ; ce que vérifie `/health`.

- [ ] **Step 1 : Vérifier localement** : `cargo build -p nmfs-server --release` sur Windows. Attendu : OK. `cargo test` (workspace complet) et `cd app && npm test`. Attendu : PASS.
- [ ] **Step 2 : Relire le workflow** contre la doc GitHub Actions (syntaxe `services`, `env`, `paths`). Le premier vrai passage aura lieu au push, avec l'accord de l'utilisateur.
- [ ] **Step 3 : Commit.**
