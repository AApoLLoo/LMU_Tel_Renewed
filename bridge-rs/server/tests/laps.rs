mod common;
use common::*;
use protocol::{LapSample, LapUpload, Storage};
use serde_json::json;
use std::time::{Duration, SystemTime};

const SESSION: &str = "nmfs_RACE_1765400000";

fn upload(session: &str, lap: u32, samples: usize) -> serde_json::Value {
    let samples = (0..samples).map(|i| LapSample { distance_m: i as f64 * 10.0, speed_kmh: 200.0 + i as f64, gear: 5, ..LapSample::default() }).collect();
    serde_json::to_value(LapUpload { session_id: session.into(), lap, driver_name: "Max V".into(), lap_time: Some(125.5), invalidated: false, avg_speed_kmh: 201.0, samples }).unwrap()
}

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

async fn post_lap(app: &TestApp, token: &str, body: serde_json::Value) -> u16 {
    call(app, "POST", "/api/laps", Some(token), Some(body)).await.0
}

#[tokio::test(flavor = "multi_thread")]
async fn upload_201_then_200() {
    let (app, max, ..) = setup().await;
    assert_eq!(post_lap(&app, &max, upload(SESSION, 3, 50)).await, 201);
    assert_eq!(post_lap(&app, &max, upload(SESSION, 3, 50)).await, 200);
    assert_eq!(post_lap(&app, "bad-token", upload(SESSION, 4, 50)).await, 401);
}

#[tokio::test(flavor = "multi_thread")]
async fn upload_not_member_422() {
    let (app, _, _, bob) = setup().await;
    assert_eq!(post_lap(&app, &bob, upload(SESSION, 1, 10)).await, 422);
    assert_eq!(post_lap(&app, &bob, upload("garbage", 1, 10)).await, 422);
}

#[tokio::test(flavor = "multi_thread")]
async fn upload_empty_samples_422() {
    let (app, max, ..) = setup().await;
    assert_eq!(post_lap(&app, &max, upload(SESSION, 1, 0)).await, 422);
}

#[tokio::test(flavor = "multi_thread")]
async fn upload_creates_unknown_session() {
    let (app, max, lea, _) = setup().await;
    assert_eq!(post_lap(&app, &max, upload(SESSION, 1, 10)).await, 201);
    assert_eq!(post_lap(&app, &max, upload(SESSION, 2, 10)).await, 201);
    let (s, v) = call(&app, "GET", "/api/teams/nmfs/sessions", Some(&lea), None).await;
    assert_eq!(s, 200);
    assert_eq!(v, json!([{"id": SESSION, "kind": "race", "track": "", "started_at_ms": 1765400000000u64, "laps": 2}]));
}

#[tokio::test(flavor = "multi_thread")]
async fn team_id_with_underscore_is_parsed() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    create_team(&app, &max, "nmfs_24h", None).await;
    assert_eq!(post_lap(&app, &max, upload("nmfs_24h_QUALIFY_1765400000", 1, 10)).await, 201);
    let (_, v) = call(&app, "GET", "/api/teams/nmfs_24h/sessions", Some(&max), None).await;
    assert_eq!(v[0]["kind"], "qualify");
}

#[tokio::test(flavor = "multi_thread")]
async fn get_lap_roundtrip_samples() {
    let (app, max, lea, _) = setup().await;
    let sent = upload(SESSION, 7, 3000);
    assert_eq!(post_lap(&app, &max, sent.clone()).await, 201);
    let (s, v) = call(&app, "GET", &format!("/api/sessions/{SESSION}/laps"), Some(&lea), None).await;
    assert_eq!(s, 200);
    assert_eq!(
        v,
        json!([{"lap": 7, "driver_name": "Max V", "lap_time": 125.5, "invalidated": false, "avg_speed_kmh": 201.0, "sample_count": 3000, "has_samples": true}])
    );
    let (s, v) = call(&app, "GET", &format!("/api/sessions/{SESSION}/laps/7"), Some(&lea), None).await;
    assert_eq!(s, 200);
    assert_eq!(v, sent);
    assert_eq!(call(&app, "GET", &format!("/api/sessions/{SESSION}/laps/8"), Some(&lea), None).await.0, 404);
}

#[tokio::test(flavor = "multi_thread")]
async fn non_member_cannot_read_analysis() {
    let (app, max, _, bob) = setup().await;
    post_lap(&app, &max, upload(SESSION, 1, 10)).await;
    assert_eq!(call(&app, "GET", "/api/teams/nmfs/sessions", Some(&bob), None).await.0, 403);
    assert_eq!(call(&app, "GET", &format!("/api/sessions/{SESSION}/laps"), Some(&bob), None).await.0, 403);
    assert_eq!(call(&app, "GET", &format!("/api/sessions/{SESSION}/laps/1"), Some(&bob), None).await.0, 403);
    assert_eq!(call(&app, "GET", "/api/sessions/nope_RACE_1/laps", Some(&bob), None).await.0, 404);
}

#[tokio::test(flavor = "multi_thread")]
async fn member_cannot_delete_session_leader_can() {
    let (app, max, lea, _) = setup().await;
    post_lap(&app, &max, upload(SESSION, 1, 10)).await;
    let path = format!("/api/sessions/{SESSION}");
    assert_eq!(call(&app, "DELETE", &path, Some(&lea), None).await.0, 403);
    assert_eq!(call(&app, "DELETE", &path, Some(&max), None).await.0, 200);
    assert_eq!(call(&app, "GET", &format!("{path}/laps"), Some(&max), None).await.0, 404);
}

#[tokio::test(flavor = "multi_thread")]
async fn large_upload_accepted() {
    let (app, max, ..) = setup().await;
    // ~2.5 MB of JSON: over the 256 KB default limit, under the 8 MB one.
    assert_eq!(post_lap(&app, &max, upload(SESSION, 1, 8000)).await, 201);
}

#[tokio::test(flavor = "multi_thread")]
async fn retention_clears_old_samples_keeps_summary() {
    let (app, max, ..) = setup().await;
    post_lap(&app, &max, upload(SESSION, 1, 10)).await;
    let now = SystemTime::now();
    assert_eq!(nmfs_server::retention::sweep(&app.db, 30, now).await.unwrap(), 0);
    let later = now + Duration::from_secs(31 * 86_400);
    assert_eq!(nmfs_server::retention::sweep(&app.db, 30, later).await.unwrap(), 1);
    let (_, v) = call(&app, "GET", &format!("/api/sessions/{SESSION}/laps"), Some(&max), None).await;
    assert_eq!((v[0]["sample_count"].clone(), v[0]["has_samples"].clone()), (json!(10), json!(false)));
    let (s, v) = call(&app, "GET", &format!("/api/sessions/{SESSION}/laps/1"), Some(&max), None).await;
    assert_eq!(s, 410);
    assert_eq!(v["error"], "Échantillons supprimés (conservation 30 jours)");
}

#[tokio::test(flavor = "multi_thread")]
async fn retention_zero_keeps_everything() {
    let (app, max, ..) = setup().await;
    post_lap(&app, &max, upload(SESSION, 1, 10)).await;
    let far = SystemTime::now() + Duration::from_secs(3650 * 86_400);
    assert_eq!(nmfs_server::retention::sweep(&app.db, 0, far).await.unwrap(), 0);
    assert_eq!(call(&app, "GET", &format!("/api/sessions/{SESSION}/laps/1"), Some(&max), None).await.0, 200);
}

/// A lap with one sample per metre, x = distance: its outline keeps one point per 10 m.
fn timed_lap(session: &str, lap: u32, lap_time: f64, invalidated: bool, metres: usize) -> serde_json::Value {
    let samples = (0..metres).map(|i| LapSample { distance_m: i as f64, x: i as f64, z: lap_time, ..LapSample::default() }).collect();
    serde_json::to_value(LapUpload { session_id: session.into(), lap, driver_name: "Max V".into(), lap_time: Some(lap_time), invalidated, avg_speed_kmh: 201.0, samples }).unwrap()
}

async fn session_on(app: &TestApp, id: &str, track: &str) {
    sqlx::query("INSERT INTO sessions (id, team_id, kind, track, started_at) VALUES ($1, 'nmfs', 'race', $2, unixepoch() * 1000)")
        .bind(id)
        .bind(track)
        .execute(&app.db)
        .await
        .unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn track_outline_from_fastest_valid_lap_serves_later_sessions() {
    let (app, max, lea, _) = setup().await;
    session_on(&app, SESSION, "Le Mans").await;
    session_on(&app, "nmfs_PRACTICE_1765500000", "Le Mans").await;
    session_on(&app, "nmfs_PRACTICE_1765600000", "Spa").await;
    let track = |s: &'static str| {
        let (app, lea) = (&app, lea.clone());
        async move { call(app, "GET", &format!("/api/sessions/{s}/track"), Some(&lea), None).await }
    };
    // Nothing yet on this track.
    assert_eq!(track("nmfs_PRACTICE_1765500000").await, (200, json!({"points": [], "pit": [], "sectors_m": null})));

    assert_eq!(post_lap(&app, &max, timed_lap(SESSION, 1, 130.0, false, 1000)).await, 201);
    assert_eq!(post_lap(&app, &max, timed_lap(SESSION, 2, 120.0, true, 1000)).await, 201); // invalid: ignored
    assert_eq!(post_lap(&app, &max, timed_lap(SESSION, 3, 125.0, false, 1000)).await, 201); // faster: replaces
    assert_eq!(post_lap(&app, &max, timed_lap(SESSION, 4, 128.0, false, 1000)).await, 201); // slower: kept out

    let (s, v) = track("nmfs_PRACTICE_1765500000").await;
    assert_eq!(s, 200);
    let points = v["points"].as_array().unwrap();
    assert_eq!(points.len(), 100);
    assert_eq!(points[3], json!({"x": 30.0, "z": 125.0, "d": 30.0}));
    // Another circuit has its own.
    assert_eq!(track("nmfs_PRACTICE_1765600000").await.1["points"], json!([]));

    // Kept after the samples are cleared.
    let far = SystemTime::now() + Duration::from_secs(365 * 86_400);
    nmfs_server::retention::sweep(&app.db, 30, far).await.unwrap();
    assert_eq!(track("nmfs_PRACTICE_1765500000").await.1["points"].as_array().unwrap().len(), 100);
}

#[tokio::test(flavor = "multi_thread")]
async fn my_best_laps_by_track_and_class() {
    let (app, max, lea, bob) = setup().await;
    let run = async |session: &str, first_lap: i32, class: &str, vehicle: &str| {
        sqlx::query("INSERT INTO runs (session_id, first_lap, class, vehicle) VALUES ($1, $2, $3, $4)").bind(session).bind(first_lap).bind(class).bind(vehicle).execute(&app.db).await.unwrap();
    };
    let (mans, spa, old) = (SESSION, "nmfs_PRACTICE_1765600000", "nmfs_PRACTICE_1765100000");
    for (id, track) in [(mans, "Le Mans"), (spa, "Spa"), (old, "Le Mans")] {
        session_on(&app, id, track).await;
    }
    run(mans, 0, "LMGT3", "Porsche").await;
    run(mans, 4, "Hyper", "Ferrari").await;
    run(spa, 0, "LMGT3", "BMW").await;
    run(old, 0, "", "").await;
    for (who, session, lap, time, invalid) in [
        (&max, mans, 1, 240.0, false),
        (&max, mans, 2, 235.0, false),
        (&max, mans, 3, 230.0, true),
        (&max, mans, 4, 210.0, false),
        (&lea, mans, 5, 205.0, false),
        (&max, spa, 1, 140.0, false),
        // Its car is not known.
        (&max, old, 1, 200.0, false),
    ] {
        assert_eq!(post_lap(&app, who, timed_lap(session, lap, time, invalid, 50)).await, 201);
    }
    let bests = async |token: &str| {
        let (status, v) = call(&app, "GET", "/api/teams/nmfs/bests", Some(token), None).await;
        let mut all: Vec<_> = v.as_array().into_iter().flatten().map(|b| format!("{} {} {} {} {} {}", b["track"], b["class"], b["vehicle"], b["session_id"], b["lap"], b["lap_time_s"]).replace('"', "")).collect();
        all.sort();
        (status, all)
    };
    assert_eq!(bests(&max).await, (200, vec![format!("Le Mans Hyper Ferrari {mans} 4 210.0"), format!("Le Mans LMGT3 Porsche {mans} 2 235.0"), format!("Spa LMGT3 BMW {spa} 1 140.0")]));
    assert_eq!(bests(&lea).await.1, [format!("Le Mans Hyper Ferrari {mans} 5 205.0")]);
    assert_eq!(bests(&bob).await.0, 403);
    // A lap whose samples were cleared has nothing left to compare.
    let far = SystemTime::now() + Duration::from_secs(365 * 86_400);
    nmfs_server::retention::sweep(&app.db, 30, far).await.unwrap();
    assert_eq!(bests(&max).await, (200, vec![]));
}

#[tokio::test(flavor = "multi_thread")]
async fn track_outline_from_the_game_wins_over_laps() {
    let (app, max, lea, bob) = setup().await;
    session_on(&app, SESSION, "Le Mans").await;
    assert_eq!(post_lap(&app, &max, timed_lap(SESSION, 1, 130.0, false, 1000)).await, 201);
    let points = json!([{"x": 1.0, "z": 2.0, "d": 0.0}, {"x": 3.0, "z": 4.0, "d": 10.0}, {"x": 5.0, "z": 6.0, "d": 20.0}]);
    let post = |token: &str, body: serde_json::Value| {
        let (app, token) = (&app, token.to_owned());
        async move { call(app, "POST", "/api/teams/nmfs/track", Some(&token), Some(body)).await.0 }
    };
    assert_eq!(post(&max, json!({"track": "Le Mans", "points": points})).await, 200);
    assert_eq!(post_lap(&app, &max, timed_lap(SESSION, 2, 90.0, false, 1000)).await, 201);
    assert_eq!(call(&app, "GET", &format!("/api/sessions/{SESSION}/track"), Some(&lea), None).await, (200, json!({"points": points, "pit": [], "sectors_m": null})));
    // The sector lines come later, and stay when another session sends the circuit without them.
    let pit = json!([[7.0, 8.0], [9.0, 10.0]]);
    assert_eq!(post(&max, json!({"track": "Le Mans", "points": points, "pit": pit, "sectors_m": [1895.0, 3755.0]})).await, 200);
    assert_eq!(post(&max, json!({"track": "Le Mans", "points": points, "pit": pit})).await, 200);
    assert_eq!(
        call(&app, "GET", &format!("/api/sessions/{SESSION}/track"), Some(&lea), None).await,
        (200, json!({"points": points, "pit": pit, "sectors_m": [1895.0, 3755.0]}))
    );

    // By its name, for a race seen elsewhere.
    let named = |token: &str, name: &str| {
        let (app, token, path) = (&app, token.to_owned(), format!("/api/teams/nmfs/track?name={name}"));
        async move { call(app, "GET", &path, Some(&token), None).await }
    };
    assert_eq!(named(&lea, "Le%20Mans").await, (200, json!({"points": points, "pit": pit, "sectors_m": [1895.0, 3755.0]})));
    assert_eq!(named(&lea, "Spa").await, (200, json!({"points": [], "pit": [], "sectors_m": null})));
    assert_eq!(named(&bob, "Le%20Mans").await.0, 403);

    assert_eq!(post(&bob, json!({"track": "Le Mans", "points": points})).await, 403);
    assert_eq!(post(&max, json!({"track": "", "points": points})).await, 422);
    assert_eq!(post(&max, json!({"track": "Le Mans", "points": []})).await, 422);
}

#[tokio::test(flavor = "multi_thread")]
async fn old_sessions_give_room_back_but_for_their_best_lap() {
    let (app, max, lea, _) = setup().await;
    let (old, new) = ("nmfs_PRACTICE_1700000000", "nmfs_PRACTICE_1765400000");
    // A lap that weighs, once compressed.
    let heavy = |session: &str, lap: u32, time: f64, invalidated: bool| {
        let samples = (0..4000).map(|i| LapSample { distance_m: f64::from(i), x: f64::from(i * lap as i32).sin() * 1e3, z: f64::from(i).cos() * 1e3, ..LapSample::default() }).collect();
        serde_json::to_value(LapUpload { session_id: session.into(), lap, driver_name: "Max V".into(), lap_time: Some(time), invalidated, avg_speed_kmh: 201.0, samples }).unwrap()
    };
    for (session, lap, time, invalidated) in [(old, 1, 131.0, false), (old, 2, 130.0, false), (old, 3, 120.0, true), (new, 1, 131.0, false), (new, 2, 130.0, false)] {
        assert_eq!(post_lap(&app, &max, heavy(session, lap, time, invalidated)).await, 201);
    }
    // Without a lap that counts.
    assert_eq!(post_lap(&app, &max, heavy("nmfs_PRACTICE_1700000001", 1, 130.0, true)).await, 201);
    let weigh = |v: serde_json::Value| -> Storage { serde_json::from_value(v).unwrap() };
    let (s, v) = call(&app, "GET", "/api/teams/nmfs/storage", Some(&max), None).await;
    let before = weigh(v);
    assert_eq!((s, before.sessions.iter().map(|x| x.laps).collect::<Vec<_>>()), (200, vec![2, 1, 3]));
    assert!(before.sessions.iter().all(|x| x.bytes > 10_000) && before.file_bytes > before.sessions.iter().map(|x| x.bytes).sum::<i64>());

    let trim = async |token: &str| call(&app, "POST", "/api/teams/nmfs/storage/trim", Some(token), Some(json!({ "before_ms": 1_765_000_000_000i64 }))).await;
    assert_eq!(trim(&lea).await.0, 403);
    let after = weigh(trim(&max).await.1);
    assert_eq!(after.sessions.iter().map(|x| x.laps).collect::<Vec<_>>(), [2, 0, 1]);
    assert!(after.file_bytes < before.file_bytes, "{} then {}", before.file_bytes, after.file_bytes);
    assert_eq!(call(&app, "GET", &format!("/api/sessions/{old}/laps/2"), Some(&max), None).await.0, 200);
    let (_, laps) = call(&app, "GET", &format!("/api/sessions/{old}/laps"), Some(&max), None).await;
    assert_eq!(laps.as_array().unwrap().iter().map(|l| (l["lap_time"].as_f64().unwrap(), l["has_samples"].as_bool().unwrap())).collect::<Vec<_>>(), [(131.0, false), (130.0, true), (120.0, false)]);
}

#[tokio::test(flavor = "multi_thread")]
async fn non_member_cannot_read_track_outline() {
    let (app, _, _, bob) = setup().await;
    session_on(&app, SESSION, "Le Mans").await;
    assert_eq!(call(&app, "GET", &format!("/api/sessions/{SESSION}/track"), Some(&bob), None).await.0, 403);
    assert_eq!(call(&app, "GET", "/api/sessions/nmfs_RACE_1/track", Some(&bob), None).await.0, 404);
}

#[tokio::test(flavor = "multi_thread")]
async fn committed_lap_survives_abort() {
    let (app, max, ..) = setup().await;
    assert_eq!(post_lap(&app, &max, upload(SESSION, 7, 50)).await, 201);
    app.abort();
    // The files as a power cut leaves them: the write-ahead log is not merged yet.
    let copy = temp_dir();
    for f in ["nmfs.db", "nmfs.db-wal"] {
        std::fs::copy(app.db_path.with_file_name(f), copy.path().join(f)).unwrap();
    }
    let db = nmfs_server::db::connect(&copy.path().join("nmfs.db")).await.unwrap();
    let lap: i64 = sqlx::query_scalar("SELECT lap FROM lap_traces").fetch_one(&db).await.unwrap();
    assert_eq!(lap, 7);
    db.close().await;
}
