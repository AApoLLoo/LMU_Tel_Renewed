//! One task per team: owns its [`RaceState`], its connections, strategy and chat; persists
//! sessions, laps, strategy and chat before broadcasting them.

use super::field_history::{FieldEvent, FieldTracker};
use super::state::{Change, RaceState};
use crate::http::training::load_runs;
use crate::session_id::{kind_str, parse_kind};
use protocol::*;
use crate::store::{Stmt, Store, StoreError, now_ms as now};
use sqlx::{Row, SqlitePool};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot, watch};

pub type ConnId = u64;

pub const STRATEGY_MAX_BYTES: usize = 256 * 1024;
pub const CHAT_MAX_CHARS: usize = 1000;
const CHAT_HISTORY: usize = 100;
/// What each message takes of a person's turn…
const CHAT_INTERVAL: Duration = Duration::from_secs(1);
/// …and how far ahead of it they may be: ten messages at once.
const CHAT_AHEAD: Duration = Duration::from_secs(9);
pub const SITE_EVENTS_CAPACITY: usize = 256;
/// LMU's phase once the session is over.
const SESSION_OVER: u8 = 8;
const FULL_COURSE_YELLOW: u8 = 6;

#[derive(Debug, Clone, Copy)]
pub struct Timings {
    pub presence_ttl: Duration,
    pub tick: Duration,
    pub idle_stop: Duration,
}

impl Default for Timings {
    fn default() -> Self {
        Self { presence_ttl: Duration::from_secs(15), tick: Duration::from_secs(5), idle_stop: Duration::from_secs(600) }
    }
}

/// Where the team task delivers to one site screen. Live car/field: latest wins.
/// A full `events` channel drops the screen (its channels close).
#[derive(Clone)]
pub struct SiteOut {
    pub events: mpsc::Sender<SiteEvent>,
    pub car: watch::Sender<Option<Car>>,
    pub field: watch::Sender<Option<Field>>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum EditError {
    /// `base_version` is stale: the current document.
    Conflict(StrategyDoc),
    TooLarge,
}

enum TeamCmd {
    BridgeJoin { user: String, out: mpsc::Sender<ServerMessage>, reply: oneshot::Sender<(ConnId, Option<String>)> },
    BridgeMessage { conn: ConnId, msg: BridgeMessage },
    BridgeLeave { conn: ConnId },
    SiteJoin { user: String, out: SiteOut, reply: oneshot::Sender<(ConnId, Snapshot)> },
    SiteLeave { conn: ConnId },
    StrategyEdit { user: String, base_version: i64, plan: serde_json::Value, reply: oneshot::Sender<Result<StrategyDoc, EditError>> },
    Chat { user: String, text: String, reply: oneshot::Sender<Result<(), String>> },
    Live { reply: oneshot::Sender<Option<GarageLive>> },
    Kick { user: String },
    Stop,
}

struct Inner {
    store: Store,
    timings: Timings,
    teams: Mutex<HashMap<String, mpsc::Sender<TeamCmd>>>,
}

/// Registry of running team tasks; starts them on demand.
#[derive(Clone)]
pub struct Hub {
    inner: Arc<Inner>,
}

impl Hub {
    pub fn new(store: Store) -> Self {
        Self::with_timings(store, Timings::default())
    }

    pub fn with_timings(store: Store, timings: Timings) -> Self {
        Self { inner: Arc::new(Inner { store, timings, teams: Mutex::default() }) }
    }

    pub fn team(&self, team_id: &str) -> TeamHandle {
        let mut teams = self.inner.teams.lock().unwrap();
        let tx = match teams.get(team_id) {
            Some(tx) if !tx.is_closed() => tx.clone(),
            _ => {
                let (tx, rx) = mpsc::channel(256);
                teams.insert(team_id.to_owned(), tx.clone());
                let task = TeamTask::new(team_id, self.inner.store.clone(), self.inner.timings, Arc::downgrade(&self.inner));
                tokio::spawn(task.run(rx, tx.downgrade()));
                tx
            }
        };
        TeamHandle { tx }
    }

    pub fn is_running(&self, team_id: &str) -> bool {
        self.inner.teams.lock().unwrap().get(team_id).is_some_and(|tx| !tx.is_closed())
    }

    /// For a deleted team: stops its task, which closes every client channel.
    pub async fn stop_team(&self, team_id: &str) {
        let tx = self.inner.teams.lock().unwrap().remove(team_id);
        if let Some(tx) = tx {
            let _ = tx.send(TeamCmd::Stop).await;
        }
    }

    /// This PC no longer hosts the race, or has just begun to: every client reconnects.
    pub async fn stop_all(&self) {
        let teams = std::mem::take(&mut *self.inner.teams.lock().unwrap());
        for tx in teams.into_values() {
            let _ = tx.send(TeamCmd::Stop).await;
        }
    }

    /// For a member removed from the team: closes their bridges and screens (no task started).
    pub async fn kick(&self, team_id: &str, user: &str) {
        let tx = self.inner.teams.lock().unwrap().get(team_id).cloned();
        if let Some(tx) = tx {
            let _ = tx.send(TeamCmd::Kick { user: user.to_owned() }).await;
        }
    }
}

/// A way to talk to one team task. Holding it keeps the task from stopping when idle.
#[derive(Clone)]
pub struct TeamHandle {
    tx: mpsc::Sender<TeamCmd>,
}

impl TeamHandle {
    async fn request<R>(&self, make: impl FnOnce(oneshot::Sender<R>) -> TeamCmd) -> Option<R> {
        let (reply, rx) = oneshot::channel();
        self.tx.send(make(reply)).await.ok()?;
        rx.await.ok()
    }

    /// If the team was stopped (deleted) meanwhile, `out` is dropped: the caller sees its channel close.
    pub async fn bridge_join(&self, user: String, out: mpsc::Sender<ServerMessage>) -> (ConnId, Option<String>) {
        self.request(|reply| TeamCmd::BridgeJoin { user, out, reply }).await.unwrap_or((0, None))
    }

    pub async fn bridge_message(&self, conn: ConnId, msg: BridgeMessage) {
        let _ = self.tx.send(TeamCmd::BridgeMessage { conn, msg }).await;
    }

    pub async fn bridge_leave(&self, conn: ConnId) {
        let _ = self.tx.send(TeamCmd::BridgeLeave { conn }).await;
    }

    /// If the team was stopped (deleted) meanwhile, `out` is dropped: the caller sees its channels close.
    pub async fn site_join(&self, user: String, out: SiteOut) -> (ConnId, Snapshot) {
        self.request(|reply| TeamCmd::SiteJoin { user, out, reply }).await.unwrap_or_else(|| (0, empty_snapshot()))
    }

    pub async fn site_leave(&self, conn: ConnId) {
        let _ = self.tx.send(TeamCmd::SiteLeave { conn }).await;
    }

    pub async fn strategy_edit(&self, user: String, base_version: i64, plan: serde_json::Value) -> Result<StrategyDoc, EditError> {
        self.request(|reply| TeamCmd::StrategyEdit { user, base_version, plan, reply })
            .await
            .unwrap_or_else(|| Err(EditError::Conflict(StrategyDoc::default())))
    }

    pub async fn chat(&self, user: String, text: String) -> Result<(), String> {
        self.request(|reply| TeamCmd::Chat { user, text, reply }).await.unwrap_or_else(|| Err("Équipe indisponible".into()))
    }

    /// The race under way, if someone drives.
    pub async fn live(&self) -> Option<GarageLive> {
        self.request(|reply| TeamCmd::Live { reply }).await.flatten()
    }
}

fn empty_snapshot() -> Snapshot {
    Snapshot {
        session: None,
        laps: Vec::new(),
        stints: Vec::new(),
        averages: Averages::default(),
        presence: Vec::new(),
        active_driver: None,
        strategy: StrategyDoc::default(),
        chat: Vec::new(),
        car: None,
        field: None,
        env: None,
        field_history: Default::default(),
        cautions: Vec::new(),
    }
}

fn now_ms() -> u64 {
    now() as u64
}

struct BridgeConn {
    user: String,
    out: mpsc::Sender<ServerMessage>,
    told_not_active: bool,
}

struct SiteConn {
    user: String,
    out: SiteOut,
}

struct TeamTask {
    team_id: String,
    store: Store,
    /// This PC no longer hosts the race: what it holds in memory may be ahead of what is kept.
    out_of_race: bool,
    timings: Timings,
    hub: Weak<Inner>,
    state: RaceState,
    next_conn: ConnId,
    bridges: HashMap<ConnId, BridgeConn>,
    /// Open bridge connections per account: presence goes when the last one closes.
    accounts: HashMap<String, usize>,
    sites: HashMap<ConnId, SiteConn>,
    strategy: StrategyDoc,
    chat: VecDeque<ChatLine>,
    /// Until when each person has taken their turn.
    chat_until: HashMap<String, Instant>,
    car: Option<Car>,
    field: Option<Field>,
    env: Option<Env>,
    tracker: FieldTracker,
    field_history: FieldHistory,
    /// The team's car has finished its race, retired or been disqualified.
    finished: bool,
    /// What was kept of its result: written again when it changes.
    result: Option<(i8, Option<u32>, Option<u32>)>,
    /// The yellows of the session: the one that is out has no end.
    cautions: Vec<Caution>,
    /// The team's car is out of the pits; unknown until it is seen.
    out: Option<bool>,
}

impl TeamTask {
    fn new(team_id: &str, store: Store, timings: Timings, hub: Weak<Inner>) -> Self {
        Self {
            team_id: team_id.into(),
            store,
            out_of_race: false,
            timings,
            hub,
            state: RaceState::new(team_id),
            next_conn: 0,
            bridges: HashMap::new(),
            accounts: HashMap::new(),
            sites: HashMap::new(),
            strategy: StrategyDoc::default(),
            chat: VecDeque::new(),
            chat_until: HashMap::new(),
            car: None,
            field: None,
            env: None,
            tracker: FieldTracker::default(),
            field_history: FieldHistory::default(),
            finished: false,
            result: None,
            cautions: Vec::new(),
            out: None,
        }
    }

    async fn run(mut self, mut rx: mpsc::Receiver<TeamCmd>, me: mpsc::WeakSender<TeamCmd>) {
        // Serving an empty state would let an edit overwrite the stored strategy: refuse clients
        // instead (their channels close, they reconnect and a fresh task tries again).
        if let Err(e) = self.load().await {
            tracing::error!(team = %self.team_id, "loading team state failed: {e}");
            return;
        }
        let mut tick = tokio::time::interval(self.timings.tick);
        let mut idle_since: Option<Instant> = None;
        loop {
            tokio::select! {
                cmd = rx.recv() => match cmd {
                    Some(TeamCmd::Stop) | None => return,
                    Some(cmd) => {
                        self.handle(cmd).await;
                        // Everyone reconnects, and sends again what was not kept.
                        if self.out_of_race {
                            return;
                        }
                    }
                },
                _ = tick.tick() => {
                    let changes = self.state.expire(now_ms());
                    self.apply(changes).await;
                    if self.out_of_race {
                        return;
                    }
                    if !self.bridges.is_empty() || !self.sites.is_empty() {
                        idle_since = None;
                    } else if idle_since.get_or_insert_with(Instant::now).elapsed() >= self.timings.idle_stop && self.unregister_if_unused(&rx, &me) {
                        tracing::debug!(team = %self.team_id, "idle team task stopped");
                        return;
                    }
                }
            }
        }
    }

    /// Handles are only made under the registry lock, so when the registry's sender is the
    /// only one left and nothing is queued, nobody can reach this task any more.
    fn unregister_if_unused(&self, rx: &mpsc::Receiver<TeamCmd>, me: &mpsc::WeakSender<TeamCmd>) -> bool {
        let Some(hub) = self.hub.upgrade() else { return true };
        let mut teams = hub.teams.lock().unwrap();
        let ours = |tx: &mpsc::Sender<TeamCmd>| me.upgrade().is_some_and(|m| m.same_channel(tx));
        match teams.get(&self.team_id) {
            Some(tx) if ours(tx) => {
                if tx.strong_count() > 1 || !rx.is_empty() {
                    return false;
                }
                teams.remove(&self.team_id);
                true
            }
            _ => true,
        }
    }

    /// The last live session: a row without a track was made by a trace upload under another
    /// bridge's own id, never announced as the team's session.
    async fn load(&mut self) -> sqlx::Result<()> {
        let db = self.store.db().clone();
        let session = sqlx::query(
            "SELECT id, kind, track, started_at AS ms FROM sessions WHERE team_id = $1 AND track <> '' ORDER BY started_at DESC LIMIT 1",
        )
        .bind(&self.team_id)
        .fetch_optional(&db)
        .await?
        .map(|r| SessionSummary {
            session_id: r.get("id"),
            kind: parse_kind(r.get("kind")),
            track: r.get("track"),
            started_at_ms: r.get::<i64, _>("ms") as u64,
        });
        let mut laps = Vec::new();
        if let Some(s) = &session {
            laps = load_laps(&db, &s.session_id).await?;
        }
        if let Some(s) = &session {
            self.field_history = load_field_history(&db, &s.session_id).await?;
            self.cautions = load_cautions(&db, &s.session_id).await?;
        }
        let ttl = self.timings.presence_ttl.as_millis() as u64;
        self.state = RaceState::restore(&self.team_id, session, laps).with_ttl(ttl);
        if let Some(r) = sqlx::query("SELECT version, plan, edited_by FROM strategies WHERE team_id = $1").bind(&self.team_id).fetch_optional(&db).await? {
            self.strategy = StrategyDoc { version: r.get("version"), plan: r.get("plan"), edited_by: r.get("edited_by") };
        }
        let rows = sqlx::query(
            "SELECT author, text, at AS ms FROM chat_messages WHERE team_id = $1 ORDER BY id DESC LIMIT $2",
        )
        .bind(&self.team_id)
        .bind(CHAT_HISTORY as i64)
        .fetch_all(&db)
        .await?;
        self.chat = rows.into_iter().rev().map(|r| ChatLine { from: r.get("author"), text: r.get("text"), at_ms: r.get::<i64, _>("ms") as u64 }).collect();
        Ok(())
    }

    async fn handle(&mut self, cmd: TeamCmd) {
        match cmd {
            TeamCmd::BridgeJoin { user, out, reply } => {
                let conn = self.conn_id();
                *self.accounts.entry(user.clone()).or_default() += 1;
                self.bridges.insert(conn, BridgeConn { user, out, told_not_active: false });
                let _ = reply.send((conn, self.state.active_driver().map(str::to_owned)));
            }
            TeamCmd::BridgeMessage { conn, msg } => self.bridge_message(conn, msg).await,
            TeamCmd::BridgeLeave { conn } => {
                let Some(b) = self.bridges.remove(&conn) else { return };
                let n = self.accounts.entry(b.user.clone()).or_default();
                *n = n.saturating_sub(1);
                if *n == 0 {
                    self.accounts.remove(&b.user);
                    let changes = self.state.remove_user(&b.user);
                    self.apply(changes).await;
                }
            }
            TeamCmd::SiteJoin { user, out, reply } => {
                tracing::debug!(team = %self.team_id, %user, "site joined");
                let conn = self.conn_id();
                let _ = out.car.send_replace(self.car.clone());
                let _ = out.field.send_replace(self.field.clone());
                self.sites.insert(conn, SiteConn { user, out });
                let _ = reply.send((conn, self.snapshot()));
            }
            TeamCmd::SiteLeave { conn } => {
                self.sites.remove(&conn);
            }
            TeamCmd::StrategyEdit { user, base_version, plan, reply } => {
                let _ = reply.send(self.strategy_edit(user, base_version, plan).await);
            }
            TeamCmd::Chat { user, text, reply } => {
                let _ = reply.send(self.chat(user, text).await);
            }
            TeamCmd::Live { reply } => {
                let _ = reply.send(crate::garage::live(self.field.as_ref(), self.state.active_driver().is_some()));
            }
            TeamCmd::Kick { user } => self.kick(&user).await,
            TeamCmd::Stop => {}
        }
    }

    /// Drops every connection of `user` (account names are unique case-insensitively).
    async fn kick(&mut self, user: &str) {
        let user = user.to_lowercase();
        let Some(name) = self.accounts.keys().chain(self.sites.values().map(|s| &s.user)).find(|n| n.to_lowercase() == user).cloned() else {
            return;
        };
        self.bridges.retain(|_, b| b.user != name);
        self.sites.retain(|_, s| s.user != name);
        if self.accounts.remove(&name).is_some() {
            let changes = self.state.remove_user(&name);
            self.apply(changes).await;
        }
    }

    fn conn_id(&mut self) -> ConnId {
        self.next_conn += 1;
        self.next_conn
    }

    fn snapshot(&self) -> Snapshot {
        Snapshot {
            session: self.state.session().cloned(),
            laps: self.state.laps().to_vec(),
            stints: self.state.stints(),
            averages: self.state.averages(),
            presence: self.state.presence_entries(),
            active_driver: self.state.active_driver().map(str::to_owned),
            strategy: self.strategy.clone(),
            chat: self.chat.iter().cloned().collect(),
            car: self.car.clone(),
            field: self.field.clone(),
            env: self.env.clone(),
            field_history: self.field_history.clone(),
            cautions: self.cautions.clone(),
        }
    }

    async fn bridge_message(&mut self, conn: ConnId, msg: BridgeMessage) {
        let Some(user) = self.bridges.get(&conn).map(|b| b.user.clone()) else { return };
        let changes = match msg {
            BridgeMessage::Hello(_) => return,
            BridgeMessage::RunStarted(r) => {
                if self.state.active_driver() == Some(user.as_str()) {
                    self.run_started(r).await;
                }
                return;
            }
            BridgeMessage::Presence(p) => self.state.presence(&user, &p, now_ms()),
            BridgeMessage::SessionStarted(s) => self.state.session_started(&user, &s, now_ms()),
            BridgeMessage::LapCompleted(l) => self.state.lap_completed(&user, &l),
            BridgeMessage::LapHistory(h) => {
                if self.state.active_driver() == Some(user.as_str()) {
                    self.add_history(h).await;
                }
                return;
            }
            // From the garage too, as long as nobody drives.
            BridgeMessage::Env(e) if self.state.active_driver().is_none() => {
                self.env = Some(e.clone());
                self.broadcast(&[SiteEvent::Env(e)]);
                return;
            }
            live @ (BridgeMessage::Car(_) | BridgeMessage::Field(_) | BridgeMessage::Env(_)) => {
                if self.state.active_driver() != Some(user.as_str()) {
                    self.tell_not_active(conn);
                    return;
                }
                match live {
                    BridgeMessage::Car(c) => {
                        self.sites.values().for_each(|s| {
                            s.out.car.send_replace(Some(c.clone()));
                        });
                        self.car = Some(c);
                    }
                    BridgeMessage::Field(f) => {
                        self.record_field(&f).await;
                        self.record_yellow(&f).await;
                        self.watch(&f).await;
                        self.sites.values().for_each(|s| {
                            s.out.field.send_replace(Some(f.clone()));
                        });
                        self.field = Some(f);
                    }
                    BridgeMessage::Env(e) => {
                        self.env = Some(e.clone());
                        self.broadcast(&[SiteEvent::Env(e)]);
                    }
                    _ => unreachable!(),
                }
                return;
            }
        };
        self.apply(changes).await;
    }

    fn tell_not_active(&mut self, conn: ConnId) {
        let Some(b) = self.bridges.get_mut(&conn) else { return };
        if !b.told_not_active {
            b.told_not_active = true;
            let _ = b.out.try_send(ServerMessage::Rejected {
                reason: RejectReason::NotActiveDriver,
                message: "Seul le pilote actif envoie la télémétrie".into(),
            });
        }
    }

    async fn apply(&mut self, changes: Vec<Change>) {
        for change in changes {
            match change {
                Change::ActiveDriver(active) => {
                    for b in self.bridges.values_mut() {
                        // In the car again, it sends everything again: to be told at its next change.
                        b.told_not_active &= active.as_ref() != Some(&b.user);
                        let _ = b.out.try_send(ServerMessage::ActiveDriverChanged { active_driver: active.clone() });
                    }
                    self.broadcast(&[SiteEvent::ActiveDriver { name: active }, SiteEvent::Stints { stints: self.state.stints() }]);
                }
                Change::Presence => self.broadcast(&[SiteEvent::Presence { drivers: self.state.presence_entries() }]),
                Change::Session(s) => {
                    if let Err(e) = self.save_session(&s).await {
                        tracing::error!(team = %self.team_id, session = %s.session_id, "saving session failed: {e}");
                        continue;
                    }
                    self.tracker = FieldTracker::default();
                    self.field_history = FieldHistory::default();
                    self.result = None;
                    self.cautions.clear();
                    self.broadcast(&[SiteEvent::Session(s), SiteEvent::Stints { stints: Vec::new() }, SiteEvent::Averages(self.state.averages())]);
                }
                Change::Lap(l) => {
                    if let Err(e) = self.save_lap(&l).await {
                        tracing::error!(team = %self.team_id, session = %l.session_id, lap = l.lap, "saving lap failed: {e}");
                        continue;
                    }
                    self.broadcast(&[SiteEvent::Lap(l), SiteEvent::Stints { stints: self.state.stints() }, SiteEvent::Averages(self.state.averages())]);
                }
            }
        }
    }

    async fn save(&mut self, batch: Vec<Stmt>) -> Result<(), StoreError> {
        let saved = self.store.write(batch).await.map(drop);
        self.out_of_race |= matches!(saved, Err(StoreError::Unavailable));
        saved
    }

    async fn save_session(&mut self, s: &SessionSummary) -> Result<(), StoreError> {
        // A row made by an analysis lap upload (Task 9) has no track yet: complete it.
        let row = Stmt::new(
            "INSERT INTO sessions (id, team_id, kind, track, started_at) VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (id) DO UPDATE SET track = EXCLUDED.track, kind = EXCLUDED.kind WHERE sessions.track = ''",
        )
        .bind(&s.session_id)
        .bind(&self.team_id)
        .bind(kind_str(s.kind))
        .bind(&s.track)
        .bind(s.started_at_ms as i64);
        // The race before it is over, even left before its end.
        let seals = Stmt::new(
            "UPDATE seals SET opened_at = COALESCE(opened_at, $3), over = 1 WHERE over = 0 AND session_id IN (SELECT id FROM sessions WHERE team_id = $1 AND id <> $2)",
        );
        // Their stint was in the session before.
        let engineer = Stmt::new("DELETE FROM engineers WHERE team_id = $1 AND on_track <> 0").bind(&self.team_id);
        self.save(vec![row, seals.bind(&self.team_id).bind(&s.session_id).bind(now()), engineer]).await
    }

    /// The flag opens the sealed plan, once. Leaving the pits begins a stint, and ends the one before.
    async fn watch(&mut self, f: &Field) {
        let Some(me) = f.vehicles.iter().find(|v| v.is_player) else { return };
        let out = !me.in_pits && !me.in_garage;
        if self.out != Some(out) && let Err(e) = self.follow_stint(out).await {
            tracing::error!(team = %self.team_id, "following the engineer's stint failed: {e}");
            return;
        }
        self.out = Some(out);
        let finished = me.finish_status > 0 || f.session.game_phase == SESSION_OVER;
        if finished && !self.finished && let Err(e) = self.open_seal(me.class_position).await {
            tracing::error!(team = %self.team_id, "opening the sealed plan failed: {e}");
            return;
        }
        self.finished = finished;
        if finished && let Err(e) = self.keep_result(f, me).await {
            tracing::error!(team = %self.team_id, "saving the result failed: {e}");
        }
    }

    /// At the flag, then each time the standings change after it.
    async fn keep_result(&mut self, f: &Field, me: &FieldVehicle) -> Result<(), StoreError> {
        let Some(session) = self.state.session().filter(|s| s.kind == SessionKind::Race).map(|s| s.session_id.clone()) else { return Ok(()) };
        let result = Some((me.finish_status, me.position, me.class_position));
        if self.result == result {
            return Ok(());
        }
        let row = Stmt::new(
            "INSERT INTO results (session_id, ended_at, finish_status, position, class_position, cars, class_cars, laps, vehicle_id, vehicle, class, plan) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             ON CONFLICT (session_id) DO UPDATE SET
                 -- The session may end while the car is on its last lap; the one back to the pits does not count.
                 laps = CASE WHEN results.finish_status = EXCLUDED.finish_status THEN results.laps ELSE EXCLUDED.laps END,
                 finish_status = EXCLUDED.finish_status,
                 position = COALESCE(EXCLUDED.position, results.position),
                 class_position = COALESCE(EXCLUDED.class_position, results.class_position)",
        )
        .bind(&session)
        .bind(now())
        .bind(i32::from(me.finish_status))
        .bind(me.position)
        .bind(me.class_position)
        .bind(f.vehicles.len() as u32)
        .bind(f.vehicles.iter().filter(|v| v.class == me.class).count() as u32)
        .bind(me.laps)
        .bind(me.id)
        .bind(&me.vehicle)
        .bind(&me.class)
        .bind(&self.strategy.plan);
        self.save(vec![row]).await?;
        self.result = result;
        Ok(())
    }

    async fn record_yellow(&mut self, f: &Field) {
        let (Some(session), Some(at)) = (self.state.session().map(|s| s.session_id.clone()), f.session.elapsed_s) else { return };
        let running = self.cautions.iter().position(|c| c.to_s.is_none());
        let row = match (running, f.session.game_phase == FULL_COURSE_YELLOW) {
            (None, true) => Stmt::new("INSERT INTO cautions (session_id, from_s) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(&session).bind(at),
            (Some(i), false) => Stmt::new("UPDATE cautions SET to_s = $3 WHERE session_id = $1 AND from_s = $2").bind(&session).bind(self.cautions[i].from_s).bind(at),
            _ => return,
        };
        match (self.save(vec![row]).await, running) {
            (Ok(()), Some(i)) => self.cautions[i].to_s = Some(at),
            (Ok(()), None) => self.cautions.push(Caution { from_s: at, to_s: None }),
            (Err(e), _) => tracing::error!(team = %self.team_id, "saving a yellow failed: {e}"),
        }
    }

    /// Kept with the race, for a host that takes over in the middle of the stint. `on_track` is 0 before
    /// it, 1 during it, and 2 once the car is back in the pits: the next exit is the end.
    async fn follow_stint(&mut self, out: bool) -> Result<(), StoreError> {
        let on_track: Option<i64> = sqlx::query_scalar("SELECT on_track FROM engineers WHERE team_id = $1").bind(&self.team_id).fetch_optional(self.store.db()).await?;
        let change = match (on_track, out) {
            (Some(0), true) => "UPDATE engineers SET on_track = 1 WHERE team_id = $1",
            (Some(1), false) => "UPDATE engineers SET on_track = 2 WHERE team_id = $1",
            (Some(2), true) => "DELETE FROM engineers WHERE team_id = $1",
            _ => return Ok(()),
        };
        self.save(vec![Stmt::new(change).bind(&self.team_id)]).await
    }

    async fn open_seal(&mut self, class_position: Option<u32>) -> Result<(), StoreError> {
        let Some(session) = self.state.session().map(|s| s.session_id.clone()) else { return Ok(()) };
        if sqlx::query("SELECT 1 FROM seals WHERE session_id = $1 AND over = 0").bind(&session).fetch_optional(self.store.db()).await?.is_none() {
            return Ok(());
        }
        let open = Stmt::new("UPDATE seals SET opened_at = COALESCE(opened_at, $2), over = 1, class_position = $3 WHERE session_id = $1 AND over = 0");
        self.save(vec![open.bind(&session).bind(now()).bind(class_position)]).await
    }

    /// Every car's new laps and stops in this field: kept, stored, sent to the sites.
    async fn record_field(&mut self, f: &Field) {
        let Some(session) = self.state.session().map(|s| s.session_id.clone()) else { return };
        let mut events = self.tracker.observe(f);
        // The game's own history may have been faster.
        events.retain(|e| !matches!(e, FieldEvent::Lap(l) if self.field_history.laps.iter().any(|k| (k.vehicle_id, k.lap, &k.vehicle) == (l.vehicle_id, l.lap, &l.vehicle))));
        if events.is_empty() {
            return;
        }
        if let Err(err) = self.save_field(&session, &events).await {
            tracing::error!(team = %self.team_id, %session, "saving field history failed: {err}");
        }
        for e in events {
            let event = match e {
                FieldEvent::Lap(l) => {
                    self.field_history.laps.push(l.clone());
                    SiteEvent::FieldLap(l)
                }
                FieldEvent::Stop(st) => {
                    self.field_history.stops.push(st.clone());
                    SiteEvent::FieldStop(st)
                }
            };
            self.broadcast(&[event]);
        }
    }

    /// Laps the game remembers from before the bridge was there: the unknown ones are added.
    async fn add_history(&mut self, h: LapHistory) {
        let Some(session) = self.state.current_session(&h.session_id).map(str::to_owned) else { return };
        let mut known: HashSet<_> = self.field_history.laps.iter().map(|l| (l.vehicle_id, l.vehicle.clone(), l.lap)).collect();
        let added: Vec<FieldLap> = h.laps.into_iter().filter(|l| known.insert((l.vehicle_id, l.vehicle.clone(), l.lap))).collect();
        if added.is_empty() {
            return;
        }
        let events: Vec<FieldEvent> = added.iter().cloned().map(FieldEvent::Lap).collect();
        if let Err(err) = self.save_field(&session, &events).await {
            tracing::error!(team = %self.team_id, %session, "saving past laps failed: {err}");
        }
        self.field_history.laps.extend(added.iter().cloned());
        self.field_history.laps.sort_by_key(|l| (l.lap, l.vehicle_id));
        self.broadcast(&[SiteEvent::FieldHistory(FieldHistory { laps: added, stops: Vec::new() })]);
    }

    /// In one transaction: a full grid crossing the line costs one disk write, not sixty.
    async fn save_field(&mut self, session: &str, events: &[FieldEvent]) -> Result<(), StoreError> {
        let rows = events
            .iter()
            .map(|e| match e {
                FieldEvent::Lap(l) => Stmt::new(
                    "INSERT INTO field_laps (session_id, vehicle_id, vehicle, lap, driver, class, lap_time, pit, sector1, sector2, sector3, end_s) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT DO NOTHING",
                )
                .bind(session)
                .bind(l.vehicle_id)
                .bind(&l.vehicle)
                .bind(l.lap as i32)
                .bind(&l.driver)
                .bind(&l.class)
                .bind(l.lap_time)
                .bind(l.pit)
                .bind(l.sectors_s[0])
                .bind(l.sectors_s[1])
                .bind(l.sectors_s[2])
                .bind(l.end_s),
                FieldEvent::Stop(st) => Stmt::new("INSERT INTO field_stops (session_id, vehicle_id, vehicle, lap, pit_in_s, pit_out_s) VALUES ($1, $2, $3, $4, $5, $6)")
                    .bind(session)
                    .bind(st.vehicle_id)
                    .bind(&st.vehicle)
                    .bind(st.lap as i32)
                    .bind(st.pit_in_s)
                    .bind(st.pit_out_s),
            })
            .collect();
        self.save(rows).await
    }

    async fn save_lap(&mut self, l: &LapRecord) -> Result<(), StoreError> {
        let row = Stmt::new(
            "INSERT INTO laps (session_id, lap, driver, lap_time, fuel_used, ve_used, invalidated, pit_lap, sector1, sector2, sector3, wear_fl, wear_fr, wear_rl, wear_rr, stationary_s, recorded_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
             ON CONFLICT DO NOTHING",
        )
        .bind(&l.session_id)
        .bind(l.lap as i32)
        .bind(&l.driver)
        .bind(l.lap_time)
        .bind(l.fuel_used)
        .bind(l.ve_used)
        .bind(l.invalidated)
        .bind(l.pit_lap)
        .bind(l.sectors_s[0])
        .bind(l.sectors_s[1])
        .bind(l.sectors_s[2])
        .bind(l.tyre_wear[0])
        .bind(l.tyre_wear[1])
        .bind(l.tyre_wear[2])
        .bind(l.tyre_wear[3])
        .bind(l.stationary_s)
        .bind(now());
        self.save(vec![row]).await
    }

    /// The bridge says its runs again on every connection: one already kept changes nothing, and above all takes no test.
    async fn run_started(&mut self, r: RunStarted) {
        let Some(session) = self.state.current_session(&r.session_id).map(str::to_owned) else { return };
        let r = RunStarted { session_id: session.clone(), ..r };
        if load_runs(self.store.db(), &session).await.is_ok_and(|runs| runs.iter().any(|k| k.start == r)) {
            return;
        }
        let kept = Stmt::new(
            "INSERT INTO runs (session_id, first_lap, vehicle, class, compound, fuel_l, wetness, setup, left_s, test_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, (SELECT id FROM tests WHERE team_id = $10 AND state = 'active'))
             ON CONFLICT (session_id, first_lap) DO UPDATE SET vehicle = EXCLUDED.vehicle, class = EXCLUDED.class, compound = EXCLUDED.compound,
             fuel_l = EXCLUDED.fuel_l, wetness = EXCLUDED.wetness, setup = EXCLUDED.setup, left_s = EXCLUDED.left_s,
             test_id = COALESCE(EXCLUDED.test_id, runs.test_id)",
        )
        .bind(&session)
        .bind(r.first_lap)
        .bind(&r.vehicle)
        .bind(&r.class)
        .bind(r.compound.as_deref())
        .bind(r.fuel_l)
        .bind(r.wetness)
        .bind(&serde_json::json!(r.setup))
        .bind(r.left_s)
        .bind(&self.team_id);
        let taken = Stmt::new("UPDATE tests SET state = 'done' WHERE team_id = $1 AND state = 'active'").bind(&self.team_id);
        if let Err(e) = self.save(vec![kept, taken]).await {
            tracing::error!(team = %self.team_id, %session, lap = r.first_lap, "saving run failed: {e}");
            return;
        }
        self.broadcast(&[SiteEvent::RunStarted { session_id: session, first_lap: r.first_lap }]);
    }

    /// Sends to every site; a site whose queue is full (or closed) is dropped.
    fn broadcast(&mut self, events: &[SiteEvent]) {
        self.sites.retain(|conn, s| {
            let ok = events.iter().all(|e| s.out.events.try_send(e.clone()).is_ok());
            if !ok {
                tracing::warn!(conn, "site too slow or gone: dropped");
            }
            ok
        });
    }

    async fn strategy_edit(&mut self, user: String, base_version: i64, plan: serde_json::Value) -> Result<StrategyDoc, EditError> {
        if serde_json::to_vec(&plan).map_or(usize::MAX, |v| v.len()) > STRATEGY_MAX_BYTES {
            return Err(EditError::TooLarge);
        }
        if base_version != self.strategy.version {
            return Err(EditError::Conflict(self.strategy.clone()));
        }
        let doc = StrategyDoc { version: base_version + 1, plan, edited_by: Some(user) };
        let row = Stmt::new(
            "INSERT INTO strategies (team_id, version, plan, edited_by, updated_at) VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (team_id) DO UPDATE SET version = EXCLUDED.version, plan = EXCLUDED.plan, edited_by = EXCLUDED.edited_by, updated_at = EXCLUDED.updated_at",
        )
        .bind(&self.team_id)
        .bind(doc.version)
        .bind(&doc.plan)
        .bind(doc.edited_by.as_deref())
        .bind(now());
        if let Err(e) = self.save(vec![row]).await {
            tracing::error!(team = %self.team_id, "saving strategy failed: {e}");
            return Err(EditError::Conflict(self.strategy.clone()));
        }
        self.strategy = doc.clone();
        self.broadcast(&[SiteEvent::Strategy(doc.clone())]);
        Ok(doc)
    }

    async fn chat(&mut self, user: String, text: String) -> Result<(), String> {
        let text = text.trim().to_owned();
        if text.is_empty() {
            return Err("Message vide".into());
        }
        if text.chars().count() > CHAT_MAX_CHARS {
            return Err(format!("Message trop long ({CHAT_MAX_CHARS} caractères maximum)"));
        }
        let said = Instant::now();
        let turn = self.chat_until.get(&user).map_or(said, |t| said.max(*t));
        if turn > said + CHAT_AHEAD {
            return Err("Trop de messages à la suite : attends quelques secondes".into());
        }
        // The host before may have had a clock ahead of this one: what is said later is never dated earlier.
        let at = now().max(self.chat.back().map_or(0, |l| l.at_ms as i64 + 1));
        let row = Stmt::new("INSERT INTO chat_messages (team_id, author, text, at) VALUES ($1, $2, $3, $4)").bind(&self.team_id).bind(&user).bind(&text).bind(at);
        self.save(vec![row]).await.map_err(|e| {
            tracing::error!(team = %self.team_id, "saving chat failed: {e}");
            "Message non enregistré".to_owned()
        })?;
        self.chat_until.insert(user.clone(), turn + CHAT_INTERVAL);
        let line = ChatLine { from: user, text, at_ms: at as u64 };
        if self.chat.len() == CHAT_HISTORY {
            self.chat.pop_front();
        }
        self.chat.push_back(line.clone());
        self.broadcast(&[SiteEvent::Chat(line)]);
        Ok(())
    }
}

/// Whether the team's stored state can be read: when it cannot, its task refuses every client.
pub async fn check(db: &SqlitePool, team_id: &str) -> sqlx::Result<()> {
    TeamTask::new(team_id, Store::local(db.clone()), Timings::default(), Weak::new()).load().await
}

pub(crate) async fn load_laps(db: &SqlitePool, session: &str) -> sqlx::Result<Vec<LapRecord>> {
    let laps = sqlx::query("SELECT lap, driver, lap_time, fuel_used, ve_used, invalidated, pit_lap, sector1, sector2, sector3, wear_fl, wear_fr, wear_rl, wear_rr, stationary_s FROM laps WHERE session_id = $1 ORDER BY lap")
        .bind(session)
        .fetch_all(db)
        .await?
        .into_iter()
        .map(|r| LapRecord {
            session_id: session.into(),
            lap: r.get::<i32, _>("lap") as u32,
            driver: r.get("driver"),
            lap_time: r.get("lap_time"),
            fuel_used: r.get("fuel_used"),
            ve_used: r.get("ve_used"),
            invalidated: r.get("invalidated"),
            pit_lap: r.get("pit_lap"),
            sectors_s: [r.get("sector1"), r.get("sector2"), r.get("sector3")],
            tyre_wear: [r.get("wear_fl"), r.get("wear_fr"), r.get("wear_rl"), r.get("wear_rr")],
            stationary_s: r.get("stationary_s"),
        })
        .collect();
    Ok(laps)
}

pub(crate) async fn load_cautions(db: &SqlitePool, session: &str) -> sqlx::Result<Vec<Caution>> {
    let rows = sqlx::query("SELECT from_s, to_s FROM cautions WHERE session_id = $1 ORDER BY from_s").bind(session).fetch_all(db).await?;
    Ok(rows.iter().map(|c| Caution { from_s: c.get("from_s"), to_s: c.get("to_s") }).collect())
}

pub(crate) async fn load_field_history(db: &SqlitePool, session: &str) -> sqlx::Result<FieldHistory> {
    let laps = sqlx::query("SELECT vehicle_id, vehicle, lap, driver, class, lap_time, pit, sector1, sector2, sector3, end_s FROM field_laps WHERE session_id = $1 ORDER BY lap, vehicle_id")
        .bind(session)
        .fetch_all(db)
        .await?
        .into_iter()
        .map(|r| FieldLap {
            vehicle_id: r.get("vehicle_id"),
            vehicle: r.get("vehicle"),
            lap: r.get::<i32, _>("lap") as u32,
            driver: r.get("driver"),
            class: r.get("class"),
            lap_time: r.get("lap_time"),
            pit: r.get("pit"),
            sectors_s: [r.get("sector1"), r.get("sector2"), r.get("sector3")],
            end_s: r.get("end_s"),
        })
        .collect();
    let stops = sqlx::query("SELECT vehicle_id, vehicle, lap, pit_in_s, pit_out_s FROM field_stops WHERE session_id = $1 ORDER BY id")
        .bind(session)
        .fetch_all(db)
        .await?
        .into_iter()
        .map(|r| FieldStop {
            vehicle_id: r.get("vehicle_id"),
            vehicle: r.get("vehicle"),
            lap: r.get::<i32, _>("lap") as u32,
            pit_in_s: r.get("pit_in_s"),
            pit_out_s: r.get("pit_out_s"),
        })
        .collect();
    Ok(FieldHistory { laps, stops })
}
