//! The Paddock between PCs, without a rendezvous: here every address is this PC's.

use futures_util::{SinkExt, StreamExt};
use nmfs_bridge_lib::auth_store::{MemoryStore, TokenStore};
use nmfs_bridge_lib::commands::Core;
use nmfs_bridge_lib::config::Mode;
use nmfs_bridge_lib::log::{LogLine, LogSink};
use nmfs_bridge_lib::paddock::{House, Paddock};
use nmfs_bridge_lib::peer::{Invite, Kind};
use nmfs_bridge_lib::team::{Race, RaceConfig, Takeover};
use nmfs_server::embedded::{Embedded, EmbeddedConfig, start};
use protocol::*;
use serde_json::{Value, json};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest};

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
        paddock.house(Some(House::alone(server.door(Arc::default()).await.unwrap())));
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
        until(&self.paddock, what, ok).await
    }

    async fn sees(&self, names: &[&str]) -> Vec<Garage> {
        sees(&self.paddock, names).await
    }

    async fn show(&self, level: &str) {
        let r = reqwest::Client::new().patch(format!("{}/api/teams/seul/garage", self.server.origin)).bearer_auth(&self.server.token).json(&json!({ "level": level })).send().await.unwrap();
        assert_eq!(r.status().as_u16(), 200);
    }
}

async fn until(paddock: &Paddock, what: &str, ok: impl Fn(&PaddockState) -> bool) -> PaddockState {
    for _ in 0..300 {
        let s = paddock.state();
        if ok(&s) {
            return s;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("never: {what}: {:?}", paddock.state());
}

/// Sees these garages, and no other one, as present.
async fn sees(paddock: &Paddock, names: &[&str]) -> Vec<Garage> {
    let s = until(paddock, &format!("sees {names:?}"), |s| s.paddock.as_ref().is_some_and(|p| present(p) == names)).await;
    s.paddock.unwrap().garages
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

/// Léa's PC is off when Tom is put out.
#[tokio::test(flavor = "multi_thread")]
async fn put_out_by_a_new_code() {
    let max = Pc::create("Max").await;
    let (lea, tom) = (Pc::join("Léa", &max).await, Pc::join("Tom", &max).await);
    let zoe = Pc::join("Zoé", &max).await;
    lea.sees(&["Max", "Tom", "Zoé"]).await;
    zoe.sees(&["Léa", "Max", "Tom"]).await;
    let old = max.paddock.invite().unwrap();
    let id = tom.paddock.invite().unwrap().addr.id.to_string();
    let (dir, keys) = lea.close().await;

    assert!(max.paddock.change_code(Some(&"0".repeat(64))).unwrap_err().contains("plus dans"));
    max.paddock.change_code(Some(&id)).unwrap();
    let without_tom = |s: &PaddockState| s.paddock.as_ref().is_some_and(|p| p.people.iter().all(|x| x.name != "Tom") && p.garages.iter().all(|g| g.name != "Tom"));
    max.until("Tom is out", without_tom).await;
    zoe.until("Tom is out", without_tom).await;
    let secret = max.paddock.invite().unwrap().secret;
    assert!(secret != old.secret && zoe.paddock.invite().unwrap().secret == secret);
    assert_eq!(present(&zoe.info()), ["Max"], "those who stay keep their links");
    tom.until("it knows", |s| s.paddock.as_ref().unwrap().removed).await;
    assert!(!max.info().removed && !zoe.info().removed);

    // His app starts again: nobody lets him in, and he reads why.
    let tom = tom.restarted().await;
    tom.until("it still knows", |s| s.paddock.as_ref().unwrap().removed).await;

    // She comes back with the old code, and gets the new one.
    let lea = Pc::at(dir, keys).await;
    lea.sees(&["Max", "Zoé"]).await;
    lea.until("the new code", |s| without_tom(s) && lea.paddock.invite().unwrap().secret == secret).await;
    let kept = Invite::decode(&serde_json::from_str::<Value>(&lea.keys.get().unwrap()).unwrap()["joined"]["code"].as_str().unwrap(), Kind::Paddock).unwrap();
    assert_eq!(kept.secret, secret);
    let written = std::fs::read_to_string(max.dir.path().join("paddock.json")).unwrap();
    assert!(written.contains(&id) && !written.contains(&max.info().code));

    let eve = Pc::new().await;
    assert!(eve.paddock.join("Eve", Invite { addr: max.paddock.invite().unwrap().addr, secret: old.secret }).await.unwrap_err().contains("plus bon"));
    eve.close().await;
    assert!(present(&max.info()) == ["Léa", "Zoé"] && tom.info().removed, "still out");

    // Someone gives him the new code.
    tom.paddock.leave().await.unwrap();
    tom.paddock.join("Tom", lea.paddock.invite().unwrap()).await.unwrap();
    for pc in [&max, &lea, &zoe] {
        pc.until("Tom is back", |s| present(s.paddock.as_ref().unwrap()).contains(&"Tom")).await;
    }
    max.paddock.change_code(None).unwrap();
    let secret = max.paddock.invite().unwrap().secret;
    for pc in [&lea, &tom, &zoe] {
        pc.until("another code", |_| pc.paddock.invite().unwrap().secret == secret).await;
    }
    assert_eq!(present(&max.info()), ["Léa", "Tom", "Zoé"], "nobody was put out");
    for pc in [max, lea, tom, zoe] {
        pc.close().await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn two_new_codes_at_once_end_as_one() {
    let max = Pc::create("Max").await;
    let lea = Pc::join("Léa", &max).await;
    max.sees(&["Léa"]).await;
    max.paddock.change_code(None).unwrap();
    lea.paddock.change_code(None).unwrap();
    max.until("one code", |_| max.paddock.invite().unwrap().secret == lea.paddock.invite().unwrap().secret).await;
    for pc in [max, lea] {
        pc.close().await;
    }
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

// ---- The whole app ----

/// After the door of the garage: the app names a session when it first sees it.
const SEEN: &str = "seul_RACE_2000000000";

struct App {
    core: Core,
    dir: tempfile::TempDir,
    keys: [Arc<MemoryStore>; 3],
}

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

impl App {
    async fn new() -> App {
        Self::start(false).await
    }

    async fn start(rendezvous: bool) -> App {
        Self::at(rendezvous, tempfile::tempdir().unwrap(), Default::default()).await
    }

    async fn at(rendezvous: bool, dir: tempfile::TempDir, keys: [Arc<MemoryStore>; 3]) -> App {
        std::fs::write(dir.path().join("index.html"), "<p>le site</p>").unwrap();
        let [a, b, c] = keys.clone();
        let (mut core, err) = Core::load(dir.path().into(), a, b, c);
        assert_eq!(err, None);
        core.rendezvous = rendezvous;
        core.open_space(dir.path()).await;
        App { core, dir, keys }
    }

    /// Leaves a lap as its page does; answers the status and what is said.
    async fn leave_lap(&self, of: Option<&str>, time: f64, samples: usize) -> (u16, Value) {
        let samples = (0..samples).map(|i| LapSample { distance_m: i as f64, speed_kmh: 200.0 + (i as f64 * 0.37).sin(), ..LapSample::default() }).collect();
        let lap = LapUpload { session_id: SEEN.into(), lap: 7, driver_name: "Compte Steam".into(), lap_time: Some(time), invalidated: false, avg_speed_kmh: 180.0, samples };
        self.own("PUT", "/pc/paddock/ghosts", Some(json!({ "of": of, "track": "Monza", "class": "LMGT3", "vehicle": "Porsche", "lap": lap }))).await
    }

    /// The laps it has, once they are `n` and all here.
    async fn laps(&self, n: usize) -> Vec<Ghost> {
        let mut l = GhostList { me: String::new(), ghosts: Vec::new(), coming: Vec::new(), problem: None };
        for _ in 0..300 {
            l = serde_json::from_value(self.own("GET", "/pc/paddock/ghosts", None).await.1).unwrap();
            if l.ghosts.len() == n && l.coming.is_empty() {
                l.ghosts.sort_by(|a, b| a.lap_time_s.total_cmp(&b.lap_time_s));
                return l.ghosts;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("never {n} laps: {l:?}");
    }

    async fn create(name: &str) -> App {
        let app = Self::new().await;
        app.core.paddock.create(name, "Les potes").await.unwrap();
        app
    }

    /// By address: without a rendezvous, the text of a code holds none.
    async fn join(name: &str, by: &App) -> App {
        let app = Self::new().await;
        app.core.paddock.join(name, by.core.paddock.invite().unwrap()).await.unwrap();
        app
    }

    async fn open_race(&mut self, name: &str) {
        self.core.open_race(name, self.dir.path()).await.unwrap();
    }

    /// Address and token of its page.
    fn page(&self) -> (String, String) {
        let (site, token) = self.core.site_session().expect("a space");
        (site.origin().ascii_serialization(), token.unwrap())
    }

    async fn ask(&self, method: &str, path: &str, token: &str, body: Option<Value>) -> (u16, Value) {
        let mut r = reqwest::Client::new().request(method.parse().unwrap(), format!("{}{path}", self.page().0)).bearer_auth(token);
        if let Some(b) = body {
            r = r.json(&b);
        }
        let r = r.send().await.unwrap();
        (r.status().as_u16(), r.json().await.unwrap_or(Value::Null))
    }

    /// The titles of what Windows shows on this PC from now on.
    fn told(&self) -> Arc<Mutex<Vec<String>>> {
        let told: Arc<Mutex<Vec<String>>> = Arc::default();
        let kept = told.clone();
        assert!(self.core.notifier.show.set(Box::new(move |title, _| kept.lock().unwrap().push(title.into()))).is_ok());
        told
    }

    /// Its identity in the Paddock.
    fn id(&self) -> String {
        self.core.paddock.invite().unwrap().addr.id.to_string()
    }

    /// As its own page does.
    async fn own(&self, method: &str, path: &str, body: Option<Value>) -> (u16, Value) {
        self.ask(method, path, &self.page().1, body).await
    }

    async fn drive(&self, session: &str, driver: &str) {
        let lap = LapUpload { session_id: session.into(), lap: 1, driver_name: driver.into(), lap_time: Some(91.2), invalidated: false, avg_speed_kmh: 180.0, samples: vec![LapSample::default()] };
        assert_eq!(self.own("POST", "/api/laps", Some(json!(lap))).await.0, 201);
    }

    async fn until(&self, what: &str, ok: impl Fn(&PaddockState) -> bool) -> PaddockState {
        until(&self.core.paddock, what, ok).await
    }

    async fn sees(&self, names: &[&str]) -> Vec<Garage> {
        sees(&self.core.paddock, names).await
    }

    /// The only garage it sees, once it can be visited.
    async fn visited(&self, name: &str) -> (Garage, String) {
        let s = self.until(&format!("{name} open"), |s| s.paddock.as_ref().is_some_and(|p| present(p) == [name] && p.garages.iter().any(|g| g.name == name && g.visit.is_some()))).await;
        let g = s.paddock.unwrap().garages.into_iter().find(|g| g.name == name).unwrap();
        let token = g.visit.clone().unwrap().token;
        (g, token)
    }

    /// The live screen of a garage: what it says first.
    async fn watch(&self, g: &Garage, origin: &str) -> (Socket, Value) {
        let visit = g.visit.clone().unwrap();
        let mut req = format!("{}/pc/garages/{}/ws/site", self.page().0.replacen("http", "ws", 1), g.id).into_client_request().unwrap();
        req.headers_mut().insert("origin", origin.parse().unwrap());
        let (mut ws, _) = tokio_tungstenite::connect_async(req).await.unwrap();
        ws.send(Message::text(json!({ "t": "hello", "protocol_version": 1, "token": visit.token, "team_id": visit.team_id }).to_string())).await.unwrap();
        let first = serde_json::from_str(ws.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
        (ws, first)
    }

    /// Its own game, where the driver is in a car.
    async fn game_on(&self) -> Socket {
        let (at, token) = self.page();
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("{}/ws/bridge", at.replacen("http", "ws", 1))).await.unwrap();
        for m in [
            BridgeMessage::Hello(Hello { protocol_version: PROTOCOL_VERSION, bridge_version: "test".into(), team_id: "seul".into(), token }),
            BridgeMessage::Presence(Presence { state: DriverState::Driving, driver_name: "Max".into(), vehicle_index: Some(0), session_kind: SessionKind::Race }),
            BridgeMessage::SessionStarted(SessionStarted { session_id: SEEN.into(), kind: SessionKind::Race, track: "Monza".into(), driver_name: "Max".into(), elapsed_s: None }),
            BridgeMessage::Env(Env { time_scale: Some(1), setup: vec![SetupValue::default()], ..Env::default() }),
        ] {
            ws.send(Message::text(serde_json::to_string(&m).unwrap())).await.unwrap();
        }
        ws
    }

    /// How many values of the car's setup this garage lets a visitor read.
    async fn setup_values(&self, g: &Garage) -> usize {
        for _ in 0..50 {
            let (mut ws, _) = self.watch(g, &self.page().0).await;
            let snapshot: Value = serde_json::from_str(ws.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
            if let Some(values) = snapshot["env"]["setup"].as_array() {
                return values.len();
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("the game was never seen");
    }

    async fn close(mut self) {
        self.core.close().await;
    }
}

/// Tom comes when Max, who left the challenge, is no longer there.
#[tokio::test(flavor = "multi_thread")]
async fn a_lap_outlives_its_author() {
    let max = App::create("Max").await;
    let lea = App::join("Léa", &max).await;
    // More than 2 MB as the page sends it.
    let (status, list) = max.leave_lap(None, 91.5, 8000).await;
    assert_eq!((status, &list["ghosts"][0]["name"]), (200, &json!("Max")), "{list}");
    let challenge = lea.laps(1).await.remove(0);
    let (status, e) = lea.leave_lap(Some(&challenge.id), 92.0, 50).await;
    assert_eq!(status, 200, "{e}");
    assert_eq!(max.laps(2).await[1].name, "Léa");
    max.close().await;
    let tom = App::join("Tom", &lea).await;
    let laps = tom.laps(2).await;
    assert_eq!(laps.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(), ["Max", "Léa"]);
    let (status, lap) = tom.own("GET", &format!("/pc/paddock/ghosts/{}", challenge.id), None).await;
    assert_eq!((status, lap["samples"].as_array().unwrap().len(), &lap["driver_name"], &lap["session_id"]), (200, 8000, &json!("Max"), &json!("")));
    assert_eq!(tom.ask("GET", "/pc/paddock/ghosts", "faux", None).await.0, 401);
    let (status, e) = tom.own("DELETE", &format!("/pc/paddock/ghosts/{}", challenge.id), None).await;
    assert!(status == 422 && e["error"].as_str().unwrap().contains("auteur"), "{e}");
    tom.close().await;
    lea.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_withdrawn_lap_stays_withdrawn() {
    let max = App::create("Max").await;
    let lea = App::join("Léa", &max).await;
    max.leave_lap(None, 91.5, 50).await;
    let id = lea.laps(1).await.remove(0).id;
    let file = lea.dir.path().join(format!("fantomes/{id}.gz"));
    assert!(file.exists());
    let App { mut core, dir, keys } = lea;
    core.close().await;
    assert_eq!(max.own("DELETE", &format!("/pc/paddock/ghosts/{id}"), None).await.0, 200);
    // She comes back with it.
    let lea = App::at(false, dir, keys).await;
    lea.sees(&["Max"]).await;
    lea.laps(0).await;
    max.laps(0).await;
    assert!(!file.exists());
    lea.close().await;
    max.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn leaving_forgets_the_laps() {
    let max = App::create("Max").await;
    let lea = App::join("Léa", &max).await;
    max.leave_lap(None, 91.5, 50).await;
    let id = lea.laps(1).await.remove(0).id;
    assert_eq!(max.own("DELETE", "/pc/paddock", None).await.0, 200);
    assert!(!max.dir.path().join("fantomes").exists());
    assert_eq!(max.own("GET", "/pc/paddock/ghosts", None).await.0, 404);
    // Back again, my lap is still mine to withdraw.
    max.core.paddock.join("Max", lea.core.paddock.invite().unwrap()).await.unwrap();
    max.laps(1).await;
    assert_eq!(max.own("DELETE", &format!("/pc/paddock/ghosts/{id}"), None).await.0, 200);
    lea.laps(0).await;
    max.close().await;
    lea.close().await;
}

/// The setups of a game, each file holding `text`.
fn game(text: &str) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    for file in ["Monza/course.svm", "Spa/pluie.svm"] {
        let file = dir.path().join(file);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }
    dir
}

fn one() -> SetupFile {
    SetupFile { id: "Monza/course.svm".into(), track: "Monza".into(), name: "course".into() }
}

fn shows(s: &PaddockState, name: &str, setup: bool, files: u32) -> bool {
    s.paddock.as_ref().is_some_and(|p| p.garages.iter().any(|g| g.name == name && g.here && (g.setup, g.setups) == (setup, files)))
}

#[tokio::test(flavor = "multi_thread")]
async fn setups_only_when_ticked_open_and_alone() {
    let mut max = App::create("Max").await;
    let lea = App::join("Léa", &max).await;
    assert_eq!(max.own("GET", "/pc/paddock/setups", None).await, (200, Value::Null), "no game on this PC");
    let dir = game("de Max");
    max.core.paddock.game.set(dir.path().into()).unwrap();
    let (_, all) = max.own("GET", "/pc/paddock/setups", None).await;
    assert_eq!((all.as_array().unwrap().len(), &all[0]), (2, &json!(one())));
    let _game = max.game_on().await;
    let (g, _) = lea.visited("Max").await;
    assert!(!g.setup && g.setups == 0 && lea.setup_values(&g).await == 0, "nothing goes out by itself");
    let theirs = format!("/pc/garages/{}/setups", g.id);
    assert_eq!(lea.own("GET", &theirs, None).await, (200, json!([])));

    let wanted = json!({ "show_setup": true, "offered": ["Monza/course.svm", "../secret.svm", "Spa/absent.svm"] });
    let (status, s) = max.own("PUT", "/pc/paddock/setups", Some(wanted.clone())).await;
    assert_eq!((status, &s["paddock"]["mine"]["show_setup"], &s["paddock"]["mine"]["offered"]), (200, &json!(true), &json!(["Monza/course.svm"])));
    lea.until("the setup", |s| shows(s, "Max", true, 1)).await;
    assert_eq!(lea.setup_values(&g).await, 1);
    assert_eq!(lea.own("GET", &theirs, None).await, (200, json!([one()])));
    for (path, verb) in [("/pc/paddock/setups", "GET"), ("/pc/paddock/setups", "PUT"), (theirs.as_str(), "GET"), (&theirs[..theirs.len() - 1], "PUT")] {
        assert_eq!(lea.ask(verb, path, "faux", Some(wanted.clone())).await.0, 401, "{verb} {path}");
    }

    for level in ["timing", "closed"] {
        assert_eq!(max.own("PATCH", "/api/teams/seul/garage", Some(json!({ "level": level }))).await.0, 200);
        lea.until("no setup", |s| shows(s, "Max", false, 0)).await;
        assert_eq!(lea.own("GET", &theirs, None).await, (200, json!([])), "{level}");
    }
    assert_eq!(max.own("PATCH", "/api/teams/seul/garage", Some(json!({ "level": "open" }))).await.0, 200);
    lea.until("the setup again", |s| shows(s, "Max", true, 1)).await;

    max.open_race("Max").await;
    assert_eq!(max.own("PATCH", "/api/teams/equipe/garage", Some(json!({ "level": "open" }))).await.0, 200);
    let (team, _) = lea.visited("Équipe de Max").await;
    assert_eq!((team.setup, team.setups), (false, 0), "never in a race");
    assert_eq!(lea.own("GET", &format!("/pc/garages/{}/setups", team.id), None).await, (200, json!([])));
    max.close().await;
    lea.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_sealed_plan_goes_with_the_garage() {
    let max = App::create("Max").await;
    let lea = App::join("Léa", &max).await;
    let _game = max.game_on().await;
    let plan = json!({ "session_id": SEEN, "lap": 1, "plan": { "stops": [20, 41], "laps": 60 } });
    until(&max.core.paddock, "the race", |s| s.paddock.as_ref().is_some_and(|p| p.mine.is_some())).await;
    let mut sealed = 0;
    for _ in 0..50 {
        sealed = max.own("POST", "/api/teams/seul/seal", Some(plan.clone())).await.0;
        if sealed == 201 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(sealed, 201);
    let of_max = |s: &PaddockState| s.paddock.as_ref()?.garages.iter().find(|g| g.name == "Max")?.seal.clone();
    let seal = of_max(&lea.until("the seal", |s| of_max(s).is_some()).await).unwrap();
    assert_eq!((seal.lap, seal.opened, seal.plan), (1, false, None));
    assert_eq!(max.own("POST", "/api/teams/seul/seal/open", Some(json!({ "session_id": SEEN }))).await.0, 200);
    let seal = of_max(&lea.until("the plan", |s| of_max(s).is_some_and(|x| x.opened)).await).unwrap();
    assert_eq!(seal.plan, Some(SealedPlan { stops: vec![20, 41], laps: 60 }));
    lea.close().await;
    max.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_setup_is_saved_beside_mine() {
    let max = App::create("Max").await;
    let lea = App::join("Léa", &max).await;
    let (his, hers) = (game("de Max"), game("de Léa"));
    max.core.paddock.game.set(his.path().into()).unwrap();
    assert_eq!(max.own("PUT", "/pc/paddock/setups", Some(json!({ "show_setup": false, "offered": ["Monza/course.svm"] }))).await.0, 200);
    let g = lea.until("the setup", |s| shows(s, "Max", false, 1)).await.paddock.unwrap().garages.remove(0);
    let save = async |file: SetupFile| lea.own("PUT", &format!("/pc/garages/{}/setup", g.id), Some(json!(file))).await;
    let (status, e) = save(one()).await;
    assert!(status == 422 && e["error"].as_str().unwrap().contains("introuvable"), "{e}");
    lea.core.paddock.game.set(hers.path().into()).unwrap();
    assert_eq!(save(one()).await, (200, json!({ "name": "course (Max)" })));
    assert_eq!(save(one()).await, (200, json!({ "name": "course (Max) 2" })));
    let read = |file: &str| std::fs::read_to_string(hers.path().join(file)).unwrap();
    assert_eq!([read("Monza/course.svm"), read("Monza/course (Max).svm"), read("Monza/course (Max) 2.svm")], ["de Léa", "de Max", "de Max"]);
    for id in ["Spa/pluie.svm", "../../secret.svm", "Monza/absent.svm"] {
        let (status, e) = save(SetupFile { id: id.into(), ..one() }).await;
        assert!(status == 404 && e["error"].as_str().unwrap().contains("plus proposé"), "{id}: {e}");
    }
    assert_eq!(save(SetupFile { track: "..".into(), ..one() }).await.0, 422);
    assert_eq!(std::fs::read_dir(hers.path().join("Monza")).unwrap().count(), 3);
    assert_eq!(std::fs::read_to_string(his.path().join("Monza/course.svm")).unwrap(), "de Max");
    max.close().await;
    lea.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_shared_strategy_reaches_my_friends() {
    let max = App::create("Max").await;
    assert_eq!(App::new().await.own("GET", "/pc/paddock/strategies", None).await.0, 404, "in no Paddock");
    let lea = App::join("Léa", &max).await;
    lea.sees(&["Max"]).await;
    for name in ["Le Mans 24 h", "La mienne"] {
        assert_eq!(max.own("PUT", "/pc/strategies", Some(json!({ "name": name, "track": "Le Mans", "plan": { "race": { "duration_h": 24 } } }))).await.0, 200);
    }
    assert_eq!(lea.own("GET", "/pc/paddock/strategies", None).await, (200, json!([])), "nothing goes out by itself");
    let share = async |shared: bool| max.own("PUT", "/pc/strategies/shared", Some(json!({ "name": "Le Mans 24 h", "shared": shared }))).await.0;
    assert_eq!(share(true).await, 200);
    let (_, all) = lea.own("GET", "/pc/paddock/strategies", None).await;
    assert_eq!((all.as_array().unwrap().len(), &all[0]["name"], &all[0]["from"], &all[0]["plan"]["race"]["duration_h"]), (1, &json!("Le Mans 24 h"), &json!("Max"), &json!(24)));
    assert_eq!(max.own("GET", "/pc/paddock/strategies", None).await, (200, json!([])), "mine are not a friend's");
    assert_eq!(share(false).await, 200);
    assert_eq!(lea.own("GET", "/pc/paddock/strategies", None).await, (200, json!([])));
    max.close().await;
    lea.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_planned_race_reaches_everybody() {
    let max = App::create("Max").await;
    let lea = App::join("Léa", &max).await;
    let told = lea.told();
    let page = "/pc/paddock/agenda";
    let start_ms = nmfs_server::store::now_ms() + 73 * 3600 * 1000;
    let (status, a) = max.own("POST", page, Some(json!({ "track": "Spa", "start_ms": start_ms, "hours": 6, "note": "GT3" }))).await;
    assert_eq!((status, &a["meetings"][0]["coming"][0]["name"]), (200, &json!("Max")));
    let race = format!("{page}/{}", a["meetings"][0]["id"].as_str().unwrap());
    assert_eq!(max.own("POST", page, Some(json!({ "track": "Spa", "start_ms": 1000, "hours": null }))).await.0, 422);
    let races = async |app: &App, what: &str, ok: &dyn Fn(&Value) -> bool| {
        for _ in 0..100 {
            let a = app.own("GET", page, None).await.1["meetings"].clone();
            if ok(&a) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("never: {what}");
    };
    races(&lea, "the race", &|m| m[0]["track"] == "Spa" && m[0]["start_ms"] == start_ms && m[0]["hours"] == 6.0).await;
    assert_eq!(lea.own("PUT", &race, Some(json!({ "coming": false }))).await.0, 200);
    races(&max, "her answer", &|m| m[0]["coming"].as_array().is_some_and(|c| c.iter().any(|c| c["name"] == "Léa" && c["coming"] == false))).await;
    assert_eq!(lea.own("DELETE", &race, None).await.0, 422, "not hers");
    assert_eq!(max.own("DELETE", &race, None).await.0, 200);
    races(&lea, "called off", &|m| m == &json!([])).await;
    assert_eq!(*told.lock().unwrap(), ["Max propose une course"]);
    assert!(lea.dir.path().join("calendrier.json").exists());
    lea.core.paddock.leave().await.unwrap();
    assert!(!lea.dir.path().join("calendrier.json").exists());
    assert_eq!(lea.own("GET", page, None).await.0, 404);
    max.close().await;
    lea.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_friend_on_the_track_is_told() {
    let max = App::create("Max").await;
    let lea = App::join("Léa", &max).await;
    let told = lea.told();
    lea.visited("Max").await;
    // Long enough to see him idle.
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let mut game = max.game_on().await;
    let field = Field { vehicles: vec![FieldVehicle { is_player: true, driver: "Max".into(), class: "LMGT3".into(), ..FieldVehicle::default() }], ..Field::default() };
    game.send(Message::text(serde_json::to_string(&BridgeMessage::Field(field)).unwrap())).await.unwrap();
    for _ in 0..100 {
        if !told.lock().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(*told.lock().unwrap(), ["Max prend la piste"]);
    max.close().await;
    lea.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_choice_of_setups_lasts_until_i_leave() {
    let max = Pc::create("Max").await;
    let lea = Pc::join("Léa", &max).await;
    let dir = game("de Max");
    assert!(max.paddock.offer(false, &["Monza/course.svm".into()]).is_ok() && max.info().mine.unwrap().offered.is_empty(), "no game");
    max.paddock.game.set(dir.path().into()).unwrap();
    max.paddock.offer(true, &["Monza/course.svm".into()]).unwrap();
    let max = max.restarted().await;
    let mine = max.info().mine.unwrap();
    assert_eq!((mine.show_setup, mine.offered), (true, vec!["Monza/course.svm".to_string()]));
    lea.until("the setup", |s| shows(s, "Max", true, 1)).await;
    max.paddock.leave().await.unwrap();
    assert!(max.paddock.offer(true, &[]).is_err(), "nowhere to show them");
    max.paddock.create("Max", "Un autre").await.unwrap();
    let mine = max.info().mine.unwrap();
    assert!(!mine.show_setup && mine.offered.is_empty(), "chosen for the friends of before");
    for n in 0..21 {
        std::fs::write(dir.path().join(format!("Spa/{n}.svm")), "x").unwrap();
    }
    max.paddock.game.set(dir.path().into()).unwrap();
    let many: Vec<_> = (0..21).map(|n| format!("Spa/{n}.svm")).collect();
    assert!(max.paddock.offer(false, &many).unwrap_err().contains("20"));
    assert!(max.paddock.offer(false, &many[1..]).is_ok());
    max.close().await;
    lea.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn bad_codes_are_refused() {
    let max = Pc::create("Max").await;
    let i = max.paddock.invite().unwrap();
    let code = i.encode(Kind::Paddock);
    let back = Invite::decode(&format!("  {code}\n"), Kind::Paddock).unwrap();
    assert_eq!((back.addr.id, back.secret), (i.addr.id, i.secret));
    for bad in ["", "bonjour", "PADDOCK-", &code[..30], &code.replacen("PADDOCK-", "", 1), "PADDOCK-é"] {
        assert!(Invite::decode(bad, Kind::Paddock).is_err(), "{bad}");
    }
    let old = Invite::decode("NMFS-abc", Kind::Paddock).unwrap_err();
    assert!(old.contains("ne marchent plus"), "{old}");
    max.close().await;
}

/// Through the public rendezvous, with the code as a friend pastes it. Needs the Internet: `--ignored`.
#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn a_pasted_code_links_directly() {
    let (max, lea) = (App::start(true).await, App::start(true).await);
    let enter = async |app: &App, body: Value| app.own("PUT", "/pc/paddock", Some(body)).await;
    assert_eq!(enter(&max, json!({ "me": "Max", "name": "Les potes" })).await.0, 200);
    let code = max.until("the code", |s| s.paddock.as_ref().is_some_and(|p| !p.code.is_empty())).await.paddock.unwrap().code;
    println!("code of {} characters", code.len());
    max.drive(SEEN, "Max").await;
    let t = Instant::now();
    let (status, s) = enter(&lea, json!({ "me": "Léa", "code": code })).await;
    assert_eq!(status, 200, "{s}");
    println!("linked in {:?}", t.elapsed());
    let (g, token) = lea.visited("Max").await;
    let t = Instant::now();
    assert_eq!(lea.ask("GET", &format!("/pc/garages/{}/api/sessions/{SEEN}/laps/1", g.id), &token, None).await.1["driver_name"], "Max");
    println!("a lap in {:?}", t.elapsed());
    max.close().await;
    lea.until("Max away", |s| s.paddock.as_ref().is_some_and(|p| p.garages.iter().all(|g| !g.here))).await;
    lea.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn only_my_page_is_answered() {
    let app = App::new().await;
    let (at, token) = app.page();
    let (status, s) = app.own("PUT", "/pc/paddock", Some(json!({ "me": "Max", "name": "Les potes" }))).await;
    assert_eq!((status, &s["me"], &s["paddock"]["name"]), (200, &json!("Max"), &json!("Les potes")));
    let code = s["paddock"]["code"].as_str().unwrap().to_string();
    assert!(code.starts_with("PADDOCK-"));
    let http = reqwest::Client::new();
    for wrong in ["", "faux"] {
        for verb in ["GET", "PUT", "DELETE"] {
            let r = http.request(verb.parse().unwrap(), format!("{at}/pc/paddock")).bearer_auth(wrong).json(&json!({ "me": "Eve", "name": "Eve" })).send().await.unwrap();
            assert_eq!(r.status().as_u16(), 401, "{verb}");
            assert!(!r.text().await.unwrap().contains(&code[8..]));
        }
    }
    let trap = http.get(format!("{at}/pc/paddock")).bearer_auth(&token).header("host", "piege.test").send().await.unwrap();
    assert_eq!(trap.status().as_u16(), 421, "a page's own name pointed at this PC");
    for file in ["config.json", "paddock.json"] {
        assert!(!std::fs::read_to_string(app.dir.path().join(file)).unwrap_or_default().contains(&code[8..]), "{file}");
    }
    assert_eq!(app.own("GET", "/pc/paddock", None).await, (200, s));
    let (status, e) = app.own("PUT", "/pc/paddock", Some(json!({ "me": "Max", "code": code }))).await;
    assert!(status == 422 && e["error"].as_str().unwrap().contains("déjà"), "{e}");
    let (status, s) = app.own("DELETE", "/pc/paddock", None).await;
    assert_eq!((status, &s["paddock"]), (200, &Value::Null));
    let (status, e) = app.own("PUT", "/pc/paddock", Some(json!({ "me": "Max", "code": "EQUIPE-abc" }))).await;
    assert!(status == 422 && e["error"].as_str().unwrap().contains("équipe"), "{e}");
    app.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_visit_reads_and_never_writes() {
    let max = App::create("Max").await;
    let lea = App::join("Léa", &max).await;
    max.drive(SEEN, "Max").await;
    let (g, token) = lea.visited("Max").await;
    let at = format!("/pc/garages/{}", g.id);
    let (status, list) = lea.ask("GET", &format!("{at}/api/teams/seul/sessions"), &token, None).await;
    assert_eq!((status, &list[0]["id"]), (200, &json!(SEEN)));
    let lap = format!("{at}/api/sessions/{SEEN}/laps/1");
    assert_eq!(lea.ask("GET", &lap, &token, None).await.1["driver_name"], "Max");
    assert_eq!(lea.own("GET", &lap, None).await.0, 401, "my own token opens nothing there");
    assert_eq!(lea.watch(&g, &lea.page().0).await.1["t"], "welcome");
    assert_eq!(lea.watch(&g, "http://ailleurs.test").await.1["t"], "rejected");
    for (verb, path) in [("POST", "api/laps"), ("PATCH", "api/teams/seul/garage"), ("DELETE", "api/teams/seul/members/x")] {
        assert_eq!(lea.ask(verb, &format!("{at}/{path}"), &token, Some(json!({ "level": "open" }))).await.0, 405, "{verb}");
    }
    let (status, e) = lea.ask("GET", "/pc/garages/inconnu/api/me", &token, None).await;
    assert!(status == 404 && e["error"].is_string(), "{e}");
    max.close().await;
    lea.close().await;
}

/// A PC in a team race, and in the Paddock.
struct Mate {
    race: Race,
    paddock: Paddock,
    _dir: tempfile::TempDir,
}

impl Mate {
    /// Hosts, or enters the race and the Paddock of `by`.
    async fn new(n: u8, name: &str, by: Option<&Mate>) -> Mate {
        let dir = tempfile::tempdir().unwrap();
        let config = RaceConfig { key: [n; 32], secret: [5; 16], name: name.into(), dir: dir.path().join("equipe"), site_dir: dir.path().into(), extra: Default::default(), port: 0, rendezvous: false, to: by.map(|m| m.race.invite().addr), replace: false, relay: Default::default(), log: LogSink::discard() };
        let race = if by.is_some() { Race::join(config).await } else { Race::open(config).await }.unwrap();
        let paddock = Paddock::new(dir.path(), Arc::new(MemoryStore::default()));
        paddock.settle(race.house().await, None);
        paddock.open(false, "", LogSink::discard()).await;
        match by {
            None => paddock.create(name, "Les potes").await,
            Some(m) => paddock.join(name, m.paddock.invite().unwrap()).await,
        }
        .unwrap();
        Mate { race, paddock, _dir: dir }
    }

    async fn send(&self, method: &str, path: &str, body: Value) -> u16 {
        let token = self.race.pass().await.unwrap().token;
        reqwest::Client::new().request(method.parse().unwrap(), format!("{}{path}", self.race.origin)).bearer_auth(token).json(&body).send().await.unwrap().status().as_u16()
    }

    async fn close(self) {
        self.race.leave().await;
        self.race.stop().await;
        self.paddock.close().await;
    }
}

/// Alone, among the friends of `by`.
async fn visitor(name: &str, by: &Mate) -> App {
    let app = App::new().await;
    app.core.paddock.join(name, by.paddock.invite().unwrap()).await.unwrap();
    app
}

#[tokio::test(flavor = "multi_thread")]
async fn one_garage_for_a_team() {
    let max = Mate::new(1, "Max", None).await;
    let lea = Mate::new(2, "Léa", Some(&max)).await;
    let zoe = visitor("Zoé", &max).await;
    let s = zoe.until("both PCs", |s| s.paddock.as_ref().is_some_and(|p| p.seen_by == 2 && present(p) == ["Équipe de Max"])).await.paddock.unwrap();
    assert_eq!((s.garages.len(), s.garages[0].level), (1, GarageLevel::Closed));
    assert_eq!(lea.send("PATCH", "/api/teams/equipe/garage", json!({ "level": "open" })).await, 403, "the leader's to change");
    assert_eq!(max.send("PATCH", "/api/teams/equipe/garage", json!({ "level": "open" })).await, 200);
    let (g, token) = zoe.visited("Équipe de Max").await;
    assert_eq!(zoe.ask("GET", &format!("/pc/garages/{}/api/teams/equipe/sessions", g.id), &token, None).await.0, 200);
    for mate in [&max, &lea] {
        assert_eq!(sees(&mate.paddock, &["Zoé"]).await.len(), 1, "not their own");
        let s = until(&mate.paddock, "its level", |s| s.paddock.as_ref().unwrap().mine.as_ref().is_some_and(|m| m.level == GarageLevel::Open)).await.paddock.unwrap();
        assert_eq!((s.mine.unwrap().name.as_str(), s.seen_by), ("Équipe de Max", 1));
    }
    zoe.close().await;
    lea.close().await;
    max.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_visit_goes_on_when_the_host_stops() {
    let max = Mate::new(1, "Max", None).await;
    let lea = Mate::new(2, "Léa", Some(&max)).await;
    let tom = Mate::new(3, "Tom", Some(&max)).await;
    let zoe = visitor("Zoé", &max).await;
    assert_eq!(max.send("PATCH", "/api/teams/equipe/garage", json!({ "level": "open" })).await, 200);
    let lap = LapUpload { session_id: "equipe_RACE_1765500000".into(), lap: 1, driver_name: "Max".into(), lap_time: Some(91.2), invalidated: false, avg_speed_kmh: 180.0, samples: vec![LapSample::default()] };
    assert_eq!(max.send("POST", "/api/laps", json!(lap)).await, 201);
    zoe.until("the whole team", |s| s.paddock.as_ref().is_some_and(|p| p.seen_by == 3)).await;
    let (g, token) = zoe.visited("Équipe de Max").await;
    let lap = format!("/pc/garages/{}/api/sessions/equipe_RACE_1765500000/laps/1", g.id);
    assert_eq!(zoe.ask("GET", &lap, &token, None).await.0, 200);
    max.race.state().wait_for(|s| s.takeover == Some(Takeover::Ready)).await.unwrap();
    max.close().await;
    let since = Instant::now();
    while zoe.ask("GET", &lap, &token, None).await.0 != 200 {
        assert!(since.elapsed() < Duration::from_secs(30), "no visit any more");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    assert_eq!(zoe.sees(&["Équipe de Max"]).await.len(), 1);
    zoe.close().await;
    lea.close().await;
    tom.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn one_garage_whatever_the_space() {
    let mut max = App::create("Max").await;
    let lea = App::join("Léa", &max).await;
    let (alone, _) = lea.visited("Max").await;
    let (mut screen, first) = lea.watch(&alone, &lea.page().0).await;
    assert_eq!(first["t"], "welcome");
    max.open_race("Max").await;
    let closed = async { while let Some(Ok(m)) = screen.next().await { if m.is_close() { break } } };
    tokio::time::timeout(Duration::from_secs(10), closed).await.expect("the visit is over");
    let garages = lea.sees(&["Équipe de Max"]).await;
    assert_eq!((garages.len(), garages[0].level, garages[0].id == alone.id), (1, GarageLevel::Closed, false));
    max.core.leave_race(max.dir.path()).await.unwrap();
    assert_eq!(lea.visited("Max").await.0.id, alone.id);
    // Reading the race of before shows nobody anything.
    max.core.read_copy(None, max.dir.path()).await.unwrap();
    lea.until("Max closed", |s| s.paddock.as_ref().unwrap().garages[0].level == GarageLevel::Closed).await;
    assert_eq!(max.own("GET", "/pc/paddock", None).await.0, 200, "from there too");
    max.close().await;
    lea.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn online_mode_leaves_the_links() {
    let mut max = App::create("Max").await;
    let lea = App::join("Léa", &max).await;
    lea.sees(&["Max"]).await;
    let site = max.dir.path().to_path_buf();
    max.core.set_mode(Mode::Online, &site).await.unwrap();
    assert_eq!(max.core.paddock.state().paddock, None);
    assert!(max.core.paddock.create("Max", "Un autre").await.is_err());
    lea.until("Max away", |s| s.paddock.as_ref().is_some_and(|p| p.garages.iter().any(|g| g.name == "Max" && !g.here))).await;
    max.core.set_mode(Mode::Solo, &site).await.unwrap();
    assert_eq!(max.core.paddock.state().paddock.unwrap().name, "Les potes");
    lea.sees(&["Max"]).await;
    max.sees(&["Léa"]).await;
    max.close().await;
    lea.close().await;
}

/// The snapshot that a garage gives this PC, or `None` when it does not let it in.
async fn plan_seen(app: &App, g: &Garage) -> Option<i64> {
    let (mut ws, first) = app.watch(g, &app.page().0).await;
    if first["t"] != "welcome" {
        return None;
    }
    let snapshot: Value = serde_json::from_str(ws.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
    snapshot["strategy"]["version"].as_i64()
}

fn only(s: PaddockState, name: &str) -> Garage {
    s.paddock.unwrap().garages.into_iter().find(|g| g.name == name).unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn only_the_invited_pc_gets_in() {
    let max = App::create("Max").await;
    let lea = App::join("Léa", &max).await;
    let tom = App::join("Tom", &max).await;
    assert_eq!(max.own("PATCH", "/api/teams/seul/garage", Some(json!({ "level": "closed" }))).await.0, 200);
    let closed = |s: &PaddockState| s.paddock.as_ref().unwrap().garages.iter().any(|g| g.name == "Max" && g.level == GarageLevel::Closed && g.visit.is_none());
    for pc in [&lea, &tom] {
        pc.until("Max closed", closed).await;
    }
    let s = max.until("Léa's PC", |s| s.paddock.as_ref().unwrap().garages.iter().any(|g| g.name == "Léa" && !g.pcs.is_empty())).await;
    let her = only(s, "Léa").pcs.remove(0);
    assert_eq!(her.name, "Léa");
    assert_eq!(max.own("POST", "/api/teams/seul/engineer", Some(json!({ "pc": her.id, "name": her.name }))).await.0, 201);

    let s = lea.until("the invitation", |s| s.paddock.as_ref().unwrap().garages.iter().any(|g| g.name == "Max" && g.visit.as_ref().is_some_and(|v| v.engineer))).await;
    let garage = only(s, "Max");
    assert_eq!(garage.level, GarageLevel::Closed);
    assert_eq!(plan_seen(&lea, &garage).await, Some(0));
    assert_eq!(max.until("on my own page", |s| s.paddock.as_ref().unwrap().mine.as_ref().unwrap().engineer.is_some()).await.paddock.unwrap().mine.unwrap().engineer, Some(her));
    // The same text on another PC opens nothing, even if it says that it is her.
    let s = tom.until("Max", |s| s.paddock.is_some()).await;
    assert!(only(s.clone(), "Max").engineer.is_none(), "a closed garage tells nobody else");
    let stolen = Garage { visit: garage.visit.clone(), ..only(s, "Max") };
    assert_eq!(plan_seen(&tom, &stolen).await, None);
    let r = reqwest::Client::new().get(format!("{}/pc/garages/{}/api/teams/seul/sessions", tom.page().0, garage.id)).bearer_auth(&stolen.visit.unwrap().token).header("x-nmfs-pc", lea.id()).send().await.unwrap();
    assert_eq!(r.status().as_u16(), 403);
    // Open, the whole Paddock knows.
    max.own("PATCH", "/api/teams/seul/garage", Some(json!({ "level": "open" }))).await;
    tom.until("who is there", |s| s.paddock.as_ref().unwrap().garages.iter().any(|g| g.name == "Max" && g.engineer.as_ref().is_some_and(|e| e.name == "Léa") && !g.visit.as_ref().unwrap().engineer)).await;

    max.own("PATCH", "/api/teams/seul/garage", Some(json!({ "level": "closed" }))).await;
    assert_eq!(max.own("DELETE", "/api/teams/seul/engineer", None).await.0, 200);
    lea.until("no longer", closed).await;
    assert_eq!(plan_seen(&lea, &garage).await, None);
    for app in [max, lea, tom] {
        app.close().await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn the_engineer_of_a_team_follows_its_host() {
    let max = Mate::new(1, "Max", None).await;
    let lea = Mate::new(2, "Léa", Some(&max)).await;
    let tom = Mate::new(3, "Tom", Some(&max)).await;
    let zoe = visitor("Zoé", &max).await;
    let s = zoe.until("the whole team", |s| s.paddock.as_ref().is_some_and(|p| p.garages.first().is_some_and(|g| g.pcs.len() == 3))).await;
    assert_eq!(only(s, "Équipe de Max").pcs.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["Léa", "Max", "Tom"]);
    assert_eq!(max.send("POST", "/api/teams/equipe/engineer", json!({ "pc": zoe.id(), "name": "Zoé" })).await, 201);
    let invited = |s: &PaddockState| s.paddock.as_ref().is_some_and(|p| p.garages.iter().any(|g| g.here && g.visit.as_ref().is_some_and(|v| v.engineer)));
    let garage = only(zoe.until("the invitation", invited).await, "Équipe de Max");
    assert_eq!(plan_seen(&zoe, &garage).await, Some(0), "through any PC of the team");
    max.race.state().wait_for(|s| s.takeover == Some(Takeover::Ready)).await.unwrap();
    max.close().await;
    let since = Instant::now();
    while plan_seen(&zoe, &garage).await != Some(0) {
        assert!(since.elapsed() < Duration::from_secs(30), "no engineer any more");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    zoe.close().await;
    lea.close().await;
    tom.close().await;
}
