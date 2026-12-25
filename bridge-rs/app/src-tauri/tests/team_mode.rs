//! The team race as a mode of the app: ways in and out, restarts, and a space of its own.

use fbt_bridge_lib::auth_store::{MemoryStore, TokenStore};
use fbt_bridge_lib::commands::{Core, SoloState};
use fbt_bridge_lib::config::Mode;
use fbt_bridge_lib::share::LinkState;
use fbt_bridge_lib::shell::Space;
use fbt_bridge_lib::team::{Host, HostConfig, Member, TeamLink, pc_id};
use fbt_server::embedded::{Embedded, EmbeddedConfig, HostKeys, start};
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
        let (mut core, err) = Core::load(dir.path().into(), Arc::new(MemoryStore::default()), keys.clone());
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

    async fn status(&self) -> u16 {
        let p = self.core.engine_params().unwrap();
        reqwest::Client::new().get(format!("{}/api/me", p.config.server_url)).bearer_auth(p.token).send().await.unwrap().status().as_u16()
    }
}

/// Another PC that hosts a race. `jwt` signs its tokens.
async fn elsewhere(dir: &Path, jwt: u8, udp_port: u16) -> (Embedded, Host) {
    let host = Some(HostKeys { pc: pc_id(&[1; 32]), jwt_secret: vec![jwt; 32] });
    let server = start(EmbeddedConfig { db_path: dir.join("hote.db"), site_dir: dir.into(), port: 0, username: "Max".into(), team_id: "equipe".into(), host }).await.unwrap();
    let link = Host::start(HostConfig { key: [1; 32], secret: [5; 16], name: "Max".into(), members: server.members(), rendezvous: false, udp_port, log: fbt_bridge_lib::log::LogSink::discard() }).await.unwrap();
    (server, link)
}

/// Joins as the command does. The code alone holds no address without a rendezvous.
async fn join(app: &mut App, host: &Host, name: &str) {
    let code = host.state().borrow().code.clone();
    let mut config = app.core.member_config(name, Some(&code), app.dir.path()).unwrap();
    config.invite.addr = host.invite().addr;
    let member = Member::start(config).await.unwrap();
    app.core.install_member(member, name).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn opening_then_restarting_opens_again() {
    let mut app = App::new();
    app.open().await;
    app.host("  Max ").await.unwrap();
    let code = app.race().code;
    assert!(code.starts_with("EQUIPE-") && app.race().hosting);
    assert_eq!(app.status().await, 200);
    let config = std::fs::read_to_string(app.dir.path().join("config.json")).unwrap();
    assert!(!config.contains(&code) && !config.contains(&app.core.engine_params().unwrap().token), "{config}");

    let mut app = app.restarted().await;
    let boot = app.core.boot_state();
    assert_eq!((boot.config.mode, boot.solo, boot.team.unwrap().1.as_str()), (Mode::Team, SoloState::Ready, "Course en équipe"));
    assert_eq!(app.race().code, code, "the team keeps its code");
    app.leave().await;
    assert!(app.core.team_info().state.is_none());
    assert_eq!(app.core.boot_state().config.mode, Mode::Solo);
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
    assert!(app.dir.path().join("equipe").join("fbt.db").exists() && app.dir.path().join("solo").join("fbt.db").exists());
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
    let (server, host) = elsewhere(far.path(), 9, 0).await;
    let mut app = App::new();
    app.open().await;
    assert!(app.core.member_config("Léa", None, far.path()).is_err(), "no last race yet");
    join(&mut app, &host, "Léa").await;
    assert_eq!(app.status().await, 200);
    assert!(app.core.new_team_code().is_err(), "the host's to change");
    let p = app.core.engine_params().unwrap();
    assert_eq!(p.username, "Léa");
    assert!(p.laps_dir.ends_with(format!("equipe-{}", &pc_id(&[1; 32])[..16])), "{:?}", p.laps_dir);

    let mut app = app.restarted().await;
    assert_eq!(app.core.boot_state().config.mode, Mode::Team, "still in the race, the host out of reach");
    assert_eq!(app.race().pcs[0].name, "Max");
    app.leave().await;
    assert_eq!(app.core.team_info().last_host.as_deref(), Some("Max"));
    assert!(app.core.member_config("Léa", None, far.path()).is_ok(), "without the code again");
    app.core.close_space().await;
    host.stop(true).await;
    server.stop().await;
}

/// Weeks later the kept token is too old: the host gave another when the PC came back.
#[tokio::test(flavor = "multi_thread")]
async fn an_old_token_is_renewed_by_the_host() {
    let far = tempfile::tempdir().unwrap();
    let (server, host) = elsewhere(far.path(), 9, 0).await;
    let port = host.invite().addr.ip_addrs().find(|a| a.is_ipv4()).unwrap().port();
    let mut app = App::new();
    join(&mut app, &host, "Léa").await;
    let mut link = app.core.team_link().unwrap();
    host.stop(false).await;
    server.stop().await;
    let direct = |s: &TeamLink| s.pcs[0].link == LinkState::Direct;
    tokio::time::timeout(Duration::from_secs(20), link.wait_for(|s| !direct(s))).await.unwrap().unwrap();
    // Another secret: the tokens given so far are worth nothing.
    let (server, host) = elsewhere(far.path(), 8, port).await;
    tokio::time::timeout(Duration::from_secs(20), link.wait_for(direct)).await.unwrap().unwrap();
    drop(link);
    assert_eq!(app.status().await, 401);
    assert!(app.core.token_refused().await);
    assert_eq!(app.status().await, 200);
    let kept = app.keys.get().unwrap();
    assert!(kept.contains(&app.core.engine_params().unwrap().token), "for the next launch");
    app.core.close_space().await;
    host.stop(true).await;
    server.stop().await;
}
