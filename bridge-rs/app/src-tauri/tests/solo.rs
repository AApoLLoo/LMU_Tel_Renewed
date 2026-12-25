//! Alone: the app runs its own server, and nothing mixes with the online space.

use nmfs_bridge_lib::auth_store::{MemoryStore, TokenStore};
use nmfs_bridge_lib::commands::{Core, SoloState, check_mode_change};
use nmfs_bridge_lib::config::Mode;
use nmfs_bridge_lib::engine::UiState;
use nmfs_bridge_lib::share::{Share, ShareConfig};
use protocol::DriverState;
use std::path::Path;
use std::sync::Arc;

fn load(dir: &Path) -> (Core, Arc<MemoryStore>) {
    let tokens = Arc::new(MemoryStore::default());
    let (core, err) = Core::load(dir.to_path_buf(), tokens.clone(), Arc::new(MemoryStore::default()), Arc::new(MemoryStore::default()));
    assert_eq!(err, None);
    (core, tokens)
}

fn old_config(dir: &Path, server_url: &str) {
    let json = serde_json::json!({ "team_id": "Vortex", "team_label": "Vortex", "username": "Max", "record_laps": false, "debug": false, "server_url": server_url, "site_url": "http://127.0.0.1:4173" });
    std::fs::write(dir.join("config.json"), json.to_string()).unwrap();
}

#[tokio::test]
async fn fresh_install_is_solo() {
    let dir = tempfile::tempdir().unwrap();
    let (mut core, _) = load(dir.path());
    assert!(core.engine_params().is_none() && core.site_session().is_none(), "no server yet");

    core.open_space(dir.path()).await;

    let boot = core.boot_state();
    assert_eq!((boot.config.mode, boot.config.record_laps, boot.solo), (Mode::Solo, true, SoloState::Ready));
    assert!(boot.logged_in);
    let p = core.engine_params().unwrap();
    assert_eq!((p.username.as_str(), p.config.team_id.as_deref()), ("pilote", Some("seul")));
    let (url, token) = core.site_session().unwrap();
    assert_eq!(url.as_str(), format!("{}/equipe/seul", p.config.server_url));
    assert_eq!(token, Some(p.token));
    assert!(dir.path().join("solo").join("nmfs.db").exists());
    core.close_space().await;
}

#[test]
fn old_local_config_becomes_solo() {
    let dir = tempfile::tempdir().unwrap();
    old_config(dir.path(), "http://127.0.0.1:8080");
    let c = load(dir.path()).0.boot_state().config;
    assert_eq!((c.mode, c.record_laps), (Mode::Solo, true));
    assert_eq!(c.team_id.as_deref(), Some("Vortex"), "kept for the online mode");
}

#[test]
fn old_remote_config_stays_online() {
    let dir = tempfile::tempdir().unwrap();
    old_config(dir.path(), "https://exemple.fr");
    let c = load(dir.path()).0.boot_state().config;
    assert_eq!((c.mode, c.record_laps), (Mode::Online, false));
    assert_eq!(c.server_url, "https://exemple.fr");
}

/// Turning the recording off is a choice: the conversion above happens once.
#[test]
fn chosen_options_survive_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    old_config(dir.path(), "http://127.0.0.1:8080");
    load(dir.path()).0.set_options(false, false, "http://127.0.0.1:8080".into(), "http://127.0.0.1:4173".into()).unwrap();
    assert!(!load(dir.path()).0.boot_state().config.record_laps);
}

/// Laps queued by an older version carry the online team's name: the local server would refuse
/// them, and a refused lap is deleted.
#[tokio::test]
async fn pending_laps_stay_in_their_space() {
    for server in ["http://127.0.0.1:8080", "https://exemple.fr"] {
        let dir = tempfile::tempdir().unwrap();
        old_config(dir.path(), server);
        let laps = dir.path().join("laps");
        std::fs::create_dir_all(&laps).unwrap();
        std::fs::write(laps.join("Vortex_RACE_1_00001.json"), b"{}").unwrap();
        let (mut core, tokens) = load(dir.path());
        assert!(laps.join("online").join("Vortex_RACE_1_00001.json").exists(), "{server}");
        assert!(!laps.join("Vortex_RACE_1_00001.json").exists());

        tokens.set("jwt").unwrap();
        core.set_mode(Mode::Online, dir.path()).await.unwrap();
        assert_eq!(core.engine_params().unwrap().laps_dir, laps.join("online"));
        core.set_mode(Mode::Solo, dir.path()).await.unwrap();
        assert_eq!(core.engine_params().unwrap().laps_dir, laps.join("solo"));
        core.close_space().await;
    }
}

#[test]
fn mode_change_refused_while_driving() {
    let with = |state| {
        let mut s = UiState::default();
        s.driver.state = state;
        check_mode_change(&s)
    };
    for on_track in [DriverState::Driving, DriverState::Pit] {
        assert_eq!(with(on_track).unwrap_err(), "Reviens au garage avant de changer de mode");
    }
    assert!(with(DriverState::Idle).is_ok());
}

#[tokio::test]
async fn solo_token_never_in_keyring_nor_config() {
    let dir = tempfile::tempdir().unwrap();
    let (mut core, tokens) = load(dir.path());
    tokens.set("online-jwt").unwrap();
    core.open_space(dir.path()).await;
    let token = core.engine_params().unwrap().token;
    core.set_options(true, true, "https://exemple.fr".into(), "https://site.fr".into()).unwrap();
    assert_eq!(tokens.get().as_deref(), Some("online-jwt"));
    assert!(!std::fs::read_to_string(dir.path().join("config.json")).unwrap().contains(&token));

    core.set_mode(Mode::Online, dir.path()).await.unwrap();
    let boot = core.boot_state();
    assert_eq!((boot.solo, boot.config.mode), (SoloState::Off, Mode::Online));
    assert_eq!(core.site_session().unwrap().1.as_deref(), Some("online-jwt"));
    assert_eq!(load(dir.path()).0.boot_state().config.mode, Mode::Online, "remembered");
}

#[tokio::test]
async fn broken_database_is_reported_then_retried() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("solo").join("nmfs.db");
    std::fs::create_dir_all(db.parent().unwrap()).unwrap();
    std::fs::write(&db, b"pas une base ".repeat(500)).unwrap();
    let (mut core, _) = load(dir.path());
    core.open_space(dir.path()).await;
    let SoloState::Failed { message } = core.boot_state().solo else { panic!("{:?}", core.boot_state().solo) };
    assert!(message.contains("nmfs.db"), "{message}");
    assert!(!core.boot_state().logged_in && core.engine_params().is_none());

    // SQLite's own thread lets go of the file a moment after the failure.
    for _ in 0..100 {
        if std::fs::rename(&db, db.with_extension("old")).is_ok() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert!(!db.exists());
    core.open_space(dir.path()).await;
    assert_eq!(core.boot_state().solo, SoloState::Ready);
    core.close_space().await;
}

/// Sharing belongs to the solo space: it needs its server, and ends with it.
#[tokio::test(flavor = "multi_thread")]
async fn sharing_lives_and_ends_with_the_solo_space() {
    let dir = tempfile::tempdir().unwrap();
    let (mut core, _) = load(dir.path());
    let begin = async |core: &Core, name: &str| core.share_config(name, dir.path(), nmfs_bridge_lib::log::LogSink::discard()).await;
    assert!(begin(&core, "Max").await.is_err(), "no server yet");
    core.open_space(dir.path()).await;
    assert!(core.share_info().state.is_none());

    let (config, options) = begin(&core, "Max").await.unwrap();
    let share = Share::start(ShareConfig { rendezvous: false, ..config }).await.unwrap();
    core.install_share(share, options, "Max").await.unwrap();
    assert_eq!(load(dir.path()).0.boot_state().config.share_name, "Max", "kept for the next time");
    let info = core.share_info();
    assert!(info.state.unwrap().code.starts_with("NMFS-"));
    assert!(!info.show_setup && info.offered.is_empty(), "nothing about the setup goes out by itself");
    core.share_options(true, vec!["Monza/a.svm".into()]).unwrap();
    assert_eq!((core.share_info().show_setup, core.share_info().offered), (true, vec!["Monza/a.svm".to_string()]));

    let (config, options) = begin(&core, "Max").await.unwrap();
    let second = Share::start(ShareConfig { rendezvous: false, ..config }).await.unwrap();
    assert!(core.install_share(second, options, "Max").await.is_err(), "one at a time");

    assert!(core.view_friend(Some("inconnu".into())).is_err());
    assert!(core.site_session().unwrap().0.path().ends_with("/equipe/seul"));

    core.set_mode(Mode::Online, dir.path()).await.unwrap();
    assert!(core.share_info().state.is_none());
    assert!(begin(&core, "Max").await.is_err(), "the online mode has its own team");
    core.close_space().await;
}
