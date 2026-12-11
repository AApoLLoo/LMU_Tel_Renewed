# Bridge FBT Rust + Tauri : plan de mise en œuvre

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** remplacer le bridge Python par un exe Windows Rust + Tauri qui lit LMU et envoie au serveur le nouveau format de données.

**Architecture :** workspace Rust `bridge-rs/` en trois briques. `lmu-reader` lit la mémoire partagée et l'API REST de LMU. `protocol` définit les messages et génère les types TS. `app/src-tauri` orchestre la lecture, le réseau, le stockage et l'interface React (`app/ui`).

**Tech stack :** Rust stable (x86_64-pc-windows-msvc), tokio, serde/serde_json, bindgen (build), crate `windows`, reqwest + tokio-tungstenite (rustls + certificats natifs), ts-rs, keyring, Tauri 2 (plugins updater, single-instance), React 19 + TypeScript + Tailwind + Vite, Vitest. Tests HTTP avec `wiremock`, WebSocket avec un serveur tokio-tungstenite lancé dans le test.

**Spec :** `docs/superpowers/specs/2026-12-11-bridge-rust-tauri-design.md`. Lis-la avant de commencer : ce plan s'appuie dessus et ne la répète pas.

## Global Constraints

- Windows 64 bits uniquement. Cible `x86_64-pc-windows-msvc`.
- Le header LMU (`SharedMemoryInterface.hpp`, `InternalsPlugin.hpp`, `PluginObjects.hpp`) et tout code généré à partir de lui ne sont **jamais commités** : la licence interdit redistribution et modification. Le header est lu depuis `LMU_SDK_DIR`, par défaut `C:\Program Files (x86)\Steam\steamapps\common\Le Mans Ultimate\Support\SharedMemoryInterface`.
- Jamais de référence (`&`) vers un champ d'une structure packed : lecture par valeur uniquement (`{ s.mField }`).
- Le verrou du jeu est pris en mode essai (1000 tours de spin au plus) ; s'il n'est pas obtenu, l'image est sautée.
- Valeur absente ou non finie → `null` dans le protocole (`Option<T>`), jamais 0.
- Unités du protocole : secondes, km/h, °C, kPa, litres, énergie virtuelle en fraction 0–1, mètres. Roues `[FL, FR, RL, RR]`.
- `PROTOCOL_VERSION = 1`.
- Cadences : `car` 20 Hz, `field` 2 Hz, `env` 5 s, `presence` 1 Hz. Constantes dans un seul fichier.
- Reconnexion : 1 s, doublée à chaque échec, plafond 30 s.
- File des tours : `%APPDATA%\FBT Bridge\laps\`, plafond 500 Mo ou 7 jours.
- Le mot de passe n'est jamais écrit sur le disque ; seul le jeton est stocké (keyring, service `fbt-bridge`).
- Réglages : `%APPDATA%\FBT Bridge\config.json`. URL serveur par défaut : `https://api.racetelemetrybyfbt.com`.
- Exe final ≤ 15 Mo ; CPU < 1 % d'un cœur en course.
- Interface en français.
- Chaque message de commit se termine par la ligne `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Commandes lancées depuis `bridge-rs/` sauf mention contraire.

## Review Focus

1. **Le jeu se ferme ou plante en pleine session** : plus aucune image. Le bridge doit repasser en « jeu non lancé » et réessayer d'ouvrir toutes les 2 s, sans planter ni rester bloqué. Test en Task 3.
2. **Changement de session ou retour au garage** : le n° de tour repart à 0 ou recule. Il faut un nouveau `session_started`, aucun `lap_completed` fantôme, et jamais de consommation négative. Test en Task 6.
3. **Ravitaillement pendant le tour** : le carburant augmente au cours du tour. `fuel_used` doit valoir `null` et `pit_lap` `true`, jamais une valeur négative. Test en Task 6.
4. **Dossier de la file des tours inaccessible** (disque plein, droits) : erreur dans les logs, le bridge continue en direct sans planter. Test en Task 7.
5. **Jeton expiré pendant que le bridge tourne** : le serveur refuse `hello`. Retour à l'écran Connexion, sans boucle de reconnexion. Test en Task 8.

---

### Task 1 : Workspace, outils et structures du jeu (`lmu-reader` : bindings)

**Files :**
- Create : `bridge-rs/Cargo.toml` (workspace : `crates/lmu-reader`, `crates/protocol`, `app/src-tauri`), `bridge-rs/rust-toolchain.toml` (stable, target x86_64-pc-windows-msvc), `bridge-rs/.gitignore` (`target/`, `node_modules/`, `dist/`)
- Create : `bridge-rs/crates/lmu-reader/Cargo.toml`, `build.rs`, `wrapper.hpp`, `src/lib.rs`, `src/bindings.rs`
- Create : `bridge-rs/README.md` (installation des outils, variables, commandes)

**Interfaces :**
- Produces : module `lmu_reader::bindings` avec `SharedMemoryObjectOut`, `SharedMemoryGeneric`, `SharedMemoryScoringData`, `SharedMemoryTelemetryData`, `TelemInfoV01`, `TelemWheelV01`, `VehicleScoringInfoV01`, `ScoringInfoV01`, `SharedMemoryEvent_*` constantes ; constantes `LMU_SHARED_MEMORY_FILE`, `LMU_SHARED_MEMORY_HOLD_EVENT`, `LMU_SHARED_MEMORY_DATA_EVENT`, `MAX_VEHICLES: usize = 104`.

- [ ] **Step 1 : Installer les outils.** `winget install Rustlang.Rustup LLVM.LLVM` (LLVM fournit libclang pour bindgen), puis `rustup default stable-x86_64-pc-windows-msvc`. Visual Studio Community 2026 avec les outils C++ est déjà installé. Vérifier : `cargo --version` et `clang --version` répondent. Si `LIBCLANG_PATH` n'est pas trouvé, le documenter dans le README (`C:\Program Files\LLVM\bin`).
- [ ] **Step 2 : `build.rs`** lit `LMU_SDK_DIR` (défaut ci-dessus), échoue avec un message clair si `SharedMemoryInterface.hpp` est absent, lance bindgen sur `wrapper.hpp` (`#include <windows.h>` puis le header) avec `-x c++ -std=c++17`, allowlist des types et constantes listés dans Produces, `derive_default`, `layout_tests(true)`, et écrit dans `OUT_DIR/bindings.rs`. `src/bindings.rs` fait `include!(concat!(env!("OUT_DIR"), "/bindings.rs"))` avec `#![allow(non_camel_case_types, non_snake_case, non_upper_case_globals, dead_code)]`. Les classes C++ (`SharedMemoryLock`, `SharedMemoryUpdateWaiter`) sont exclues : on les réécrit en Task 3.
- [ ] **Step 3 : Ajouter un test** `bindings_sizes_are_sane` dans `src/lib.rs` : `size_of::<TelemInfoV01>() > 1000`, `size_of::<SharedMemoryObjectOut>() > 300_000`, `align_of::<TelemInfoV01>() <= 4`.
- [ ] **Step 4 : Lancer** `cargo test -p lmu-reader`. Attendu : PASS, y compris les tests `bindgen_test_layout_*` générés.
- [ ] **Step 5 : Vérifier** que `git status` ne montre aucun `.hpp` ni `bindings.rs` généré, puis commit (`bridge-rs/` sauf `target/`).

### Task 2 : Instantané du jeu (`Snapshot`)

**Files :**
- Create : `bridge-rs/crates/lmu-reader/src/snapshot.rs`
- Modify : `bridge-rs/crates/lmu-reader/src/lib.rs` (exports)

**Interfaces :**
- Consumes : bindings de Task 1.
- Produces :
  - `pub struct Snapshot` (contient un `Box<SharedMemoryObjectOut>` initialisé à zéro)
  - `Snapshot::new() -> Snapshot`
  - `Snapshot::apply_frame(&mut self, src: &SharedMemoryObjectOut)` : même logique que `CopySharedMemoryObj` du header (copie générique toujours ; scoring si `SME_UPDATE_SCORING`, seulement `mNumVehicles` véhicules et `scoringStreamSize` octets du flux ; télémétrie si `SME_UPDATE_TELEMETRY`, seulement `activeVehicles` ; chemins si `SME_ENTER`/`SME_EXIT`/`SME_SET_ENVIRONMENT`). Les pointeurs `mVehicle` et `mResultsStream` ne sont jamais copiés ni lus. `mNumVehicles` et `activeVehicles` sont bornés à `MAX_VEHICLES`.
  - `Snapshot::player_index(&self) -> Option<usize>` (`None` si `!playerHasVehicle`)
  - `Snapshot::telemetry(&self, idx: usize) -> Option<TelemInfoV01>` (copie ; `None` si `idx >= activeVehicles`)
  - `Snapshot::scoring_info(&self) -> ScoringInfoV01` (copie)
  - `Snapshot::vehicle_scoring(&self, idx: usize) -> Option<VehicleScoringInfoV01>` (copie ; `None` si `idx >= mNumVehicles`)
  - `Snapshot::vehicle_count(&self) -> usize`
  - `Snapshot::as_bytes(&self) -> &[u8]` et `Snapshot::from_bytes(&[u8]) -> Result<Snapshot, ReaderError>` (taille exacte exigée), pour la capture et le rejeu.
  - `pub enum ReaderError { GameNotRunning, BadSnapshotSize { expected: usize, got: usize }, Io(std::io::Error), Windows(String) }` (`thiserror`)
  - `lmu_reader::testing::SnapBuilder` (module derrière la feature `testing`, pour que `fbt-bridge` l'utilise dans ses tests via `dev-dependencies`) : construit un `SharedMemoryObjectOut` avec les événements voulus ; méthodes `player(idx)`, `session(kind_raw: i32, paused: bool)`, `lap(n: i32)`, `fuel(l: f64)`, `in_pits(bool)`, `speed_ms(f64)`, `steering(f64)`, `lap_dist(f64)`, `vehicles(n)`, `set_telem(idx, |&mut TelemInfoV01|)`, `set_scoring(idx, |&mut VehicleScoringInfoV01|)`, `build() -> Box<SharedMemoryObjectOut>`, `snapshot() -> Snapshot`.

- [ ] **Step 1 : Écrire les tests** dans `snapshot.rs` :
  - `scoring_not_copied_without_event` : source avec `mNumVehicles = 3` et aucun événement → `vehicle_count() == 0` après `apply_frame`.
  - `scoring_copied_with_event` : événement `SME_UPDATE_SCORING`, 3 véhicules, `mPlace` = 1,2,3 → `vehicle_scoring(2).unwrap().mPlace == 3` et `vehicle_scoring(3) == None`.
  - `telemetry_copied_only_for_active` : `SME_UPDATE_TELEMETRY`, `activeVehicles = 2`, `mGear` = 4 sur l'index 1 → `telemetry(1).unwrap().mGear == 4`, `telemetry(2) == None`.
  - `vehicle_count_is_clamped` : `mNumVehicles = 500` → `vehicle_count() == 104`, pas de panique.
  - `bytes_roundtrip` : `from_bytes(s.as_bytes())` redonne les mêmes octets ; `from_bytes(&[0; 10])` → `BadSnapshotSize`.
- [ ] **Step 2 : Lancer** `cargo test -p lmu-reader snapshot`. Attendu : FAIL (non défini).
- [ ] **Step 3 : Implémenter** `snapshot.rs` selon les interfaces.
- [ ] **Step 4 : Lancer** `cargo test -p lmu-reader`. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 3 : Lecture de la mémoire partagée (Windows), trait `GameSource`

**Files :**
- Create : `bridge-rs/crates/lmu-reader/src/source.rs` (trait + `FrameStatus`), `src/shm.rs` (Windows), `src/game_lock.rs`
- Test : `bridge-rs/crates/lmu-reader/tests/shm_fake_game.rs`

**Interfaces :**
- Consumes : `Snapshot`, `ReaderError`.
- Produces :
  - `pub enum FrameStatus { NewFrame, Timeout, LockBusy }`
  - `pub trait GameSource: Send { fn next_frame(&mut self, snap: &mut Snapshot, timeout: Duration) -> Result<FrameStatus, ReaderError>; }`
  - `pub struct ShmNames { pub data: String, pub hold_event: String, pub data_event: String, pub lock_data: String, pub lock_event: String }` avec `ShmNames::lmu()` = `LMU_Data`, `LMU_Data_HoldEvent`, `LMU_Data_DataEvent`, `LMU_SharedMemoryLockData`, `LMU_SharedMemoryLockEvent`.
  - `pub struct ShmSource` : `ShmSource::open(names: &ShmNames) -> Result<ShmSource, ReaderError>` (`GameNotRunning` si `OpenFileMappingW` échoue) ; implémente `GameSource`.
  - `GameLock` : réécriture de `SharedMemoryLock` du header (mémoire `LockData { waiters: i32, busy: i32 }`, `InterlockedCompareExchange` via `AtomicI32` sur la vue mappée) avec seulement `try_lock_spin(max_spins: u32) -> bool` et `unlock()` (remet `busy` à 0, `SetEvent` si `waiters > 0`). Ouvre la mémoire du verrou avec `CreateFileMappingW` comme le header, sans jamais appeler `Reset`.
- `next_frame` : attend `hold_event` puis `data_event` (chacun avec `timeout`) → `Timeout` ; sinon `try_lock_spin(1000)` → `LockBusy` si échec ; sinon `snap.apply_frame(vue)`, `unlock`, `NewFrame`. Si les événements n'existent pas à l'ouverture (ancienne version de LMU), mode repli : attendre 50 ms puis copier sous verrou, et `ShmSource::uses_fallback(&self) -> bool` renvoie `true`.

- [ ] **Step 1 : Écrire les tests** dans `tests/shm_fake_game.rs`. Chaque test crée un « faux jeu » avec des noms uniques (`ShmNames` suffixés par un UUID) : mapping de la taille de `SharedMemoryObjectOut`, deux événements à réinitialisation manuelle, mémoire de verrou.
  - `open_without_game_is_game_not_running` : `ShmSource::open` sur des noms inexistants → `Err(GameNotRunning)`.
  - `new_frame_is_copied` : le faux jeu écrit `activeVehicles = 1`, `mGear = 3`, événement `SME_UPDATE_TELEMETRY`, signale les deux événements → `NewFrame` et `snap.telemetry(0).unwrap().mGear == 3`.
  - `no_signal_is_timeout` : aucun signal → `Timeout` en ≤ 250 ms pour `timeout = 200 ms`.
  - `busy_lock_skips_frame` : le faux jeu met `busy = 1` puis signale → `LockBusy`, et `snap` est inchangé.
  - `game_gone_is_detected` (Review Focus 1) : le faux jeu est détruit (handles fermés) ; `next_frame` renvoie `Timeout`, puis `ShmSource::open` → `GameNotRunning`. La détection « jeu parti » elle-même (réouverture toutes les 2 s) est testée en Task 9.
- [ ] **Step 2 : Lancer** `cargo test -p lmu-reader --test shm_fake_game`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter** `source.rs`, `game_lock.rs`, `shm.rs`.
- [ ] **Step 4 : Lancer** `cargo test -p lmu-reader`. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 4 : API REST de LMU, capture et rejeu

**Files :**
- Create : `bridge-rs/crates/lmu-reader/src/rest.rs`, `src/replay.rs`, `examples/capture.rs`
- Test : fixtures JSON dans `bridge-rs/crates/lmu-reader/tests/fixtures/rest/`, `tests/rest.rs`, `tests/replay.rs`

**Interfaces :**
- Produces :
  - `pub struct RestData` (tous les champs `Option`) : `time_scale: Option<i64>`, `private_qualifying: Option<i64>`, `track_clock_time: Option<f64>`, `current_virtual_energy: Option<f64>`, `max_virtual_energy: Option<f64>`, `aero_damage: Option<f64>`, `brake_wear: Option<[f64; 4]>`, `suspension_damage: Option<[f64; 4]>`, `steering_wheel_range: Option<f64>`, `expected_fuel_consumption: Option<f64>`, `expected_virtual_energy_consumption: Option<f64>`, `penalty_time: Option<f64>`, `pit_stop_estimate: Option<PitStopEstimate>`, `stint_usage: Option<serde_json::Value>`, `forecast: Option<Forecast>` (`practice`, `qualify`, `race` : `Vec<ForecastNode { start_seconds, sky, temp_c, rain_chance }>`).
  - `pub struct RestPoller` : `RestPoller::new(base_url: &str) -> RestPoller` (client reqwest, délai 1 s) ; `async fn poll(&mut self, now: Instant) -> &RestData` interroge chaque route dont l'intervalle est écoulé ; `fn reset_session(&mut self)` force la relecture des routes non répétées.
  - Routes, clés et intervalles : copier les tables `TASKSET_LMU`, `LMU_*` et `COMMON_WEATHERFORECAST` de `LMU_BridgeV2-main/adapter/rf2_restapi.py` (lignes ~150-208) ; les fonctions de décodage `expected_usage`, `steerlock_to_number`, `export_wheels`, `stint_ve_usage`, `EstimatePitTime`, `forecast_rf2` sont dans `adapter/rf2_restapi.py` et `process/*.py`. Une route qui échoue ou dépasse 1 s laisse ses champs à `None`.
  - `pub struct ReplaySource` : `ReplaySource::from_file(path: &Path) -> Result<ReplaySource, ReaderError>` ; implémente `GameSource` en renvoyant chaque image enregistrée dans l'ordre, puis `Timeout` en boucle.
  - Format du fichier de capture : en-tête `b"FBTCAP01"`, `u32` taille d'un instantané, puis les images (`Snapshot::as_bytes`) à la suite, plus un fichier JSON voisin `<nom>.rest.json` avec les réponses REST brutes par route.
  - `examples/capture.rs` : `cargo run -p lmu-reader --example capture -- <fichier> <secondes>` enregistre depuis le vrai jeu.

- [ ] **Step 1 : Écrire les fixtures** (une réponse par route, construite à partir des clés des tables Python) et les tests :
  - `parses_repair_and_refuel` : fixture `RepairAndRefuel` → `current_virtual_energy == Some(…)`, `aero_damage == Some(…)`, `brake_wear` à 4 valeurs.
  - `missing_key_is_none` : `{}` pour `RepairAndRefuel` → tous ses champs `None`.
  - `slow_route_times_out` : `wiremock` avec un délai de 3 s → `poll` revient en < 1,5 s, champs `None`.
  - `non_repeating_routes_polled_once_per_session` : deux `poll` → une seule requête sur `/rest/sessions/weather` ; après `reset_session`, une seconde.
  - `replay_returns_frames_in_order` (`tests/replay.rs`) : fichier de 3 images avec `mGear` 1, 2, 3 → trois `NewFrame` avec ces valeurs, puis `Timeout`.
  - `replay_rejects_bad_header` : en-tête faux → `Err`.
- [ ] **Step 2 : Lancer** `cargo test -p lmu-reader --test rest --test replay`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter** `rest.rs`, `replay.rs`, `examples/capture.rs`.
- [ ] **Step 4 : Lancer** `cargo test -p lmu-reader`. Attendu : PASS. Si LMU est lancé, `cargo run -p lmu-reader --example capture -- captures/essai.fbtcap 60` produit un fichier ; les captures vont dans `bridge-rs/captures/` (ajouté au `.gitignore` : elles dérivent des données du jeu).
- [ ] **Step 5 : Commit.**

### Task 5 : Format des données (`protocol`)

**Files :**
- Create : `bridge-rs/crates/protocol/Cargo.toml`, `src/lib.rs`, `src/bridge.rs` (bridge → serveur), `src/server.rs` (serveur → bridge), `src/lap.rs` (tour d'analyse HTTP), `src/units.rs` (`Wheels<T> = [T; 4]`, docs des unités)
- Create : `bridge-rs/crates/protocol/bindings/` (TS générés, commités)

**Interfaces :**
- Produces :
  - `pub const PROTOCOL_VERSION: u16 = 1;`
  - `#[serde(tag = "t", rename_all = "snake_case")] pub enum BridgeMessage { Hello(Hello), Presence(Presence), Car(Car), Field(Field), Env(Env), SessionStarted(SessionStarted), LapCompleted(LapCompleted) }`
  - `Hello { protocol_version: u16, bridge_version: String, team_id: String, token: String }`
  - `Presence { state: DriverState, driver_name: String, vehicle_index: Option<u32>, session_kind: SessionKind }` ; `enum DriverState { Idle, Driving, Pit, Spectate }` ; `enum SessionKind { Test, Practice, Qualify, Warmup, Race }` (règle de `bridge_logic.py` : 1–4 practice, 5–8 qualify, 9 warmup, ≥ 10 race, sinon test).
  - `Car`, `Field`, `Env` : champs à établir d'après la spec 5.2, `Le-Mans-Strat-main/src/types/index.ts` et `engine/gameUpdate.ts`. Tout nombre lu du jeu est `Option<f32>`/`Option<f64>` ; les roues sont `Wheels<Option<f32>>`. `Field.vehicles: Vec<FieldVehicle>` (id, nom du pilote, voiture, classe, position, position de classe, tours, meilleur et dernier tour, écart au leader et à la voiture devant, aux stands, nombre d'arrêts, tours du relais en cours, x/z sur la carte).
  - `SessionStarted { session_id: String, kind: SessionKind, track: String, driver_name: String }`
  - `LapCompleted { session_id: String, lap: u32, lap_time: Option<f64>, fuel_used: Option<f64>, ve_used: Option<f64>, invalidated: bool, pit_lap: bool }`
  - `#[serde(tag = "t", rename_all = "snake_case")] pub enum ServerMessage { Welcome { active_driver: Option<String> }, ActiveDriverChanged { active_driver: Option<String> }, Rejected { reason: RejectReason, message: String }, Error { message: String } }` ; `enum RejectReason { NotMember, NotActiveDriver, BadVersion, BadToken }`
  - `LapUpload { session_id, lap, driver_name, lap_time: Option<f64>, invalidated: bool, avg_speed: f64, weather: Option<…>, samples: Vec<LapSample> }` ; `LapSample` reprend les canaux de `TelemetryRecorder` (`LMU_BridgeV2-main/lap_tracking.py`), avec des noms explicites (`distance`, `speed`, `throttle`…) et non plus des clés d'une lettre.
  - Tous les types : `#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]`, `#[ts(export, export_to = "../bindings/")]`.

- [ ] **Step 1 : Écrire les tests** dans `src/lib.rs` :
  - `hello_serializes_with_tag` : `serde_json::to_value(BridgeMessage::Hello(…))["t"] == "hello"`.
  - `roundtrip_every_message` : chaque variante de `BridgeMessage` et `ServerMessage` → JSON → égal à l'original.
  - `missing_value_is_null` : `Car` avec `rpm: None` → `json["rpm"].is_null()`.
  - `unknown_type_is_error` : `{"t":"nope"}` → `Err`.
  - `bindings_are_up_to_date` : exporte les types dans un dossier temporaire et compare au contenu de `bindings/` ; échoue avec « lancer `cargo test -p protocol export_bindings` et commiter » s'ils diffèrent. `export_bindings` est un test `#[ignore]` qui écrit `bindings/`.
- [ ] **Step 2 : Lancer** `cargo test -p protocol`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter** les types.
- [ ] **Step 4 : Lancer** `cargo test -p protocol -- --ignored export_bindings` puis `cargo test -p protocol`. Attendu : PASS, `bindings/*.ts` créés.
- [ ] **Step 5 : Commit** (types + `bindings/`).

### Task 6 : Application Tauri (squelette) et logique de course

**Files :**
- Create : `bridge-rs/app/package.json` (scripts `dev`, `build`, `test`, `tauri`), `vite.config.ts` (`root: "ui"`, `build.outDir: "../dist"`, port 1420), `tsconfig.json`, `tailwind.config.js`, `postcss.config.js`, `ui/index.html`, `ui/src/main.tsx` (écran vide « FBT Bridge »)
- Create : `bridge-rs/app/src-tauri/Cargo.toml` (crate `fbt-bridge`), `build.rs`, `tauri.conf.json` (identifiant `com.fbt.bridge`, `frontendDist: "../dist"`, `devUrl: "http://localhost:1420"`, fenêtre 420×640), `capabilities/default.json`, `icons/` (depuis `LMU_BridgeV2-main/Logo_Team_LMU_CARRE.ico`), `src/main.rs`, `src/lib.rs`
- Create : `src-tauri/src/rates.rs`, `src-tauri/src/convert.rs`, `src-tauri/src/race.rs`

**Interfaces :**
- Consumes : `Snapshot`, `RestData` (lmu-reader) ; `BridgeMessage` et ses types (protocol).
- Produces :
  - `rates.rs` : `pub const CAR: Duration = 50 ms; FIELD = 500 ms; ENV = 5 s; PRESENCE = 1 s; GAME_RETRY = 2 s; UI = 250 ms;` et `pub struct Scheduler` avec `Scheduler::due(&mut self, now: Instant) -> Due` où `Due { car: bool, field: bool, env: bool, presence: bool }` ; le premier appel rend tout dû.
  - `convert.rs` : `fn finite(x: f64) -> Option<f64>` ; `fn car(snap: &Snapshot, rest: &RestData, idx: usize) -> Option<Car>`, `fn field(snap: &Snapshot) -> Field`, `fn env(snap: &Snapshot, rest: &RestData) -> Env`, `fn session_kind(raw: i32) -> SessionKind`. Conversions d'unités : températures Kelvin → °C, vitesse m/s → km/h, énergie virtuelle → fraction 0–1.
  - `race.rs` : `pub struct RaceTracker` avec `RaceTracker::new(team_id: String) -> RaceTracker` et `fn update(&mut self, snap: &Snapshot, now_unix: u64) -> RaceEvents` où `RaceEvents { presence_state: DriverState, session_started: Option<SessionStarted>, lap_completed: Option<LapCompleted> }`. Règles :
    - état : `Driving` si le joueur a un véhicule et que le jeu est en course ; `Pit` si en plus `mInPits` ; `Spectate` si le jeu est en pause ; sinon `Idle` ;
    - nouvelle session si le type de session change ou si le n° de tour recule : émet `SessionStarted` avec `session_id = "<team_id>_<KIND>_<now_unix>"` et remet le suivi des tours à zéro ;
    - fin de tour quand `mLapNumber` augmente : `fuel_used = départ − arrivée` seulement si positif et sans passage aux stands, sinon `None` et `pit_lap = true` ; idem pour l'énergie ; `lap_time` = `mLastLapTime` du scoring s'il correspond déjà au tour fini, sinon `None` (pas d'attente active).

- [ ] **Step 1 : Initialiser l'app.** `npm install` dans `bridge-rs/app` (react, react-dom, @tauri-apps/api, @tauri-apps/cli, vite, @vitejs/plugin-react, typescript, tailwindcss, vitest, @testing-library/react, jsdom). Vérifier : `npm run tauri dev` ouvre une fenêtre « FBT Bridge ».
- [ ] **Step 2 : Écrire les tests** (dans chaque module, avec des `Snapshot` construits via `lmu_reader::testing::SnapBuilder` ; ajouter `lmu-reader = { path = "...", features = ["testing"] }` en `dev-dependencies`) :
  - `scheduler_first_call_all_due`, `scheduler_car_every_50ms_field_every_500ms` (avancer `now` de 50 ms × 10 → 10 `car`, 1 `field` après le premier tour).
  - `nan_becomes_none` : `mEngineRPM = NaN` → `car(...).unwrap().rpm == None`.
  - `kelvin_to_celsius` : température pneu 373,15 K → `Some(100.0)`.
  - `session_kind_mapping` : 0→Test, 1→Practice, 5→Qualify, 9→Warmup, 10→Race.
  - `lap_completed_with_fuel` : tour 3 → 4, carburant 50 → 47 → `fuel_used == Some(3.0)`, `pit_lap == false`.
  - `refuel_lap_has_no_fuel_used` (Review Focus 3) : 50 → 80 → `fuel_used == None`, `pit_lap == true`.
  - `lap_going_back_starts_new_session` (Review Focus 2) : tour 12 puis tour 0 → `session_started.is_some()`, `lap_completed.is_none()`.
  - `session_type_change_starts_new_session` : type 5 → 10 → nouveau `session_id` contenant `_RACE_`.
  - `pit_state` : `mInPits = true` en course → `DriverState::Pit`.
- [ ] **Step 3 : Lancer** `cargo test -p fbt-bridge`. Attendu : FAIL.
- [ ] **Step 4 : Implémenter** `rates.rs`, `convert.rs`, `race.rs`.
- [ ] **Step 5 : Lancer** `cargo test -p fbt-bridge`. Attendu : PASS.
- [ ] **Step 6 : Commit** (sans `node_modules/` ni `dist/`).

### Task 7 : Enregistrement des tours, file sur disque et envoi

**Files :**
- Create : `src-tauri/src/recorder.rs`, `src-tauri/src/lap_queue.rs`, `src-tauri/src/api.rs` (client HTTP du serveur)

**Interfaces :**
- Consumes : `Snapshot`, `LapUpload`, `LapSample` (protocol).
- Produces :
  - `recorder.rs` : `pub struct LapRecorder` ; `fn sample(&mut self, snap: &Snapshot, idx: usize)` (règles de `TelemetryRecorder` : un point si la distance a bougé de plus de 2 m, ou 0,5 m si |volant| > 0,15 ; rien sous 5 km/h ni aux stands ; 5000 points au plus) ; `fn finish_lap(&mut self, lap: &LapCompleted, driver_name: &str) -> Option<LapUpload>` (`None` si moins de 50 points).
  - `lap_queue.rs` : `pub struct LapQueue` ; `LapQueue::open(dir: PathBuf, max_bytes: u64, max_age: Duration) -> LapQueue` (ne renvoie pas d'erreur : un dossier inaccessible passe la file en mode désactivé et le signale via `fn last_error(&self) -> Option<String>`) ; `fn push(&mut self, lap: &LapUpload) -> Result<(), QueueError>` écrit `<session_id>_<lap>.json` (écriture dans un `.tmp` puis renommage) ; `fn pending(&self) -> Vec<PathBuf>` (du plus ancien au plus récent) ; `fn remove(&mut self, path: &Path)` ; `fn enforce_limits(&mut self, now: SystemTime) -> usize` supprime les plus anciens au-delà des plafonds et renvoie le nombre supprimé.
  - `api.rs` : `pub struct ServerApi` ; `ServerApi::new(base_url: &str) -> ServerApi` (reqwest rustls + certificats natifs) ; `async fn login(&self, user: &str, password: &str) -> Result<Session, ApiError>` (`POST /api/auth/login` → `{ token, user }`) ; `async fn my_lineups(&self, token: &str) -> Result<Vec<Lineup>, ApiError>` (`GET /api/my-lineups`) ; `async fn upload_lap(&self, token: &str, body: &[u8]) -> Result<(), ApiError>` (`POST /api/laps`, `Authorization: Bearer`). `enum ApiError { Unauthorized, Network(String), Server(u16, String) }`. `#[derive(Serialize, Deserialize, TS)] struct Session { token: String, username: String }` ; `struct Lineup { id: String, car_category: String, my_role: String }` (réponse actuelle de `/api/my-lineups` : `id`, `carCategory`, `myRole`).
  - `pub async fn run_uploader(queue: Arc<Mutex<LapQueue>>, api: ServerApi, token: watch::Receiver<Option<String>>, log: LogSink)` : envoie les fichiers en attente un par un, supprime après succès, attend 1 s doublée jusqu'à 30 s après un échec, s'arrête sur `Unauthorized`.

- [ ] **Step 1 : Écrire les tests** :
  - `recorder_skips_slow_and_pits` : vitesse 3 km/h → aucun point ; aux stands → aucun point.
  - `recorder_samples_finer_in_corners` : avancer de 1 m avec volant 0,5 → point ajouté ; volant 0 → pas de point.
  - `short_lap_is_not_uploaded` : 49 points → `finish_lap` renvoie `None`.
  - `queue_push_then_pending` : deux tours → `pending().len() == 2`, ordre respecté.
  - `queue_limits_drop_oldest` : `max_bytes` = taille de deux fichiers, trois tours → `enforce_limits` renvoie 1 et le plus ancien a disparu ; même chose avec un fichier daté de 8 jours.
  - `queue_unwritable_dir_disables_without_panic` (Review Focus 4) : `dir` pointe vers un fichier existant → `push` renvoie `Err`, `last_error().is_some()`, aucune panique.
  - `uploader_retries_then_deletes` (wiremock) : 500 puis 200 → le fichier est supprimé après le second essai.
  - `uploader_survives_restart` : fichier laissé dans le dossier, nouvelle `LapQueue` sur le même dossier → envoyé.
  - `login_unauthorized` : 401 → `ApiError::Unauthorized`.
- [ ] **Step 2 : Lancer** `cargo test -p fbt-bridge`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter** `recorder.rs`, `lap_queue.rs`, `api.rs`.
- [ ] **Step 4 : Lancer** `cargo test -p fbt-bridge`. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 8 : Liaison WebSocket avec le serveur

**Files :**
- Create : `src-tauri/src/link.rs`
- Test : `src-tauri/tests/link.rs` (serveur tokio-tungstenite dans le test)

**Interfaces :**
- Consumes : `BridgeMessage`, `ServerMessage`, `Hello`.
- Produces :
  - `pub enum LinkStatus { Connecting, Connected { active_driver: Option<String>, last_sent: Option<Instant> }, Backoff { retry_in: Duration }, PresenceOnly { active_driver: Option<String> }, Unauthorized, Stopped }`
  - `pub struct LinkHandle { pub tx: mpsc::Sender<BridgeMessage>, pub status: watch::Receiver<LinkStatus> }`
  - `pub fn spawn_link(ws_url: String, hello: Hello, log: LogSink) -> LinkHandle`. L'URL est `<serveur>/ws/bridge` avec `https` → `wss`.
  - Comportement : envoie `hello` en premier. Les messages reçus sur `tx` pendant une coupure sont jetés (canal borné à 64, `try_send` côté appelant). Sur `Rejected { NotActiveDriver }` → `PresenceOnly` : seuls `Presence`, `SessionStarted` et `LapCompleted` passent ; `ActiveDriverChanged` vers ce pilote → retour à `Connected`. Sur `Rejected { BadToken }` ou fermeture avec ce motif → `Unauthorized` et plus de reconnexion. Sur `Rejected { NotMember | BadVersion }` → plus de reconnexion, message dans les logs. Reconnexion : 1 s, ×2, plafond 30 s, remise à 1 s après un `Welcome`.
  - `pub struct LogSink` (clone, envoie des `LogLine { at: SystemTime, level: Level, text: String }` vers l'interface ; défini dans `src-tauri/src/log.rs`, créé ici).

- [ ] **Step 1 : Écrire les tests** :
  - `sends_hello_first` : le premier message reçu par le faux serveur est `hello` avec `protocol_version == 1`.
  - `reconnects_with_backoff` : le faux serveur ferme la connexion → statut `Backoff { retry_in: 1 s }`, puis 2 s au second échec.
  - `presence_only_when_not_active` : le faux serveur envoie `Rejected { NotActiveDriver }` ; le test envoie `Car` puis `Presence` → seul `presence` arrive. Après `ActiveDriverChanged` vers ce pilote, `car` arrive.
  - `bad_token_stops_link` (Review Focus 5) : `Rejected { BadToken }` → statut `Unauthorized`, et aucune nouvelle connexion dans les 3 s suivantes.
  - `drops_messages_while_disconnected` : serveur arrêté, 100 `Car` envoyés avec `try_send` → pas de blocage ; au retour, le premier message après `hello` n'est pas un vieux `car` mis en attente.
- [ ] **Step 2 : Lancer** `cargo test -p fbt-bridge --test link`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter** `link.rs` et `log.rs`.
- [ ] **Step 4 : Lancer** `cargo test -p fbt-bridge`. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 9 : Moteur (orchestration) et état pour l'interface

**Files :**
- Create : `src-tauri/src/engine.rs`, `src-tauri/src/config.rs`, `src-tauri/src/auth_store.rs`
- Test : `src-tauri/tests/engine_replay.rs`

**Interfaces :**
- Consumes : `GameSource`, `ShmSource`, `ShmNames`, `ReplaySource`, `RestPoller`, `Scheduler`, `convert::*`, `RaceTracker`, `LapRecorder`, `LapQueue`, `run_uploader`, `spawn_link`, `LogSink`.
- Produces :
  - `config.rs` : `#[derive(Serialize, Deserialize, Default)] pub struct Config { team_id: Option<String>, team_label: Option<String>, record_laps: bool, debug: bool, server_url: String }` ; `Config::load(dir: &Path) -> Config` (fichier absent ou illisible → défauts, et l'erreur va dans les logs) ; `Config::save(&self, dir: &Path) -> io::Result<()>`.
  - `auth_store.rs` : `pub trait TokenStore: Send + Sync { fn get(&self) -> Option<String>; fn set(&self, token: &str) -> Result<(), String>; fn clear(&self); }`, avec `KeyringStore` (service `fbt-bridge`, compte `token`) et `MemoryStore` pour les tests.
  - `engine.rs` : `pub struct Engine` ; `Engine::start(source_factory: Box<dyn Fn() -> Result<Box<dyn GameSource>, ReaderError> + Send>, cfg: Config, token: String, driver_label: String, log: LogSink) -> Engine` ; `fn stop(self)` ; `fn ui_state(&self) -> watch::Receiver<UiState>`.
  - Fil de lecture dédié (thread, pas tokio) : `next_frame` avec `timeout = 200 ms`. Après 2 s sans nouvelle image, le jeu est considéré parti : la source est fermée, puis `source_factory()` est rappelée toutes les 2 s (`GAME_RETRY`). Les messages passent par `Scheduler`, `RaceTracker`, `convert`, puis `LinkHandle.tx.try_send`. `RestPoller` tourne dans une tâche tokio et partage son dernier `RestData` via `watch`.
  - `enum GameStatus { NotRunning, NoFrames, InMenu, OnTrack }` ; `enum ServerStatus { Connecting, Connected, Retrying { in_s: u32 }, PresenceOnly, Unauthorized, Refused { message: String } }` (traduit depuis `LinkStatus`) ; `struct DriverStatus { state: DriverState, active_driver: Option<String>, me_active: bool }`.
  - `#[derive(Serialize, Clone, TS)] pub struct UiState { game: GameStatus, server: ServerStatus, driver: DriverStatus, position: Option<u32>, class_position: Option<u32>, class_name: Option<String>, lap: Option<u32>, stint_laps: Option<u32>, fuel_l: Option<f32>, ve_fraction: Option<f32>, last_lap_time: Option<f64>, last_lap_fuel: Option<f64>, track: Option<String>, session: Option<SessionKind>, record_laps: bool, laps_pending: usize, last_packet_age_ms: Option<u64> }`. Publiée au plus toutes les 250 ms. Exportée en TS dans `app/ui/src/bindings/`.

- [ ] **Step 1 : Écrire les tests** dans `tests/engine_replay.rs`. Une capture synthétique (3 s à 60 images/s, joueur au volant, un passage de tour) est construite en code avec `SnapBuilder`, puis rejouée via `ReplaySource` vers un faux serveur WebSocket.
  - `sends_expected_rates` : sur 3 s, le faux serveur reçoit 1 `hello`, entre 50 et 70 `car`, entre 5 et 8 `field`, au moins 1 `env`, 2 ou 3 `presence`.
  - `lap_completed_reaches_server_and_queue` : `record_laps = true` → un `lap_completed` reçu et un fichier dans la file (dossier temporaire).
  - `game_lost_then_back` (Review Focus 1) : la fabrique renvoie une source qui donne `Timeout` en boucle, puis `GameNotRunning` deux fois, puis une `ReplaySource` → `UiState.game` passe par « en pause / plus d'images », puis « jeu non lancé », puis « en course », sans panique.
  - `ui_state_throttled` : sur 1 s, au plus 5 publications de `UiState`.
- [ ] **Step 2 : Lancer** `cargo test -p fbt-bridge --test engine_replay`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter** `config.rs`, `auth_store.rs`, `engine.rs`.
- [ ] **Step 4 : Lancer** `cargo test -p fbt-bridge`. Attendu : PASS.
- [ ] **Step 5 : Commit.**

### Task 10 : Interface (écrans, commandes Tauri, zone de notification)

**Files :**
- Create : `src-tauri/src/commands.rs` ; modifier `src-tauri/src/lib.rs` (enregistrement des commandes, tray, single-instance)
- Create : `app/ui/src/App.tsx`, `ui/src/theme.css`, `ui/src/api.ts` (wrappers `invoke`/`listen` typés), `ui/src/screens/Login.tsx`, `TeamPicker.tsx`, `Race.tsx`, `Logs.tsx`, `Settings.tsx`, `ui/src/components/StatusRow.tsx`, `ui/src/format.ts`
- Test : `app/ui/src/format.test.ts`, `app/ui/src/screens/*.test.tsx`

**Interfaces :**
- Consumes : `ServerApi`, `TokenStore`, `Config`, `Engine`, `UiState`, `LogLine`.
- Produces — commandes Tauri (`#[tauri::command]`, erreurs renvoyées en `String` lisible en français) :
  - `login(username: String, password: String) -> Result<(), String>` (stocke le jeton, ne garde pas le mot de passe)
  - `logout() -> ()` (arrête le moteur, efface le jeton)
  - `list_teams() -> Result<Vec<Lineup>, String>`
  - `choose_team(team_id: String, label: String) -> Result<(), String>` (sauvegarde la config, démarre le moteur)
  - `get_boot_state() -> BootState` où `BootState { logged_in: bool, team: Option<(String, String)>, config: Config, version: String }`
  - `set_options(record_laps: bool, debug: bool, server_url: String) -> Result<(), String>`
  - événements : `ui-state` (`UiState`), `log` (`LogLine`), `auth-expired` (le lien est passé à `Unauthorized`).
- Écrans conformes à la spec 5.4 (croquis de l'écran Course compris). Chaque voyant = couleur + texte. `format.ts` : `formatLapTime(s: number | null) -> "3:31.442" | "—"`, `formatAge(ms) -> "0,2 s"`, `formatFuel(l) -> "41,2 L"`, `formatPercent(f) -> "63 %"`.
- Écran Logs : 500 lignes au plus en mémoire, filtre par niveau (info, avertissement, erreur, debug), bouton « Copier ». En mode debug, le moteur envoie toutes les 3 s une ligne `debug` contenant le dernier message de chaque type en JSON.
- Fermer la fenêtre la masque (icône près de l'horloge, menu « Ouvrir » / « Quitter ») ; une seconde instance ramène la première au premier plan.

- [ ] **Step 1 : Écrire les tests** :
  - `format.test.ts` : `formatLapTime(211.442) === "3:31.442"`, `formatLapTime(null) === "—"`, `formatAge(200) === "0,2 s"`, `formatFuel(41.23) === "41,2 L"`, `formatPercent(0.634) === "63 %"`.
  - `Login.test.tsx` : `invoke` simulé qui rejette avec « Mauvais mot de passe » → le message s'affiche et le champ mot de passe est vidé.
  - `Race.test.tsx` : `UiState` avec serveur en `PresenceOnly` → la ligne « Pilote » affiche le nom du pilote actif et le texte « en attente (un autre pilote roule) ».
  - `App.test.tsx` : événement `auth-expired` → l'écran Connexion s'affiche.
  - `Logs.test.tsx` : 600 lignes reçues → 500 affichées ; filtre « erreur » → seules les erreurs restent.
- [ ] **Step 2 : Lancer** `npm test` dans `bridge-rs/app`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter** les commandes, le tray et les écrans.
- [ ] **Step 4 : Lancer** `npm test` et `cargo test -p fbt-bridge`. Attendu : PASS. Puis `npm run tauri dev` : l'écran Connexion s'affiche ; avec un serveur injoignable, l'erreur est lisible et l'app ne se fige pas.
- [ ] **Step 5 : Commit.**

### Task 11 : Mise à jour automatique, build de l'exe, validation en jeu

**Files :**
- Modify : `app/src-tauri/tauri.conf.json` (plugin updater : `endpoints: ["https://github.com/AApoLLoo/LMU_Tel_Renewed/releases/latest/download/latest.json"]`, clé publique), `src-tauri/src/lib.rs` (vérification au démarrage, installation seulement sur confirmation et si `UiState.driver` n'est pas « au volant »)
- Modify : `bridge-rs/README.md` (génération des clés avec `npm run tauri signer generate`, clé privée hors du repo, variable `TAURI_SIGNING_PRIVATE_KEY`, commande de build, publication d'une release)

- [ ] **Step 1 : Générer la clé de signature** hors du repo (`%USERPROFILE%\.fbt-bridge\updater.key`), mettre la clé publique dans `tauri.conf.json`.
- [ ] **Step 2 : Écrire le test** `update_blocked_while_driving` (Rust) : la fonction `can_install_update(state: &UiState) -> bool` renvoie `false` quand le pilote est au volant et `true` sinon.
- [ ] **Step 3 : Implémenter** la vérification et `can_install_update`. Lancer `cargo test -p fbt-bridge`. Attendu : PASS.
- [ ] **Step 4 : Build** : `npm run tauri build` dans `bridge-rs/app`. Attendu : un exe dans `src-tauri/target/release/` (ou `bridge-rs/target/release/`) de 15 Mo au plus, et un installeur NSIS.
- [ ] **Step 5 : Validation manuelle avec LMU** (essais, puis une course courte) :
  - lancer `cargo run -p lmu-reader --example capture -- captures/reel.fbtcap 120` et vérifier que `cargo test` passe aussi avec cette capture rejouée (ajouter un test `#[ignore]` `replay_real_capture` qui lit `captures/reel.fbtcap` si le fichier existe) ;
  - l'écran Course affiche la même position, le même carburant et le même dernier tour que le jeu ;
  - CPU de `fbt-bridge.exe` < 1 % dans le Gestionnaire des tâches pendant 5 min de roulage ;
  - quitter LMU en roulant : le voyant Jeu passe à « jeu non lancé » en moins de 5 s, sans plantage.
  Noter les résultats dans `bridge-rs/README.md` (section « Validation »).
- [ ] **Step 6 : Commit.**
