//! A team race between PCs, without a rendezvous: here every address is this PC's.

use nmfs_bridge_lib::config::Config;
use nmfs_bridge_lib::engine::{Engine, EngineParams};
use nmfs_bridge_lib::log::LogSink;
use nmfs_bridge_lib::peer::{Invite, Kind, LinkState};
use nmfs_bridge_lib::team::{COPY_DIFFERS, Race, RaceConfig, Role, Takeover, TeamLink};
use futures_util::{SinkExt, StreamExt};
use lmu_reader::testing::SnapBuilder;
use lmu_reader::{ReaderError, ReplaySource, Snapshot};
use protocol::{LapSample, LapUpload};
use serde_json::{Value, json};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest};

/// The PCs of a test, each with its folder.
struct Pcs(tempfile::TempDir);

impl Pcs {
    fn new() -> Pcs {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("index.html"), "<p>le site</p>").unwrap();
        Pcs(dir)
    }

    fn folder(&self, n: u8) -> std::path::PathBuf {
        self.0.path().join(n.to_string())
    }

    fn pc(&self, n: u8, name: &str) -> RaceConfig {
        RaceConfig { key: [n; 32], secret: [5; 16], name: name.into(), dir: self.folder(n), site_dir: self.0.path().into(), extra: Default::default(), port: 0, rendezvous: false, to: None, replace: false, log: LogSink::new(|_| {}) }
    }

    async fn max(&self) -> Race {
        Race::open(self.pc(1, "Max")).await.unwrap()
    }

    /// A PC that enters with the code of `by`.
    async fn join(&self, n: u8, name: &str, by: &Race) -> Result<Race, String> {
        let i = by.invite();
        Race::join(RaceConfig { secret: i.secret, to: Some(i.addr), ..self.pc(n, name) }).await
    }

    /// Max hosts, Léa and Tom follow, and either could take over.
    async fn three(&self) -> [Race; 3] {
        self.with(self.max().await).await
    }

    async fn with(&self, max: Race) -> [Race; 3] {
        let lea = self.join(2, "Léa", &max).await.unwrap();
        let tom = self.join(3, "Tom", &max).await.unwrap();
        for r in [&max, &lea, &tom] {
            until(r, "ready to take over", |s| s.takeover == Some(Takeover::Ready)).await;
        }
        [max, lea, tom]
    }
}

async fn until(race: &Race, what: &str, ok: impl Fn(&TeamLink) -> bool) -> TeamLink {
    let mut rx = race.state();
    match tokio::time::timeout(Duration::from_secs(30), rx.wait_for(|s| ok(s))).await {
        Ok(s) => s.unwrap().clone(),
        Err(_) => panic!("never: {what}: {:?}", race.state().borrow().clone()),
    }
}

/// Which of two PCs hosts, once one does and the other follows.
async fn new_host<'a>(a: &'a Race, b: &'a Race) -> (&'a Race, &'a Race) {
    let settled = |s: &TeamLink| matches!(s.role, Role::Host | Role::Member);
    until(a, "a host again", settled).await;
    until(b, "a host again", settled).await;
    if a.state().borrow().role == Role::Host { (a, b) } else { (b, a) }
}

fn error(r: Result<Race, String>) -> String {
    r.err().expect("refused")
}

fn names(s: &TeamLink) -> Vec<&str> {
    s.pcs.iter().map(|p| p.name.as_str()).collect()
}

async fn get(race: &Race, path: &str) -> (u16, Value) {
    let token = race.pass().await.expect("an account").token;
    let r = reqwest::Client::new().get(format!("{}{path}", race.origin)).bearer_auth(token).send().await.unwrap();
    (r.status().as_u16(), r.json().await.unwrap_or(Value::Null))
}

const SESSION: &str = "equipe_RACE_1765500000";

async fn send_lap(race: &Race, lap: u32) -> u16 {
    let pass = race.pass().await.expect("an account");
    let lap = LapUpload { session_id: SESSION.into(), lap, driver_name: pass.username, lap_time: Some(91.2), invalidated: false, avg_speed_kmh: 180.0, samples: vec![LapSample::default()] };
    reqwest::Client::new().post(format!("{}/api/laps", race.origin)).bearer_auth(&pass.token).json(&lap).send().await.unwrap().status().as_u16()
}

/// The PC `n` starts its app again. The others are where they were, except `moved`: here no
/// rendezvous tells where it went.
async fn again(pcs: &Pcs, n: u8, name: &str, moved: Option<&Race>) -> Race {
    Race::resume(RaceConfig { to: moved.map(|r| r.invite().addr), ..pcs.pc(n, name) }).await.unwrap()
}

/// Who drove a lap, according to the PC asked.
async fn driver(race: &Race, lap: u32) -> Value {
    let (status, lap) = get(race, &format!("/api/sessions/{SESSION}/laps/{lap}")).await;
    if status == 200 { lap["driver_name"].clone() } else { json!(status) }
}

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// The dashboard's socket, past its hello.
async fn dashboard(race: &Race) -> Socket {
    let (origin, token) = (&race.origin, race.pass().await.expect("an account").token);
    let mut req = format!("{}/ws/site", origin.replacen("http", "ws", 1)).into_client_request().unwrap();
    req.headers_mut().insert("origin", origin.parse().unwrap());
    let (mut ws, _) = tokio_tungstenite::connect_async(req).await.unwrap();
    ws.send(Message::text(json!({ "t": "hello", "protocol_version": 1, "token": token, "team_id": "equipe" }).to_string())).await.unwrap();
    assert_eq!(next(&mut ws, "welcome").await["t"], "welcome");
    ws
}

async fn next(ws: &mut Socket, kind: &str) -> Value {
    let read = async {
        loop {
            let m: Value = serde_json::from_str(ws.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
            assert_ne!(m["t"], "rejected", "{m}");
            if m["t"] == kind {
                return m;
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(10), read).await.unwrap_or_else(|_| panic!("never: {kind}"))
}


async fn plan(screen: &mut Socket, version: u32, stops: u32) {
    screen.send(Message::text(json!({ "t": "strategy_edit", "base_version": version, "plan": { "arrets": stops } }).to_string())).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn strategy_and_laps_are_shared() {
    let pcs = Pcs::new();
    let max = pcs.max().await;
    let lea = pcs.join(2, "  Léa ", &max).await.unwrap();
    let pass = lea.pass().await.unwrap();
    assert_eq!((pass.username.as_str(), pass.team_id.as_str()), ("Léa", "equipe"));
    let s = until(&max, "Léa linked", |s| s.pcs.iter().any(|p| p.link == LinkState::Direct)).await;
    assert_eq!((s.role, names(&s)), (Role::Host, vec!["Léa"]));
    let s = until(&lea, "Max hosts", |s| s.role == Role::Member && s.pcs[0].hosting).await;
    assert_eq!((names(&s), s.takeover), (vec!["Max"], Some(Takeover::TooFew)));

    // The site is the member's own, the data are the host's.
    assert_eq!(reqwest::get(format!("{}/equipe/equipe", lea.origin)).await.unwrap().text().await.unwrap(), "<p>le site</p>");
    let trap = reqwest::Client::new().get(&lea.origin).header("host", "piege.test").send().await.unwrap();
    assert_eq!(trap.status().as_u16(), 421);

    assert_eq!(send_lap(&lea, 1).await, 201);
    assert_eq!(driver(&max, 1).await, "Léa");

    let mut max_screen = dashboard(&max).await;
    let mut lea_screen = dashboard(&lea).await;
    plan(&mut lea_screen, 0, 3).await;
    let seen = next(&mut max_screen, "strategy").await;
    assert_eq!((&seen["plan"], &seen["edited_by"]), (&json!({ "arrets": 3 }), &json!("Léa")));
    lea.stop().await;
    max.stop().await;
}

/// A member drives: its bridge talks to the host through the link, and everybody sees the car.
#[tokio::test(flavor = "multi_thread")]
async fn the_whole_team_sees_the_member_who_drives() {
    let pcs = Pcs::new();
    let max = pcs.max().await;
    let lea = pcs.join(2, "Léa", &max).await.unwrap();
    let pass = lea.pass().await.unwrap();
    let mut screens = [dashboard(&max).await, dashboard(&lea).await];

    let mut b = SnapBuilder::new();
    b.session(10, false).speed_ms(50.0);
    let frames: Vec<Snapshot> = (0..300).map(|i| b.lap(1).lap_dist(i as f64).snapshot()).collect();
    let source = Mutex::new(Some(ReplaySource::from_snapshots(frames, Duration::from_millis(16))));
    let engine = Engine::start(
        Box::new(move || source.lock().unwrap().take().map(|s| Box::new(s) as _).ok_or(ReaderError::GameNotRunning)),
        EngineParams {
            config: Config { team_id: Some(pass.team_id), server_url: lea.origin.clone(), ..Config::default() },
            token: pass.token,
            username: pass.username,
            laps_dir: pcs.folder(9),
            lmu_rest_url: "http://127.0.0.1:9".into(),
        },
        LogSink::discard(),
    );
    for screen in &mut screens {
        assert_eq!(next(screen, "active_driver").await["name"], "Léa");
        next(screen, "car").await;
    }
    engine.stop();
    lea.stop().await;
    max.stop().await;
}

/// The host's PC loses its power: one of the two others hosts, with everything.
#[tokio::test(flavor = "multi_thread")]
async fn the_race_goes_on_when_the_host_dies() {
    let pcs = Pcs::new();
    let power = tokio::runtime::Runtime::new().unwrap();
    let max = power.spawn(Race::open(pcs.pc(1, "Max"))).await.unwrap().unwrap();
    let [max, lea, tom] = pcs.with(max).await;
    assert_eq!(send_lap(&lea, 1).await, 201);
    let mut screen = dashboard(&lea).await;
    plan(&mut screen, 0, 3).await;
    next(&mut screen, "strategy").await;
    let mut toms = dashboard(&tom).await;
    let token = lea.pass().await.unwrap().token;

    let t = Instant::now();
    power.shutdown_background();
    let (host, member) = new_host_after(&lea, &tom).await;
    println!("another PC hosts after {:?}", t.elapsed());
    assert!(t.elapsed() < Duration::from_secs(15));

    // Same page, same token: the socket was only cut.
    for old in [&mut screen, &mut toms] {
        tokio::time::timeout(Duration::from_secs(1), async { while let Some(Ok(_)) = old.next().await {} }).await.expect("the old socket is closed");
    }
    let r = reqwest::Client::new().get(format!("{}/api/me", lea.origin)).bearer_auth(token).send().await.unwrap();
    assert_eq!(r.status().as_u16(), 200);
    for r in [host, member] {
        assert_eq!(driver(r, 1).await, "Léa");
        let mut screen = dashboard(r).await;
        let snapshot = next(&mut screen, "snapshot").await;
        assert_eq!(snapshot["strategy"]["plan"], json!({ "arrets": 3 }));
    }
    assert_eq!(send_lap(member, 2).await, 201);
    assert_eq!(driver(host, 2).await, member.pass().await.unwrap().username);
    drop(max);
    lea.stop().await;
    tom.stop().await;
}

/// The two PCs left first see that the host is gone.
async fn new_host_after<'a>(a: &'a Race, b: &'a Race) -> (&'a Race, &'a Race) {
    for r in [a, b] {
        until(r, "the old host is gone", |s| s.role != Role::Member || !s.pcs.iter().any(|p| p.name == "Max" && p.hosting)).await;
    }
    new_host(a, b).await
}

#[tokio::test(flavor = "multi_thread")]
async fn a_host_that_quits_hands_over() {
    let pcs = Pcs::new();
    let [max, lea, tom] = pcs.three().await;
    let t = Instant::now();
    max.leave().await;
    max.stop().await;
    let (host, member) = new_host_after(&lea, &tom).await;
    println!("handed over in {:?}", t.elapsed());
    assert!(t.elapsed() < Duration::from_secs(5), "nobody waits for a PC that said goodbye");
    assert_eq!(send_lap(member, 1).await, 201);
    until(host, "Max is no longer expected", |s| s.pcs.len() == 1).await;
    lea.stop().await;
    tom.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_old_host_comes_back_as_a_member() {
    let pcs = Pcs::new();
    let [max, lea, tom] = pcs.three().await;
    max.stop().await;
    let (host, _) = new_host_after(&lea, &tom).await;
    assert_eq!(send_lap(host, 1).await, 201);

    let max = again(&pcs, 1, "Max", None).await;
    until(&max, "a member", |s| s.role == Role::Member).await;
    assert_eq!(driver(&max, 1).await, host.pass().await.unwrap().username);
    assert_eq!(send_lap(&max, 2).await, 201);
    until(&max, "ready again", |s| s.takeover == Some(Takeover::Ready)).await;
    for r in [max, lea, tom] {
        r.stop().await;
    }
}

/// With two PCs there is no majority: the host goes on without the other one, and the other one
/// waits, or goes on from its copy.
#[tokio::test(flavor = "multi_thread")]
async fn two_pcs_do_not_need_each_other() {
    let pcs = Pcs::new();
    let max = pcs.max().await;
    let lea = pcs.join(2, "Léa", &max).await.unwrap();
    assert_eq!(send_lap(&lea, 1).await, 201);
    lea.stop().await;
    assert_eq!(send_lap(&max, 2).await, 201, "the host needs nobody");

    let lea = again(&pcs, 2, "Léa", None).await;
    until(&lea, "back", |s| s.role == Role::Member).await;
    assert_eq!(driver(&lea, 2).await, "Max");
    assert!(lea.restart().await.is_err(), "the race has a host");
    max.leave().await;
    max.stop().await;
    until(&lea, "searching", |s| s.role == Role::Searching).await;
    assert_eq!(get(&lea, "/api/me").await.0, 503, "neither signed out nor stuck");
    until(&lea, "stuck", |s| s.role == Role::Stuck).await;
    lea.restart().await.unwrap();
    until(&lea, "hosting", |s| s.role == Role::Host).await;
    assert_eq!((driver(&lea, 2).await, send_lap(&lea, 3).await), (json!("Max"), 201));

    // Max had nothing more: it follows without a question.
    let max = again(&pcs, 1, "Max", Some(&lea)).await;
    until(&max, "following", |s| s.role == Role::Member).await;
    assert_eq!(driver(&max, 3).await, "Léa");
    assert!(!pcs.folder(1).join("copies").exists());
    max.stop().await;
    lea.stop().await;
}

/// Both went on alone: neither copy is thrown away without a word.
#[tokio::test(flavor = "multi_thread")]
async fn two_copies_that_differ_are_a_choice() {
    let pcs = Pcs::new();
    let max = pcs.max().await;
    let lea = pcs.join(2, "Léa", &max).await.unwrap();
    assert_eq!(send_lap(&lea, 1).await, 201);
    lea.stop().await;
    assert_eq!(send_lap(&max, 2).await, 201);
    max.stop().await;
    let lea = again(&pcs, 2, "Léa", None).await;
    until(&lea, "stuck", |s| s.role == Role::Stuck).await;
    lea.restart().await.unwrap();
    assert_eq!(send_lap(&lea, 3).await, 201);

    let max = again(&pcs, 1, "Max", Some(&lea)).await;
    let s = until(&max, "a choice", |s| s.other.is_some() && s.role == Role::Host).await;
    assert_eq!(s.other.as_ref().unwrap().name, "Léa");
    until(&lea, "a choice too", |s| s.other.is_some()).await;
    max.follow(&s.other.unwrap().id).await.unwrap();
    let s = until(&max, "following", |s| s.role == Role::Member).await;
    assert_eq!(s.other, None);
    assert_eq!((driver(&max, 3).await, driver(&max, 2).await), (json!("Léa"), json!(404)));
    assert_eq!(std::fs::read_dir(pcs.folder(1).join("copies")).unwrap().count(), 1, "Max's copy is kept");
    max.stop().await;
    lea.stop().await;
}

/// Joining does not put a copy aside without asking, when it holds something that the race has not.
#[tokio::test(flavor = "multi_thread")]
async fn joining_asks_before_replacing_a_copy() {
    let pcs = Pcs::new();
    let lea = Race::open(pcs.pc(2, "Léa")).await.unwrap();
    assert_eq!(send_lap(&lea, 1).await, 201);
    lea.stop().await;
    let max = pcs.max().await;
    let config = |replace| RaceConfig { replace, to: Some(max.invite().addr), ..pcs.pc(2, "Léa") };
    assert_eq!(error(Race::join(config(false)).await), COPY_DIFFERS);
    let lea = Race::resume(pcs.pc(2, "Léa")).await.unwrap();
    until(&lea, "hosting its own", |s| s.role == Role::Host).await;
    assert_eq!(driver(&lea, 1).await, "Léa", "untouched");
    lea.stop().await;

    let lea = Race::join(config(true)).await.unwrap();
    assert_eq!(driver(&lea, 1).await, 404);
    assert_eq!(std::fs::read_dir(pcs.folder(2).join("copies")).unwrap().count(), 1);
    lea.stop().await;
    max.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_member_starts_without_the_host() {
    let pcs = Pcs::new();
    let max = pcs.max().await;
    let lea = pcs.join(2, "Léa", &max).await.unwrap();
    lea.stop().await;
    max.stop().await;

    let lea = tokio::time::timeout(Duration::from_secs(3), Race::resume(pcs.pc(2, "Léa"))).await.expect("at once").unwrap();
    assert_eq!(reqwest::get(&lea.origin).await.unwrap().status().as_u16(), 200);
    assert_eq!(get(&lea, "/api/me").await.0, 503);
    assert_eq!(names(&lea.state().borrow()), ["Max"]);
    lea.stop().await;
}

/// The code of any PC of the race opens it.
#[tokio::test(flavor = "multi_thread")]
async fn a_member_lets_others_in() {
    let pcs = Pcs::new();
    let max = pcs.max().await;
    let lea = pcs.join(2, "Léa", &max).await.unwrap();
    let tom = pcs.join(3, "Tom", &lea).await.unwrap();
    until(&tom, "Max hosts", |s| s.role == Role::Member && s.pcs.iter().any(|p| p.name == "Max" && p.hosting)).await;
    until(&tom, "all linked", |s| s.pcs.len() == 2 && s.pcs.iter().all(|p| p.link == LinkState::Direct)).await;
    for r in [tom, lea, max] {
        r.stop().await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn one_name_one_driver() {
    let pcs = Pcs::new();
    let max = pcs.max().await;
    let lea = pcs.join(2, "Léa", &max).await.unwrap();
    for name in ["Léa", "max"] {
        let e = error(pcs.join(3, name, &max).await);
        assert!(e.contains("déjà pris"), "{e}");
    }
    let e = error(pcs.join(3, " \n", &max).await);
    assert!(e.contains("nom"), "{e}");
    lea.stop().await;
    max.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_code_shuts_the_old_one_out() {
    let pcs = Pcs::new();
    let max = pcs.max().await;
    let old = max.invite();
    let lea = pcs.join(2, "Léa", &max).await.unwrap();
    assert!(lea.new_code([7; 16]).await.is_err(), "the host's to change");
    max.new_code([6; 16]).await.unwrap();
    let s = until(&lea, "sent away", |s| s.problem.is_some()).await;
    assert!(s.problem.unwrap().contains("code"));
    let e = error(Race::join(RaceConfig { secret: old.secret, to: Some(old.addr), ..pcs.pc(3, "Tom") }).await);
    assert!(e.contains("code"), "{e}");
    let tom = pcs.join(3, "Tom", &max).await.unwrap();
    until(&max, "Tom alone", |s| names(s) == ["Tom"]).await;
    for r in [lea, tom, max] {
        r.stop().await;
    }
}

/// Over, the race can still be read on every PC, from its own copy.
#[tokio::test(flavor = "multi_thread")]
async fn everybody_can_read_a_race_that_is_over() {
    let pcs = Pcs::new();
    let max = pcs.max().await;
    let lea = pcs.join(2, "Léa", &max).await.unwrap();
    assert_eq!(send_lap(&lea, 1).await, 201);
    assert!(lea.end().await.is_err(), "the host's to say");
    max.end().await.unwrap();
    for r in [&max, &lea] {
        until(r, "over", |s| s.role == Role::Ended).await;
    }
    max.leave().await;
    max.stop().await;
    assert_eq!(driver(&lea, 1).await, "Léa");
    assert_eq!(send_lap(&lea, 2).await, 403);
    lea.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_codes_do_not_mix() {
    let pcs = Pcs::new();
    let max = pcs.max().await;
    let i = max.invite();
    let code = i.encode(Kind::Team);
    assert_eq!(max.state().borrow().code, code);
    assert_eq!(Invite::decode(&format!(" {code}\n"), Kind::Team).unwrap().secret, i.secret);
    assert!(Invite::decode(&code, Kind::Share).unwrap_err().contains("Course en équipe"));
    assert!(Invite::decode(&i.encode(Kind::Share), Kind::Team).unwrap_err().contains("Partage"));
    let paddock = i.encode(Kind::Paddock);
    assert!(paddock.starts_with("PADDOCK-"));
    assert_eq!(Invite::decode(&paddock, Kind::Paddock).unwrap().secret, i.secret);
    assert!(Invite::decode(&paddock, Kind::Team).unwrap_err().contains("« Paddock »"));
    assert!(Invite::decode(&code, Kind::Paddock).unwrap_err().contains("Course en équipe"));
    assert!(Invite::decode(&code[..40], Kind::Team).unwrap_err().contains("EQUIPE-"));
    let own = RaceConfig { key: [1; 32], secret: i.secret, to: Some(i.addr), ..pcs.pc(4, "Max") };
    let e = error(Race::join(own).await);
    assert!(e.contains("ton propre PC"), "{e}");
    max.stop().await;
}

/// Through the public rendezvous, with the code as a driver pastes it, then the host restarts.
/// Needs the Internet: `--ignored`.
#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn a_pasted_code_joins_and_survives_a_restart() {
    let pcs = Pcs::new();
    let far = |n, name| RaceConfig { rendezvous: true, ..pcs.pc(n, name) };
    let max = Race::open(far(1, "Max")).await.unwrap();
    let code = until(&max, "a code", |s| !s.code.is_empty()).await.code;
    println!("code of {} characters", code.len());
    let i = Invite::decode(&code, Kind::Team).unwrap();
    let join = |n, name| Race::join(RaceConfig { secret: i.secret, to: Some(i.addr.clone()), ..far(n, name) });
    let t = Instant::now();
    let lea = join(2, "Léa").await.unwrap();
    println!("joined in {:?}", t.elapsed());
    let tom = join(3, "Tom").await.unwrap();
    until(&max, "ready to take over", |s| s.takeover == Some(Takeover::Ready)).await;
    println!("three PCs ready after {:?}", t.elapsed());
    let t = Instant::now();
    max.stop().await;
    new_host_after(&lea, &tom).await;
    println!("another PC hosts after {:?}", t.elapsed());
    let t = Instant::now();
    let max = Race::resume(far(1, "Max")).await.unwrap();
    until(&max, "back", |s| s.role == Role::Member).await;
    println!("back {:?} after the restart", t.elapsed());
    let again = until(&max, "a code", |s| !s.code.is_empty()).await.code;
    println!("same code: {}", again == code);
    for r in [max, lea, tom] {
        r.stop().await;
    }
}
