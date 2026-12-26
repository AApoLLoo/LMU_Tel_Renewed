//! This PC's seat in a team race: its copy of the data, its vote, and the server that answers the
//! whole team while this PC hosts.

use crate::config::{Config, ProxyMode};
use crate::error::ApiError;
use crate::guest::{self, Guest, ORIGIN, VISITS, Visit};
use crate::replica::{self, History, NodeId, PcInfo, Peers, Replica, Standing, compare};
use crate::store::{Stmt, Store, StoreError, now_ms};
use crate::teams::{first_leader, role_str};
use crate::{AppState, auth, hub};
use anyhow::Context;
use axum::Router;
use axum::extract::{ConnectInfo, Request};
use axum::middleware::{Next, from_fn};
use axum::response::IntoResponse;
use jsonwebtoken::{Algorithm, EncodingKey};
use protocol::TeamRole;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

pub const TEAM: &str = "equipe";
/// PCs in a race.
pub const MAX_PCS: usize = 16;
const DB: &str = "nmfs.db";
const JOURNAL: &str = "journal.db";

pub struct SeatConfig {
    /// The folder of this PC's copy.
    pub dir: PathBuf,
    pub me: PcInfo,
    pub peers: Arc<dyn Peers>,
}

/// What lets a PC of the team in.
#[derive(Debug, Clone, PartialEq)]
pub struct Pass {
    pub token: String,
    pub username: String,
    pub team_id: String,
}

/// A PC asks the host to follow the race.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Enter {
    pub me: PcInfo,
    pub schema: usize,
    /// The race its copy is in, its number there, and the last entry of its journal.
    pub copy: Option<(String, NodeId, i64)>,
    pub history: History,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum Entered {
    /// Its copy is good: the entries it lacks are on their way.
    Follow,
    /// It must first take a copy. This is what its own one is next to the host's.
    Copy(Standing),
    No(String),
}

pub struct Seat {
    pub replica: Arc<Replica>,
    state: AppState,
    /// The same, as the visitors of its garage reach it.
    visited: AppState,
    /// Whether this PC answers for the race.
    hosting: Arc<AtomicBool>,
    dir: PathBuf,
    me: PcInfo,
}

/// Two apps with different tables cannot hold the same race.
pub fn schema() -> usize {
    crate::db::migrations()
}

impl Seat {
    /// Opens a new race, that this PC hosts, with the data of its copy.
    pub async fn open(c: SeatConfig) -> anyhow::Result<Seat> {
        let seat = Self::start(c, true).await?;
        let begun = async {
            create_team(&seat.state.store).await?;
            enroll(&seat.state.store, &seat.me, TeamRole::Leader).await?;
            seat.host().await
        };
        match begun.await {
            Ok(()) => Ok(seat),
            Err(e) => {
                seat.close().await;
                Err(e.into())
            }
        }
    }

    /// Goes on with the race of its copy.
    pub async fn resume(c: SeatConfig) -> anyhow::Result<Seat> {
        Self::start(c, false).await
    }

    async fn start(c: SeatConfig, new: bool) -> anyhow::Result<Seat> {
        std::fs::create_dir_all(&c.dir).with_context(|| format!("{}", c.dir.display()))?;
        let path = c.dir.join(DB);
        let db = crate::db::connect(&path).await.with_context(|| format!("{}", path.display()))?;
        let journal = c.dir.join(JOURNAL);
        let ready = async {
            hub::team::check(&db, TEAM).await?;
            if new { Replica::create(db.clone(), &journal, c.me.clone(), c.peers).await } else { Replica::open(db.clone(), &journal, c.me.clone(), c.peers).await }
        };
        let replica = match ready.await {
            Ok(r) => Arc::new(r),
            Err(e) => {
                db.close().await;
                return Err(e);
            }
        };
        // With no session yet, all of them will be new.
        let since_ms = sqlx::query_scalar("SELECT COALESCE(max(started_at), 0) FROM sessions WHERE track <> ''").fetch_one(&db).await;
        let state = app_state(path, Store::replicated(db.clone(), replica.clone()), db, replica.race());
        // The setup of a team's car is never shown.
        let visited = guest::visited(&state, print_of(replica.race(), "nmfs visite").into_bytes(), since_ms.unwrap_or(i64::MAX), Arc::default(), Visit::new(TEAM, false));
        Ok(Seat { replica, state, visited, hosting: Arc::default(), dir: c.dir, me: c.me })
    }

    pub fn hosting(&self) -> bool {
        self.hosting.load(Ordering::Relaxed)
    }

    /// This PC leads: it answers from now on, with everything that was confirmed.
    pub async fn host(&self) -> Result<(), StoreError> {
        self.replica.ready().await.ok_or(StoreError::Unavailable)?;
        // What an earlier turn as host left in memory is out of date.
        self.state.hub.stop_all().await;
        self.hosting.store(true, Ordering::Relaxed);
        Ok(())
    }

    /// Another PC may be hosting: answers nothing more, and sends everyone away.
    pub async fn unhost(&self) {
        self.hosting.store(false, Ordering::Relaxed);
        self.state.hub.stop_all().await;
    }

    /// The account of this PC, once its copy has it.
    pub async fn pass(&self) -> Option<Pass> {
        let (id, name) = sqlx::query_as("SELECT id, username FROM users WHERE pc = $1").bind(&self.me.pc).fetch_optional(&self.state.db).await.ok()??;
        Some(pass(&self.state, id, name))
    }

    /// What lets a visitor in, on any PC that hosts this race. Nothing in it opens the team's own server.
    pub async fn visit(&self) -> Option<Pass> {
        let (id, name) = first_leader(&self.state.db, TEAM).await.ok()??;
        Some(pass(&self.visited, id, name))
    }

    /// The secret of this race's garage: the same on all its PCs, and known to them only. The garage bears the
    /// name of its public half. ("nmfs garage" was that name in 0.2.0: everyone knows it.)
    pub fn garage_key(&self) -> [u8; 32] {
        // 6 bits in each character: 192 in all.
        print_of(self.replica.race(), "nmfs cle du garage").as_bytes()[..32].try_into().expect("43 characters")
    }

    /// Host: lets a PC in. Whoever calls has checked that it knows the team's code.
    pub async fn enter(&self, ask: Enter) -> Entered {
        if ask.schema != schema() {
            return Entered::No("Vos deux applis n'ont pas la même version : installez la même".into());
        }
        let others: Vec<_> = self.pcs().into_iter().filter(|p| p.pc != ask.me.pc).collect();
        // SQLite compares names the same way.
        if others.iter().any(|p| p.name.eq_ignore_ascii_case(&ask.me.name)) {
            return Entered::No("Ce nom est déjà pris dans l'équipe : choisis-en un autre".into());
        }
        if others.len() >= MAX_PCS {
            return Entered::No(format!("La course est complète ({MAX_PCS} PC)"));
        }
        let entered = async {
            enroll(&self.state.store, &ask.me, TeamRole::Member).await?;
            let mine = self.history().await?;
            if let Some((race, id, last)) = ask.copy
                && race == self.replica.race()
                && self.replica.follows(last)
            {
                self.replica.join(id, ask.me).await?;
                return Ok(Entered::Follow);
            }
            Ok::<_, StoreError>(Entered::Copy(compare(&ask.history, &mine)))
        };
        entered.await.unwrap_or_else(|e| Entered::No(e.to_string()))
    }

    /// The PCs of the race, this one included.
    pub fn pcs(&self) -> Vec<PcInfo> {
        self.replica.pcs().into_iter().map(|p| p.1).collect()
    }

    pub fn copy_state(&self) -> (String, NodeId, i64) {
        (self.replica.race().into(), self.replica.id(), self.replica.last_index())
    }

    pub async fn history(&self) -> Result<History, StoreError> {
        Ok(replica::history(&self.state.db).await?)
    }

    /// When the first race of this copy was opened: the same on all the PCs that came from it.
    pub async fn began_at(&self) -> i64 {
        sqlx::query_scalar("SELECT opened_at FROM races ORDER BY n LIMIT 1").fetch_one(&self.state.db).await.unwrap_or_default()
    }

    /// A whole copy of the data, for another PC.
    // shortcut: held in memory, tens of MB after a long race; stream the file if it ever weighs more.
    pub async fn copy(&self) -> anyhow::Result<Vec<u8>> {
        let to = self.dir.join(format!("envoi-{:x}.db", replica::random_id()?));
        let made = async {
            self.replica.copy_to(&to).await?;
            anyhow::Ok(std::fs::read(&to)?)
        };
        let made = made.await;
        let _ = std::fs::remove_file(&to);
        made
    }

    /// Host: the race is over, on every PC.
    pub async fn end(&self) -> Result<(), StoreError> {
        self.state.store.write(vec![Stmt::new("UPDATE races SET ended_at = $1 WHERE id = $2").bind(now_ms()).bind(self.replica.race())]).await.map(drop)
    }

    pub async fn ended(&self) -> bool {
        sqlx::query_scalar("SELECT ended_at IS NOT NULL FROM races ORDER BY n DESC LIMIT 1").fetch_one(&self.state.db).await.unwrap_or_default()
    }

    /// The whole server, without the site, while this PC hosts.
    pub fn router(&self) -> Router {
        let hosting = self.hosting.clone();
        let gate = from_fn(move |req: Request, next: Next| {
            let open = hosting.load(Ordering::Relaxed);
            async move { if open { next.run(req).await } else { ApiError::Unavailable.into_response() } }
        });
        // The routes that limit the attempts of an address want one: every PC of the team knows its code.
        let from = axum::Extension(ConnectInfo(SocketAddr::from((Ipv4Addr::LOCALHOST, 0))));
        crate::router(self.state.clone()).nest(VISITS, guest::routes(self.visited.clone())).layer(from).layer(gate)
    }

    /// This PC's copy, to read after the race.
    pub fn read_only(&self) -> Router {
        read_only(&self.state)
    }

    /// Returns once the files are free.
    pub async fn close(&self) {
        self.unhost().await;
        self.replica.shutdown().await;
        self.state.db.close().await;
    }
}

fn app_state(db_path: PathBuf, store: Store, db: SqlitePool, race: &str) -> AppState {
    let config = Config {
        db_path,
        // Drawn at random with the race and known to its PCs only: a token signed by one is good
        // on the others, whoever hosts.
        jwt_secret: race.as_bytes().to_vec(),
        site_origin: ORIGIN.into(),
        site_dir: None,
        listen_addr: (Ipv4Addr::LOCALHOST, 0).into(),
        proxy_mode: ProxyMode::Direct,
        cloudflare_ranges: Vec::new(),
        retention_days: 0,
        hello_timeout: Duration::from_secs(10),
    };
    AppState { hub: hub::Hub::new(store.clone()), db, store, config: Arc::new(config), limiter: Arc::default(), guest: None }
}

/// The race's id signs the team's tokens, so it never leaves the team: a keyed print of it does, one for each use.
fn print_of(race: &str, usage: &str) -> String {
    let key = EncodingKey::from_secret(race.as_bytes()).expect("hmac key");
    jsonwebtoken::crypto::sign(usage.as_bytes(), &key, Algorithm::HS256).expect("hmac")
}

fn pass(state: &AppState, id: i64, name: String) -> Pass {
    Pass { token: auth::issue(&state.config, id, &name), username: name, team_id: TEAM.into() }
}

/// A copy opened to be read, outside of any race.
pub struct Reading {
    pub router: Router,
    pub pass: Pass,
    /// Where the copy stops, when it does not go to the end of its race.
    pub stopped_at: Option<i64>,
    db: SqlitePool,
}

impl Reading {
    /// `pc` is this one: its driver reads.
    pub async fn open(file: &Path, pc: &str) -> anyhow::Result<Reading> {
        anyhow::ensure!(file.exists(), "no copy at {}", file.display());
        let db = crate::db::connect(file).await?;
        let read = async {
            let (race, ended): (String, bool) = sqlx::query_as("SELECT id, ended_at IS NOT NULL FROM races ORDER BY n DESC LIMIT 1").fetch_optional(&db).await?.unwrap_or_default();
            let applied: Option<i64> = sqlx::query_scalar("SELECT applied_at FROM replica").fetch_one(&db).await?;
            // An older copy may not know this PC.
            let (id, name) = sqlx::query_as("SELECT u.id, u.username FROM users u JOIN team_members m ON m.user_id = u.id ORDER BY u.pc IS $1 DESC, u.id LIMIT 1").bind(pc).fetch_one(&db).await?;
            // Without a race in the copy, anything unknown to the others will do.
            let secret = if race.is_empty() { format!("{:016x}{:016x}", replica::random_id()?, replica::random_id()?) } else { race };
            let state = app_state(file.into(), Store::local(db.clone()), db.clone(), &secret);
            anyhow::Ok((read_only(&state), pass(&state, id, name), applied.filter(|_| !ended)))
        };
        match read.await {
            Ok((router, pass, stopped_at)) => Ok(Reading { router, pass, stopped_at, db }),
            Err(e) => {
                db.close().await;
                Err(e)
            }
        }
    }

    pub async fn close(self) {
        self.db.close().await;
    }
}

fn read_only(state: &AppState) -> Router {
    guest::routes(AppState { hub: hub::Hub::new(state.store.clone()), guest: Some(Guest::team()), ..state.clone() })
}

async fn create_team(store: &Store) -> Result<(), StoreError> {
    crate::embedded::create_team(store, TEAM).await
}

/// The account of a PC, created or renamed as needed, in the team. A name known from another PC
/// is the same driver, who changed PC.
async fn enroll(store: &Store, pc: &PcInfo, role: TeamRole) -> Result<(), StoreError> {
    let w = store.lock().await;
    let known: Option<String> = sqlx::query_scalar("SELECT m.role FROM users u JOIN team_members m ON m.user_id = u.id AND m.team_id = $3 WHERE u.pc = $1 AND u.username = $2")
        .bind(&pc.pc)
        .bind(&pc.name)
        .bind(TEAM)
        .fetch_optional(store.db())
        .await?;
    // Someone who was the leader stays so.
    if known.is_some_and(|r| r == role_str(role) || role == TeamRole::Member) {
        return Ok(());
    }
    let other: Option<i64> = sqlx::query_scalar("SELECT id FROM users WHERE lower(username) = lower($1) AND pc IS NOT $2").bind(&pc.name).bind(&pc.pc).fetch_optional(store.db()).await?;
    let mut batch = Vec::new();
    if let Some(other) = other {
        batch.push(Stmt::new("UPDATE users SET pc = NULL WHERE pc = $1").bind(&pc.pc));
        batch.push(Stmt::new("UPDATE users SET pc = $1 WHERE id = $2").bind(&pc.pc).bind(other));
    }
    batch.push(Stmt::new("INSERT INTO users (username, password_hash, pc, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (pc) DO UPDATE SET username = excluded.username").bind(&pc.name).bind(crate::embedded::NO_PASSWORD).bind(&pc.pc).bind(now_ms()));
    batch.push(Stmt::new("INSERT INTO team_members (team_id, user_id, role) SELECT $1, id, $3 FROM users WHERE pc = $2 ON CONFLICT (team_id, user_id) DO UPDATE SET role = excluded.role").bind(TEAM).bind(&pc.pc).bind(role_str(role)));
    w.write(batch).await.map(drop)
}

/// What the copy in a folder holds, without taking part in its race.
pub struct Peek {
    pub history: History,
    /// It holds sessions: worth keeping.
    pub used: bool,
}

pub async fn peek(dir: &Path) -> anyhow::Result<Peek> {
    if !dir.join(DB).exists() {
        return Ok(Peek { history: Vec::new(), used: false });
    }
    let db = crate::db::connect(&dir.join(DB)).await?;
    let read = async {
        let used = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM sessions)").fetch_one(&db).await?;
        anyhow::Ok(Peek { history: replica::history(&db).await?, used })
    };
    let read = read.await;
    db.close().await;
    read
}

/// Puts the file `new` in place of a folder's copy, whose seat is closed. `keep` puts the old one
/// in the folder `copies`.
pub async fn replace(dir: &Path, new: &Path, keep: bool) -> anyhow::Result<()> {
    let old = dir.join(DB);
    let side = |end: &str| dir.join(format!("{DB}{end}"));
    if old.exists() {
        // What is still in the side file goes in the database itself.
        let db = crate::db::open(&old).await?;
        let date = settle(&db).await;
        db.close().await;
        let date = date?;
        if keep {
            let copies = dir.join("copies");
            std::fs::create_dir_all(&copies)?;
            let free = (1..).map(|n| copies.join(if n == 1 { format!("{date}.db") } else { format!("{date} ({n}).db") })).find(|p| !p.exists());
            std::fs::rename(&old, free.context("no free name")?)?;
        }
    }
    replica::remove_journal(&dir.join(JOURNAL))?;
    for end in ["-wal", "-shm"] {
        // Left there, it would be applied to the new file.
        if side(end).exists() {
            std::fs::remove_file(side(end))?;
        }
    }
    std::fs::rename(new, &old)?;
    Ok(())
}

async fn settle(db: &SqlitePool) -> sqlx::Result<String> {
    sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)").execute(db).await?;
    sqlx::query_scalar("SELECT strftime('%Y-%m-%d %Hh%M', 'now', 'localtime')").fetch_one(db).await
}
