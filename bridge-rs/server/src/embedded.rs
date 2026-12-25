//! The server inside the desktop app, for a driver alone: this PC only, one account, one team.

use crate::auth;
use crate::config::{Config, ProxyMode};
use anyhow::Context;
use sqlx::SqlitePool;
use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::task::JoinHandle;

/// Matches no password: the account and its team only open with the token made at start.
const NO_PASSWORD: &str = "!";

pub struct EmbeddedConfig {
    pub db_path: PathBuf,
    /// The built site.
    pub site_dir: PathBuf,
    /// Tried first; any free port if it is taken.
    pub port: u16,
    pub username: String,
    pub team_id: String,
}

pub struct Embedded {
    /// Address of both the API and the site.
    pub origin: String,
    /// Valid until the server stops: its secret is never stored.
    pub token: String,
    pub username: String,
    pub team_id: String,
    db: SqlitePool,
    server: JoinHandle<()>,
}

/// Must be called inside a tokio runtime.
pub async fn start(c: EmbeddedConfig) -> anyhow::Result<Embedded> {
    if let Some(dir) = c.db_path.parent() {
        std::fs::create_dir_all(dir).with_context(|| format!("{}", dir.display()))?;
    }
    let db = crate::db::connect(&c.db_path).await.with_context(|| format!("{}", c.db_path.display()))?;
    match open(c, db.clone()).await {
        Ok(e) => Ok(e),
        Err(e) => {
            db.close().await;
            Err(e)
        }
    }
}

async fn open(c: EmbeddedConfig, db: SqlitePool) -> anyhow::Result<Embedded> {
    let user_id = local_leader(&db, &c.username, &c.team_id).await?;
    crate::hub::team::check(&db, &c.team_id).await?;
    let listener = match TcpListener::bind((Ipv4Addr::LOCALHOST, c.port)).await {
        Ok(l) => l,
        Err(_) => TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?,
    };
    let listen_addr = listener.local_addr()?;
    let origin = format!("http://{listen_addr}");
    let mut jwt_secret = vec![0; 32];
    getrandom::fill(&mut jwt_secret).map_err(|e| anyhow::anyhow!("{e}"))?;
    let config = Config {
        db_path: c.db_path,
        jwt_secret,
        site_origin: origin.clone(),
        site_dir: Some(c.site_dir),
        listen_addr,
        proxy_mode: ProxyMode::Direct,
        cloudflare_ranges: Vec::new(),
        retention_days: 0,
        hello_timeout: Duration::from_secs(10),
    };
    let token = auth::issue(&config, user_id, &c.username);
    let server = crate::serve_on(listener, db.clone(), config);
    Ok(Embedded { origin, token, username: c.username, team_id: c.team_id, db, server })
}

/// Creates what is missing, and returns the account's id.
async fn local_leader(db: &SqlitePool, username: &str, team_id: &str) -> sqlx::Result<i64> {
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query("INSERT INTO users (username, password_hash) VALUES ($1, $2) ON CONFLICT (lower(username)) DO NOTHING").bind(username).bind(NO_PASSWORD).execute(&mut *tx).await?;
    let (id,): (i64,) = sqlx::query_as("SELECT id FROM users WHERE lower(username) = lower($1)").bind(username).fetch_one(&mut *tx).await?;
    sqlx::query("INSERT INTO teams (id, password_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(team_id).bind(NO_PASSWORD).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'leader') ON CONFLICT (team_id, user_id) DO UPDATE SET role = 'leader'").bind(team_id).bind(id).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO strategies (team_id, version, plan) VALUES ($1, 0, '{}') ON CONFLICT DO NOTHING").bind(team_id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(id)
}

impl Embedded {
    /// Returns once the port and the database file are free. Queries under way finish first.
    pub async fn stop(self) {
        self.server.abort();
        let _ = self.server.await;
        self.db.close().await;
    }
}
