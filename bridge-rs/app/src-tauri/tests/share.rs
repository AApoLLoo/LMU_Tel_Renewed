//! Friends' PCs linked two by two, without a rendezvous: here every address is this PC's.

use axum::Router;
use nmfs_bridge_lib::log::LogSink;
use nmfs_bridge_lib::peer::{Invite, Kind, LinkState};
use nmfs_bridge_lib::share::{Share, ShareConfig, ShareState};
use nmfs_server::embedded::{Embedded, EmbeddedConfig, start};
use nmfs_server::guest::Since;
use protocol::{LapSample, LapUpload};
use serde_json::{Value, json};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

const LAST: &str = "seul_RACE_1765500000";

struct Pc {
    server: Embedded,
    share: Share,
    _dir: tempfile::TempDir,
}

async fn solo(dir: &Path) -> Embedded {
    std::fs::create_dir_all(dir.join("site")).unwrap();
    std::fs::write(dir.join("site/index.html"), "<p>le site</p>").unwrap();
    start(EmbeddedConfig { db_path: dir.join("nmfs.db"), site_dir: dir.join("site"), port: 0, username: "pilote".into(), team_id: "seul".into(), extra: Default::default() }).await.unwrap()
}

/// `name`'s app, with one lap recorded in `LAST` on both PCs: same session name, other data.
async fn pc(name: &str) -> Pc {
    pc_with(name, false).await
}

async fn pc_with(name: &str, rendezvous: bool) -> Pc {
    let dir = tempfile::tempdir().unwrap();
    let server = solo(dir.path()).await;
    let lap = LapUpload { session_id: LAST.into(), lap: 1, driver_name: name.into(), lap_time: Some(91.2), invalidated: false, avg_speed_kmh: 180.0, samples: vec![LapSample::default()] };
    let r = reqwest::Client::new().post(format!("{}/api/laps", server.origin)).bearer_auth(&server.token).json(&lap).send().await.unwrap();
    assert_eq!(r.status().as_u16(), 201);
    let share = Share::start(ShareConfig {
        name: name.into(),
        friends: server.door(Since::Always, Arc::default()).await.unwrap(),
        mine: server.door(Since::Always, Arc::default()).await.unwrap(),
        files: Router::new().route("/partage/setups", axum::routing::get(|| async { axum::Json(json!([{ "id": "Monza/a.svm", "track": "Monza", "name": "a" }])) })),
        site_dir: dir.path().join("site"),
        rendezvous,
        log: LogSink::new(|_| {}),
    })
    .await
    .unwrap();
    Pc { server, share, _dir: dir }
}

impl Pc {
    async fn until(&self, what: &str, ok: impl Fn(&ShareState) -> bool) -> ShareState {
        let mut rx = self.share.state();
        tokio::time::timeout(Duration::from_secs(15), rx.wait_for(|s| ok(s))).await.unwrap_or_else(|_| panic!("never: {what}")).unwrap().clone()
    }

    async fn linked_to(&self, names: &[&str]) -> ShareState {
        self.until(&format!("linked to {names:?}"), |s| {
            let mut on: Vec<&str> = s.peers.iter().filter(|p| p.link == LinkState::Direct).map(|p| p.name.as_str()).collect();
            on.sort();
            on == names
        })
        .await
    }

    /// The dashboard of a friend: its address and the token that opens it.
    async fn view(&self, name: &str) -> (String, String) {
        let id = self.share.state().borrow().peers.iter().find(|p| p.name == name).unwrap().id.clone();
        let v = self.share.view(&id).unwrap();
        (v.origin, v.token)
    }

    async fn end(self) {
        self.share.stop().await;
        self.server.stop().await;
    }
}

async fn get(at: &(String, String), path: &str) -> (u16, Value) {
    let r = reqwest::Client::new().get(format!("{}{path}", at.0)).bearer_auth(&at.1).send().await.unwrap();
    (r.status().as_u16(), r.json().await.unwrap_or(Value::Null))
}

#[tokio::test(flavor = "multi_thread")]
async fn two_apps_see_each_other() {
    let (max, lea) = (pc("Max").await, pc("Léa").await);
    lea.share.join(max.share.invite()).await.unwrap();
    lea.linked_to(&["Max"]).await;
    max.linked_to(&["Léa"]).await;

    for (me, friend) in [(&lea, "Max"), (&max, "Léa")] {
        let at = me.view(friend).await;
        assert_eq!(reqwest::get(format!("{}/equipe/seul", at.0)).await.unwrap().text().await.unwrap(), "<p>le site</p>", "my own site");
        assert_eq!(get(&at, "/api/me").await.0, 200);
        assert_eq!(get(&at, &format!("/api/sessions/{LAST}/laps/1")).await.1["driver_name"], friend);
        assert_eq!(get(&(at.0.clone(), "faux".into()), "/api/me").await.0, 401);
        let trap = reqwest::Client::new().get(&at.0).header("host", "piege.test").send().await.unwrap();
        assert_eq!(trap.status().as_u16(), 421, "a page's own name pointed at this PC");
    }
    let s = lea.until("the friend's setups", |s| !s.peers[0].setups.is_empty()).await;
    assert_eq!(s.peers[0].setups[0].id, "Monza/a.svm");
    max.end().await;
    lea.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn live_screen_goes_through_the_link() {
    use futures_util::{SinkExt, StreamExt};
    use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest};
    let (max, lea) = (pc("Max").await, pc("Léa").await);
    lea.share.join(max.share.invite()).await.unwrap();
    lea.linked_to(&["Max"]).await;
    let (origin, token) = lea.view("Max").await;
    for (from, expected) in [(origin.as_str(), "welcome"), ("http://ailleurs.test", "rejected")] {
        let mut req = format!("{}/ws/site", origin.replacen("http", "ws", 1)).into_client_request().unwrap();
        req.headers_mut().insert("origin", from.parse().unwrap());
        let (mut ws, _) = tokio_tungstenite::connect_async(req).await.unwrap();
        ws.send(Message::text(json!({ "t": "hello", "protocol_version": 1, "token": token, "team_id": "seul" }).to_string())).await.unwrap();
        let first: Value = serde_json::from_str(ws.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
        assert_eq!(first["t"], expected, "{from}");
    }
    max.end().await;
    lea.end().await;
}

/// Both PCs name their sessions alike: mine carry a mark.
#[tokio::test(flavor = "multi_thread")]
async fn my_laps_join_the_friends_list() {
    let (max, lea) = (pc("Max").await, pc("Léa").await);
    lea.share.join(max.share.invite()).await.unwrap();
    lea.linked_to(&["Max"]).await;
    let at = lea.view("Max").await;
    let (_, list) = get(&at, "/api/teams/seul/sessions").await;
    let seen: Vec<(&str, bool)> = list.as_array().unwrap().iter().map(|s| (s["id"].as_str().unwrap(), s["mine"] == true)).collect();
    let marked = format!("moi~{LAST}");
    assert_eq!(seen, [(LAST, false), (marked.as_str(), true)]);
    assert_eq!(get(&at, &format!("/api/sessions/{marked}/laps")).await.1[0]["driver_name"], "Léa");
    // The site encodes the mark in the address.
    assert_eq!(get(&at, &format!("/api/sessions/moi%7E{LAST}/laps/1")).await.1["driver_name"], "Léa");
    max.end().await;
    lea.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn wrong_secret_sees_nothing() {
    let (max, eve) = (pc("Max").await, pc("Eve").await);
    let e = eve.share.join(Invite { secret: [0; 16], ..max.share.invite() }).await.unwrap_err();
    assert!(e.contains("code"), "{e}");
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(max.share.state().borrow().peers.is_empty() && eve.share.state().borrow().peers.is_empty());
    max.end().await;
    eve.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn others_stay_when_the_first_leaves() {
    let (max, lea, tom) = (pc("Max").await, pc("Léa").await, pc("Tom").await);
    lea.share.join(max.share.invite()).await.unwrap();
    tom.share.join(max.share.invite()).await.unwrap();
    lea.linked_to(&["Max", "Tom"]).await;
    tom.linked_to(&["Léa", "Max"]).await;
    max.end().await;
    lea.linked_to(&["Tom"]).await;
    tom.until("Max gone", |s| s.peers.len() == 1).await;
    let at = tom.view("Léa").await;
    assert_eq!(get(&at, &format!("/api/sessions/{LAST}/laps/1")).await.1["driver_name"], "Léa");
    lea.end().await;
    tom.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn bad_codes_are_refused() {
    let max = pc("Max").await;
    let i = max.share.invite();
    let code = i.encode(Kind::Share);
    let back = Invite::decode(&format!("  {code}\n"), Kind::Share).unwrap();
    assert_eq!((back.addr.id, back.secret), (i.addr.id, i.secret));
    for bad in ["", "bonjour", "NMFS-", &code[..30], &code.replacen("NMFS-", "", 1), "NMFS-é"] {
        assert!(Invite::decode(bad, Kind::Share).is_err(), "{bad}");
    }
    let own = max.share.join(i).await.unwrap_err();
    assert!(own.contains("propre code"), "{own}");
    max.end().await;
}

/// Through the public rendezvous, with the code as a friend pastes it. Needs the Internet: `--ignored`.
#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn a_pasted_code_links_directly() {
    let (max, lea) = (pc_with("Max", true).await, pc_with("Léa", true).await);
    let code = max.share.state().borrow().code.clone();
    println!("code of {} characters", code.len());
    let t = std::time::Instant::now();
    lea.share.join(Invite::decode(&code, Kind::Share).unwrap()).await.unwrap();
    println!("linked in {:?}", t.elapsed());
    let s = lea.until("a time of travel", |s| s.peers.iter().any(|p| p.link == LinkState::Direct && p.rtt_ms.is_some())).await;
    println!("direct, {:?} ms", s.peers[0].rtt_ms);
    let t = std::time::Instant::now();
    assert_eq!(get(&lea.view("Max").await, &format!("/api/sessions/{LAST}/laps/1")).await.1["driver_name"], "Max");
    println!("a lap in {:?}", t.elapsed());
    max.end().await;
    lea.until("Max gone", |s| s.peers.is_empty()).await;
    lea.end().await;
}
