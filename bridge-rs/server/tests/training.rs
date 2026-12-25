//! Runs out of the pits: recorded from the bridge, read and noted by the team.

mod common;
use common::*;
use protocol::*;
use serde_json::{Value, json};
use std::time::Duration;

const SESSION: &str = "fbt_PRACTICE_1765400000";
const TRAINING: &str = "/api/sessions/fbt_PRACTICE_1765400000/training";

/// max leads "fbt", lea is a member, bob is not.
async fn setup() -> (TestApp, String, String, String) {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    let lea = register(&app, "lea").await;
    let bob = register(&app, "bob").await;
    create_team(&app, &max, "fbt", None).await;
    join(&app, &lea, "fbt").await;
    (app, max, lea, bob)
}

fn presence() -> BridgeMessage {
    BridgeMessage::Presence(Presence { state: DriverState::Driving, driver_name: "x".into(), vehicle_index: Some(0), session_kind: SessionKind::Practice })
}

/// In the car, in `SESSION`.
async fn drive(app: &TestApp, token: &str) -> FakeBridge {
    let mut b = FakeBridge::connect(app, token, "fbt").await;
    b.recv().await;
    b.send(presence()).await;
    b.wait_for(|m| matches!(m, ServerMessage::ActiveDriverChanged { .. })).await;
    b.send(BridgeMessage::SessionStarted(SessionStarted { session_id: SESSION.into(), kind: SessionKind::Practice, track: "Spa".into(), driver_name: "Max".into(), elapsed_s: None })).await;
    b
}

fn run(first_lap: u32, fuel: f64) -> RunStarted {
    RunStarted {
        session_id: SESSION.into(),
        first_lap,
        vehicle: "FBT #59".into(),
        class: "GT3".into(),
        compound: Some("Medium".into()),
        fuel_l: Some(fuel),
        wetness: Some(0.0),
        setup: vec![SetupValue { key: "VM_REAR_WING".into(), value: 1.0, min: 0.0, max: 6.0, text: "6.0 deg".into() }],
    }
}

fn lap(n: u32) -> LapCompleted {
    LapCompleted { session_id: SESSION.into(), lap: n, lap_time: Some(138.4), fuel_used: Some(3.1), ve_used: None, invalidated: false, pit_lap: false, sectors_s: [None; 3], tyre_wear: [Some(0.98); 4], stationary_s: None }
}

/// The session's training once it holds `runs` runs and `laps` laps.
async fn training(app: &TestApp, token: &str, runs: usize, laps: usize) -> Training {
    for _ in 0..40 {
        let (s, v) = call(app, "GET", TRAINING, Some(token), None).await;
        if s == 200 {
            let t: Training = serde_json::from_value(v).unwrap();
            if (t.runs.len(), t.laps.len()) == (runs, laps) {
                return t;
            }
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("never {runs} runs and {laps} laps: {:?}", call(app, "GET", TRAINING, Some(token), None).await);
}

async fn note(app: &TestApp, token: &str, first_lap: u32, body: Value) -> u16 {
    call(app, "PATCH", &format!("/api/sessions/{SESSION}/runs/{first_lap}"), Some(token), Some(body)).await.0
}

#[tokio::test(flavor = "multi_thread")]
async fn training_returns_laps_and_runs() {
    let (app, max, lea, _) = setup().await;
    let mut b = drive(&app, &max).await;
    let (mut site, _) = FakeSite::join(&app, &lea, "fbt").await;
    b.send(BridgeMessage::RunStarted(run(0, 86.0))).await;
    site.wait_for(|e| *e == SiteEvent::RunStarted { session_id: SESSION.into(), first_lap: 0 }).await;
    b.send(BridgeMessage::LapCompleted(lap(1))).await;
    b.send(BridgeMessage::LapCompleted(lap(2))).await;
    b.send(BridgeMessage::RunStarted(run(3, 40.0))).await;
    let t = training(&app, &lea, 2, 2).await;
    assert_eq!(t.runs[0], Run { start: run(0, 86.0), name: String::new(), note: String::new(), test_id: None });
    assert_eq!(t.runs[1].start, run(3, 40.0));
    assert_eq!((t.laps[0].lap, t.laps[1].lap, t.laps[0].driver.as_str(), t.laps[0].tyre_wear), (1, 2, "max", [Some(0.98); 4]));
}

#[tokio::test(flavor = "multi_thread")]
async fn run_is_stored_once_after_reconnect() {
    let (app, max, ..) = setup().await;
    let mut b = drive(&app, &max).await;
    b.send(BridgeMessage::RunStarted(run(0, 86.0))).await;
    training(&app, &max, 1, 0).await;
    assert_eq!(note(&app, &max, 0, json!({ "name": "Base", "note": "sous-vireur" })).await, 200);
    // The bridge comes back and says it again, then the driver leaves the garage on another fuel load.
    drop(b);
    let mut b = drive(&app, &max).await;
    b.send(BridgeMessage::RunStarted(run(0, 86.0))).await;
    b.send(BridgeMessage::RunStarted(run(0, 30.0))).await;
    b.send(BridgeMessage::RunStarted(run(4, 20.0))).await;
    let t = training(&app, &max, 2, 0).await;
    assert_eq!((t.runs[0].start.fuel_l, t.runs[0].name.as_str(), t.runs[0].note.as_str()), (Some(30.0), "Base", "sous-vireur"));
}

#[tokio::test(flavor = "multi_thread")]
async fn only_who_drives_starts_a_run() {
    let (app, max, lea, _) = setup().await;
    let mut m = drive(&app, &max).await;
    let mut l = FakeBridge::connect(&app, &lea, "fbt").await;
    l.recv().await;
    l.send(BridgeMessage::RunStarted(run(7, 10.0))).await;
    l.send_text("{".into()).await;
    l.recv().await; // its answer: the run before it was read
    m.send(BridgeMessage::RunStarted(RunStarted { session_id: "fbt_PRACTICE_1".into(), ..run(8, 10.0) })).await;
    m.send(BridgeMessage::RunStarted(run(0, 86.0))).await;
    assert_eq!(training(&app, &max, 1, 0).await.runs[0].start.first_lap, 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn run_note_limits() {
    let (app, max, lea, _) = setup().await;
    let mut b = drive(&app, &max).await;
    // A lap recorded without its run, as before runs were.
    b.send(BridgeMessage::LapCompleted(lap(5))).await;
    training(&app, &max, 0, 1).await;
    assert_eq!(note(&app, &lea, 5, json!({ "name": "é".repeat(80), "note": "é".repeat(2000) })).await, 200);
    let t = training(&app, &max, 1, 1).await;
    assert_eq!((t.runs[0].start.vehicle.as_str(), t.runs[0].name.chars().count(), t.runs[0].note.chars().count()), ("", 80, 2000));
    assert_eq!(note(&app, &max, 5, json!({ "name": "x".repeat(81), "note": "" })).await, 422);
    assert_eq!(note(&app, &max, 5, json!({ "name": "", "note": "x".repeat(2001) })).await, 422);
    assert_eq!(note(&app, &max, 6, json!({ "name": "x", "note": "" })).await, 404, "no such run");
}

#[tokio::test(flavor = "multi_thread")]
async fn other_team_gets_403() {
    let (app, max, _, bob) = setup().await;
    let mut b = drive(&app, &max).await;
    b.send(BridgeMessage::RunStarted(run(0, 86.0))).await;
    training(&app, &max, 1, 0).await;
    assert_eq!(call(&app, "GET", TRAINING, Some(&bob), None).await.0, 403);
    assert_eq!(note(&app, &bob, 0, json!({ "name": "x", "note": "" })).await, 403);
    assert_eq!(call(&app, "GET", TRAINING, None, None).await.0, 401);
}
