mod common;
use common::{SITE_ORIGIN, TestApp};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

#[tokio::test(flavor = "multi_thread")]
async fn health_ok_and_migrations_applied() {
    let app = TestApp::spawn().await;
    let r = app.http().get(format!("{}/health", app.base)).send().await.unwrap();
    assert_eq!(r.status(), 200);
    assert_eq!(r.json::<serde_json::Value>().await.unwrap(), serde_json::json!({"ok": true}));
    let tables: Vec<(String,)> =
        sqlx::query_as("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_sqlx_migrations' ORDER BY 1")
            .fetch_all(&app.db)
            .await
            .unwrap();
    let names: Vec<_> = tables.into_iter().map(|t| t.0).collect();
    assert_eq!(names, ["cautions", "chat_messages", "engineers", "field_laps", "field_stops", "lap_traces", "laps", "races", "replica", "results", "runs", "seals", "sessions", "strategies", "team_members", "teams", "tests", "track_outlines", "users"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn cors_allows_only_site_origin() {
    let app = TestApp::spawn().await;
    let preflight = |origin: &'static str| {
        app.http()
            .request(reqwest::Method::OPTIONS, format!("{}/health", app.base))
            .header("Origin", origin)
            .header("Access-Control-Request-Method", "GET")
            .send()
    };
    let ok = preflight(SITE_ORIGIN).await.unwrap();
    assert_eq!(ok.headers().get("access-control-allow-origin").unwrap(), SITE_ORIGIN);
    let evil = preflight("http://evil.test").await.unwrap();
    assert!(evil.headers().get("access-control-allow-origin").is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn body_over_256k_is_413() {
    let app = TestApp::spawn().await;
    // The size alone is announced: the server refuses at once and closes, which cuts off a client still sending.
    let mut to = TcpStream::connect(app.base.trim_start_matches("http://")).await.unwrap();
    to.write_all(b"POST /health HTTP/1.1\r\nHost: x\r\nContent-Length: 307200\r\n\r\n").await.unwrap();
    let mut answer = [0; 12];
    to.read_exact(&mut answer).await.unwrap();
    assert_eq!(&answer, b"HTTP/1.1 413");
}
