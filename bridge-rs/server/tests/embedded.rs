//! The server run inside the desktop app: one local account, one team, this PC only.

mod common;

use common::temp_dir;
use fbt_server::embedded::{Embedded, EmbeddedConfig, HostKeys, start};
use protocol::{LapSample, LapUpload};
use serde_json::{Value, json};
use std::path::Path;

fn config(dir: &Path, port: u16) -> EmbeddedConfig {
    EmbeddedConfig { db_path: dir.join("solo").join("fbt.db"), site_dir: dir.join("site"), port, username: "pilote".into(), team_id: "seul".into(), host: None }
}

async fn get(e: &Embedded, path: &str) -> (u16, Value) {
    let r = reqwest::Client::new().get(format!("{}{path}", e.origin)).bearer_auth(&e.token).send().await.unwrap();
    (r.status().as_u16(), r.json().await.unwrap_or(Value::Null))
}

async fn post(e: &Embedded, path: &str, token: &str, body: Value) -> u16 {
    reqwest::Client::new().post(format!("{}{path}", e.origin)).bearer_auth(token).json(&body).send().await.unwrap().status().as_u16()
}

fn port(e: &Embedded) -> u16 {
    e.origin.rsplit(':').next().unwrap().parse().unwrap()
}

fn lap(session: &str) -> Value {
    let samples = vec![LapSample::default()];
    serde_json::to_value(LapUpload { session_id: session.into(), lap: 1, driver_name: "Max".into(), lap_time: Some(91.2), invalidated: false, avg_speed_kmh: 180.0, samples }).unwrap()
}

#[tokio::test]
async fn starts_signed_in_with_a_leader() {
    let dir = temp_dir();
    let e = start(config(dir.path(), 0)).await.unwrap();
    assert_eq!((e.username.as_str(), e.team_id.as_str()), ("pilote", "seul"));
    assert_eq!(get(&e, "/api/my-lineups").await, (200, json!([{ "id": "seul", "myRole": "leader" }])));
    e.stop().await;
}

/// The local account has no password, and nobody else can enter its team.
#[tokio::test]
async fn nobody_else_gets_in() {
    let dir = temp_dir();
    let e = start(config(dir.path(), 0)).await.unwrap();
    assert_eq!(post(&e, "/api/auth/login", "", json!({ "username": "pilote", "password": "!" })).await, 401);
    let r = reqwest::Client::new().post(format!("{}/api/auth/register", e.origin)).json(&json!({ "username": "autre", "password": "motdepasse" })).send().await.unwrap();
    let other: Value = r.json().await.unwrap();
    let token = other["token"].as_str().unwrap();
    assert_eq!(post(&e, "/api/teams/seul/join", token, json!({})).await, 401);
    assert_eq!(post(&e, "/api/teams/seul/join", token, json!({ "password": "!" })).await, 403);
    e.stop().await;
}

#[tokio::test]
async fn restart_keeps_data_and_user() {
    let dir = temp_dir();
    let e = start(config(dir.path(), 0)).await.unwrap();
    let old_token = e.token.clone();
    assert_eq!(post(&e, "/api/laps", &e.token, lap("seul_RACE_1765400000")).await, 201);
    e.stop().await;

    let e = start(config(dir.path(), 0)).await.unwrap();
    let db = fbt_server::db::connect(&dir.path().join("solo").join("fbt.db")).await.unwrap();
    let counts: (i64, i64, i64) = sqlx::query_as("SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM teams), (SELECT count(*) FROM lap_traces WHERE uploaded_by = (SELECT id FROM users))").fetch_one(&db).await.unwrap();
    assert_eq!(counts, (1, 1, 1));
    assert_eq!(get(&e, "/api/my-lineups").await.0, 200);
    let stale = reqwest::Client::new().get(format!("{}/api/my-lineups", e.origin)).bearer_auth(old_token).send().await.unwrap();
    assert_eq!(stale.status().as_u16(), 401, "a token only lives as long as its server");
    db.close().await;
    e.stop().await;
}

#[tokio::test]
async fn busy_port_falls_back() {
    let dir = temp_dir();
    let taken = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let busy = taken.local_addr().unwrap().port();
    let e = start(config(dir.path(), busy)).await.unwrap();
    assert_ne!(port(&e), busy);
    assert_eq!(get(&e, "/health").await.0, 200);
    e.stop().await;
}

#[tokio::test]
async fn listens_on_loopback_only() {
    let dir = temp_dir();
    let e = start(config(dir.path(), 0)).await.unwrap();
    assert!(e.origin.starts_with("http://127.0.0.1:"), "{}", e.origin);
    // The same port is still free on the other addresses: nothing listens there.
    let all = std::net::TcpListener::bind(("127.0.0.2", port(&e)));
    assert!(all.is_ok(), "{all:?}");
    e.stop().await;
}

#[tokio::test]
async fn corrupt_db_is_reported_and_kept() {
    let dir = temp_dir();
    let c = config(dir.path(), 0);
    std::fs::create_dir_all(c.db_path.parent().unwrap()).unwrap();
    let junk = b"ceci n'est pas une base ".repeat(500);
    std::fs::write(&c.db_path, &junk).unwrap();
    let path = c.db_path.clone();
    assert!(start(c).await.is_err());
    assert_eq!(std::fs::read(path).unwrap(), junk);
}

/// Damage in the middle of the file: without this check the bridge would be refused without end.
#[tokio::test]
async fn damage_inside_the_db_is_reported() {
    let dir = temp_dir();
    let c = config(dir.path(), 0);
    let path = c.db_path.clone();
    start(c).await.unwrap().stop().await;
    let db = fbt_server::db::connect(&path).await.unwrap();
    // The table and its index: an empty table is read through its index alone.
    let pages: Vec<(i64, i64)> = sqlx::query_as("SELECT rootpage, (SELECT page_size FROM pragma_page_size) FROM sqlite_master WHERE tbl_name = 'chat_messages'").fetch_all(&db).await.unwrap();
    db.close().await;
    let mut bytes = std::fs::read(&path).unwrap();
    for (page, size) in pages {
        bytes[((page - 1) * size) as usize..(page * size) as usize].fill(0x55);
    }
    std::fs::write(&path, &bytes).unwrap();
    assert!(start(config(dir.path(), 0)).await.is_err());
}

#[tokio::test]
async fn stop_releases_port_and_file() {
    let dir = temp_dir();
    let e = start(config(dir.path(), 0)).await.unwrap();
    assert_eq!(get(&e, "/health").await.0, 200);
    let used = port(&e);
    e.stop().await;
    std::fs::rename(dir.path().join("solo"), dir.path().join("moved")).expect("no open file left");
    let again = start(config(dir.path(), used)).await.unwrap();
    assert_eq!(port(&again), used);
    again.stop().await;
}

/// A web page that points its own name at this PC would pass for the app's site.
#[tokio::test]
async fn only_answers_to_its_own_address() {
    let dir = temp_dir();
    let e = start(config(dir.path(), 0)).await.unwrap();
    let ask = async |host: String| reqwest::Client::new().get(format!("{}/health", e.origin)).header("host", host).send().await.unwrap().status().as_u16();
    assert_eq!(ask(format!("127.0.0.1:{}", port(&e))).await, 200);
    assert_eq!(ask(format!("piege.test:{}", port(&e))).await, 421);
    e.stop().await;
}

fn hosting(dir: &Path) -> EmbeddedConfig {
    EmbeddedConfig { username: "Max".into(), team_id: "equipe".into(), host: Some(HostKeys { pc: "pc-max".into(), jwt_secret: vec![7; 32] }), ..config(dir, 0) }
}

/// Members answer through the link: called here without one.
async fn as_member(e: &Embedded, token: &str, path: &str) -> (u16, Value) {
    use tower::ServiceExt;
    let req = axum::http::Request::get(path).header("authorization", format!("Bearer {token}")).body(axum::body::Body::empty()).unwrap();
    let r = e.members().router().oneshot(req).await.unwrap();
    let status = r.status().as_u16();
    (status, serde_json::from_slice(&axum::body::to_bytes(r.into_body(), 100_000).await.unwrap()).unwrap_or(Value::Null))
}

#[tokio::test]
async fn a_pc_keeps_its_account_when_renamed() {
    let dir = temp_dir();
    let e = start(hosting(dir.path())).await.unwrap();
    let first = e.members().enroll("pc-lea", "Lea").await.unwrap();
    let again = e.members().enroll("pc-lea", "Léa B").await.unwrap();
    assert_eq!((again.username.as_str(), again.team_id.as_str()), ("Léa B", "equipe"));
    let members = json!([{ "username": "Léa B", "role": "member" }, { "username": "Max", "role": "leader" }]);
    // The older token is the same account's.
    assert_eq!(as_member(&e, &first.token, "/api/teams/equipe/members").await, (200, members));
    e.stop().await;
}

#[tokio::test]
async fn a_driver_on_a_new_pc_keeps_the_account() {
    let dir = temp_dir();
    let e = start(hosting(dir.path())).await.unwrap();
    let old = e.members().enroll("pc-lea", "Lea").await.unwrap();
    e.members().enroll("pc-neuf", "Autre").await.unwrap();
    e.members().enroll("pc-neuf", "Lea").await.unwrap();
    assert_eq!(as_member(&e, &old.token, "/api/me").await.0, 200, "the same account");
    assert_eq!(get(&e, "/api/teams/equipe/members").await.1.as_array().unwrap().len(), 3);
    e.stop().await;
}

/// The members' apps come back by themselves after the host's app restarts.
#[tokio::test]
async fn a_kept_secret_keeps_the_tokens() {
    let dir = temp_dir();
    let e = start(hosting(dir.path())).await.unwrap();
    let lea = e.members().enroll("pc-lea", "Lea").await.unwrap();
    e.stop().await;
    let e = start(hosting(dir.path())).await.unwrap();
    assert_eq!(as_member(&e, &lea.token, "/api/me").await.0, 200);
    assert_eq!(get(&e, "/api/my-lineups").await.1, json!([{ "id": "equipe", "myRole": "leader" }]));
    e.stop().await;
}
