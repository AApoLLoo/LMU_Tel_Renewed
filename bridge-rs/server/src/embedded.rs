//! The server inside the desktop app: for a driver alone, or for the team race this PC hosts.

use crate::auth;
use crate::config::{Config, ProxyMode};
use crate::guest::{self, Door, ORIGIN, Since};
use crate::AppState;
use crate::store::{Stmt, Store, StoreError, now_ms};
use axum::Router;
use protocol::TeamRole;
use anyhow::Context;
use sqlx::SqlitePool;
use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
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
    /// Set when this PC hosts a team race.
    pub host: Option<HostKeys>,
}

/// Kept from one race to the next.
pub struct HostKeys {
    /// Who this PC is, like `pc` in `enroll`.
    pub pc: String,
    /// Signs the tokens: the members' ones still work after a restart.
    pub jwt_secret: Vec<u8>,
}

/// What lets a PC of the team in.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Pass {
    pub token: String,
    pub username: String,
    pub team_id: String,
}

pub struct Embedded {
    /// Address of both the API and the site.
    pub origin: String,
    /// Alone, valid until the server stops: its secret is never stored.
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
    let user_id = match &c.host {
        Some(h) => {
            create_team(&store, &c.team_id).await?;
            enroll(&store, &c.team_id, &h.pc, &c.username, TeamRole::Leader).await?
        }
        None => local_leader(&store, &c.username, &c.team_id).await?,
    };
    crate::hub::team::check(&db, &c.team_id).await?;
    let listener = match TcpListener::bind((Ipv4Addr::LOCALHOST, c.port)).await {
        Ok(l) => l,
        Err(_) => TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?,
    };
    let listen_addr = listener.local_addr()?;
    let origin = format!("http://{listen_addr}");
    let config = Config {
        db_path: c.db_path,
        jwt_secret: c.host.map_or_else(new_secret, |h| Ok(h.jwt_secret))?,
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
    let server = crate::serve_on(listener, crate::site_files::only_at(&origin, crate::router(state.clone())));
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
    ];
    store.write(batch).await?;
    Ok(sqlx::query_scalar("SELECT id FROM users WHERE lower(username) = lower($1)").bind(username).fetch_one(store.db()).await?)
}

async fn create_team(store: &Store, team_id: &str) -> Result<(), StoreError> {
    let now = now_ms();
    let batch = vec![
        Stmt::new("INSERT INTO teams (id, password_hash, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING").bind(team_id).bind(NO_PASSWORD).bind(now),
        Stmt::new("INSERT INTO strategies (team_id, version, plan, updated_at) VALUES ($1, 0, '{}', $2) ON CONFLICT DO NOTHING").bind(team_id).bind(now),
    ];
    store.write(batch).await.map(drop)
}

/// The account of the PC `pc`, created or renamed as needed, in the team. A name known from
/// another PC is the same driver, who changed PC.
async fn enroll(store: &Store, team_id: &str, pc: &str, name: &str, role: TeamRole) -> Result<i64, StoreError> {
    let w = store.lock().await;
    let other: Option<i64> = sqlx::query_scalar("SELECT id FROM users WHERE lower(username) = lower($1) AND pc IS NOT $2").bind(name).bind(pc).fetch_optional(store.db()).await?;
    let mut batch = Vec::new();
    if let Some(other) = other {
        batch.push(Stmt::new("UPDATE users SET pc = NULL WHERE pc = $1").bind(pc));
        batch.push(Stmt::new("UPDATE users SET pc = $1 WHERE id = $2").bind(pc).bind(other));
    }
    batch.push(Stmt::new("INSERT INTO users (username, password_hash, pc, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (pc) DO UPDATE SET username = excluded.username").bind(name).bind(NO_PASSWORD).bind(pc).bind(now_ms()));
    batch.push(Stmt::new("INSERT INTO team_members (team_id, user_id, role) SELECT $1, id, $3 FROM users WHERE pc = $2 ON CONFLICT (team_id, user_id) DO UPDATE SET role = excluded.role").bind(team_id).bind(pc).bind(crate::teams::role_str(role)));
    w.write(batch).await?;
    Ok(sqlx::query_scalar("SELECT id FROM users WHERE pc = $1").bind(pc).fetch_one(store.db()).await?)
}

impl Embedded {
    /// Returns once the port and the database file are free. Queries under way finish first.
    pub async fn stop(self) {
        self.server.abort();
        let _ = self.server.await;
        self.state.db.close().await;
    }

    /// The way in for the other PCs of the team. It works as long as this server runs.
    pub fn members(&self) -> Members {
        Members { state: self.state.clone(), team_id: self.team_id.clone() }
    }

    /// A read-only way in, for friends. It works as long as this server runs.
    pub async fn door(&self, since: Since, show_setup: Arc<AtomicBool>) -> anyhow::Result<Door> {
        guest::door(&self.state, self.user_id, &self.username, &self.team_id, since, show_setup).await
    }
}

/// Lets the PCs of a team in; the app serves it inside its encrypted links.
#[derive(Clone)]
pub struct Members {
    state: AppState,
    team_id: String,
}

impl Members {
    /// Whoever calls has checked that the PC knows the team's code, and that no PC there has its name.
    pub async fn enroll(&self, pc: &str, name: &str) -> Result<Pass, StoreError> {
        let id = enroll(&self.state.store, &self.team_id, pc, name, TeamRole::Member).await?;
        Ok(Pass { token: auth::issue(&self.state.config, id, name), username: name.into(), team_id: self.team_id.clone() })
    }

    /// The whole server, without the site: what the PCs of the team reach through their link.
    pub fn router(&self) -> Router {
        let c = &self.state.config;
        let config = Config {
            db_path: c.db_path.clone(),
            jwt_secret: c.jwt_secret.clone(),
            site_origin: ORIGIN.into(),
            site_dir: None,
            listen_addr: c.listen_addr,
            proxy_mode: c.proxy_mode,
            cloudflare_ranges: Vec::new(),
            retention_days: c.retention_days,
            hello_timeout: c.hello_timeout,
        };
        // The routes that limit the attempts of an address want one: every PC of the team knows its code.
        let from = axum::Extension(axum::extract::ConnectInfo(c.listen_addr));
        crate::router(AppState { config: Arc::new(config), ..self.state.clone() }).layer(from)
    }
}
