mod common;
use common::*;
use serde_json::json;

#[tokio::test(flavor = "multi_thread")]
async fn grant_then_revoke() {
    let app = TestApp::spawn().await;
    let root = register(&app, "root").await;
    fbt_server::cli::grant(&app.db, "ROOT").await.unwrap();
    assert_eq!(call(&app, "GET", "/api/me", Some(&root), None).await.1["is_admin"], true);
    fbt_server::cli::revoke(&app.db, "root").await.unwrap();
    assert_eq!(call(&app, "GET", "/api/me", Some(&root), None).await.1["is_admin"], false);
}

#[tokio::test(flavor = "multi_thread")]
async fn reset_password_allows_login_with_new_one() {
    let app = TestApp::spawn().await;
    register(&app, "max").await;
    let pw = fbt_server::cli::reset_password(&app.db, "max").await.unwrap();
    assert_eq!(pw.len(), 16);
    let (s, _) = call(&app, "POST", "/api/auth/login", None, Some(json!({"username": "max", "password": pw}))).await;
    assert_eq!(s, 200);
    let (s, _) = call(&app, "POST", "/api/auth/login", None, Some(json!({"username": "max", "password": "motdepasse"}))).await;
    assert_eq!(s, 401);
}

#[tokio::test(flavor = "multi_thread")]
async fn unknown_user_is_error() {
    let app = TestApp::spawn().await;
    let e = fbt_server::cli::grant(&app.db, "personne").await.unwrap_err();
    assert!(e.to_string().contains("personne"), "{e}");
    assert!(fbt_server::cli::reset_password(&app.db, "personne").await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn export_writes_every_table_in_order() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    create_team(&app, &max, "fbt", Some("secret")).await;
    for sql in [
        "INSERT INTO sessions (id, team_id, kind, track, started_at) VALUES ('fbt_RACE_1765400000', 'fbt', 'race', 'Spa', to_timestamp(1765400000.123))",
        "INSERT INTO laps (session_id, lap, driver, lap_time, fuel_used, invalidated, pit_lap, recorded_at) VALUES ('fbt_RACE_1765400000', 1, 'max', 138.4567, 3.1, false, true, to_timestamp(1765400139))",
        "INSERT INTO lap_traces (session_id, lap, uploaded_by, driver_name, lap_time, invalidated, avg_speed_kmh, sample_count, samples_gz, received_at) VALUES ('fbt_RACE_1765400000', 1, 1, 'Max', 138.4567, false, 181.5, 2, '\\x1f8b00ff'::bytea, to_timestamp(1765400140))",
        "UPDATE strategies SET version = 3, plan = '{\"schema\": 1, \"notes\": {\"0\": \"départ\"}}', edited_by = 'max'",
        "INSERT INTO chat_messages (team_id, author, text) VALUES ('fbt', 'max', 'box ce tour')",
        "INSERT INTO track_outlines (team_id, track, lap_time, points) VALUES ('fbt', 'Spa', 138.4567, '[{\"x\": 1.5, \"z\": -2, \"d\": 0}]')",
        "INSERT INTO field_laps (session_id, vehicle_id, vehicle, lap, driver, class, lap_time, pit) VALUES ('fbt_RACE_1765400000', 7, 'FBT #24', 1, 'Max', 'LMGT3', 138.4567, false)",
        "INSERT INTO field_stops (session_id, vehicle_id, vehicle, lap, pit_in_s, pit_out_s) VALUES ('fbt_RACE_1765400000', 7, 'FBT #24', 1, 130.5, NULL)",
    ] {
        sqlx::query(sql).execute(&app.db).await.unwrap();
    }
    let out = std::env::temp_dir().join(format!("fbt-export-{}.jsonl", std::process::id()));
    let n = fbt_server::export::export(&app.db, &out).await.unwrap();
    let text = std::fs::read_to_string(&out).unwrap();
    if let Ok(keep) = std::env::var("FBT_KEEP_EXPORT") {
        std::fs::copy(&out, keep).unwrap();
    }
    std::fs::remove_file(&out).unwrap();
    let mut lines: Vec<serde_json::Value> = text.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    assert_eq!(lines.pop().unwrap(), json!({ "end": n }));
    assert_eq!(n as usize, lines.len());
    let tables: Vec<&str> = lines.iter().map(|l| l["table"].as_str().unwrap()).collect();
    assert_eq!(tables, ["users", "teams", "team_members", "sessions", "laps", "lap_traces", "strategies", "chat_messages", "track_outlines", "field_laps", "field_stops"]);
    let row = |t: &str| &lines.iter().find(|l| l["table"] == t).unwrap()["row"];
    assert_eq!(row("sessions")["started_at"], 1765400000123i64);
    assert_eq!(row("laps")["lap_time"], 138.4567);
    assert_eq!(row("lap_traces")["samples_gz"], "1f8b00ff");
    assert_eq!(row("strategies")["plan"]["notes"]["0"], "départ");
    assert_eq!(row("field_stops")["pit_out_s"], json!(null));
    assert!(row("users")["password_hash"].as_str().unwrap().starts_with("$argon2"));
}
