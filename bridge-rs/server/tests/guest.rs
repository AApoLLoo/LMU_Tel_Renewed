//! The door of the friends: they read the last session, and nothing else.

mod common;

use common::{FakeBridge, FakeSite, TestApp, temp_dir};
use nmfs_server::embedded::{Embedded, EmbeddedConfig, start};
use nmfs_server::guest::{Door, ORIGIN};
use protocol::*;
use serde_json::{Value, json};
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const OLD: &str = "seul_RACE_1765400000";
const LAST: &str = "seul_RACE_1765500000";
const NEXT: &str = "seul_RACE_1765600000";

async fn solo(dir: &Path) -> Embedded {
    start(EmbeddedConfig { db_path: dir.join("nmfs.db"), site_dir: dir.join("site"), port: 0, username: "pilote".into(), team_id: "seul".into(), extra: Default::default() }).await.unwrap()
}

async fn serve(door: &Door) -> String {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let at = l.local_addr().unwrap();
    let router = door.router.clone();
    tokio::spawn(async move { axum::serve(l, router).await });
    at.to_string()
}

async fn call(at: &str, method: &str, path: &str, token: &str, body: Option<Value>) -> (u16, Value) {
    let r = reqwest::Client::new().request(method.parse().unwrap(), format!("http://{at}{path}")).bearer_auth(token).json(&body).send().await.unwrap();
    (r.status().as_u16(), r.json().await.unwrap_or(Value::Null))
}

/// Asks again until the answer is right: the server writes in its own time, longer on a slow disk.
async fn until<T>(ask: impl AsyncFn() -> T, right: impl Fn(&T) -> bool) -> T {
    let asking = async {
        loop {
            let answer = ask().await;
            if right(&answer) {
                return answer;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    };
    tokio::time::timeout(Duration::from_secs(10), asking).await.expect("the right answer")
}

/// The app's bridge, driving in `session`, which is written.
async fn drive(e: &Embedded, session: &str) -> FakeBridge {
    let mut b = FakeBridge::open(format!("{}/ws/bridge", e.origin.replacen("http", "ws", 1)), None).await;
    b.send(BridgeMessage::Hello(Hello { protocol_version: PROTOCOL_VERSION, bridge_version: "test".into(), team_id: "seul".into(), token: e.token.clone() })).await;
    b.recv().await;
    b.send(BridgeMessage::Presence(Presence { state: DriverState::Driving, driver_name: "Max".into(), vehicle_index: Some(0), session_kind: SessionKind::Race })).await;
    b.wait_for(|m| matches!(m, ServerMessage::ActiveDriverChanged { .. })).await;
    b.send(BridgeMessage::SessionStarted(SessionStarted { session_id: session.into(), kind: SessionKind::Race, track: "Spa".into(), driver_name: "Max".into(), elapsed_s: None })).await;
    let mine = e.origin.trim_start_matches("http://");
    let written = |(_, list): &(u16, Value)| list.as_array().unwrap().iter().any(|s| s["id"] == session && s["track"] == "Spa");
    until(async || call(mine, "GET", "/api/teams/seul/sessions", &e.token, None).await, written).await;
    b
}

async fn trace(e: &Embedded, session: &str) {
    let lap = LapUpload { session_id: session.into(), lap: 1, driver_name: "Max".into(), lap_time: Some(91.2), invalidated: false, avg_speed_kmh: 180.0, samples: vec![LapSample::default()] };
    assert_eq!(call(e.origin.trim_start_matches("http://"), "POST", "/api/laps", &e.token, Some(json!(lap))).await.0, 201);
}

fn env() -> BridgeMessage {
    BridgeMessage::Env(Env { time_scale: Some(1), setup: vec![SetupValue::default()], ..Env::default() })
}

/// The driver's own page, open.
async fn my_page(e: &Embedded) -> FakeSite {
    let mut me = FakeSite::open(format!("{}/ws/site", e.origin.replacen("http", "ws", 1)), Some(&e.origin)).await;
    me.send(SiteRequest::Hello { protocol_version: SITE_PROTOCOL_VERSION, token: e.token.clone(), team_id: "seul".into(), light: false }).await;
    me.wait_for(|m| matches!(m, SiteEvent::Snapshot(_))).await;
    me
}

/// A visitor at the door, not answered yet.
async fn knock(at: &str, door: &Door) -> FakeSite {
    knock_for(at, door, false).await
}

async fn knock_for(at: &str, door: &Door, light: bool) -> FakeSite {
    knock_as(at, door, light, None).await
}

async fn knock_as(at: &str, door: &Door, light: bool, pc: Option<&str>) -> FakeSite {
    let mut s = FakeSite::open_as(format!("ws://{at}/ws/site"), Some(ORIGIN), pc).await;
    s.send(SiteRequest::Hello { protocol_version: SITE_PROTOCOL_VERSION, token: door.token.clone(), team_id: door.team_id.clone(), light }).await;
    s
}

async fn watch(at: &str, door: &Door) -> (FakeSite, Snapshot) {
    watch_for(at, door, false).await
}

async fn watch_for(at: &str, door: &Door, light: bool) -> (FakeSite, Snapshot) {
    inside(knock_for(at, door, light).await).await
}

/// Let in, whoever it is.
async fn inside(mut s: FakeSite) -> (FakeSite, Snapshot) {
    assert!(matches!(s.recv().await, SiteEvent::Welcome { role: TeamRole::Member }));
    let SiteEvent::Snapshot(snap) = s.recv().await else { panic!("expected the snapshot") };
    (s, snap)
}

#[tokio::test(flavor = "multi_thread")]
async fn guest_reads_the_last_session_only() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    drop(drive(&e, OLD).await);
    let _b = drive(&e, LAST).await;
    trace(&e, OLD).await;
    trace(&e, LAST).await;

    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    let (_, list) = call(&at, "GET", "/api/teams/seul/sessions", &door.token, None).await;
    assert_eq!(list.as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap()).collect::<Vec<_>>(), [LAST]);
    assert_eq!(call(&at, "GET", &format!("/api/sessions/{LAST}/laps/1"), &door.token, None).await.0, 200);
    for path in ["laps", "laps/1", "track"] {
        assert_eq!(call(&at, "GET", &format!("/api/sessions/{OLD}/{path}"), &door.token, None).await.0, 404, "{path}");
    }

    let (_, list) = call(e.origin.trim_start_matches("http://"), "GET", "/api/teams/seul/sessions", &e.token, None).await;
    assert_eq!(list.as_array().unwrap().len(), 2, "my own laps, to compare");
    e.stop().await;
}

/// The names of the sessions count in whole seconds.
#[tokio::test(flavor = "multi_thread")]
async fn the_first_session_shows_even_when_seen_at_once() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let door = e.door(Arc::default()).await.unwrap();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
    let id = format!("seul_RACE_{now}");
    trace(&e, &id).await;
    assert_eq!(call(&serve(&door).await, "GET", &format!("/api/sessions/{id}/laps/1"), &door.token, None).await.0, 200);
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guest_cannot_write() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let _b = drive(&e, LAST).await;
    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    for (method, path) in [
        ("DELETE", format!("/api/sessions/{LAST}")),
        ("DELETE", "/api/teams/seul".into()),
        ("POST", "/api/teams".into()),
        ("POST", "/api/laps".into()),
        ("PATCH", format!("/api/sessions/{LAST}/runs/0")),
        ("POST", "/api/teams/seul/tests".into()),
        ("PATCH", "/api/tests/1".into()),
        ("DELETE", "/api/tests/1".into()),
        ("POST", "/api/teams/seul/track".into()),
        ("GET", "/api/teams/seul/track?name=Spa".into()),
        ("GET", "/api/teams/seul/runs".into()),
        ("GET", "/api/teams/seul/storage".into()),
        ("POST", "/api/teams/seul/storage/trim".into()),
        ("POST", "/api/auth/register".into()),
        ("PATCH", "/api/teams/seul/members/pilote".into()),
    ] {
        let status = call(&at, method, &path, &door.token, Some(json!({}))).await.0;
        assert!([403, 404, 405].contains(&status), "{method} {path}: {status}");
    }
    let bridge = tokio_tungstenite::connect_async(format!("ws://{at}/ws/bridge")).await;
    assert!(bridge.is_err(), "a friend never drives here");

    let (mut s, _) = watch(&at, &door).await;
    s.send(SiteRequest::StrategyEdit { base_version: 0, plan: json!({ "a": 1 }) }).await;
    s.wait_for(|m| matches!(m, SiteEvent::Error { .. })).await;
    s.send(SiteRequest::ChatSend { text: "salut".into() }).await;
    s.wait_for(|m| matches!(m, SiteEvent::Error { .. })).await;
    let db = nmfs_server::db::connect(&dir.path().join("nmfs.db")).await.unwrap();
    let kept: (i64, i64) = sqlx::query_as("SELECT (SELECT version FROM strategies), (SELECT count(*) FROM chat_messages)").fetch_one(&db).await.unwrap();
    assert_eq!(kept, (0, 0));
    db.close().await;
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guest_never_gets_strategy_chat_or_hidden_setup() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let mut b = drive(&e, LAST).await;
    b.send(env()).await;
    let mut me = my_page(&e).await;
    me.send(SiteRequest::StrategyEdit { base_version: 0, plan: json!({ "secret": 1 }) }).await;
    me.send(SiteRequest::ChatSend { text: "note à moi".into() }).await;
    me.wait_for(|m| matches!(m, SiteEvent::Chat(_))).await;

    let show = Arc::new(AtomicBool::new(false));
    let door = e.door(show.clone()).await.unwrap();
    let (mut s, snap) = watch(&serve(&door).await, &door).await;
    assert_eq!(snap.session.unwrap().session_id, LAST);
    assert_eq!((snap.strategy, snap.chat), (StrategyDoc::default(), vec![]));
    let first = snap.env.unwrap();
    assert_eq!((first.time_scale, first.setup.len()), (Some(1), 0));

    me.send(SiteRequest::StrategyEdit { base_version: 1, plan: json!({ "secret": 2 }) }).await;
    tokio::time::sleep(Duration::from_millis(1100)).await;
    me.send(SiteRequest::ChatSend { text: "encore".into() }).await;
    b.send(env()).await;
    // The first event is the car's state, still without its setup: strategy and chat never came.
    let SiteEvent::Env(hidden) = s.recv().await else { panic!("only the car's state goes out") };
    assert_eq!(hidden.setup.len(), 0);
    show.store(true, Ordering::Relaxed);
    b.send(env()).await;
    let SiteEvent::Env(shown) = s.recv().await else { panic!("only the car's state goes out") };
    assert_eq!(shown.setup.len(), 1);
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guest_sees_the_runs_and_their_setup_only_if_shown() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    drop(drive(&e, OLD).await);
    let mut b = drive(&e, LAST).await;
    b.send(BridgeMessage::RunStarted(RunStarted { session_id: LAST.into(), fuel_l: Some(50.0), setup: vec![SetupValue::default()], ..RunStarted::default() })).await;
    let show = Arc::new(AtomicBool::new(false));
    let door = e.door(show.clone()).await.unwrap();
    let at = serve(&door).await;
    let runs = async || -> Vec<Run> {
        let (s, v) = call(&at, "GET", &format!("/api/sessions/{LAST}/training"), &door.token, None).await;
        assert_eq!(s, 200, "{v}");
        serde_json::from_value::<Training>(v).unwrap().runs
    };
    let hidden = until(runs, |r| !r.is_empty()).await;
    assert_eq!((hidden.len(), hidden[0].start.fuel_l, hidden[0].start.setup.len()), (1, Some(50.0), 0));
    show.store(true, Ordering::Relaxed);
    assert_eq!(runs().await[0].start.setup.len(), 1);
    assert_eq!(call(&at, "GET", &format!("/api/sessions/{OLD}/training"), &door.token, None).await.0, 404);
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guest_never_sees_the_tests_planned() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let mine = e.origin.trim_start_matches("http://");
    let test = json!({ "goal": "saving", "name": "Économie", "laps": 8 });
    assert_eq!(call(mine, "POST", "/api/teams/seul/tests", &e.token, Some(test)).await.0, 201);
    let door = e.door(Arc::new(true.into())).await.unwrap();
    assert_eq!(call(&serve(&door).await, "GET", "/api/teams/seul/tests", &door.token, None).await.0, 403);
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guest_token_is_refused_by_the_main_server() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let door = e.door(Arc::default()).await.unwrap();
    assert_eq!(call(e.origin.trim_start_matches("http://"), "GET", "/api/me", &door.token, None).await.0, 401);
    assert_eq!(call(&serve(&door).await, "GET", "/api/teams/seul/sessions", &e.token, None).await.0, 401);
    e.stop().await;
}

/// What the driver chooses to show, from their own page.
async fn show(e: &Embedded, level: &str) {
    assert_eq!(call(e.origin.trim_start_matches("http://"), "PATCH", "/api/teams/seul/garage", &e.token, Some(json!({ "level": level }))).await.0, 200);
}

fn lap(session: &str) -> BridgeMessage {
    BridgeMessage::LapCompleted(LapCompleted {
        session_id: session.into(),
        lap: 1,
        lap_time: Some(91.2),
        fuel_used: Some(2.5),
        ve_used: None,
        invalidated: false,
        pit_lap: false,
        sectors_s: [None; 3],
        tyre_wear: [Some(0.9); 4],
        stationary_s: None,
    })
}

/// Rejected with this message, whatever came first.
async fn refused(at: &str, door: &Door) -> String {
    let mut s = knock(at, door).await;
    let SiteEvent::Rejected { reason: SiteRejectReason::Closed, message } = s.recv().await else { panic!("expected a refusal") };
    message
}

#[tokio::test(flavor = "multi_thread")]
async fn alone_is_open_until_closed() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let mut b = drive(&e, LAST).await;
    let mut me = my_page(&e).await;
    b.send(lap(LAST)).await;
    me.wait_for(|m| matches!(m, SiteEvent::Lap(_))).await;
    trace(&e, LAST).await;
    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    let laps = async || call(&at, "GET", &format!("/api/sessions/{LAST}/laps/1"), &door.token, None).await.0;
    assert_eq!(laps().await, 200);
    let fuel = |s: Snapshot| s.laps.iter().map(|l| (l.lap_time, l.fuel_used, l.tyre_wear[0])).collect::<Vec<_>>();
    assert_eq!(fuel(watch(&at, &door).await.1), [(Some(91.2), Some(2.5), Some(0.9))]);

    show(&e, "timing").await;
    assert_eq!(laps().await, 403);
    let (mut s, snap) = watch(&at, &door).await;
    assert_eq!(fuel(snap), [(Some(91.2), None, None)]);
    b.send(BridgeMessage::Car(Car::default())).await;
    b.send(BridgeMessage::Field(Field::default())).await;
    assert!(matches!(s.recv().await, SiteEvent::Field(_)), "the car stays hidden");

    show(&e, "closed").await;
    assert_eq!(laps().await, 403);
    assert_eq!(refused(&at, &door).await, "Ce garage est fermé");
    assert_eq!(call(e.origin.trim_start_matches("http://"), "GET", &format!("/api/sessions/{LAST}/laps/1"), &e.token, None).await.0, 200, "I still read my own laps");
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn closing_cuts_the_visits() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let mut b = drive(&e, LAST).await;
    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    let (mut s, _) = watch(&at, &door).await;
    b.send(BridgeMessage::Car(Car::default())).await;
    s.wait_for(|m| matches!(m, SiteEvent::Car(_))).await;
    show(&e, "closed").await;
    let since = std::time::Instant::now();
    let sending = tokio::spawn(async move {
        for rpm in 0..60 {
            b.send(BridgeMessage::Car(Car { rpm: Some(rpm.into()), ..Car::default() })).await;
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    });
    s.closed_reason().await;
    assert!(since.elapsed() < Duration::from_secs(1), "{:?}", since.elapsed());
    refused(&at, &door).await;
    sending.abort();
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_fifth_visitor_waits() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    let mut inside = Vec::new();
    for _ in 0..4 {
        inside.push(watch(&at, &door).await.0);
    }
    assert_eq!(refused(&at, &door).await, "Garage plein : 4 visiteurs au plus");
    inside.pop().unwrap().close().await;
    until(async || knock(&at, &door).await.recv().await, |e| matches!(e, SiteEvent::Welcome { .. })).await;
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn visitors_get_fewer_packets() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let mut b = drive(&e, LAST).await;
    let door = e.door(Arc::default()).await.unwrap();
    let (mut s, _) = watch(&serve(&door).await, &door).await;
    let sending = tokio::spawn(async move {
        for n in 0..60 {
            b.send(BridgeMessage::Car(Car { rpm: Some(n.into()), ..Car::default() })).await;
            b.send(BridgeMessage::Field(Field { session: SessionInfo { elapsed_s: Some(n.into()), ..SessionInfo::default() }, vehicles: vec![] })).await;
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    });
    let (mut cars, mut fields) = (0, 0);
    let end = tokio::time::Instant::now() + Duration::from_secs(2);
    while let Some(left) = end.checked_duration_since(tokio::time::Instant::now()) {
        match s.recv_within(left).await {
            Some(SiteEvent::Car(_)) => cars += 1,
            Some(SiteEvent::Field(_)) => fields += 1,
            _ => {}
        }
    }
    assert!((5..=11).contains(&cars), "{cars} cars in 2 s");
    assert!((1..=3).contains(&fields), "{fields} fields in 2 s");
    sending.abort();
    e.stop().await;
}

/// The history of a long race weighs more than all the rest.
#[tokio::test(flavor = "multi_thread")]
async fn a_light_visit_has_no_history() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let mut b = drive(&e, LAST).await;
    let mut me = my_page(&e).await;
    let rival = |at: f64, laps: u32, in_pits: bool, pit_stops: u32| {
        let rival = FieldVehicle { id: 9, vehicle: "Rival #9".into(), class: "GT3".into(), laps: Some(laps), in_pits, pit_stops, last_lap_s: Some(101.0), ..FieldVehicle::default() };
        BridgeMessage::Field(Field { session: SessionInfo { elapsed_s: Some(at), ..SessionInfo::default() }, vehicles: vec![rival] })
    };
    b.send(lap(LAST)).await;
    for f in [rival(100.0, 1, false, 0), rival(200.0, 2, false, 0), rival(210.0, 2, true, 1), rival(240.0, 2, false, 1), rival(300.0, 3, false, 1)] {
        b.send(f).await;
    }
    b.send(BridgeMessage::Car(Car::default())).await;
    me.wait_for(|m| matches!(m, SiteEvent::FieldLap(l) if l.lap == 3)).await;
    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    let history = |s: &Snapshot| (s.laps.len(), s.field_history.laps.len(), s.field_history.stops.len());
    assert_eq!(history(&watch(&at, &door).await.1), (1, 2, 1), "a full visit has it all");

    let (mut s, snap) = watch_for(&at, &door, true).await;
    assert_eq!(history(&snap), (0, 0, 0));
    assert!(snap.field.is_some() && snap.car.is_some());
    b.send(BridgeMessage::RunStarted(RunStarted { session_id: LAST.into(), ..RunStarted::default() })).await;
    let sending = tokio::spawn(async move {
        for n in 0..60_u32 {
            b.send(BridgeMessage::Car(Car { rpm: Some(n.into()), ..Car::default() })).await;
            b.send(rival(400.0 + f64::from(n), 4 + n / 10, false, 1)).await;
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    });
    let (mut cars, mut fields) = (0, 0);
    let end = tokio::time::Instant::now() + Duration::from_secs(2);
    while let Some(left) = end.checked_duration_since(tokio::time::Instant::now()) {
        match s.recv_within(left).await {
            Some(SiteEvent::Car(_)) => cars += 1,
            Some(SiteEvent::Field(_)) => fields += 1,
            Some(e @ (SiteEvent::Lap(_) | SiteEvent::FieldLap(_) | SiteEvent::FieldStop(_) | SiteEvent::FieldHistory(_) | SiteEvent::RunStarted { .. })) => panic!("{e:?}"),
            _ => {}
        }
    }
    assert!((2..=5).contains(&cars), "{cars} cars in 2 s");
    assert!(fields >= 1, "{fields} fields in 2 s");
    sending.abort();

    show(&e, "timing").await;
    let (_, snap) = watch_for(&at, &door, true).await;
    assert_eq!((history(&snap), snap.car), ((0, 0, 0), None), "light shows less, never more");
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn only_the_leader_sets_the_garage() {
    let app = TestApp::spawn().await;
    let (max, lea) = (common::register(&app, "max").await, common::register(&app, "lea").await);
    common::create_team(&app, &max, "vortex", None).await;
    common::join(&app, &lea, "vortex").await;
    let set = async |who: &str, body: Value| common::call(&app, "PATCH", "/api/teams/vortex/garage", Some(who), Some(body)).await.0;
    let kept = async || sqlx::query_as::<_, (Option<String>, Option<String>)>("SELECT garage_name, garage_level FROM teams WHERE id = 'vortex'").fetch_one(&app.db).await.unwrap();
    assert_eq!(set(&lea, json!({ "level": "open" })).await, 403);
    assert_eq!(kept().await, (None, None));
    assert_eq!(set(&max, json!({ "name": " Vortex " })).await, 200);
    assert_eq!(set(&max, json!({ "level": "timing" })).await, 200, "what is left out stays");
    assert_eq!(kept().await, (Some("Vortex".into()), Some("timing".into())));
    assert_eq!(set(&max, json!({ "name": "é".repeat(33) })).await, 422);
    assert_eq!(set(&max, json!({ "name": "é".repeat(32) })).await, 200);
    assert_eq!(set(&max, json!({ "level": "ouvert" })).await, 422);
    assert_eq!(set(&max, json!({ "name": "" })).await, 200);
    assert_eq!(kept().await, (None, Some("timing".into())));
    assert_eq!(common::call(&app, "PATCH", "/api/teams/inconnue/garage", Some(&max), Some(json!({}))).await.0, 403);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_card_says_how_the_race_goes() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    let card = async || -> GarageCard { reqwest::get(format!("http://{at}/carte")).await.unwrap().json().await.unwrap() };
    assert_eq!(card().await, GarageCard { level: GarageLevel::Open, name: None, live: None, ..GarageCard::default() }, "alone, the name is the driver's");

    let mut b = drive(&e, LAST).await;
    let me = FieldVehicle { is_player: true, driver: "Max V".into(), class: "GT3".into(), ..FieldVehicle::default() };
    b.send(BridgeMessage::Field(Field { session: SessionInfo { track: "Spa".into(), ..SessionInfo::default() }, vehicles: vec![me] })).await;
    until(card, |c| c.live.is_some()).await;
    show(&e, "timing").await;
    let live = card().await.live.expect("a rival sees it on the game's standings too");
    assert_eq!((live.track.as_str(), live.driver.as_str(), live.class_cars), ("Spa", "Max V", 1));
    show(&e, "closed").await;
    assert_eq!(card().await, GarageCard { level: GarageLevel::Closed, name: None, live: None, ..GarageCard::default() });
    e.stop().await;
}

/// Laps of the race, each given by its number and whether it touched the pits.
async fn laps(b: &mut FakeBridge, session: &str, done: impl IntoIterator<Item = (u32, bool)>) {
    for (lap, pit_lap) in done {
        b.send(BridgeMessage::LapCompleted(LapCompleted { session_id: session.into(), lap, lap_time: Some(91.0), fuel_used: None, ve_used: None, invalidated: false, pit_lap, sectors_s: [None; 3], tyre_wear: [None; 4], stationary_s: None })).await;
    }
}

fn racing(finish_status: i8) -> BridgeMessage {
    let me = FieldVehicle { is_player: true, class_position: Some(2), finish_status, ..FieldVehicle::default() };
    BridgeMessage::Field(Field { vehicles: vec![me], ..Field::default() })
}

async fn card(at: &str) -> GarageCard {
    reqwest::get(format!("http://{at}/carte")).await.unwrap().json().await.unwrap()
}

/// Asks the driver's own server.
async fn mine(e: &Embedded, method: &str, path: &str, body: Option<Value>) -> (u16, Value) {
    call(e.origin.trim_start_matches("http://"), method, &format!("/api/teams/seul/{path}"), &e.token, body).await
}

async fn my_seal(e: &Embedded) -> Option<Seal> {
    serde_json::from_value(mine(e, "GET", "seal", None).await.1).unwrap()
}

fn plan(session: &str, lap: u32, stops: &[u32], laps: u32) -> Option<Value> {
    Some(json!({ "session_id": session, "lap": lap, "plan": { "stops": stops, "laps": laps } }))
}

#[tokio::test(flavor = "multi_thread")]
async fn a_plan_is_sealed_once() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let _b = drive(&e, LAST).await;
    assert_eq!(my_seal(&e).await, None);
    let too_many: Vec<u32> = (1..=400).collect();
    for (what, body) in [
        ("unordered", plan(LAST, 0, &[60, 30], 90)),
        ("already past", plan(LAST, 30, &[30], 90)),
        ("after the end", plan(LAST, 0, &[90], 90)),
        ("too many stops", plan(LAST, 0, &too_many, 500)),
        ("no race", plan(LAST, 0, &[], 0)),
    ] {
        assert_eq!(mine(&e, "POST", "seal", body).await.0, 422, "{what}");
    }
    assert_eq!(mine(&e, "POST", "seal", plan("seul_RACE_1", 0, &[30], 90)).await.0, 422, "a race that does not exist");
    assert_eq!(my_seal(&e).await, None);

    assert_eq!(mine(&e, "POST", "seal", plan(LAST, 0, &[30, 60], 90)).await.0, 201);
    let sealed = my_seal(&e).await.unwrap();
    assert_eq!((sealed.session_id.as_str(), sealed.track.as_str(), sealed.opened), (LAST, "Spa", false));
    assert_eq!(sealed.plan, Some(SealedPlan { stops: vec![30, 60], laps: 90 }), "mine to read");
    assert_eq!(mine(&e, "POST", "seal", plan(LAST, 0, &[45], 90)).await.0, 409);
    assert_eq!(my_seal(&e).await.unwrap(), sealed);
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn only_a_race_is_sealed() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let practice = "seul_PRACTICE_1765600000";
    trace(&e, practice).await;
    assert_eq!(mine(&e, "POST", "seal", plan(practice, 0, &[30], 90)).await.0, 422);
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn nobody_else_reads_a_sealed_plan() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let _b = drive(&e, LAST).await;
    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    assert_eq!(card(&at).await.seal, None);
    mine(&e, "POST", "seal", plan(LAST, 7, &[7777, 8888], 9999)).await;
    let text = reqwest::get(format!("http://{at}/carte")).await.unwrap().text().await.unwrap();
    for secret in ["7777", "8888", "9999"] {
        // Whole numbers: the time in milliseconds may hold these digits.
        assert!(!text.split(|c: char| !c.is_ascii_digit()).any(|n| n == secret), "{text}");
    }
    let seen = card(&at).await.seal.expect("they know there is one");
    assert_eq!((seen.lap, seen.opened, seen.plan), (7, false, None));
    for path in ["/api/teams/seul/seal", "/api/teams/seul/seal/open"] {
        assert_ne!(call(&at, "GET", path, &door.token, None).await.0, 200, "{path}");
        assert_ne!(call(&at, "POST", path, &door.token, plan(LAST, 0, &[], 9)).await.0, 200, "{path}");
    }
    show(&e, "closed").await;
    assert_eq!(card(&at).await.seal, None);
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_seal_opens_at_the_flag() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let mut b = drive(&e, LAST).await;
    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    mine(&e, "POST", "seal", plan(LAST, 0, &[2], 5)).await;
    b.send(racing(0)).await;
    laps(&mut b, LAST, [(1, false), (2, false), (3, true), (4, true), (5, false)]).await;
    until(async || card(&at).await.seal.unwrap(), |s| s.laps == 5).await;
    assert!(!card(&at).await.seal.unwrap().opened);
    b.send(racing(1)).await;
    let opened = until(async || card(&at).await.seal.unwrap(), |s| s.opened).await;
    assert_eq!((opened.over, opened.class_position, opened.plan, opened.stops), (true, Some(2), Some(SealedPlan { stops: vec![2], laps: 5 }), vec![3]));
    let db = nmfs_server::db::connect(&dir.path().join("nmfs.db")).await.unwrap();
    let when = async || sqlx::query_scalar::<_, i64>("SELECT opened_at FROM seals").fetch_one(&db).await.unwrap();
    let first = when().await;
    // Another host takes the race over, and sees the same standings.
    drop(b);
    e.stop().await;
    let e = solo(dir.path()).await;
    let mut b = drive(&e, LAST).await;
    b.send(racing(1)).await;
    laps(&mut b, LAST, [(6, false)]).await;
    until(async || my_seal(&e).await.unwrap(), |s| s.laps == 6).await;
    assert_eq!(when().await, first);
    db.close().await;
    e.stop().await;
}

/// A host that takes over between the last lap and the flag opens it all the same.
#[tokio::test(flavor = "multi_thread")]
async fn a_new_host_opens_the_seal() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    drop(drive(&e, LAST).await);
    mine(&e, "POST", "seal", plan(LAST, 0, &[2], 5)).await;
    e.stop().await;
    let e = solo(dir.path()).await;
    let mut b = drive(&e, LAST).await;
    b.send(racing(1)).await;
    until(async || my_seal(&e).await.unwrap(), |s| s.opened && s.over).await;
    e.stop().await;
}

/// The host changes while the yellow is out: it is still one yellow.
#[tokio::test(flavor = "multi_thread")]
async fn a_new_host_ends_the_yellow() {
    let dir = temp_dir();
    let yellow = |at: f64, game_phase: u8| BridgeMessage::Field(Field { session: SessionInfo { elapsed_s: Some(at), game_phase, ..SessionInfo::default() }, ..Field::default() });
    let told = |c: &[(f64, Option<f64>)]| c.iter().map(|&(from_s, to_s)| Caution { from_s, to_s }).collect::<Vec<_>>();
    let db = nmfs_server::db::connect(&dir.path().join("nmfs.db")).await.unwrap();
    let kept = async || sqlx::query_as::<_, (f64, Option<f64>)>("SELECT from_s, to_s FROM cautions").fetch_all(&db).await.unwrap();
    let mut before = Vec::new();
    for (at, phase, expected) in [(50.0, 6, vec![(50.0, None)]), (80.0, 5, vec![(50.0, Some(80.0))])] {
        let e = solo(dir.path()).await;
        let door = e.door(Arc::default()).await.unwrap();
        let visit = serve(&door).await;
        // Whoever opens the page now learns what it did not see.
        assert_eq!(watch(&visit, &door).await.1.cautions, told(&before), "as the host before kept them");
        let mut b = drive(&e, LAST).await;
        b.send(yellow(at, phase)).await;
        assert_eq!(until(kept, |c| *c == expected).await, expected);
        assert_eq!(watch(&visit, &door).await.1.cautions, told(&expected));
        if phase == 5 {
            drop(b);
            let _b = drive(&e, NEXT).await;
            assert_eq!(watch(&visit, &door).await.1.cautions, [], "another session");
        }
        e.stop().await;
        before = expected;
    }
    db.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn another_session_opens_the_seal() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let b = drive(&e, OLD).await;
    mine(&e, "POST", "seal", plan(OLD, 0, &[2], 5)).await;
    drop(b);
    let _b = drive(&e, LAST).await;
    let s = until(async || my_seal(&e).await.unwrap(), |s| s.opened).await;
    assert_eq!((s.session_id.as_str(), s.over, s.class_position), (OLD, true, None), "until the new race has its own");
    mine(&e, "POST", "seal", plan(LAST, 0, &[2], 5)).await;
    assert_eq!(my_seal(&e).await.unwrap().session_id, LAST);
    assert_eq!(mine(&e, "POST", "seal", plan(OLD, 0, &[3], 5)).await.0, 422, "that race is over");
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn opened_by_hand_it_is_not_over() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let mut b = drive(&e, LAST).await;
    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    mine(&e, "POST", "seal", plan(LAST, 0, &[2], 5)).await;
    assert_eq!(mine(&e, "POST", "seal/open", Some(json!({ "session_id": LAST }))).await.0, 200);
    let s = card(&at).await.seal.unwrap();
    assert_eq!((s.opened, s.over, s.plan.is_some()), (true, false, true));
    b.send(racing(1)).await;
    until(async || card(&at).await.seal.unwrap(), |s| s.over).await;
    e.stop().await;
}

/// The lap that enters the pits and the one that leaves them are both pit laps: that is one stop, as in the plan.
#[tokio::test(flavor = "multi_thread")]
async fn stops_are_counted_as_stints_are() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let mut b = drive(&e, LAST).await;
    let in_pits = [4, 5, 29, 30, 31, 32];
    laps(&mut b, LAST, (1..=40).map(|l| (l, in_pits.contains(&l)))).await;
    mine(&e, "POST", "seal", plan(LAST, 10, &[30], 60)).await;
    let s = until(async || my_seal(&e).await.unwrap(), |s| s.laps == 40).await;
    assert_eq!(s.stops, [29, 31], "nor the one made before");
    e.stop().await;
}

const LEA: &str = "pc-lea";

async fn invite(e: &Embedded, pc: &str, name: &str) -> u16 {
    mine(e, "POST", "engineer", Some(json!({ "pc": pc, "name": name }))).await.0
}

#[tokio::test(flavor = "multi_thread")]
async fn the_engineer_edits_the_plan() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let _b = drive(&e, LAST).await;
    let mut me = my_page(&e).await;
    me.send(SiteRequest::StrategyEdit { base_version: 0, plan: json!({ "stops": 5 }) }).await;
    me.send(SiteRequest::ChatSend { text: "box au tour 30".into() }).await;
    me.wait_for(|m| matches!(m, SiteEvent::Chat(_))).await;
    // Inviting is enough, whatever the garage shows the others.
    show(&e, "closed").await;
    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    let lea = async || knock_as(&at, &door, false, Some(LEA)).await;
    assert!(matches!(lea().await.recv().await, SiteEvent::Rejected { .. }), "not invited yet");
    assert_eq!(invite(&e, LEA, " Léa ").await, 201);

    let (mut s, snap) = inside(lea().await).await;
    assert_eq!((snap.strategy.version, snap.strategy.plan, snap.chat.len()), (1, json!({ "stops": 5 }), 1));
    s.send(SiteRequest::StrategyEdit { base_version: 1, plan: json!({ "stops": 4 }) }).await;
    let edited = |m: &SiteEvent| matches!(m, SiteEvent::Strategy(d) if d.version == 2 && d.edited_by.as_deref() == Some("Léa (invité)"));
    s.wait_for(edited).await;
    me.wait_for(edited).await;
    s.send(SiteRequest::StrategyEdit { base_version: 1, plan: json!({ "stops": 3 }) }).await;
    s.wait_for(|m| matches!(m, SiteEvent::StrategyConflict { current } if current.version == 2)).await;
    s.send(SiteRequest::ChatSend { text: "bien reçu".into() }).await;
    let said = |m: &SiteEvent| matches!(m, SiteEvent::Chat(l) if l.from == "Léa (invité)" && l.text == "bien reçu");
    s.wait_for(said).await;
    me.wait_for(said).await;
    e.stop().await;
}

/// The same text, from a PC that was not invited, gives what the garage shows everyone.
#[tokio::test(flavor = "multi_thread")]
async fn another_pc_is_only_a_visitor() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let _b = drive(&e, LAST).await;
    let mut me = my_page(&e).await;
    me.send(SiteRequest::StrategyEdit { base_version: 0, plan: json!({ "stops": 5 }) }).await;
    me.wait_for(|m| matches!(m, SiteEvent::Strategy(_))).await;
    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    assert_eq!(invite(&e, LEA, "Léa").await, 201);
    for pc in [None, Some("pc-tom")] {
        let (mut s, snap) = inside(knock_as(&at, &door, false, pc).await).await;
        assert_eq!(snap.strategy, StrategyDoc::default(), "{pc:?}");
        for m in [SiteRequest::StrategyEdit { base_version: 1, plan: json!({}) }, SiteRequest::ChatSend { text: "salut".into() }] {
            s.send(m).await;
            s.wait_for(|m| matches!(m, SiteEvent::Error { .. })).await;
        }
    }
    // The one invited before no longer is.
    assert_eq!(invite(&e, "pc-tom", "Tom").await, 201);
    assert_eq!(inside(knock_as(&at, &door, false, Some(LEA)).await).await.1.strategy, StrategyDoc::default());
    assert_eq!(inside(knock_as(&at, &door, false, Some("pc-tom")).await).await.1.strategy.version, 1);
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_engineer_sees_no_more_than_that() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    drop(drive(&e, OLD).await);
    let mut b = drive(&e, LAST).await;
    trace(&e, OLD).await;
    trace(&e, LAST).await;
    b.send(env()).await;
    b.send(BridgeMessage::RunStarted(RunStarted { session_id: LAST.into(), fuel_l: Some(50.0), setup: vec![SetupValue::default()], ..RunStarted::default() })).await;
    let mut me = my_page(&e).await;
    mine(&e, "POST", "seal", plan(LAST, 0, &[30, 60], 90)).await;
    show(&e, "closed").await;
    // What I ticked for the visitors of an open garage.
    let door = e.door(Arc::new(AtomicBool::new(true))).await.unwrap();
    let at = serve(&door).await;
    invite(&e, LEA, "Léa").await;
    for level in ["timing", "closed"] {
        show(&e, level).await;
        let (_, snap) = inside(knock_as(&at, &door, false, Some(LEA)).await).await;
        assert_eq!(snap.env.unwrap().setup.len(), 0, "the setup is for an open garage: {level}");
    }
    let (mut s, _) = inside(knock_as(&at, &door, false, Some(LEA)).await).await;
    let ask = async |method: &str, path: String| {
        let r = reqwest::Client::new().request(method.parse().unwrap(), format!("http://{at}{path}")).header(nmfs_server::guest::WHO, LEA).bearer_auth(&door.token).json(&json!({})).send().await.unwrap();
        r.status().as_u16()
    };
    assert_eq!(ask("GET", format!("/api/sessions/{LAST}/laps/1")).await, 200, "though the garage is closed");
    assert_eq!(ask("GET", format!("/api/sessions/{OLD}/laps/1")).await, 404);
    for (method, path) in [("GET", "seal"), ("GET", "tests"), ("PATCH", "garage"), ("POST", "engineer"), ("DELETE", "engineer"), ("POST", "seal/open")] {
        assert_eq!(ask(method, format!("/api/teams/seul/{path}")).await, 403, "{method} {path}");
    }
    // Nor by the runs.
    let run = async || {
        let r = reqwest::Client::new().get(format!("http://{at}/api/sessions/{LAST}/training")).header(nmfs_server::guest::WHO, LEA).bearer_auth(&door.token).send().await.unwrap();
        r.json::<Training>().await.unwrap().runs.pop().map(|r| (r.start.fuel_l, r.start.setup.len()))
    };
    assert_eq!(until(run, Option::is_some).await, Some((Some(50.0), 0)));
    // Every one of the four places stays free for the visitors.
    show(&e, "open").await;
    assert_eq!(run().await, Some((Some(50.0), 1)));
    s.closed_reason().await;
    let (_s, snap) = inside(knock_as(&at, &door, false, Some(LEA)).await).await;
    let mut inside_too = Vec::new();
    for _ in 0..4 {
        inside_too.push(watch(&at, &door).await.0);
    }
    assert_eq!(snap.env.unwrap().setup.len(), 1, "to everyone from now on");
    me.send(SiteRequest::ChatSend { text: "ok".into() }).await;
    let card: GarageCard = card(&at).await;
    assert_eq!(card.engineer, Some(GaragePc { id: LEA.into(), name: "Léa".into() }));
    assert_eq!(card.seal.unwrap().plan, None);
    // A closed garage says nothing of it to the others.
    show(&e, "closed").await;
    let told = async |pc: &str| -> GarageCard {
        reqwest::Client::new().get(format!("http://{at}/carte")).header(nmfs_server::guest::WHO, pc).send().await.unwrap().json().await.unwrap()
    };
    assert_eq!((told("pc-tom").await.engineer, told(LEA).await.engineer.is_some()), (None, true));
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_stint_ends_the_invitation() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let mut b = drive(&e, LAST).await;
    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    let there = async || card(&at).await.engineer.is_some();
    let on = |in_pits: bool, in_garage: bool| {
        let me = FieldVehicle { is_player: true, in_pits, in_garage, ..FieldVehicle::default() };
        BridgeMessage::Field(Field { vehicles: vec![me], ..Field::default() })
    };
    // The server has seen the car there.
    let mut seen = async |in_pits: bool, in_garage: bool| {
        b.send(on(in_pits, in_garage)).await;
        until(async || card(&at).await.live, |l| l.as_ref().is_some_and(|l| l.in_pits == (in_pits || in_garage))).await;
    };
    seen(false, false).await;
    invite(&e, LEA, "Léa").await;
    let (mut s, _) = inside(knock_as(&at, &door, false, Some(LEA)).await).await;
    seen(true, false).await;
    assert!(there().await, "until the car leaves");
    seen(false, false).await;
    assert!(!there().await, "invited on the track: gone at the next exit");
    s.closed_reason().await;

    seen(false, true).await;
    invite(&e, LEA, "Léa").await;
    seen(false, false).await;
    assert!(there().await, "invited in the garage: a whole stint");
    // Seen on the track again and again.
    seen(false, false).await;
    seen(true, false).await;
    assert!(there().await, "until the next exit");
    seen(false, false).await;
    assert!(!there().await);

    seen(true, false).await;
    invite(&e, LEA, "Léa").await;
    assert_eq!(mine(&e, "DELETE", "engineer", None).await.0, 200);
    assert!(!there().await, "thanked");
    e.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_session_ends_the_invitation() {
    let dir = temp_dir();
    let e = solo(dir.path()).await;
    let door = e.door(Arc::default()).await.unwrap();
    let at = serve(&door).await;
    // Nobody drives yet: for the stint to come.
    invite(&e, LEA, "Léa").await;
    let mut b = drive(&e, OLD).await;
    assert!(card(&at).await.engineer.is_some());
    b.send(racing(0)).await;
    until(async || card(&at).await.live, Option::is_some).await;
    invite(&e, LEA, "Léa").await;
    drop(b);
    let _b = drive(&e, LAST).await;
    until(async || card(&at).await.engineer, Option::is_none).await;

    // Not even after a crash in the middle of a stint.
    invite(&e, LEA, "Léa").await;
    e.stop().await;
    let e = solo(dir.path()).await;
    let door = e.door(Arc::default()).await.unwrap();
    assert_eq!(card(&serve(&door).await).await.engineer, None);
    e.stop().await;
}
