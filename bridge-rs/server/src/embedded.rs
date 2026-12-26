//! The server inside the desktop app, for a driver alone.

use crate::auth;
use crate::config::{Config, ProxyMode};
use crate::guest::{self, Door};
use crate::AppState;
use crate::store::{Stmt, Store, StoreError, now_ms};
use anyhow::Context;
use axum::Router;
use sqlx::SqlitePool;
use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::task::JoinHandle;

/// Matches no password: the account and its team only open with the token made at start.
pub(crate) const NO_PASSWORD: &str = "!";

pub struct EmbeddedConfig {
    pub db_path: PathBuf,
    /// The built site.
    pub site_dir: PathBuf,
    /// Tried first; any free port if it is taken.
    pub port: u16,
    pub username: String,
    pub team_id: String,
    /// What the app itself answers at this address, beside the server.
    pub extra: Router,
}

pub struct Embedded {
    /// Address of both the API and the site.
    pub origin: String,
    /// Valid until the server stops: its secret is never stored.
    pub token: String,
    pub username: String,
    pub team_id: String,
    user_id: i64,
    state: AppState,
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
    let store = Store::local(db.clone());
    let user_id = local_leader(&store, &c.username, &c.team_id).await?;
    crate::hub::team::check(&db, &c.team_id).await?;
    let listener = match TcpListener::bind((Ipv4Addr::LOCALHOST, c.port)).await {
        Ok(l) => l,
        Err(_) => TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?,
    };
    let listen_addr = listener.local_addr()?;
    let origin = format!("http://{listen_addr}");
    let config = Config {
        db_path: c.db_path,
        jwt_secret: new_secret()?,
        site_origin: origin.clone(),
        site_dir: Some(c.site_dir),
        listen_addr,
        proxy_mode: ProxyMode::Direct,
        cloudflare_ranges: Vec::new(),
        retention_days: 0,
        hello_timeout: Duration::from_secs(10),
    };
    let token = auth::issue(&config, user_id, &c.username);
    let state = crate::state(db, config);
    let server = crate::serve_on(listener, crate::site_files::only_at(&origin, crate::router(state.clone()).merge(c.extra)));
    Ok(Embedded { origin, token, username: c.username, team_id: c.team_id, user_id, state, server })
}

pub(crate) fn new_secret() -> anyhow::Result<Vec<u8>> {
    let mut secret = vec![0; 32];
    getrandom::fill(&mut secret).map_err(|e| anyhow::anyhow!("{e}"))?;
    Ok(secret)
}

/// Creates what is missing, and returns the account's id.
async fn local_leader(store: &Store, username: &str, team_id: &str) -> Result<i64, StoreError> {
    create_team(store, team_id).await?;
    let batch = vec![
        Stmt::new("INSERT INTO users (username, password_hash, created_at) VALUES ($1, $2, $3) ON CONFLICT (lower(username)) DO NOTHING").bind(username).bind(NO_PASSWORD).bind(now_ms()),
        Stmt::new("INSERT INTO team_members (team_id, user_id, role) SELECT $1, id, 'leader' FROM users WHERE lower(username) = lower($2) ON CONFLICT (team_id, user_id) DO UPDATE SET role = 'leader'").bind(team_id).bind(username),
        // The app was closed since: nobody saw the end of their stint.
        Stmt::new("DELETE FROM engineers WHERE team_id = $1").bind(team_id),
    ];
    store.write(batch).await?;
    Ok(sqlx::query_scalar("SELECT id FROM users WHERE lower(username) = lower($1)").bind(username).fetch_one(store.db()).await?)
}

pub(crate) async fn create_team(store: &Store, team_id: &str) -> Result<(), StoreError> {
    let now = now_ms();
    let batch = vec![
        Stmt::new("INSERT INTO teams (id, password_hash, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING").bind(team_id).bind(NO_PASSWORD).bind(now),
        Stmt::new("INSERT INTO strategies (team_id, version, plan, updated_at) VALUES ($1, 0, '{}', $2) ON CONFLICT DO NOTHING").bind(team_id).bind(now),
    ];
    store.write(batch).await.map(drop)
}

impl Embedded {
    /// Returns once the port and the database file are free. Queries under way finish first.
    pub async fn stop(self) {
        self.server.abort();
        let _ = self.server.await;
        self.state.db.close().await;
    }

    /// A read-only way in, for the other garages of the Paddock. It works as long as this server runs.
    pub async fn door(&self, show_setup: Arc<AtomicBool>) -> anyhow::Result<Door> {
        guest::door(&self.state, self.user_id, &self.username, &self.team_id, show_setup).await
    }
}
