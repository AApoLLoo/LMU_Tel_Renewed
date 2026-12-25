//! A PostgreSQL server's `export` file, replayed into a new database.

mod common;

use common::*;
use nmfs_server::import::import;
use protocol::LapSample;
use serde_json::json;
use std::io::Write;
use std::path::{Path, PathBuf};

const SESSION: &str = "/api/sessions/nmfs_RACE_1765400000";

fn samples() -> Vec<LapSample> {
    vec![LapSample::default(), LapSample { distance_m: 10.0, speed_kmh: 181.5, gear: 5, ..LapSample::default() }]
}

/// The export of a real PostgreSQL server, with samples that can be read back.
fn export() -> String {
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    gz.write_all(&serde_json::to_vec(&samples()).unwrap()).unwrap();
    let hex: String = gz.finish().unwrap().iter().map(|b| format!("{b:02x}")).collect();
    include_str!("fixtures/export.jsonl").replace("1f8b00ff", &hex)
}

fn write(dir: &Path, text: &str) -> PathBuf {
    let path = dir.join("export.jsonl");
    std::fs::write(&path, text).unwrap();
    path
}

async fn users(app: &TestApp) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM users").fetch_one(&app.db).await.unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn import_replays_export() {
    // The fixture's lap is old: the cleanup at start must not take its samples.
    let app = TestApp::spawn_with(|v| {
        v.insert("LAP_SAMPLES_RETENTION_DAYS", "0".into());
    })
    .await;
    let dir = temp_dir();
    assert_eq!(import(&app.db, &write(dir.path(), &export())).await.unwrap(), 11);

    let password = nmfs_server::cli::reset_password(&app.db, "max").await.unwrap();
    let (_, login) = call(&app, "POST", "/api/auth/login", None, Some(json!({ "username": "max", "password": password }))).await;
    let get = async |path: &str| call(&app, "GET", path, login["token"].as_str(), None).await.1;
    assert_eq!(get("/api/my-lineups").await, json!([{ "id": "nmfs", "myRole": "leader" }]));
    assert_eq!(get("/api/teams/nmfs/sessions").await, json!([{ "id": "nmfs_RACE_1765400000", "kind": "race", "track": "Spa", "started_at_ms": 1765400000123_i64, "laps": 1 }]));
    let lap = get(&format!("{SESSION}/laps/1")).await;
    assert_eq!((&lap["lap_time"], &lap["invalidated"]), (&json!(138.4567), &json!(false)));
    assert_eq!(lap["samples"], serde_json::to_value(samples()).unwrap());
    assert_eq!(get(&format!("{SESSION}/track")).await, json!({ "points": [{ "d": 0, "x": 1.5, "z": -2 }], "pit": [], "sectors_m": null }));

    let (version, plan): (i64, sqlx::types::Json<serde_json::Value>) = sqlx::query_as("SELECT version, plan FROM strategies").fetch_one(&app.db).await.unwrap();
    assert_eq!((version, plan.0), (3, json!({ "notes": { "0": "départ" }, "schema": 1 })));
    let live: (f64, bool, Option<f64>, i64) = sqlx::query_as("SELECT lap_time, pit_lap, ve_used, recorded_at FROM laps").fetch_one(&app.db).await.unwrap();
    assert_eq!(live, (138.4567, true, None, 1765400139000));
    let car: (String, i64, f64, Option<f64>) =
        sqlx::query_as("SELECT l.class, l.vehicle_id, s.pit_in_s, s.pit_out_s FROM field_laps l JOIN field_stops s USING (session_id, vehicle)").fetch_one(&app.db).await.unwrap();
    assert_eq!(car, ("LMGT3".into(), 7, 130.5, None));
    let chat: (String, i64) = sqlx::query_as("SELECT text, at FROM chat_messages").fetch_one(&app.db).await.unwrap();
    assert_eq!(chat, ("box ce tour".into(), 1798155885255));
}

#[tokio::test(flavor = "multi_thread")]
async fn import_is_all_or_nothing() {
    let app = TestApp::spawn().await;
    let dir = temp_dir();
    let whole = export();
    let without_end = whole.replace("{\"end\":11}", "");
    let missing_row = whole.lines().filter(|l| !l.contains("field_stops")).collect::<Vec<_>>().join("\n");
    let unknown = whole.replace("\"table\":\"field_stops\"", "\"table\":\"sqlite_master\"");
    let cut = &whole[..whole.len() / 2];
    for bad in [without_end.as_str(), &missing_row, &unknown, cut, ""] {
        assert!(import(&app.db, &write(dir.path(), bad)).await.is_err());
        assert_eq!(users(&app).await, 0);
    }
    assert_eq!(import(&app.db, &write(dir.path(), &whole)).await.unwrap(), 11);
}

#[tokio::test(flavor = "multi_thread")]
async fn import_refused_when_not_empty() {
    let app = TestApp::spawn().await;
    register(&app, "lea").await;
    let dir = temp_dir();
    let e = import(&app.db, &write(dir.path(), &export())).await.unwrap_err();
    assert!(e.to_string().contains("vide"), "{e}");
    assert_eq!(users(&app).await, 1);
}
