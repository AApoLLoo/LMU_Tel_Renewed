//! The Paddock between PCs, without a rendezvous: here every address is this PC's.

use nmfs_bridge_lib::auth_store::{MemoryStore, TokenStore};
use nmfs_bridge_lib::log::{LogLine, LogSink};
use nmfs_bridge_lib::paddock::{House, Paddock};
use nmfs_bridge_lib::peer::Invite;
use nmfs_server::embedded::{Embedded, EmbeddedConfig, start};
use nmfs_server::guest::Since;
use protocol::{Garage, GarageLevel, PaddockInfo, PaddockState};
use serde_json::json;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// A driver alone, with the app open.
struct Pc {
    paddock: Paddock,
    server: Embedded,
    keys: Arc<MemoryStore>,
    dir: tempfile::TempDir,
    lines: Arc<Mutex<Vec<LogLine>>>,
}

async fn solo(dir: &Path) -> Embedded {
    std::fs::write(dir.join("index.html"), "<p>le site</p>").unwrap();
    start(EmbeddedConfig { db_path: dir.join("nmfs.db"), site_dir: dir.into(), port: 0, username: "pilote".into(), team_id: "seul".into(), extra: Default::default() }).await.unwrap()
}

impl Pc {
    async fn new() -> Pc {
        Self::at(tempfile::tempdir().unwrap(), Arc::default()).await
    }

    async fn at(dir: tempfile::TempDir, keys: Arc<MemoryStore>) -> Pc {
        let server = solo(dir.path()).await;
        let (log, lines) = LogSink::collect();
        let paddock = Paddock::new(dir.path(), keys.clone());
        paddock.house(Some(House::alone(server.door(Since::LastSession, Arc::default()).await.unwrap())));
        paddock.open(false, "", log).await;
        Pc { paddock, server, keys, dir, lines }
    }

    /// In the Paddock « Les potes » that it opens.
    async fn create(name: &str) -> Pc {
        let pc = Self::new().await;
        pc.paddock.create(name, "Les potes").await.unwrap();
        pc
    }

    async fn join(name: &str, by: &Pc) -> Pc {
        let pc = Self::new().await;
        pc.paddock.join(name, by.paddock.invite().unwrap()).await.unwrap();
        pc
    }

    async fn close(self) -> (tempfile::TempDir, Arc<MemoryStore>) {
        self.paddock.close().await;
        self.server.stop().await;
        (self.dir, self.keys)
    }

    async fn restarted(self) -> Pc {
        let (dir, keys) = self.close().await;
        Self::at(dir, keys).await
    }

    fn info(&self) -> PaddockInfo {
        self.paddock.state().paddock.expect("in a Paddock")
    }

    async fn until(&self, what: &str, ok: impl Fn(&PaddockState) -> bool) -> PaddockState {
        for _ in 0..300 {
            let s = self.paddock.state();
            if ok(&s) {
                return s;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("never: {what}: {:?}", self.paddock.state());
    }

    /// Sees these garages, and no other one, as present.
    async fn sees(&self, names: &[&str]) -> Vec<Garage> {
        let s = self.until(&format!("sees {names:?}"), |s| s.paddock.as_ref().is_some_and(|p| present(p) == names)).await;
        s.paddock.unwrap().garages
    }

    async fn show(&self, level: &str) {
        let r = reqwest::Client::new().patch(format!("{}/api/teams/seul/garage", self.server.origin)).bearer_auth(&self.server.token).json(&json!({ "level": level })).send().await.unwrap();
        assert_eq!(r.status().as_u16(), 200);
    }
}

fn present(p: &PaddockInfo) -> Vec<&str> {
    let mut names: Vec<_> = p.garages.iter().filter(|g| g.here).map(|g| g.name.as_str()).collect();
    names.sort_unstable();
    names
}

fn open(g: &[Garage]) -> bool {
    g.iter().all(|g| g.level == GarageLevel::Open && g.visit.is_some())
}

#[tokio::test(flavor = "multi_thread")]
async fn two_garages_see_each_other() {
    let max = Pc::create("  Max ").await;
    let lea = Pc::join("Léa", &max).await;
    assert_eq!(lea.info().name, "Les potes", "known as soon as it has joined");
    for (me, other) in [(&max, "Léa"), (&lea, "Max")] {
        me.sees(&[other]).await;
        let s = me.until("the card", |s| open(&s.paddock.as_ref().unwrap().garages)).await;
        let p = s.paddock.unwrap();
        assert_eq!((p.seen_by, p.mine.unwrap().level, p.garages[0].live.is_none()), (1, GarageLevel::Open, true));
    }
    assert_eq!((max.paddock.state().me.as_str(), max.info().mine.unwrap().name.as_str()), ("Max", "Max"));
    let e = lea.paddock.create("Léa", "Un autre").await.unwrap_err();
    assert!(e.contains("déjà"), "{e}");
    // Long enough for Max to note her.
    tokio::time::sleep(Duration::from_millis(1500)).await;
    lea.close().await;
    let away = max.until("Léa away", |s| s.paddock.as_ref().is_some_and(|p| p.garages.iter().any(|g| !g.here))).await.paddock.unwrap();
    assert_eq!((away.garages[0].name.as_str(), away.garages[0].visit.is_none(), away.seen_by), ("Léa", true, 0));
    max.close().await;
}

/// Tom only has Max's code.
#[tokio::test(flavor = "multi_thread")]
async fn a_third_one_meets_everybody() {
    let max = Pc::create("Max").await;
    let lea = Pc::join("Léa", &max).await;
    max.sees(&["Léa"]).await;
    let tom = Pc::join("Tom", &max).await;
    tom.sees(&["Léa", "Max"]).await;
    lea.sees(&["Max", "Tom"]).await;
    max.sees(&["Léa", "Tom"]).await;

    tom.paddock.leave().await.unwrap();
    assert!(tom.paddock.state().paddock.is_none());
    for pc in [&max, &lea] {
        pc.until("Tom's garage is gone", |s| s.paddock.as_ref().unwrap().garages.iter().all(|g| g.name != "Tom")).await;
    }
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert!(max.info().garages.iter().all(|g| g.name != "Tom"), "nobody brings it back");
    let tom = tom.restarted().await;
    assert_eq!((tom.paddock.state().paddock, tom.paddock.state().me.as_str()), (None, "Tom"), "it left for good");
    tom.paddock.join("Tom", lea.paddock.invite().unwrap()).await.unwrap();
    max.sees(&["Léa", "Tom"]).await;
    for pc in [max, lea, tom] {
        pc.close().await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn the_paddock_outlives_its_author() {
    let max = Pc::create("Max").await;
    let (lea, tom) = (Pc::join("Léa", &max).await, Pc::join("Tom", &max).await);
    lea.sees(&["Max", "Tom"]).await;
    tom.sees(&["Léa", "Max"]).await;
    max.close().await;
    // One after the other: without a rendezvous, a PC that moved must call first.
    let lea = lea.restarted().await;
    assert_eq!((lea.info().name.as_str(), lea.paddock.state().me.as_str()), ("Les potes", "Léa"));
    lea.sees(&["Tom"]).await;
    tom.sees(&["Léa"]).await;
    let tom = tom.restarted().await;
    let garages = tom.sees(&["Léa"]).await;
    let max = garages.iter().find(|g| g.name == "Max").expect("the absent one stays listed");
    assert!(max.seen_ms > 0 && max.visit.is_none() && garages[0].name == "Léa");
    // A newcomer needs none of the first PCs, only one that is here.
    let zoe = Pc::join("Zoé", &tom).await;
    zoe.sees(&["Léa", "Tom"]).await;
    for pc in [lea, tom, zoe] {
        pc.close().await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn closed_shows_only_the_name() {
    let max = Pc::create("Max").await;
    let lea = Pc::join("Léa", &max).await;
    lea.until("the card", |s| open(&s.paddock.as_ref().unwrap().garages) && !s.paddock.as_ref().unwrap().garages.is_empty()).await;
    max.show("closed").await;
    let s = lea.until("closed", |s| s.paddock.as_ref().unwrap().garages[0].level == GarageLevel::Closed).await;
    let g = &s.paddock.unwrap().garages[0];
    assert_eq!((g.name.as_str(), g.here, &g.live, &g.visit), ("Max", true, &None, &None));
    assert_eq!(max.info().mine.unwrap().level, GarageLevel::Closed);
    // Nothing to show, as while an old race is read: still here, closed.
    lea.paddock.house(None);
    max.until("Léa closed", |s| s.paddock.as_ref().unwrap().garages[0].level == GarageLevel::Closed).await;
    assert!(max.info().garages[0].here && lea.info().mine.is_none());
    max.close().await;
    lea.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_wrong_secret_is_refused() {
    let max = Pc::create("Max").await;
    let eve = Pc::new().await;
    let e = eve.paddock.join("Eve", Invite { secret: [0; 16], ..max.paddock.invite().unwrap() }).await.unwrap_err();
    assert!(e.contains("code"), "{e}");
    let own = Invite { ..max.paddock.invite().unwrap() };
    for (name, paddock) in [("", "Les potes"), ("Eve", "  ")] {
        assert!(eve.paddock.create(name, paddock).await.is_err());
    }
    assert!(eve.paddock.state().paddock.is_none() && !eve.dir.path().join("paddock.json").exists(), "nothing is kept");
    let eve = eve.restarted().await;
    assert!(eve.paddock.state().paddock.is_none());
    assert!(max.info().garages.is_empty());
    max.paddock.leave().await.unwrap();
    let e = max.paddock.join("Max", own).await.unwrap_err();
    assert!(e.contains("ton propre"), "{e}");
    max.close().await;
    eve.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_unreadable_file_is_told_and_kept() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("paddock.json"), "{oups").unwrap();
    let max = Pc::at(dir, Arc::default()).await;
    assert_eq!(max.paddock.state().paddock, None);
    assert!(max.paddock.state().problem.unwrap().contains("paddock.json"));
    assert!(max.paddock.create("Max", "Les potes").await.unwrap_err().contains("paddock.json"));
    let (dir, _) = max.close().await;
    assert_eq!(std::fs::read_to_string(dir.path().join("paddock.json")).unwrap(), "{oups");
}

#[tokio::test(flavor = "multi_thread")]
async fn nothing_secret_is_written() {
    let max = Pc::create("Max").await;
    let lea = Pc::join("Léa", &max).await;
    max.until("the card", |s| s.paddock.as_ref().unwrap().garages.first().is_some_and(|g| g.visit.is_some())).await;
    let p = max.info();
    let secrets = [p.code.trim_start_matches("PADDOCK-").to_string(), p.garages[0].visit.clone().unwrap().token];
    assert!(p.code.starts_with("PADDOCK-") && max.keys.get().unwrap().contains(&p.code));
    let lines = max.lines.clone();
    let (dir, _) = max.close().await;
    let written = std::fs::read_to_string(dir.path().join("paddock.json")).unwrap();
    assert!(written.contains("Léa"), "{written}");
    let log = lines.lock().unwrap().iter().map(|l| l.text.clone()).collect::<Vec<_>>().join("\n");
    assert!(log.contains("relié à Léa"), "{log}");
    for s in secrets {
        assert!(!written.contains(&s) && !log.contains(&s));
    }
    lea.close().await;
}
