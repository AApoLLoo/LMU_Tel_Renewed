//! The team race as a mode of the app: ways in and out, restarts, and a space of its own.

use nmfs_bridge_lib::auth_store::MemoryStore;
use nmfs_bridge_lib::commands::{Core, SoloState};
use nmfs_bridge_lib::config::Mode;
use nmfs_bridge_lib::shell::Space;
use nmfs_bridge_lib::team::{Race, RaceConfig, Role, TeamLink};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

struct App {
    core: Core,
    keys: Arc<MemoryStore>,
    dir: tempfile::TempDir,
}

impl App {
    fn new() -> App {
        Self::at(tempfile::tempdir().unwrap(), Arc::default())
    }

    fn at(dir: tempfile::TempDir, keys: Arc<MemoryStore>) -> App {
        let (mut core, err) = Core::load(dir.path().into(), Arc::new(MemoryStore::default()), keys.clone(), Arc::new(MemoryStore::default()));
        assert_eq!(err, None);
        core.rendezvous = false;
        App { core, keys, dir }
    }

    async fn restarted(mut self) -> App {
        self.core.close_space().await;
        drop(self.core);
        let mut app = Self::at(self.dir, self.keys);
        app.open().await;
        app
    }

    async fn open(&mut self) {
        let site = self.dir.path().to_path_buf();
        self.core.open_space(&site).await;
    }

    async fn host(&mut self, name: &str) -> Result<(), String> {
        let site = self.dir.path().to_path_buf();
        self.core.open_race(name, &site).await
    }

    async fn leave(&mut self) {
        let site = self.dir.path().to_path_buf();
        self.core.leave_race(&site).await.unwrap();
    }

    fn race(&self) -> TeamLink {
        self.core.team_info().state.expect("in a race")
    }

    async fn until(&self, role: Role) {
        let mut link = self.core.team_link().expect("in a race");
        let reached = tokio::time::timeout(Duration::from_secs(20), link.wait_for(|s| s.role == role)).await.is_ok();
        assert!(reached, "never {role:?}: {:?}", self.race());
    }

    async fn status(&self) -> u16 {
        let p = self.core.engine_params().unwrap();
        reqwest::Client::new().get(format!("{}/api/me", p.config.server_url)).bearer_auth(p.token).send().await.unwrap().status().as_u16()
    }
}

/// Another PC that hosts a race.
async fn elsewhere(dir: &Path) -> Race {
    let log = nmfs_bridge_lib::log::LogSink::discard();
    Race::open(RaceConfig { key: [1; 32], secret: [5; 16], name: "Max".into(), dir: dir.join("equipe"), site_dir: dir.into(), extra: Default::default(), port: 0, rendezvous: false, relay: Default::default(), to: None, replace: false, log }).await.unwrap()
}

/// Joins as the command does. The code alone holds no address without a rendezvous.
async fn join(app: &mut App, host: &Race, name: &str) {
    let code = host.state().borrow().code.clone();
    let config = app.core.race_config(name, Some(&code), app.dir.path()).unwrap();
    let race = Race::join(RaceConfig { to: Some(host.invite().addr), ..config }).await.unwrap();
    app.core.install_race(race, name).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn opening_then_restarting_opens_again() {
    let mut app = App::new();
    app.open().await;
    app.host("  Max ").await.unwrap();
    let code = app.race().code;
    assert!(code.starts_with("EQUIPE-") && app.race().role == Role::Host);
    assert_eq!(app.status().await, 200);
    let config = std::fs::read_to_string(app.dir.path().join("config.json")).unwrap();
    assert!(!config.contains(&code) && !config.contains(&app.core.engine_params().unwrap().token), "{config}");

    let mut app = app.restarted().await;
    let boot = app.core.boot_state();
    assert_eq!((boot.config.mode, boot.solo, boot.team.unwrap().1.as_str()), (Mode::Team, SoloState::Ready, "Course en équipe"));
    assert_eq!(app.race().code, code, "the team keeps its code");
    app.until(Role::Host).await;
    assert_eq!(app.status().await, 200);
    app.leave().await;
    assert!(app.core.team_info().state.is_none());
    assert_eq!(app.core.boot_state().config.mode, Mode::Solo);
    assert_eq!(app.core.team_info().last_host, None, "nobody else is in it");
    app.core.close_space().await;
}

/// The race was opened by a version that knew nothing of the takeover.
#[tokio::test(flavor = "multi_thread")]
async fn an_older_race_goes_on() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("equipe")).unwrap();
    nmfs_server::db::connect(&dir.path().join("equipe").join("nmfs.db")).await.unwrap().close().await;
    std::fs::write(dir.path().join("config.json"), r#"{"mode":"team","hosting":true,"share_name":"Max"}"#).unwrap();
    let mut app = App::at(dir, Arc::default());
    app.open().await;
    assert_eq!((app.core.boot_state().solo, app.race().role), (SoloState::Ready, Role::Host));
    app.core.close_space().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_team_space_is_its_own() {
    let mut app = App::new();
    app.open().await;
    let solo = app.core.engine_params().unwrap();
    app.host("Max").await.unwrap();
    let team = app.core.engine_params().unwrap();
    assert_eq!((team.username.as_str(), team.config.team_id.as_deref()), ("Max", Some("equipe")));
    assert_ne!(solo.laps_dir, team.laps_dir);
    assert_ne!(solo.config.server_url, team.config.server_url);
    assert_eq!(app.core.space(), Space::Team);
    assert!(app.dir.path().join("equipe").join("nmfs.db").exists() && app.dir.path().join("solo").join("nmfs.db").exists());
    app.core.close_space().await;
}

/// Prepared alone, used by the team. The list stays on this PC.
#[tokio::test(flavor = "multi_thread")]
async fn saved_strategies_follow_the_driver() {
    let mut app = App::new();
    app.open().await;
    let http = reqwest::Client::new();
    let at = |app: &App| app.core.site_session().unwrap().0.join("/pc/strategies").unwrap();
    let list = async |app: &App| -> serde_json::Value { http.get(at(app)).send().await.unwrap().json().await.unwrap() };
    let body = serde_json::json!({ "name": "Le Mans 24 h", "track": "Le Mans", "plan": { "schema": 1 } });
    assert_eq!(http.put(at(&app)).json(&body).send().await.unwrap().status().as_u16(), 200);
    // Another site open in a browser of this PC cannot ask for a change.
    let other = http.request(reqwest::Method::OPTIONS, at(&app)).header("origin", "https://autre.fr").header("access-control-request-method", "PUT").send().await.unwrap();
    assert!(other.headers().get("access-control-allow-origin").is_none());

    app.host("Max").await.unwrap();
    assert_eq!(list(&app).await[0]["name"], "Le Mans 24 h", "in the race");
    app.leave().await;
    let site = app.dir.path().to_path_buf();
    app.core.read_copy(None, &site).await.unwrap();
    assert_eq!(list(&app).await[0]["name"], "Le Mans 24 h", "reading the race");
    app.core.close_space().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn leaving_the_race_comes_first() {
    let mut app = App::new();
    app.open().await;
    let site = app.dir.path().to_path_buf();
    assert!(app.host("  ").await.unwrap_err().contains("nom"));
    assert_eq!(app.core.boot_state().config.mode, Mode::Solo);
    app.host("Max").await.unwrap();
    for mode in [Mode::Solo, Mode::Online] {
        assert!(app.core.set_mode(mode, &site).await.unwrap_err().contains("quitte d'abord"));
    }
    assert!(app.host("Max").await.is_err());
    assert_eq!(app.status().await, 200, "the race goes on");
    app.leave().await;
    app.core.set_mode(Mode::Online, &site).await.unwrap();
}

/// A race that cannot open leaves the driver where they were.
#[tokio::test(flavor = "multi_thread")]
async fn a_failed_opening_changes_nothing() {
    let mut app = App::new();
    app.open().await;
    std::fs::write(app.dir.path().join("equipe"), b"un fichier").unwrap();
    assert!(app.host("Max").await.unwrap_err().contains("équipe"));
    assert_eq!((app.core.boot_state().config.mode, app.core.boot_state().solo), (Mode::Solo, SoloState::Ready));
    assert_eq!(app.status().await, 200);
    app.core.close_space().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_member_leaves_and_may_come_back() {
    let far = tempfile::tempdir().unwrap();
    let host = elsewhere(far.path()).await;
    let mut app = App::new();
    app.open().await;
    join(&mut app, &host, "Léa").await;
    assert_eq!(app.status().await, 200);
    assert!(app.core.new_team_code().await.is_err(), "the host's to change");
    let p = app.core.engine_params().unwrap();
    assert_eq!(p.username, "Léa");
    assert!(p.laps_dir.ends_with(format!("equipe-{}", host.began_at().await)), "{:?}", p.laps_dir);
    let config = std::fs::read_to_string(app.dir.path().join("config.json")).unwrap();
    assert!(!config.contains(&app.race().code) && !config.contains(&p.token), "{config}");

    let mut app = app.restarted().await;
    assert_eq!(app.core.boot_state().config.mode, Mode::Team, "still in the race");
    app.until(Role::Member).await;
    app.leave().await;
    assert_eq!(app.core.team_info().last_host.as_deref(), Some("Max"));

    // Without the code again.
    let race = Race::join(app.core.race_config("Léa", None, far.path()).unwrap()).await.unwrap();
    app.core.install_race(race, "Léa").await.unwrap();
    assert_eq!(app.status().await, 200);
    app.core.close_space().await;
    host.stop().await;
}

/// The race goes on in a new one: the tokens given so far are worth nothing.
#[tokio::test(flavor = "multi_thread")]
async fn another_race_gives_another_account() {
    let far = tempfile::tempdir().unwrap();
    let host = elsewhere(far.path()).await;
    let mut app = App::new();
    join(&mut app, &host, "Léa").await;
    let before = app.core.engine_params().unwrap();
    assert!(!app.core.follow_account().await, "the same race");
    assert!(app.core.token_refused().await && app.status().await == 200, "too old, it is renewed");
    host.stop().await;
    app.until(Role::Stuck).await;
    app.core.restart_race().await.unwrap();
    assert_eq!(app.status().await, 401);
    assert!(app.core.follow_account().await);
    assert_eq!(app.status().await, 200);
    let after = app.core.engine_params().unwrap();
    assert_eq!(before.laps_dir, after.laps_dir, "the laps that wait are for the same team");
    app.core.close_space().await;
}

/// Over, the race is read: nothing is recorded any more. Later too, without anybody.
#[tokio::test(flavor = "multi_thread")]
async fn a_race_is_read_after_its_end() {
    let mut app = App::new();
    app.open().await;
    assert!(!app.core.team_info().has_copy);
    let site = app.dir.path().to_path_buf();
    assert!(app.core.read_copy(None, &site).await.is_err());
    assert_eq!(app.status().await, 200, "back where the driver was");
    app.host("Max").await.unwrap();
    app.core.end_race().await.unwrap();
    app.until(Role::Ended).await;
    assert!(app.core.engine_params().is_none());
    app.leave().await;
    assert_eq!(app.core.team_info().last_host, None);
    assert!(app.core.team_info().has_copy);

    app.core.read_copy(None, &site).await.unwrap();
    let boot = app.core.boot_state();
    assert_eq!((boot.config.mode, boot.solo, app.race().role, app.core.space()), (Mode::Team, SoloState::Ready, Role::Ended, Space::Team));
    assert!(app.core.engine_params().is_none());
    let (url, token) = app.core.site_session().unwrap();
    let sessions = reqwest::Client::new().get(url.join("/api/teams/equipe/sessions").unwrap()).bearer_auth(token.unwrap()).send().await.unwrap();
    assert_eq!(sessions.status().as_u16(), 200);
    let mut app = app.restarted().await;
    assert_eq!(app.core.boot_state().config.mode, Mode::Solo, "reading is not kept");
    app.core.read_copy(None, &site).await.unwrap();
    assert!(app.core.read_copy(Some("../nmfs"), &site).await.is_err(), "from the list only");
    app.leave().await;
    assert_eq!(app.status().await, 200);
    app.core.close_space().await;
}
