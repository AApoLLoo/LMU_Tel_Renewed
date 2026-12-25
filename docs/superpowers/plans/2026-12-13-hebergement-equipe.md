# Hébergement par l'équipe : plan d'action

> **Mis à jour le 2026-12-25** par [les trois modes](/docs/superpowers/specs/2026-12-25-trois-modes-design.md), qui l'emporte en cas de désaccord.

> **Pour les agents :** sous-skill requis : superpowers:subagent-driven-development (recommandé) ou superpowers:executing-plans pour exécuter ce plan tâche par tâche. Les étapes utilisent des cases à cocher (`- [ ]`).

**But :** remplacer le serveur loué par une grappe de PC de l'équipe (au moins 3 nœuds). Ces nœuds élisent un hôte à la majorité, gardent chacun une copie complète, et basculent seuls si l'hôte tombe.

**Architecture :**
- Le serveur `nmfs-server` passe sur SQLite, avec deux dossiers : la base et les tours.
- Toute écriture devient une `Command`, que l'algorithme Raft (`openraft`) réplique à la majorité avant de l'appliquer sur chaque nœud.
- Les nœuds communiquent par des tunnels Cloudflare sortants. Les non-hôtes relaient les requêtes à l'hôte.
- L'appli du bridge embarque le nœud, et un écran « Hébergement » le pilote.

**Stack :** Rust 2024, axum 0.8, sqlx 0.9 (feature `sqlite`), openraft, Tauri 2 (avec `tauri-plugin-dialog`), React 19 et Vitest pour l'interface du bridge, `cloudflared` livré en sidecar.

**Spec :** [docs/superpowers/specs/2026-12-13-hebergement-equipe-design.md](../specs/2026-12-13-hebergement-equipe-design.md)

## Contraintes globales

- **Commits :**
  - Ajouter les fichiers en nommant chaque chemin, jamais `git add -A`. La suppression de `.gitignore` en cours, `lmu-server/` et `.superpowers/` ne sont pas à nous.
  - Messages : « Server: … », « Bridge: … », « Site: … » ou « Docs: … », terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Langue :** les textes visibles sont en français, les commentaires du code en anglais, comme dans le code actuel.
- **Valeurs variables :** aucune valeur qui varie d'un nœud à l'autre dans `apply`. L'hôte fixe l'heure, les hachages, la compression et le seuil de rétention dans la commande.
- **Réponses positives :** aucune n'est envoyée avant la validation par la majorité. Cela vaut pour le 201 des traces et l'accusé `LapStored`.
- **Secrets :** la clé de grappe, le secret JWT et les jetons de tunnel ne vont jamais dans les journaux.
- **Pas de push** sans l'accord de l'équipe.

## Points à surveiller

Ces cinq risques ne sont couverts naturellement par aucun test de tâche. Chacun a son test, ajouté à la tâche qui le concerne :

1. **Un hôte coupé du reste de la grappe, mais encore joignable par le public**, accepte une écriture. Attendu : elle échoue (503) au lieu d'être confirmée. Test `partitioned_leader_cannot_ack` (tâche 5).
2. **Cloudflare envoie une requête à un nœud qui ne connaît pas encore d'hôte**, juste après une panne. Attendu : un 503 avec `Retry-After`, puis le client réessaie. Test `no_leader_503_retry_after` (tâche 5).
3. **Deux nœuds divergent après plusieurs bascules**, à cause d'une valeur qui varie dans `apply`. Attendu : les bases sont identiques. Test `dumps_identical_after_failovers` (tâche 4).
4. **Un nouveau nœud reçoit l'instantané d'une grappe avec des Go de traces.** Attendu : un transfert en flux, avec une mémoire bornée. Test `snapshot_streams_traces` (tâche 8).
5. **Le PC du pilote actif est aussi un nœud.** Attendu : les instantanés n'ont jamais lieu sur ce PC pendant qu'il roule, et l'appli reste fluide. Test `no_snapshot_while_driving` (tâche 10).

---

### Tâche 1 : exporter les données du serveur actuel (Postgres)

À faire **avant** de toucher à Postgres. Cette version sera déployée une dernière fois sur le serveur loué pour en sortir les données.

**Fichiers :**
- Modifier `bridge-rs/server/src/cli.rs` et `bridge-rs/server/src/main.rs`
- Test : `bridge-rs/server/tests/cli.rs`

**Interfaces :**
- Produit `nmfs-server export <fichier>`. Le fichier est en JSON Lines, une ligne par enregistrement : `{"table": "...", "row": {...}}`.
  - Les tables sont exportées dans cet ordre : users, teams, team_members, sessions, laps, lap_traces, strategies, chat_messages, track_outlines.
  - Les traces sortent avec `samples_gz` en base64.
- La tâche 11 consomme ce format.

- [ ] **Étape 1 : écrire le test.** `export_writes_every_table_in_order` :
  - crée un compte, une équipe, une séance, un tour, une trace, une stratégie, un message et un tracé ;
  - lance l'export ;
  - vérifie l'ordre des tables et une ligne de chaque ;
  - vérifie que `samples_gz` décodé est identique à l'envoi.
- [ ] **Étape 2 :** `cargo test -p nmfs-server --test cli export` → ÉCHEC, car la commande n'existe pas.
- [ ] **Étape 3 : implémenter `export(db: &PgPool, out: &Path) -> anyhow::Result<u64>`**, qui renvoie le nombre de lignes. Lire table par table et écrire au fil de l'eau, sans tout charger en mémoire.
- [ ] **Étape 4 :** le même test → RÉUSSITE. Puis `cargo test -p nmfs-server` → tout passe.
- [ ] **Étape 5 :** commit « Server: export of every table to JSON Lines, to leave the rented server ».

### Tâche 2 : le serveur sur SQLite, avec deux dossiers

**Fichiers :**
- Remplacer `bridge-rs/server/migrations/*` par un nouveau `0001_init.sql` pour SQLite. Les dates deviennent des entiers en ms, le JSON du texte, et `samples_gz` disparaît de la table.
- Modifier :
  - `server/src/db.rs`, `config.rs` et `lib.rs` (`AppState.db: SqlitePool`) ;
  - toutes les requêtes de `http/*.rs`, `hub/team.rs`, `auth.rs`, `teams.rs`, `cli.rs` et `retention.rs` ;
  - `server/Cargo.toml` : feature `sqlite` au lieu de `postgres`. Garder `postgres` seulement derrière une feature `export` pour la tâche 1.
- Créer `server/src/traces.rs`.
- Tests : `server/tests/common/mod.rs`, qui crée des dossiers temporaires au lieu d'un Postgres embarqué, et tous les tests existants.

**Interfaces :**
- Configuration : `NMFS_DB_DIR` et `NMFS_TRACES_DIR` remplacent `DATABASE_URL`. `Config { db_dir: PathBuf, traces_dir: PathBuf, .. }`.
- `traces::write(dir: &Path, session: &str, lap: i32, gz: &[u8]) -> io::Result<()>` écrit dans un fichier temporaire, puis le renomme.
- `traces::read(dir, session, lap) -> io::Result<Option<Vec<u8>>>`.
- `traces::remove_before(dir, cutoff_ms) -> io::Result<u64>`.
- La colonne `lap_traces.has_samples` (booléen) remplace le test `samples_gz IS NOT NULL`.

- [ ] **Étape 1 : réécrire le test de `health`.** La liste des tables est inchangée, plus le fichier `nmfs.db` présent dans `NMFS_DB_DIR`. Ajouter les tests :
  - `trace_files_written_under_traces_dir` : après l'envoi d'un tour, `<traces>/<séance>/<tour>.json.gz` existe ;
  - `retention_removes_trace_files_keeps_summary`.
- [ ] **Étape 2 :** `cargo test -p nmfs-server` → ÉCHEC (compilation).
- [ ] **Étape 3 : porter les requêtes.**
  - `now()` devient une heure en ms passée en paramètre.
  - `to_timestamp` et `extract(epoch)` disparaissent.
  - `FOR UPDATE` est retiré : SQLite sérialise les écritures.
  - `lower()` et `ON CONFLICT ... DO UPDATE ... WHERE` restent.
- [ ] **Étape 4 :** `cargo test -p nmfs-server` → tous les tests existants et les nouveaux passent.
- [ ] **Étape 5 :** commit « Server: SQLite in a chosen folder, lap traces as files in another ».

### Tâche 3 : toute écriture devient une commande

**Fichiers :**
- Créer `server/src/store/mod.rs` et `server/src/store/command.rs`.
- Modifier les 17 endroits qui écrivent : `http/accounts.rs`, `http/teams.rs`, `http/laps.rs`, `hub/team.rs`, `cli.rs` et `retention.rs`.
- Test : `server/tests/store.rs`.

**Interfaces (produites, utilisées par les tâches 4 à 11) :**
```rust
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub enum Command {
    CreateUser { username: String, password_hash: String, at_ms: i64 },
    SetAdmin { username: String, admin: bool },
    SetPassword { username: String, password_hash: String },
    CreateTeam { id: String, password_hash: Option<String>, leader: i64, at_ms: i64 },
    JoinTeam { team: String, user: i64 },
    SetRole { team: String, user: i64, role: TeamRole },
    RemoveMember { team: String, user: i64 },
    DeleteTeam { id: String },
    UpsertSession { id: String, team: String, kind: String, track: String, started_ms: i64 },
    DeleteSession { id: String },
    RecordLap { /* colonnes de laps */ },
    StoreTrace { session: String, lap: i32, uploaded_by: i64, driver_name: String, lap_time: Option<f64>,
                 invalidated: bool, avg_speed_kmh: f64, sample_count: i32, samples_gz: Vec<u8>,
                 outline: Option<serde_json::Value>, at_ms: i64 },
    EditStrategy { team: String, base_version: i64, plan: serde_json::Value, edited_by: String, at_ms: i64 },
    PostChat { team: String, author: String, text: String, at_ms: i64 },
    ClearTracesBefore { cutoff_ms: i64 },
    SetSetting { key: String, value: serde_json::Value },
}
pub enum Applied { Done, Created(Option<i64>), Inserted(bool), Strategy(Result<StrategyDoc, EditError>), Chat { id: i64, at_ms: i64 } }
pub async fn apply(db: &SqlitePool, traces: &Path, cmd: &Command) -> anyhow::Result<Applied>;
pub async fn dump(db: &SqlitePool, traces: &Path) -> anyhow::Result<String>; // tri stable, pour comparer deux nœuds
#[async_trait] pub trait Store: Send + Sync { async fn write(&self, cmd: Command) -> Result<Applied, WriteError>; }
pub enum WriteError { NotLeader { leader: Option<String> }, NoQuorum, Apply(anyhow::Error) }
pub struct LocalStore { db: SqlitePool, traces: PathBuf } // applique directement : un seul nœud, et les tests
```
`AppState` gagne `store: Arc<dyn Store>`. La vérification de version de `EditStrategy` se fait **dans `apply`**, ce qui garantit le même résultat sur tous les nœuds.

- [ ] **Étape 1 : écrire les tests.**
  - `same_commands_give_identical_dumps` : 30 commandes variées appliquées à deux bases neuves donnent deux `dump` identiques.
  - `edit_strategy_conflict_decided_in_apply`.
  - `store_trace_keeps_fastest_outline` : reprend le test du tracé de `laps.rs`.
- [ ] **Étape 2 :** `cargo test -p nmfs-server --test store` → ÉCHEC.
- [ ] **Étape 3 : implémenter `apply`, `dump` et `LocalStore`.** Remplacer chaque écriture directe par `state.store.write(cmd)`. Le hachage argon2 et la compression gzip ont lieu **avant** la commande.
- [ ] **Étape 4 :** `cargo test -p nmfs-server` → tout passe, y compris les tests HTTP et WS existants.
- [ ] **Étape 5 :** commit « Server: every write is a command applied the same way on any node ».

### Tâche 4 : le vote à la majorité (Raft) entre nœuds

**Fichiers :**
- Créer :
  - `server/src/cluster/mod.rs` : `Cluster`, `NodeId = u64`, `NodeInfo { addr: String }` ;
  - `cluster/log.rs` : le journal, dans `raft.db` du dossier Base ;
  - `cluster/state_machine.rs` : enveloppe `apply`, et fait les instantanés de la base avec `VACUUM INTO` et de la liste des traces ;
  - `cluster/network.rs` : client HTTP vers `/raft/append`, `/raft/vote` et `/raft/snapshot` ;
  - `cluster/routes.rs` : les routes `/raft/*`, protégées par l'en-tête `Authorization: Cluster <clé>`.
- Modifier `server/Cargo.toml` : ajouter `openraft` (dernière version stable, à figer dans le lockfile).
- Test : `server/tests/cluster.rs`, qui lance 3 nœuds dans le même processus, sur des ports locaux et des dossiers temporaires.

**Interfaces :**
- `ClusterStore` implémente `Store`. Sa méthode `write` appelle `raft.client_write(cmd)` et attend que la commande soit appliquée localement.
- `Cluster::start(cfg: ClusterConfig) -> anyhow::Result<Cluster>`, avec `ClusterConfig { id: NodeId, db_dir, traces_dir, key: String, peers: BTreeMap<NodeId, NodeInfo>, heartbeat_ms: 250, election_ms: (1000, 2000) }`.
- `Cluster::status() -> ClusterStatus { me: NodeId, leader: Option<NodeId>, term: u64, voters: Vec<(NodeId, NodeState { online: bool, lag: u64 })> }`.

- [ ] **Étape 1 : écrire les tests.**
  - `three_nodes_elect_one_leader` ;
  - `write_on_leader_applied_on_every_node` ;
  - `leader_killed_new_leader_within_3s_and_writes_continue` ;
  - `old_leader_back_rejoins_as_follower_and_catches_up` ;
  - `minority_cannot_write` : avec 2 nœuds sur 3 arrêtés, l'écriture renvoie `NoQuorum` en moins de 5 s ;
  - `bad_cluster_key_401` ;
  - `dumps_identical_after_failovers` (point à surveiller 3) : 3 bascules successives, avec des écritures entre chacune, puis `dump` égal sur les 3 nœuds.
- [ ] **Étape 2 :** `cargo test -p nmfs-server --test cluster` → ÉCHEC.
- [ ] **Étape 3 : implémenter les adaptateurs openraft.** Un journal persistant, avec `fsync` avant de répondre au vote. Un état appliqué, avec `apply` de la tâche 3. Un réseau HTTP.
- [ ] **Étape 4 :** les tests de `cluster` passent 5 fois de suite. Lancer `cargo test -p nmfs-server --test cluster -- --test-threads=1` en boucle, pour repérer les tests instables.
- [ ] **Étape 5 :** commit « Server: nodes elect a host by majority and replicate every command ».

### Tâche 5 : tout passe par l'hôte (relais et disponibilité)

**Fichiers :**
- Créer `server/src/cluster/proxy.rs`.
- Modifier `server/src/lib.rs` (une couche devant toutes les routes publiques) et `hub/team.rs` (`Hub::reset()`).
- Test : `server/tests/cluster_proxy.rs`.

**Interfaces :**
- Une couche axum `leader_only`. Si ce nœud est l'hôte, la requête passe. Si un autre nœud est hôte, la requête est relayée vers son adresse de nœud, y compris pour la mise à niveau WebSocket et le flux qui suit. S'il n'y a pas d'hôte, la réponse est `503` avec `Retry-After: 1`.
- Quand un nœud devient hôte, il attend l'application du journal validé, puis appelle `hub.reset()`. Ensuite seulement, `leader_only` le laisse servir.
- `/health` renvoie `{ ok, role: "leader"|"follower"|"candidate", leader, term }`.

- [ ] **Étape 1 : écrire les tests.**
  - `follower_proxies_http_to_leader` ;
  - `follower_proxies_ws_site_snapshot_and_events` ;
  - `no_leader_503_retry_after` (point à surveiller 2) ;
  - `after_failover_site_reconnects_and_gets_strategy` ;
  - `partitioned_leader_cannot_ack` (point à surveiller 1) : on coupe le réseau de l'hôte vers les autres nœuds, on lui envoie une trace directement, et on vérifie qu'il ne renvoie jamais 201 et qu'il finit par répondre 503.
- [ ] **Étape 2 :** ÉCHEC.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 :** `cargo test -p nmfs-server` → tout passe.
- [ ] **Étape 5 :** commit « Server: any node serves the team by relaying to the elected host ».

### Tâche 6 : accusé de réception des tours en direct

**Fichiers :**
- Modifier :
  - `bridge-rs/crates/protocol/src/*.rs` : `ServerMessage::LapStored { session_id: String, lap: u32 }`, puis régénérer les bindings TS (`export_all`) ;
  - `server/src/hub/team.rs` : envoyer `LapStored` après le `write` ;
  - `bridge-rs/app/src-tauri/src/link.rs` et `race.rs` : garder les tours sans accusé, et les renvoyer après une reconnexion.
- Tests : `server/tests/ws_bridge.rs` et les tests unitaires de `link.rs`.

- [ ] **Étape 1 : écrire les tests.**
  - `live_lap_acked_after_commit` (serveur) ;
  - `duplicate_live_lap_ignored_and_acked` (serveur) ;
  - `unacked_live_lap_resent_after_reconnect` (bridge) ;
  - `acked_lap_not_resent` (bridge).
- [ ] **Étape 2 :** ÉCHEC.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 :** `cargo test --workspace` → tout passe.
- [ ] **Étape 5 :** commit « Bridge, Server: a live lap is kept until the team's majority has it ».

### Tâche 7 : hôte attitré et passage de main

**Fichiers :**
- Modifier `server/src/cluster/mod.rs` : une boucle `prefer_host`, sur l'hôte, toutes les secondes.
- Créer la route `/cluster/pass-host`, réservée aux nœuds (clé de grappe).
- Test : `server/tests/cluster.rs`.

**Interfaces :**
- Le réglage `preferred_host` est une commande `SetSetting`.
- Sur l'hôte, si le nœud attitré est un autre nœud, en ligne et à jour (retard = 0), l'hôte lui transfère la main. Si la version d'openraft retenue n'a pas de transfert, l'hôte arrête ses battements et demande au nœud attitré de lancer une élection. Noter ce choix dans le journal d'exécution.
- `Cluster::pass_host(to: NodeId) -> Result<(), WriteError>`.

- [ ] **Étape 1 : écrire les tests.**
  - `leadership_returns_to_preferred_host_when_back` ;
  - `pass_host_moves_leadership_without_failed_write` : des écritures continues pendant le passage, aucune ne doit échouer ;
  - `preferred_host_offline_keeps_current_leader`.
- [ ] **Étape 2 :** ÉCHEC.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 :** les tests passent.
- [ ] **Étape 5 :** commit « Server: the chosen host gets the lead back; passing the host moves it ».

### Tâche 8 : créer la grappe, y entrer, en sortir

**Fichiers :**
- Créer `server/src/cluster/join.rs` et les routes `/cluster/join` et `/cluster/remove`.
- Modifier `cluster/state_machine.rs` : instantané en flux.
- Test : `server/tests/cluster_join.rs`.

**Interfaces :**
- ```rust
  JoinCode { cluster_id: String, key: String, jwt_secret: String, public_tunnel_token: String, nodes: Vec<(NodeId, String)> }
  ```
  Le code est encodé en base64url(JSON). `JoinCode::encode/decode`.
- `Cluster::create(first: NodeConfig) -> (Cluster, JoinCode)`.
- `Cluster::join(code, NodeConfig) -> Cluster`. Le nouveau nœud entre d'abord en apprenant, reçoit la copie, puis devient votant.
- `Cluster::remove(id)`.

- [ ] **Étape 1 : écrire les tests.**
  - `joining_node_catches_up_then_votes` ;
  - `removed_node_stops_voting_and_serving` ;
  - `status_warns_under_three_voters` ;
  - `join_code_roundtrip_and_bad_code_rejected` ;
  - `snapshot_streams_traces` (point à surveiller 4) : 200 traces de 2 Mo. Vérifier que la mémoire du processus reste sous 200 Mo pendant l'installation, en lisant la mémoire résidente avec `sysinfo`.
- [ ] **Étape 2 :** ÉCHEC.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 :** les tests passent.
- [ ] **Étape 5 :** commit « Server: a cluster is created with a join code; nodes join after catching up ».

### Tâche 9 : les tunnels Cloudflare

**Fichiers :**
- Créer `server/src/cluster/tunnel.rs`.
- Modifier :
  - `bridge-rs/app/src-tauri/tauri.conf.json` : `externalBin: ["binaries/cloudflared"]` ;
  - le script de build, pour télécharger la version épinglée de `cloudflared` pour Windows x64.
- Créer la procédure unique côté Cloudflare dans `docs/hebergement.md` : le tunnel public, un tunnel par nœud, les noms d'hôte et l'ingress vers `http://localhost:<port>`.
- Test : les tests unitaires de `tunnel.rs`, avec un faux binaire.

**Interfaces :**
- `Tunnel::spawn(bin: PathBuf, token: String) -> Tunnel`. La commande lancée est `cloudflared tunnel --no-autoupdate run --token <t>`. Le tunnel est relancé avec une attente progressive : 1 s, 2 s, 4 s, au plus 30 s.
- `Tunnel::state() -> TunnelState { Starting, Up, Down { since } }`.
- `Tunnel::stop()`, qui arrête le processus.
- Le jeton n'apparaît jamais dans les journaux.

- [ ] **Étape 1 : écrire les tests.**
  - `restarts_after_exit_with_backoff` ;
  - `stop_kills_child` ;
  - `token_not_logged`.
- [ ] **Étape 2 :** ÉCHEC.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 :** les tests passent.
- [ ] **Étape 5 :** commit « Server: each node keeps its Cloudflare tunnels up ».

### Tâche 10 : l'écran « Hébergement » dans le bridge

**Fichiers :**
- Modifier `bridge-rs/app/src-tauri/Cargo.toml` : ajouter `nmfs-server` et `tauri-plugin-dialog`.
- Créer `app/src-tauri/src/hosting.rs`.
- Modifier `commands.rs` et `config.rs` : `HostingConfig { enabled, node_id, db_dir, traces_dir, join_code }`, persistée.
- Créer `app/ui/src/screens/Hosting.tsx`, et l'ajouter à la navigation.
- Tests : les tests Rust de `hosting.rs` et `app/ui/src/screens/hosting.test.tsx`.

**Interfaces (commandes Tauri) :**
- `hosting_status() -> HostingStatus` : rôle, adresse publique, nœuds (état et retard), dossiers, avertissement sous 3 votants.
- `hosting_create()`.
- `hosting_join(code)`.
- `hosting_set_dirs(db_dir, traces_dir)` : arrête le nœud, copie les données, vérifie la copie, bascule, puis supprime l'ancien emplacement seulement après vérification.
- `hosting_pass(to)`.
- `hosting_remove(id)`.
- `hosting_stop()`.

L'écran suit le croquis de la spec. Le bouton « Changer… » ouvre le sélecteur de dossier.

- [ ] **Étape 1 : écrire les tests.**
  - Rust :
    - `set_dirs_moves_data_and_keeps_old_until_verified` ;
    - `node_restarts_with_saved_config` ;
    - `no_snapshot_while_driving` (point à surveiller 5) : tant que le bridge de ce PC est en état `driving`, le nœud reporte ses instantanés.
  - UI :
    - `shows_role_address_and_dirs` ;
    - `warns_under_three_voters` ;
    - `pass_host_asks_confirmation`.
- [ ] **Étape 2 :** ÉCHEC.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 :** `cargo test --workspace`, puis `npm test` et `npm run build` dans `bridge-rs/app/ui` → tout passe.
- [ ] **Étape 5 :** commit « Bridge: hosting screen to run, join and hand over the team's node ».

### Tâche 11 : importer les données du serveur loué

**Fichiers :**
- Modifier `server/src/cli.rs` (`nmfs-server import <fichier>`) et `hosting.rs` (option « Créer la grappe à partir d'un export »).
- Test : `server/tests/cli.rs`.

**Interfaces :**
- `import(store: &dyn Store, traces_dir, file) -> anyhow::Result<u64>` lit le format de la tâche 1 et le rejoue en commandes, avec les heures d'origine.
- Les identifiants des comptes sont conservés : `CreateUser` gagne un champ `id: Option<i64>`, utilisé seulement par l'import.

- [ ] **Étape 1 : écrire le test.** `import_replays_export` : partir du fichier produit par le test de la tâche 1 (gardé en fixture), l'importer, puis vérifier par l'API que la connexion, les séances, les tours, la trace, la stratégie, le chat et le tracé sont identiques.
- [ ] **Étape 2 :** ÉCHEC.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 :** le test passe.
- [ ] **Étape 5 :** commit « Server: import of the rented server's export into the team's cluster ».

### Tâche 12 : basculer l'équipe et répéter une panne

- [ ] **Étape 1 :** dans le bridge (`config.rs`), l'adresse par défaut devient l'adresse publique de l'équipe. Dans le site, `VITE_SERVER_URL` sur Cloudflare Pages devient la même adresse. Mettre à jour les tests qui la citent.
- [ ] **Étape 2 :** compléter `docs/hebergement.md` avec la procédure complète : mise en place Cloudflare, création de la grappe, ajout des nœuds, passage de main, et ce qu'il faut faire si la majorité tombe.
- [ ] **Étape 3 : répétition sur 3 PC** (ou 2 PC et une VM), avec la démo ou une séance d'essais réelle :
  1. Débrancher le réseau de l'hôte. Attendu : un nouvel hôte en moins de 3 s, le site se reconnecte, aucun tour perdu.
  2. Rebrancher. Attendu : l'ancien hôte rattrape son retard, puis reprend la main parce qu'il est l'hôte attitré.
  3. Couper deux nœuds sur trois. Attendu : service arrêté, tours gardés en attente dans le bridge.
  4. Relancer. Attendu : tout reprend et rien ne manque.
- [ ] **Étape 4 :** commit « Docs: team hosting procedure; bridge and site point to the team address ».
