//! Test bench: a fresh database per test on a shared PostgreSQL, and the app on a free port.
//! PostgreSQL comes from `TEST_DATABASE_URL` (CI) or an embedded server started on demand and
//! stopped when the last test of the binary drops its `TestApp`.
#![allow(dead_code)]

use fbt_server::config::Config;
use postgresql_embedded::{PostgreSQL, Settings};
use sqlx::PgPool;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Weak};
use tokio::sync::Mutex;

pub const JWT_SECRET: &str = "test-secret-test-secret-test-secret!";
pub const SITE_ORIGIN: &str = "http://site.test";

enum Pg {
    Embedded(PostgreSQL),
    External(String),
}

impl Pg {
    fn url(&self, db: &str) -> String {
        match self {
            Pg::Embedded(pg) => pg.settings().url(db),
            Pg::External(base) => format!("{}/{db}", base.trim_end_matches('/')),
        }
    }
}

static SHARED: Mutex<Weak<Pg>> = Mutex::const_new(Weak::new());
static COUNTER: AtomicU32 = AtomicU32::new(0);

async fn shared_pg() -> Arc<Pg> {
    let mut slot = SHARED.lock().await;
    if let Some(pg) = slot.upgrade() {
        return pg;
    }
    let pg = Arc::new(match std::env::var("TEST_DATABASE_URL") {
        Ok(url) => Pg::External(url),
        Err(_) => {
            // The first run downloads PostgreSQL and runs initdb: slower than the default timeout on Windows.
            let settings = Settings { timeout: Some(std::time::Duration::from_secs(120)), ..Settings::default() };
            let mut pg = PostgreSQL::new(settings);
            pg.setup().await.expect("PostgreSQL setup (first run downloads it)");
            pg.start().await.expect("PostgreSQL start");
            Pg::Embedded(pg)
        }
    });
    *slot = Arc::downgrade(&pg);
    pg
}

pub fn config_vars(database_url: &str) -> HashMap<&'static str, String> {
    HashMap::from([
        ("DATABASE_URL", database_url.to_string()),
        ("JWT_SECRET", JWT_SECRET.to_string()),
        ("SITE_ORIGIN", SITE_ORIGIN.to_string()),
        ("LISTEN_ADDR", "127.0.0.1:0".to_string()),
    ])
}

pub struct TestApp {
    pub base: String,
    pub ws: String,
    pub db: PgPool,
    pub db_url: String,
    server: tokio::task::JoinHandle<()>,
    // Last: dropped after the pool, stops PostgreSQL when no test uses it any more.
    _pg: Arc<Pg>,
}

impl TestApp {
    pub async fn spawn() -> TestApp {
        Self::spawn_with(|_| {}).await
    }

    /// `tweak` may change the config vars before the app starts.
    pub async fn spawn_with(tweak: impl FnOnce(&mut HashMap<&'static str, String>)) -> TestApp {
        let pg = shared_pg().await;
        let name = format!("t{}_{}", std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed));
        let admin = PgPool::connect(&pg.url("postgres")).await.expect("connect postgres");
        sqlx::query(sqlx::AssertSqlSafe(format!("CREATE DATABASE {name}"))).execute(&admin).await.expect("create database");
        admin.close().await;
        let db_url = pg.url(&name);
        let mut vars = config_vars(&db_url);
        tweak(&mut vars);
        let config = Config::from_vars(|k| vars.get(k).cloned()).expect("test config");
        let (addr, server) = fbt_server::spawn(config).await.expect("app starts");
        let db = PgPool::connect(&db_url).await.expect("connect test db");
        TestApp { base: format!("http://{addr}"), ws: format!("ws://{addr}"), db, db_url, server, _pg: pg }
    }

    pub fn http(&self) -> reqwest::Client {
        reqwest::Client::new()
    }
}

impl Drop for TestApp {
    fn drop(&mut self) {
        self.server.abort();
    }
}

/// Status and JSON body (Null when empty).
pub async fn call(app: &TestApp, method: &str, path: &str, token: Option<&str>, body: Option<serde_json::Value>) -> (u16, serde_json::Value) {
    let mut req = app.http().request(method.parse().unwrap(), format!("{}{path}", app.base));
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    if let Some(b) = body {
        req = req.json(&b);
    }
    let r = req.send().await.unwrap();
    let status = r.status().as_u16();
    (status, r.json().await.unwrap_or(serde_json::Value::Null))
}

/// Registers `name` (password "motdepasse") and returns its token.
pub async fn register(app: &TestApp, name: &str) -> String {
    let (s, v) = call(app, "POST", "/api/auth/register", None, Some(serde_json::json!({"username": name, "password": "motdepasse"}))).await;
    assert_eq!(s, 201, "register {name}: {v}");
    v["token"].as_str().unwrap().to_string()
}

/// Creates team `id` with `token` as leader.
pub async fn create_team(app: &TestApp, token: &str, id: &str, password: Option<&str>) {
    let (s, v) = call(app, "POST", "/api/teams", Some(token), Some(serde_json::json!({"id": id, "car_category": "Hypercar", "password": password}))).await;
    assert_eq!(s, 201, "create team {id}: {v}");
}

/// Makes `name` join team `id`.
pub async fn join(app: &TestApp, token: &str, id: &str) {
    let (s, v) = call(app, "POST", &format!("/api/teams/{id}/join"), Some(token), Some(serde_json::json!({}))).await;
    assert_eq!(s, 200, "join {id}: {v}");
}

use futures_util::{SinkExt, StreamExt};
use protocol::{BridgeMessage, Hello, ServerMessage};
use std::time::Duration;
use tokio_tungstenite::tungstenite::Message;

type Ws = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// A bridge speaking the v1 protocol over a real WebSocket.
pub struct FakeBridge {
    ws: Ws,
}

impl FakeBridge {
    /// Connected, nothing sent yet.
    pub async fn raw(app: &TestApp) -> FakeBridge {
        let (ws, _) = tokio_tungstenite::connect_async(format!("{}/ws/bridge", app.ws)).await.expect("ws connects");
        FakeBridge { ws }
    }

    /// Connected and `hello` sent (protocol v1).
    pub async fn connect(app: &TestApp, token: &str, team: &str) -> FakeBridge {
        let mut b = Self::raw(app).await;
        b.send(BridgeMessage::Hello(Hello {
            protocol_version: protocol::PROTOCOL_VERSION,
            bridge_version: "test".into(),
            team_id: team.into(),
            token: token.into(),
        }))
        .await;
        b
    }

    pub async fn send(&mut self, m: BridgeMessage) {
        self.send_text(serde_json::to_string(&m).unwrap()).await;
    }

    pub async fn send_text(&mut self, t: String) {
        self.ws.send(Message::text(t)).await.expect("ws send");
    }

    /// Next server message within `d`, or `None`.
    pub async fn recv_within(&mut self, d: Duration) -> Option<ServerMessage> {
        tokio::time::timeout(d, async {
            loop {
                match self.ws.next().await {
                    Some(Ok(Message::Text(t))) => return Some(serde_json::from_str(&t).expect("server message")),
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => return None,
                    Some(Ok(_)) => continue,
                }
            }
        })
        .await
        .ok()
        .flatten()
    }

    pub async fn recv(&mut self) -> ServerMessage {
        self.recv_within(Duration::from_secs(2)).await.expect("expected a server message")
    }

    /// Reads until the server closes; returns the close reason ("" without a frame).
    pub async fn closed_reason(&mut self) -> String {
        tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                match self.ws.next().await {
                    Some(Ok(Message::Close(f))) => return f.map(|f| f.reason.to_string()).unwrap_or_default(),
                    Some(Err(_)) | None => return String::new(),
                    Some(Ok(_)) => continue,
                }
            }
        })
        .await
        .expect("server closes the connection")
    }

    pub async fn expect_closed_with(&mut self, reason: &str) {
        assert_eq!(self.closed_reason().await, reason);
    }

    pub async fn close(mut self) {
        let _ = self.ws.close(None).await;
    }
}
