//! A team race between PCs, without a rendezvous: here every address is this PC's.

use fbt_bridge_lib::config::Config;
use fbt_bridge_lib::engine::{Engine, EngineParams};
use fbt_bridge_lib::log::LogSink;
use fbt_bridge_lib::share::{Invite, Kind, LinkState};
use fbt_bridge_lib::team::{Entry, Host, HostConfig, Member, MemberConfig, TeamLink, pc_id};
use fbt_server::embedded::{Embedded, EmbeddedConfig, HostKeys, start};
use futures_util::{SinkExt, StreamExt};
use lmu_reader::testing::SnapBuilder;
use lmu_reader::{ReaderError, ReplaySource, Snapshot};
use protocol::{LapSample, LapUpload};
use serde_json::{Value, json};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;
use tokio::sync::watch;
use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest};

const HOST_KEY: [u8; 32] = [1; 32];

struct Hosting {
    server: Embedded,
    host: Host,
}

async fn hosting(dir: &Path, rendezvous: bool) -> Hosting {
    hosting_at(dir, rendezvous, 0).await
}

async fn hosting_at(dir: &Path, rendezvous: bool, udp_port: u16) -> Hosting {
    let server = start(EmbeddedConfig {
        db_path: dir.join("equipe.db"),
        site_dir: dir.into(),
        port: 0,
        username: "Max".into(),
        team_id: "equipe".into(),
        host: Some(HostKeys { pc: pc_id(&HOST_KEY), jwt_secret: vec![9; 32] }),
    })
    .await
    .unwrap();
    let host = Host::start(HostConfig { key: HOST_KEY, secret: [5; 16], name: "Max".into(), members: server.members(), rendezvous, udp_port, log: LogSink::new(|_| {}) }).await.unwrap();
    Hosting { server, host }
}

impl Hosting {
    async fn end(self, ended: bool) {
        self.host.stop(ended).await;
        self.server.stop().await;
    }
}

fn config(dir: &Path, n: u8, name: &str, invite: Invite, entry: Option<Entry>) -> MemberConfig {
    MemberConfig { key: [n; 32], invite, name: name.into(), entry, site_dir: dir.into(), port: 0, rendezvous: false, log: LogSink::new(|_| {}) }
}

async fn site() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("index.html"), "<p>le site</p>").unwrap();
    dir
}

async fn until(mut rx: watch::Receiver<TeamLink>, what: &str, ok: impl Fn(&TeamLink) -> bool) -> TeamLink {
    tokio::time::timeout(Duration::from_secs(20), rx.wait_for(|s| ok(s))).await.unwrap_or_else(|_| panic!("never: {what}")).unwrap().clone()
}

fn linked(s: &TeamLink) -> bool {
    s.pcs.iter().any(|p| p.link == LinkState::Direct)
}

fn error(r: Result<Member, String>) -> String {
    r.err().expect("refused")
}

async fn get(origin: &str, token: &str, path: &str) -> (u16, Value) {
    let r = reqwest::Client::new().get(format!("{origin}{path}")).bearer_auth(token).send().await.unwrap();
    (r.status().as_u16(), r.json().await.unwrap_or(Value::Null))
}

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// The dashboard's socket, past its hello.
async fn dashboard(origin: &str, token: &str) -> Socket {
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

#[tokio::test(flavor = "multi_thread")]
async fn strategy_and_laps_are_shared() {
    let dir = site().await;
    let h = hosting(dir.path(), false).await;
    let lea = Member::start(config(dir.path(), 2, "Léa", h.host.invite(), None)).await.unwrap();
    let pass = lea.entry().pass;
    assert_eq!((pass.username.as_str(), pass.team_id.as_str(), lea.entry().host.as_str()), ("Léa", "equipe", "Max"));
    let s = until(h.host.state(), "Léa linked", linked).await;
    assert_eq!((s.hosting, s.pcs[0].name.as_str()), (true, "Léa"));

    // The site is the member's own, the data are the host's.
    assert_eq!(reqwest::get(format!("{}/equipe/equipe", lea.origin)).await.unwrap().text().await.unwrap(), "<p>le site</p>");
    let trap = reqwest::Client::new().get(&lea.origin).header("host", "piege.test").send().await.unwrap();
    assert_eq!(trap.status().as_u16(), 421);

    let lap = LapUpload { session_id: "equipe_RACE_1765500000".into(), lap: 1, driver_name: "Léa".into(), lap_time: Some(91.2), invalidated: false, avg_speed_kmh: 180.0, samples: vec![LapSample::default()] };
    let r = reqwest::Client::new().post(format!("{}/api/laps", lea.origin)).bearer_auth(&pass.token).json(&lap).send().await.unwrap();
    assert_eq!(r.status().as_u16(), 201);
    assert_eq!(get(&h.server.origin, &h.server.token, "/api/sessions/equipe_RACE_1765500000/laps/1").await.1["driver_name"], "Léa");

    let mut max_screen = dashboard(&h.server.origin, &h.server.token).await;
    let mut lea_screen = dashboard(&lea.origin, &pass.token).await;
    lea_screen.send(Message::text(json!({ "t": "strategy_edit", "base_version": 0, "plan": { "arrets": 3 } }).to_string())).await.unwrap();
    let plan = next(&mut max_screen, "strategy").await;
    assert_eq!((&plan["plan"], &plan["edited_by"]), (&json!({ "arrets": 3 }), &json!("Léa")));
    lea.stop().await;
    h.end(false).await;
}

/// A member drives: its bridge talks to the host through the link, and everybody sees the car.
#[tokio::test(flavor = "multi_thread")]
async fn the_whole_team_sees_the_member_who_drives() {
    let dir = site().await;
    let h = hosting(dir.path(), false).await;
    let lea = Member::start(config(dir.path(), 2, "Léa", h.host.invite(), None)).await.unwrap();
    let pass = lea.entry().pass;
    let mut screens = [dashboard(&h.server.origin, &h.server.token).await, dashboard(&lea.origin, &pass.token).await];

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
            laps_dir: dir.path().join("laps"),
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
    h.end(false).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn members_come_back_after_the_host() {
    let dir = site().await;
    let h = hosting(dir.path(), false).await;
    let addr = h.host.invite().addr;
    let port = addr.ip_addrs().find(|a| a.is_ipv4()).unwrap().port();
    let lea = Member::start(config(dir.path(), 2, "Léa", h.host.invite(), None)).await.unwrap();
    let token = lea.entry().pass.token;
    until(lea.state(), "linked", linked).await;
    h.end(false).await;
    until(lea.state(), "host away", |s| !linked(s)).await;
    assert_eq!(get(&lea.origin, &token, "/api/me").await.0, 502, "neither signed out nor stuck");

    // Without a rendezvous the host must come back at the same address.
    let h = hosting_at(dir.path(), false, port).await;
    until(lea.state(), "back", linked).await;
    assert_eq!(get(&lea.origin, &token, "/api/me").await.0, 200, "the page and the bridge keep their token");
    lea.stop().await;
    h.end(false).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_member_starts_without_the_host() {
    let dir = site().await;
    let h = hosting(dir.path(), false).await;
    let invite = h.host.invite();
    let lea = Member::start(config(dir.path(), 2, "Léa", invite.clone(), None)).await.unwrap();
    let entry = lea.entry();
    lea.stop().await;
    h.end(false).await;

    let lea = tokio::time::timeout(Duration::from_secs(3), Member::start(config(dir.path(), 2, "Léa", invite, Some(entry.clone())))).await.expect("at once").unwrap();
    assert_eq!(reqwest::get(&lea.origin).await.unwrap().status().as_u16(), 200);
    assert_eq!(get(&lea.origin, &entry.pass.token, "/api/me").await.0, 502);
    assert_eq!(lea.state().borrow().pcs[0].name, "Max");
    lea.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn one_name_one_driver() {
    let dir = site().await;
    let h = hosting(dir.path(), false).await;
    let lea = Member::start(config(dir.path(), 2, "Léa", h.host.invite(), None)).await.unwrap();
    let e = error(Member::start(config(dir.path(), 3, "Léa", h.host.invite(), None)).await);
    assert!(e.contains("déjà pris"), "{e}");
    let e = error(Member::start(config(dir.path(), 3, "max", h.host.invite(), None)).await);
    assert!(e.contains("déjà pris"), "{e}");
    let e = error(Member::start(config(dir.path(), 3, " \n", h.host.invite(), None)).await);
    assert!(e.contains("nom"), "{e}");
    assert_eq!(h.host.state().borrow().pcs.len(), 1);
    lea.stop().await;
    h.end(false).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_code_shuts_the_old_one_out() {
    let dir = site().await;
    let h = hosting(dir.path(), false).await;
    let old = h.host.invite();
    let lea = Member::start(config(dir.path(), 2, "Léa", old.clone(), None)).await.unwrap();
    until(lea.state(), "linked", linked).await;
    h.host.new_code([6; 16]);
    let s = until(lea.state(), "sent away", |s| s.problem.is_some()).await;
    assert!(s.problem.unwrap().contains("code"));
    let e = error(Member::start(config(dir.path(), 3, "Tom", old, None)).await);
    assert!(e.contains("code"), "{e}");
    let tom = Member::start(config(dir.path(), 3, "Tom", h.host.invite(), None)).await.unwrap();
    assert_eq!(h.host.state().borrow().pcs.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["Tom"]);
    lea.stop().await;
    tom.stop().await;
    h.end(false).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn members_know_the_race_is_over() {
    let dir = site().await;
    let h = hosting(dir.path(), false).await;
    let lea = Member::start(config(dir.path(), 2, "Léa", h.host.invite(), None)).await.unwrap();
    until(lea.state(), "linked", linked).await;
    h.end(true).await;
    let s = until(lea.state(), "over", |s| s.problem.is_some()).await;
    assert_eq!(s.problem.as_deref(), Some("L'hôte a terminé la course"));
    lea.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_two_codes_do_not_mix() {
    let dir = site().await;
    let h = hosting(dir.path(), false).await;
    let i = h.host.invite();
    let code = i.encode(Kind::Team);
    assert_eq!(Invite::decode(&format!(" {code}\n"), Kind::Team).unwrap().secret, i.secret);
    assert!(Invite::decode(&code, Kind::Share).unwrap_err().contains("Course en équipe"));
    assert!(Invite::decode(&i.encode(Kind::Share), Kind::Team).unwrap_err().contains("Partage"));
    assert!(Invite::decode(&code[..40], Kind::Team).unwrap_err().contains("EQUIPE-"));
    let e = error(Member::start(MemberConfig { key: HOST_KEY, ..config(dir.path(), 1, "Max", i, None) }).await);
    assert!(e.contains("ton propre PC"), "{e}");
    h.end(false).await;
}

/// Through the public rendezvous, with the code as a driver pastes it, then the host restarts.
/// Needs the Internet: `--ignored`.
#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn a_pasted_code_joins_and_survives_a_restart() {
    let dir = site().await;
    let h = hosting(dir.path(), true).await;
    let code = until(h.host.state(), "a code", |s| !s.code.is_empty()).await.code;
    println!("code of {} characters", code.len());
    let t = std::time::Instant::now();
    let c = MemberConfig { rendezvous: true, ..config(dir.path(), 2, "Léa", Invite::decode(&code, Kind::Team).unwrap(), None) };
    let lea = Member::start(c).await.unwrap();
    println!("joined in {:?}", t.elapsed());
    h.end(false).await;
    until(lea.state(), "host away", |s| !linked(s)).await;
    let t = std::time::Instant::now();
    let h = hosting(dir.path(), true).await;
    until(lea.state(), "back", linked).await;
    println!("back {:?} after the host's restart", t.elapsed());
    assert_eq!(get(&lea.origin, &lea.entry().pass.token, "/api/me").await.0, 200);
    let again = until(h.host.state(), "a code", |s| !s.code.is_empty()).await.code;
    println!("same code: {}", again == code);
    lea.stop().await;
    h.end(true).await;
}
