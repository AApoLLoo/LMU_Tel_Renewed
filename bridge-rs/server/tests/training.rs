//! Runs out of the pits: recorded from the bridge, read and noted by the team.

mod common;
use common::*;
use protocol::*;
use serde_json::{Value, json};
use std::time::Duration;

const SESSION: &str = "nmfs_PRACTICE_1765400000";
const TRAINING: &str = "/api/sessions/nmfs_PRACTICE_1765400000/training";

/// max leads "nmfs", lea is a member, bob is not.
async fn setup() -> (TestApp, String, String, String) {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    let lea = register(&app, "lea").await;
    let bob = register(&app, "bob").await;
    create_team(&app, &max, "nmfs", None).await;
    join(&app, &lea, "nmfs").await;
    (app, max, lea, bob)
}

fn presence() -> BridgeMessage {
    BridgeMessage::Presence(Presence { state: DriverState::Driving, driver_name: "x".into(), vehicle_index: Some(0), session_kind: SessionKind::Practice })
}

/// In the car, in `SESSION`.
async fn drive(app: &TestApp, token: &str) -> FakeBridge {
    let mut b = FakeBridge::connect(app, token, "nmfs").await;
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
        vehicle: "NMFS #59".into(),
        class: "GT3".into(),
        compound: Some("Medium".into()),
        fuel_l: Some(fuel),
        wetness: Some(0.0),
        setup: vec![SetupValue { key: "VM_REAR_WING".into(), value: 1.0, min: 0.0, max: 6.0, text: "6.0 deg".into() }],
        left_s: Some(60.0),
    }
}

const TESTS: &str = "/api/teams/nmfs/tests";

/// What the server answers with the list of tests, as (name, state).
async fn tests(app: &TestApp, method: &str, path: &str, token: &str, body: Option<Value>) -> (u16, Vec<PracticeTest>) {
    let (s, v) = call(app, method, path, Some(token), body).await;
    (s, serde_json::from_value(v).unwrap_or_default())
}

async fn plan(app: &TestApp, token: &str, name: &str, laps: u32) -> i64 {
    let (s, list) = tests(app, "POST", TESTS, token, Some(json!({ "goal": "long_run", "name": name, "laps": laps }))).await;
    assert_eq!(s, 201);
    list.last().unwrap().id
}

async fn set(app: &TestApp, token: &str, id: i64, state: &str) -> Vec<TestState> {
    let (s, list) = tests(app, "PATCH", &format!("/api/tests/{id}"), token, Some(json!({ "state": state }))).await;
    assert_eq!(s, 200);
    list.iter().map(|t| t.state).collect()
}

async fn states(app: &TestApp, token: &str) -> Vec<TestState> {
    tests(app, "GET", TESTS, token, None).await.1.iter().map(|t| t.state).collect()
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
    let (mut site, _) = FakeSite::join(&app, &lea, "nmfs").await;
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
async fn all_the_runs_of_a_space_with_the_laps_that_count() {
    let (app, max, lea, bob) = setup().await;
    let mut b = drive(&app, &max).await;
    b.send(BridgeMessage::RunStarted(run(0, 86.0))).await;
    b.send(BridgeMessage::LapCompleted(lap(1))).await;
    b.send(BridgeMessage::LapCompleted(LapCompleted { invalidated: true, ..lap(2) })).await;
    b.send(BridgeMessage::LapCompleted(LapCompleted { pit_lap: true, ..lap(3) })).await;
    b.send(BridgeMessage::RunStarted(run(4, 40.0))).await;
    b.send(BridgeMessage::LapCompleted(lap(4))).await;
    b.send(BridgeMessage::LapCompleted(LapCompleted { lap_time: Some(137.9), ..lap(5) })).await;
    b.send(BridgeMessage::LapCompleted(LapCompleted { lap_time: None, ..lap(6) })).await;
    b.send(BridgeMessage::RunStarted(run(7, 20.0))).await;
    training(&app, &lea, 3, 6).await;
    let (s, v) = call(&app, "GET", "/api/teams/nmfs/runs", Some(&lea), None).await;
    assert_eq!(s, 200);
    let runs: Vec<DrivenRun> = serde_json::from_value(v).unwrap();
    assert_eq!(runs.iter().map(|r| (r.run.start.first_lap, r.driver.as_str(), r.laps_s.clone())).collect::<Vec<_>>(), [(7, "", vec![]), (4, "max", vec![137.9]), (0, "max", vec![138.4])]);
    assert_eq!((runs[1].track.as_str(), runs[1].kind, runs[1].at_ms, &runs[1].run.start), ("Spa", SessionKind::Practice, 1_765_400_000_000, &run(4, 40.0)));
    assert_eq!(call(&app, "GET", "/api/teams/nmfs/runs", Some(&bob), None).await.0, 403);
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
    let mut l = FakeBridge::connect(&app, &lea, "nmfs").await;
    l.recv().await;
    l.send(BridgeMessage::RunStarted(run(7, 10.0))).await;
    l.send_text("{".into()).await;
    l.recv().await; // its answer: the run before it was read
    m.send(BridgeMessage::RunStarted(RunStarted { session_id: "nmfs_PRACTICE_1".into(), ..run(8, 10.0) })).await;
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
    // One of the two alone leaves the other as it is: two people may write at the same time.
    assert_eq!(note(&app, &lea, 5, json!({ "name": "Base" })).await, 200);
    assert_eq!(note(&app, &max, 5, json!({ "note": "sous-vireur" })).await, 200);
    let t = training(&app, &max, 1, 1).await;
    assert_eq!((t.runs[0].name.as_str(), t.runs[0].note.as_str()), ("Base", "sous-vireur"));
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

#[tokio::test(flavor = "multi_thread")]
async fn one_active_test_per_team() {
    use TestState::*;
    let (app, max, lea, _) = setup().await;
    let a = plan(&app, &max, " Relais long ", 15).await;
    let b = plan(&app, &lea, "Aileron +1", 6).await;
    let (_, list) = tests(&app, "GET", TESTS, &max, None).await;
    assert_eq!(list[0], PracticeTest { id: a, goal: TestGoal::LongRun, name: "Relais long".into(), laps: 15, state: Todo });
    assert_eq!(set(&app, &max, a, "active").await, [Active, Todo]);
    assert_eq!(set(&app, &lea, b, "active").await, [Todo, Active]);
    assert_eq!(set(&app, &lea, b, "active").await, [Todo, Active], "twice");
    assert_eq!(set(&app, &max, b, "todo").await, [Todo, Todo]);
    let (s, list) = tests(&app, "DELETE", &format!("/api/tests/{a}"), &max, None).await;
    assert_eq!((s, list.iter().map(|t| t.id).collect::<Vec<_>>()), (200, vec![b]));

    for bad in [
        json!({ "goal": "pace", "name": "  ", "laps": 5 }),
        json!({ "goal": "pace", "name": "x".repeat(81), "laps": 5 }),
        json!({ "goal": "pace", "name": "x", "laps": 0 }),
        json!({ "goal": "pace", "name": "x", "laps": 201 }),
        json!({ "goal": "repos", "name": "x", "laps": 5 }),
    ] {
        assert_eq!(call(&app, "POST", TESTS, Some(&max), Some(bad.clone())).await.0, 422, "{bad}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn active_test_joins_next_run() {
    use TestState::*;
    let (app, max, ..) = setup().await;
    let mut bridge = drive(&app, &max).await;
    bridge.send(BridgeMessage::RunStarted(run(0, 86.0))).await;
    training(&app, &max, 1, 0).await;
    let (a, b) = (plan(&app, &max, "Relais long", 15).await, plan(&app, &max, "Aileron +1", 6).await);
    set(&app, &max, a, "active").await;

    // The bridge comes back and says the run in progress again: it left before the test was chosen.
    drop(bridge);
    let mut bridge = drive(&app, &max).await;
    bridge.send(BridgeMessage::RunStarted(run(0, 86.0))).await;
    bridge.send(BridgeMessage::RunStarted(run(3, 60.0))).await;
    let t = training(&app, &max, 2, 0).await;
    assert_eq!((t.runs[0].test_id, t.runs[1].test_id), (None, Some(a)));
    assert_eq!(states(&app, &max).await, [Done, Todo]);

    // Back to the garage during the out lap, another test, and out again with the same car.
    set(&app, &max, b, "active").await;
    bridge.send(BridgeMessage::RunStarted(RunStarted { left_s: Some(400.0), ..run(3, 60.0) })).await;
    bridge.send(BridgeMessage::RunStarted(run(9, 60.0))).await;
    let t = training(&app, &max, 3, 0).await;
    assert_eq!((t.runs[1].test_id, t.runs[2].test_id), (Some(b), None));
    assert_eq!(states(&app, &max).await, [Done, Done]);

    // Without a test, the run keeps the one it had; a test that goes leaves its run.
    bridge.send(BridgeMessage::RunStarted(RunStarted { left_s: Some(500.0), ..run(3, 60.0) })).await;
    bridge.send(BridgeMessage::RunStarted(run(12, 60.0))).await;
    assert_eq!(training(&app, &max, 4, 0).await.runs[1].test_id, Some(b));
    tests(&app, "DELETE", &format!("/api/tests/{b}"), &max, None).await;
    assert_eq!(training(&app, &max, 4, 0).await.runs[1].test_id, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn tests_are_private_to_the_team() {
    let (app, max, _, bob) = setup().await;
    let id = plan(&app, &max, "Relais long", 15).await;
    create_team(&app, &bob, "autre", None).await;
    assert_eq!(call(&app, "GET", TESTS, Some(&bob), None).await.0, 403);
    assert_eq!(call(&app, "POST", TESTS, Some(&bob), Some(json!({ "goal": "pace", "name": "x", "laps": 5 }))).await.0, 403);
    assert_eq!(call(&app, "PATCH", &format!("/api/tests/{id}"), Some(&bob), Some(json!({ "state": "active" }))).await.0, 403);
    assert_eq!(call(&app, "DELETE", &format!("/api/tests/{id}"), Some(&bob), None).await.0, 403);
    assert_eq!(call(&app, "DELETE", &format!("/api/tests/{}", id + 1), Some(&max), None).await.0, 404);
    assert_eq!(tests(&app, "GET", "/api/teams/autre/tests", &bob, None).await, (200, vec![]));
    assert_eq!(states(&app, &max).await, [TestState::Todo]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_run_said_again_after_the_app_restarted_takes_no_test() {
    let (app, max, ..) = setup().await;
    let start = |at: u64| SessionStarted { session_id: format!("nmfs_PRACTICE_{at}"), kind: SessionKind::Practice, track: "Spa".into(), driver_name: "Max".into(), elapsed_s: Some(120.0) };
    let mut bridge = drive(&app, &max).await;
    bridge.send(BridgeMessage::SessionStarted(start(1765500000))).await;
    // The app started again: it gives the same session another name.
    let again = RunStarted { session_id: "nmfs_PRACTICE_1765500100".into(), ..run(0, 86.0) };
    bridge.send(BridgeMessage::SessionStarted(start(1765500100))).await;
    bridge.send(BridgeMessage::RunStarted(again.clone())).await;
    bridge.send(BridgeMessage::LapCompleted(LapCompleted { session_id: again.session_id.clone(), ..lap(1) })).await;
    let runs = async |n: usize| -> Vec<Run> {
        for _ in 0..40 {
            let (_, v) = call(&app, "GET", "/api/sessions/nmfs_PRACTICE_1765500000/training", Some(&max), None).await;
            let runs = serde_json::from_value::<Training>(v).map(|t| t.runs).unwrap_or_default();
            if runs.len() == n {
                return runs;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("never {n} runs");
    };
    runs(1).await;
    let id = plan(&app, &max, "Relais long", 15).await;
    set(&app, &max, id, "active").await;
    bridge.send(BridgeMessage::RunStarted(again.clone())).await;
    bridge.send(BridgeMessage::RunStarted(RunStarted { first_lap: 4, ..again })).await;
    assert_eq!(runs(2).await.iter().map(|r| r.test_id).collect::<Vec<_>>(), [None, Some(id)]);
}
