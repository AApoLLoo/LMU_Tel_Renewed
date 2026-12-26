use nmfs_bridge_lib::auth_store::{MemoryStore, TokenStore};
use nmfs_bridge_lib::commands::{Core, Options, export_ui_bindings};
use nmfs_bridge_lib::config::{Config, DEFAULT_SITE_URL, Mode};
use std::sync::Arc;
use wiremock::matchers::{body_json, header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

async fn core_with(server: &MockServer) -> (Core, Arc<MemoryStore>, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    Config { mode: Mode::Online, server_url: server.uri(), ..Config::default() }.save(dir.path()).unwrap();
    let tokens = Arc::new(MemoryStore::default());
    let (core, err) = Core::load(dir.path().to_path_buf(), tokens.clone(), Arc::new(MemoryStore::default()), Arc::new(MemoryStore::default()));
    assert!(err.is_none());
    (core, tokens, dir)
}

fn options(server: &str, site: &str) -> Options {
    Options { record_laps: false, debug: false, relay: false, notify: true, server_url: server.into(), site_url: site.into() }
}

#[tokio::test]
async fn login_keeps_token_and_username_never_password() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/auth/login"))
        .and(body_json(serde_json::json!({"username": "max", "password": "s3cret"})))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({"token": "jwt", "user": {"username": "Max"}})))
        .mount(&server)
        .await;
    let (mut core, tokens, dir) = core_with(&server).await;
    assert!(!core.boot_state().logged_in);

    core.login("max", "s3cret").await.unwrap();

    assert_eq!(tokens.get().as_deref(), Some("jwt"));
    let boot = core.boot_state();
    assert!(boot.logged_in);
    assert_eq!(boot.config.username.as_deref(), Some("Max"));
    let saved = std::fs::read_to_string(dir.path().join("config.json")).unwrap();
    assert!(!saved.contains("s3cret"));
}

#[tokio::test]
async fn login_errors_are_readable_french() {
    let server = MockServer::start().await;
    Mock::given(method("POST")).and(path("/api/auth/login")).respond_with(ResponseTemplate::new(401)).mount(&server).await;
    let (mut core, tokens, _dir) = core_with(&server).await;
    assert_eq!(core.login("max", "bad").await.unwrap_err(), "Pseudo ou mot de passe incorrect");
    assert_eq!(tokens.get(), None);

    core.set_options(options("http://127.0.0.1:1", DEFAULT_SITE_URL)).unwrap();
    assert!(core.login("max", "x").await.unwrap_err().starts_with("Serveur injoignable"));
}

#[tokio::test]
async fn expired_token_on_teams_logs_out() {
    let server = MockServer::start().await;
    Mock::given(method("GET")).and(path("/api/my-lineups")).respond_with(ResponseTemplate::new(401)).mount(&server).await;
    let (mut core, tokens, _dir) = core_with(&server).await;
    tokens.set("old").unwrap();
    assert_eq!(core.list_teams().await.unwrap_err(), "Session expirée, reconnecte-toi");
    assert!(!core.boot_state().logged_in);
}

#[tokio::test]
async fn teams_then_choose_gives_engine_params() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/my-lineups"))
        .and(header("authorization", "Bearer jwt"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!([{"id": "nmfs", "myRole": "pilote"}])))
        .mount(&server)
        .await;
    let (mut core, tokens, dir) = core_with(&server).await;
    assert!(core.engine_params().is_none(), "not logged in");
    tokens.set("jwt").unwrap();
    let teams = core.list_teams().await.unwrap();
    assert_eq!(teams[0].my_role, "pilote");
    assert!(core.engine_params().is_none(), "no team yet");

    core.choose_team("nmfs".into(), "NMFS 24h".into()).unwrap();
    let boot = core.boot_state();
    assert_eq!(boot.team, Some(("nmfs".into(), "NMFS 24h".into())));
    let p = core.engine_params().unwrap();
    assert_eq!(p.token, "jwt");
    assert!(p.laps_dir.starts_with(dir.path()));

    let (reloaded, _) = Config::load(dir.path());
    assert_eq!(reloaded.team_id.as_deref(), Some("nmfs"));

    core.logout();
    assert!(core.engine_params().is_none());
    assert_eq!(tokens.get(), None);
}

#[test]
fn set_options_rejects_bad_url() {
    let dir = tempfile::tempdir().unwrap();
    let (mut core, _) = Core::load(dir.path().to_path_buf(), Arc::new(MemoryStore::default()), Arc::new(MemoryStore::default()), Arc::new(MemoryStore::default()));
    assert!(core.set_options(options("pas une url", DEFAULT_SITE_URL)).unwrap_err().contains("serveur"));
    assert!(core.set_options(options("https://exemple.fr", "ftp://x")).unwrap_err().contains("site"));
    let c = core.boot_state().config;
    assert!(!c.relay && c.notify, "a relay is a choice");
    core.set_options(Options { record_laps: true, debug: true, relay: true, notify: false, ..options("https://exemple.fr/", "http://127.0.0.1:4173/") }).unwrap();
    let b = core.boot_state();
    assert!(b.config.record_laps && b.config.debug && b.config.relay && !b.config.notify);
    // What runs follows it, and still does after a restart.
    let kept = |c: &Core| [&*c.paddock.relay, &c.notifier.on].map(|o| o.load(std::sync::atomic::Ordering::Relaxed));
    assert_eq!(kept(&core), [true, false]);
    assert_eq!([true, false], kept(&Core::load(dir.path().to_path_buf(), Arc::new(MemoryStore::default()), Arc::new(MemoryStore::default()), Arc::new(MemoryStore::default())).0));
    assert_eq!(b.config.server_url, "https://exemple.fr");
    assert_eq!(b.config.site_url, "http://127.0.0.1:4173");
}

#[test]
fn site_opens_on_the_team_with_the_same_token() {
    let dir = tempfile::tempdir().unwrap();
    Config { mode: Mode::Online, ..Config::default() }.save(dir.path()).unwrap();
    let tokens = Arc::new(MemoryStore::default());
    let (mut core, _) = Core::load(dir.path().to_path_buf(), tokens.clone(), Arc::new(MemoryStore::default()), Arc::new(MemoryStore::default()));
    core.choose_team("nmfs".into(), "NMFS".into()).unwrap();
    let start = |c: &Core| {
        let (url, token) = c.site_session().unwrap();
        (url.path().to_string(), token)
    };
    assert_eq!(start(&core), ("/".into(), None));
    tokens.set("jwt").unwrap();
    assert_eq!(start(&core), ("/equipe/nmfs".into(), Some("jwt".into())));
}

/// config.json can be edited by hand: a bad address must not stop the app.
#[test]
fn unreadable_site_address_falls_back_to_the_default() {
    let dir = tempfile::tempdir().unwrap();
    Config { mode: Mode::Online, site_url: "n'importe quoi".into(), ..Config::default() }.save(dir.path()).unwrap();
    let (core, _) = Core::load(dir.path().to_path_buf(), Arc::new(MemoryStore::default()), Arc::new(MemoryStore::default()), Arc::new(MemoryStore::default()));
    assert!(core.site_session().unwrap().0.as_str().starts_with(DEFAULT_SITE_URL));
}

/// Writes the UI's TypeScript types (run with `--ignored` after changing a type).
#[test]
#[ignore]
fn export_bindings() {
    export_ui_bindings(&ui_bindings_dir());
}

#[test]
fn ui_bindings_are_up_to_date() {
    let tmp = tempfile::tempdir().unwrap();
    export_ui_bindings(tmp.path());
    for entry in std::fs::read_dir(tmp.path()).unwrap() {
        let entry = entry.unwrap();
        let fresh = std::fs::read_to_string(entry.path()).unwrap().replace("\r\n", "\n");
        let old = std::fs::read_to_string(ui_bindings_dir().join(entry.file_name())).unwrap_or_default().replace("\r\n", "\n");
        assert_eq!(old, fresh, "{:?} is stale: run `cargo test -p nmfs-bridge --test commands -- --ignored export_bindings`", entry.file_name());
    }
}

fn ui_bindings_dir() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../ui/src/bindings")
}

#[test]
fn update_blocked_while_driving() {
    use nmfs_bridge_lib::commands::can_install_update;
    use nmfs_bridge_lib::engine::UiState;
    use protocol::DriverState;
    let with = |state| {
        let mut s = UiState::default();
        s.driver.state = state;
        s
    };
    assert!(!can_install_update(&with(DriverState::Driving)));
    assert!(!can_install_update(&with(DriverState::Pit)));
    assert!(can_install_update(&with(DriverState::Idle)));
    assert!(can_install_update(&with(DriverState::Spectate)));
}
