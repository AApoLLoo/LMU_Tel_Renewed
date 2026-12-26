//! A team race from PC to PC. Every PC has a copy of the data and is linked to all the others; one
//! of them hosts, and another takes over when it is lost. For the rest of the app, the race is a
//! server on this PC, whoever hosts.

use crate::log::{Level, LogSink};
use crate::paddock::House;
use crate::peer::mesh::{self, Net, Refusal, Seen};
use crate::peer::proxy::{self, Way};
use crate::peer::{CONNECT_WAIT, DIRECT_WAIT, Invite, Kind, LinkState, NOT_DIRECT, RETRY, TICK, clean_name, http};
use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use nmfs_server::race::{self, Enter, Entered, Pass, Seat, SeatConfig};
use std::path::Path;
use nmfs_server::replica::{History, NodeId, PcInfo, Peers, Reply, Standing, compare};
use http_body_util::BodyExt;
use iroh::endpoint::Connection;
use iroh::{EndpointAddr, EndpointId};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::Write;
use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};
use tokio::net::TcpListener;
use tokio::sync::watch;
use tokio::task::JoinSet;
use tokio::time::{sleep, timeout};
use tower::ServiceExt;
use ts_rs::TS;

const NET: Net = Net { alpn: b"nmfs/equipe/2", state: "/race/state", label: "Équipe", away: AWAY, retry: RETRY, max: usize::MAX };
const AWAY: &str = "Ce PC ne répond pas : vérifie que la course y est ouverte";
/// Kept from one launch to the next when free: the site's settings belong to its address.
pub const PORT: u16 = 47801;
const STEP: Duration = Duration::from_millis(200);
/// Without a host for this long, the driver is offered to go on from their own copy.
const STUCK: Duration = Duration::from_secs(10);
/// An app that starts again listens for this long before it hosts: the race may have moved.
const LISTEN: Duration = Duration::from_secs(5);
/// Between two tries to enter the race of a host.
const AGAIN: Duration = Duration::from_secs(2);
const ENTER: Duration = Duration::from_secs(15);
/// A copy that stops arriving.
const STALLED: Duration = Duration::from_secs(10);
/// How the last ones are waited for before this PC leaves.
const GOODBYE: Duration = Duration::from_secs(2);
const ANSWER_LIMIT: usize = 256 * 1024;
const BODY_LIMIT: usize = 16 * 1024 * 1024;
const RAFT_LIMIT: usize = 16 * 1024 * 1024;
const NO_HOST: &str = "L'équipe n'a plus d'hôte : l'un d'eux doit d'abord repartir de sa copie";
/// Joining would put aside data that the race has not: to ask the driver first.
pub const COPY_DIFFERS: &str = "La copie de ce PC contient des données que cette course n'a pas";
const NOT_HOST: &str = "Seul l'hôte de la course peut faire cela";

#[derive(Serialize, TS, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    /// This PC answers for the whole team.
    Host,
    Member,
    /// No host for now: one is on its way.
    #[default]
    Searching,
    /// Still none: the driver may go on from their own copy.
    Stuck,
    /// The race is over: this PC's copy can be read.
    Ended,
}

/// What would happen if the host was lost now.
#[derive(Serialize, Deserialize, TS, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Takeover {
    Ready,
    /// Two PCs: nobody can tell a dead host from a cut connection.
    TooFew,
    /// A PC is still receiving its copy.
    Preparing,
    /// The other PCs reach the host but not each other.
    NotLinked,
}

#[derive(Serialize, TS, Debug, Clone, PartialEq)]
pub struct Pc {
    pub id: String,
    pub name: String,
    pub link: LinkState,
    pub rtt_ms: Option<u32>,
    pub hosting: bool,
}

/// A linked PC that went on by itself, with data that this one has not.
#[derive(Serialize, TS, Debug, Clone, PartialEq)]
pub struct Other {
    pub id: String,
    pub name: String,
}

/// The team race as this PC sees it.
#[derive(Serialize, TS, Debug, Clone, PartialEq, Default)]
pub struct TeamLink {
    pub role: Role,
    /// To send to the team. Empty until the rendezvous answers.
    pub code: String,
    /// The other PCs.
    pub pcs: Vec<Pc>,
    pub takeover: Option<Takeover>,
    pub problem: Option<String>,
    pub other: Option<Other>,
    /// Without a host: a linked PC whose copy goes further than this one.
    pub newer: Option<String>,
    /// Over: when this PC's copy stops, if it misses the end.
    #[ts(type = "number | null")]
    pub stopped_at: Option<i64>,
}

type Mesh = mesh::Mesh<Says>;

/// What a PC tells each second to those linked to it.
#[derive(Serialize, Deserialize, Clone, Default)]
struct Says {
    /// The race it is in.
    race: String,
    history: History,
    hosting: bool,
    /// The PCs of its race.
    pcs: Vec<PcInfo>,
    /// The PCs that answer it.
    links: Vec<String>,
    takeover: Option<Takeover>,
}

pub struct RaceConfig {
    /// Who this PC is.
    pub key: [u8; 32],
    /// The same for the whole team: it is in the code.
    pub secret: [u8; 16],
    pub name: String,
    /// The folder of this PC's copy.
    pub dir: PathBuf,
    pub site_dir: PathBuf,
    /// What this PC answers itself to its own page.
    pub extra: Router,
    /// Tried first; any free port if it is taken.
    pub port: u16,
    /// False in tests: addresses are given directly.
    pub rendezvous: bool,
    /// Links may go through a relay.
    pub relay: Arc<AtomicBool>,
    /// The PC whose code was given. Without it, those of this PC's copy are looked for.
    pub to: Option<EndpointAddr>,
    /// Joining may put this PC's copy aside.
    pub replace: bool,
    pub log: LogSink,
}

pub fn new_secret<const N: usize>() -> Result<[u8; N], String> {
    let mut secret = [0; N];
    getrandom::fill(&mut secret).map_err(|e| format!("Liaison impossible : {e}"))?;
    Ok(secret)
}

struct Inner {
    me: PcInfo,
    dir: PathBuf,
    mesh: Arc<Mesh>,
    /// This PC's copy, and its server. Nothing for a moment while the copy is replaced.
    seat: Mutex<Option<(Arc<Seat>, Router)>>,
    way: watch::Sender<Way>,
    state: watch::Sender<TeamLink>,
    /// Held by whoever changes the seat.
    turn: tokio::sync::Mutex<Turn>,
    to: Option<EndpointAddr>,
    log: LogSink,
}

/// What the keeper of the race remembers from one step to the next.
#[derive(Default)]
struct Turn {
    way: Option<Key>,
    /// Since when there is no host.
    alone: Option<Instant>,
    /// This PC must not host before.
    listen: Option<Instant>,
    /// The last try to enter.
    tried: Option<Instant>,
    problem: Option<String>,
}

/// Which way the pages of this PC take.
#[derive(Clone, PartialEq)]
enum Key {
    Here,
    Copy,
    There(usize),
}

pub struct Race {
    /// The address of the race on this PC.
    pub origin: String,
    inner: Arc<Inner>,
    tasks: JoinSet<()>,
}

fn data_error(e: impl std::fmt::Display) -> String {
    format!("Impossible d'ouvrir les données de l'équipe sur ce PC : {e:#}")
}

impl Race {
    /// Opens a new race, hosted by this PC, with what its copy holds.
    pub async fn open(c: RaceConfig) -> Result<Race, String> {
        Self::start(c, |me| async move {
            let seat = Seat::open(me.seat_config()).await.map_err(data_error)?;
            me.sit(seat);
            Ok(())
        })
        .await
    }

    /// Goes on with the race of this PC's copy. Does not wait for the others.
    pub async fn resume(c: RaceConfig) -> Result<Race, String> {
        Self::start(c, |me| async move {
            let seat = Seat::resume(me.seat_config()).await.map_err(data_error)?;
            me.sit(seat);
            me.turn.lock().await.listen = Some(Instant::now() + LISTEN);
            Ok(())
        })
        .await
    }

    /// Enters the race of the PC `to`, or the last one. Returns once this PC has its copy.
    pub async fn join(c: RaceConfig) -> Result<Race, String> {
        let replace = c.replace;
        Self::start(c, |me| async move {
            if me.to.as_ref().is_some_and(|a| a.id == me.mesh.id()) {
                return Err("C'est le code de ton propre PC : envoie-le à ton équipe".into());
            }
            // Perhaps a race this PC already took part in: its other PCs are known, and only the
            // latest entries are missing.
            if race::peek(&me.dir).await.is_ok_and(|p| !p.history.is_empty())
                && let Ok(seat) = Seat::resume(me.seat_config()).await
            {
                me.sit(seat);
            }
            me.find_host(replace).await?;
            let mut turn = me.turn.lock().await;
            let end = Instant::now() + LISTEN;
            while turn.way.is_none() && Instant::now() < end {
                me.step(&mut turn).await;
                sleep(STEP).await;
            }
            Ok(())
        })
        .await
    }

    async fn start<F: Future<Output = Result<(), String>>>(c: RaceConfig, take_seat: impl FnOnce(Arc<Inner>) -> F) -> Result<Race, String> {
        let name = clean_name(&c.name);
        if name.is_empty() {
            return Err("Indique ton nom de pilote".into());
        }
        let mesh = Mesh::new(NET, &c.key, c.secret, name.clone(), c.rendezvous, c.relay, c.log.clone()).await?;
        let me = PcInfo { pc: mesh.id().to_string(), name, addr: mesh.plain_addr() };
        let to = c.to.map(|a| mesh.everywhere(a));
        let inner = Arc::new(Inner { me, dir: c.dir, mesh, seat: Mutex::default(), way: watch::Sender::default(), state: watch::Sender::default(), turn: Default::default(), to, log: c.log });
        let weak = Arc::downgrade(&inner);
        inner.mesh.open(Box::new(move |from| weak.upgrade().map(|me| me.routes(from)).unwrap_or_default()), mesh::by_code());
        let mut tasks = JoinSet::new();
        tasks.spawn(inner.clone().tend());
        let started = async {
            take_seat(inner.clone()).await?;
            listen(c.port).await
        };
        let (listener, origin) = match started.await {
            Ok(l) => l,
            Err(e) => {
                tasks.shutdown().await;
                inner.close().await;
                return Err(e);
            }
        };
        let page = proxy::race(inner.way.subscribe(), &c.site_dir, &origin, c.extra);
        tasks.spawn(async move {
            let _ = axum::serve(listener, page).await;
        });
        inner.step(&mut *inner.turn.lock().await).await;
        tasks.spawn(inner.clone().keep());
        Ok(Race { origin, inner, tasks })
    }

    /// Which race this is. Another one after each opening.
    pub fn id(&self) -> Option<String> {
        Some(self.inner.seat()?.replica.race().into())
    }

    pub fn invite(&self) -> Invite {
        self.inner.mesh.invite()
    }

    pub fn state(&self) -> watch::Receiver<TeamLink> {
        self.inner.state.subscribe()
    }

    /// The account of this PC. Another one after each new race.
    pub async fn pass(&self) -> Option<Pass> {
        self.inner.seat()?.pass().await
    }

    /// What the other teams of the Paddock see. `None` once the race is over.
    pub async fn house(&self) -> Option<House> {
        let over = self.inner.state.borrow().role == Role::Ended;
        let seat = self.inner.seat().filter(|_| !over)?;
        Some(House::team(self.inner.way.subscribe(), seat.visit().await?, &seat.garage_key()))
    }

    /// When the first race of this PC's copy was opened.
    pub async fn began_at(&self) -> i64 {
        match self.inner.seat() {
            Some(s) => s.began_at().await,
            None => 0,
        }
    }

    /// Host: the race is over for the whole team.
    pub async fn end(&self) -> Result<(), String> {
        let seat = self.inner.hosting()?;
        seat.end().await.map_err(|e| e.to_string())
    }

    /// Host: the code given so far opens nothing more, and the other PCs are sent away.
    pub async fn new_code(&self, secret: [u8; 16]) -> Result<(), String> {
        let me = &self.inner;
        let _turn = me.turn.lock().await;
        let seat = me.hosting()?;
        me.mesh.new_code(secret);
        for (id, _) in seat.replica.pcs().into_iter().filter(|p| p.0 != seat.replica.id()) {
            seat.replica.dismiss(id).await;
        }
        Ok(())
    }

    /// Without a host: a new race goes on from this PC's copy.
    pub async fn restart(&self) -> Result<(), String> {
        let me = &self.inner;
        let mut turn = me.turn.lock().await;
        let seat = me.seat().ok_or(NO_HOST)?;
        if seat.hosting() || seat.replica.following().is_some() {
            return Err("La course a déjà un hôte".into());
        }
        me.stand_up().await;
        let opened = Seat::open(me.seat_config()).await;
        let result = opened.as_ref().map(drop).map_err(data_error);
        match opened {
            Ok(seat) => me.sit(seat),
            // Back to waiting for a host.
            Err(_) => me.sit(Seat::resume(me.seat_config()).await.map_err(data_error)?),
        }
        *turn = Turn::default();
        me.step(&mut turn).await;
        result
    }

    /// Leaves this PC's race for the one that the PC `id` hosts. The copy of this PC is put aside.
    pub async fn follow(&self, id: &str) -> Result<(), String> {
        let me = &self.inner;
        let mut turn = me.turn.lock().await;
        me.enter(id.parse().map_err(|_| AWAY)?, true).await?;
        *turn = Turn::default();
        me.step(&mut turn).await;
        Ok(())
    }

    /// Before this PC goes: another one takes over at once, and nobody waits for this one.
    pub async fn leave(&self) {
        let _turn = self.inner.turn.lock().await;
        if let Some(seat) = self.inner.seat() {
            self.inner.say_goodbye(&seat).await;
        }
    }

    /// Closes everything, without a word to the others.
    pub async fn stop(mut self) {
        self.tasks.shutdown().await;
        self.inner.close().await;
    }
}

/// The links hold the race, and the race its links: one of the two must let go.
impl Drop for Race {
    fn drop(&mut self) {
        self.inner.mesh.cut();
    }
}

async fn listen(port: u16) -> Result<(TcpListener, String), String> {
    let listener = match TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await {
        Ok(l) => l,
        Err(_) => TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.map_err(|e| e.to_string())?,
    };
    let origin = format!("http://{}", listener.local_addr().map_err(|e| e.to_string())?);
    Ok((listener, origin))
}

/// How the other PCs see the PC of this key.
pub fn pc_id(key: &[u8; 32]) -> String {
    iroh::SecretKey::from_bytes(key).public().to_string()
}

/// A copy of this PC, read outside of any race.
pub struct Reading {
    pub origin: String,
    copy: race::Reading,
    task: tokio::task::JoinHandle<()>,
}

impl Reading {
    pub async fn open(file: &Path, pc: &str, site_dir: &Path, extra: Router, port: u16) -> Result<Reading, String> {
        let copy = race::Reading::open(file, pc).await.map_err(data_error)?;
        let (listener, origin) = match listen(port).await {
            Ok(l) => l,
            Err(e) => {
                copy.close().await;
                return Err(e);
            }
        };
        let page = proxy::race(watch::channel(Way::Here(copy.router.clone())).1, site_dir, &origin, extra);
        let task = tokio::spawn(async move {
            let _ = axum::serve(listener, page).await;
        });
        Ok(Reading { origin, copy, task })
    }

    pub fn pass(&self) -> &Pass {
        &self.copy.pass
    }

    pub fn state(&self) -> TeamLink {
        TeamLink { role: Role::Ended, stopped_at: self.copy.stopped_at, ..TeamLink::default() }
    }

    pub async fn stop(self) {
        self.task.abort();
        self.copy.close().await;
    }
}

impl Inner {
    fn seat_config(&self) -> SeatConfig {
        SeatConfig { dir: self.dir.clone(), me: self.me.clone(), peers: Arc::new(Wires(Arc::downgrade(&self.mesh))) }
    }

    fn seat(&self) -> Option<Arc<Seat>> {
        self.seat.lock().unwrap().as_ref().map(|s| s.0.clone())
    }

    fn hosting(&self) -> Result<Arc<Seat>, String> {
        self.seat().filter(|s| s.hosting()).ok_or_else(|| NOT_HOST.into())
    }

    fn sit(&self, seat: Seat) {
        let router = seat.router();
        *self.seat.lock().unwrap() = Some((Arc::new(seat), router));
    }

    /// Frees the files of this PC's copy.
    async fn stand_up(&self) {
        self.way.send_replace(Way::Nowhere);
        let seat = self.seat.lock().unwrap().take();
        if let Some((seat, _)) = seat {
            seat.close().await;
        }
    }

    async fn close(&self) {
        self.stand_up().await;
        self.mesh.stop().await;
    }

    // ---- What the other PCs ask ----

    fn routes(self: &Arc<Self>, from: EndpointId) -> Router {
        let at = At { me: self.clone(), from };
        Router::new()
            .route("/race/raft", post(raft))
            .route("/race/enter", post(enter))
            .route("/race/leave", post(leave))
            .route("/race/state", get(state))
            .route("/race/copy", get(copy))
            .layer(DefaultBodyLimit::max(BODY_LIMIT))
            .fallback(server)
            .with_state(at)
    }

    async fn says(&self) -> Says {
        let links = self.mesh.seen().into_iter().filter(|p| p.says.is_some()).map(|p| p.id.to_string()).collect();
        let Some(seat) = self.seat() else { return Says { links, ..Says::default() } };
        let takeover = self.takeover(&seat);
        Says { race: seat.replica.race().into(), history: seat.history().await.unwrap_or_default(), hosting: seat.hosting(), pcs: seat.pcs(), links, takeover }
    }

    /// The host works it out; the others repeat what it says.
    fn takeover(&self, seat: &Seat) -> Option<Takeover> {
        let seen = self.mesh.seen();
        if !seat.hosting() {
            let host = seat.replica.following()?.pc;
            return seen.into_iter().find(|p| p.id.to_string() == host)?.says?.takeover;
        }
        let r = &seat.replica;
        let present: BTreeMap<String, Says> = seen.into_iter().filter_map(|p| Some((p.id.to_string(), p.says?))).collect();
        let (voters, pcs) = (r.voters(), r.pcs());
        if pcs.iter().filter(|p| present.contains_key(&p.1.pc)).count() < 2 {
            return Some(Takeover::TooFew);
        }
        if !r.can_be_replaced() {
            return Some(Takeover::Preparing);
        }
        let voting: Vec<&str> = pcs.iter().filter(|p| p.0 != r.id() && voters.contains(&p.0)).map(|p| p.1.pc.as_str()).collect();
        // One of them must reach enough of the others to be chosen.
        let enough = |pc: &str| present.get(pc).is_some_and(|s| 1 + voting.iter().filter(|v| s.links.iter().any(|l| l == *v)).count() > voters.len() / 2);
        Some(if voting.iter().any(|pc| enough(pc)) { Takeover::Ready } else { Takeover::NotLinked })
    }

    // ---- The way into a race ----

    /// Asks the PC `id`, that hosts, to follow its race; takes a copy when it is needed. `replace`:
    /// even if this PC's one holds something of its own.
    async fn enter(&self, id: EndpointId, replace: bool) -> Result<(), String> {
        for _ in 0..3 {
            let conn = self.mesh.conn(id).ok_or(AWAY)?;
            let seat = self.seat();
            let history = match &seat {
                Some(s) => s.history().await.map_err(data_error)?,
                None => race::peek(&self.dir).await.map(|p| p.history).unwrap_or_default(),
            };
            let ask = Enter { me: self.me.clone(), schema: race::schema(), copy: seat.map(|s| s.copy_state()), history };
            let ask = serde_json::to_vec(&ask).expect("question serializes");
            let answer = timeout(ENTER, http::post(&conn, "/race/enter", ask, ANSWER_LIMIT)).await;
            let answer = answer.ok().and_then(Result::ok).and_then(|b| serde_json::from_slice(&b).ok());
            match answer.ok_or(AWAY)? {
                Entered::Follow => return Ok(()),
                Entered::No(why) => return Err(why),
                Entered::Copy(mine) => {
                    // Without a history, it is older than the takeover: nobody can tell what is in it.
                    let keep = race::peek(&self.dir).await.map_or(true, |p| p.used && (mine != Standing::Contained || p.history.is_empty()));
                    if keep && !replace {
                        return Err(COPY_DIFFERS.into());
                    }
                    self.take_copy(&conn, keep).await?;
                }
            }
        }
        Err("La copie de la course n'a pas pu être reprise, réessaie".into())
    }

    /// Replaces this PC's copy by the host's. `keep` puts the old one aside.
    async fn take_copy(&self, conn: &Connection, keep: bool) -> Result<(), String> {
        let new = self.dir.join("nouvelle.db");
        let failed = |e: String| format!("La copie de la course n'est pas arrivée : {e}");
        std::fs::create_dir_all(&self.dir).map_err(data_error)?;
        self.log.log(Level::Info, "Équipe : ce PC reçoit la copie de la course");
        download(conn, &new).await.map_err(failed)?;
        self.stand_up().await;
        race::replace(&self.dir, &new, keep).await.map_err(data_error)?;
        if keep {
            self.log.log(Level::Info, format!("Équipe : l'ancienne copie de ce PC est gardée dans {}", self.dir.join("copies").display()));
        }
        self.sit(Seat::resume(self.seat_config()).await.map_err(data_error)?);
        Ok(())
    }

    /// Looks for the host of the race among the PC `to`, those it knows, and those of this PC's copy.
    async fn find_host(&self, replace: bool) -> Result<(), String> {
        let to = self.to.as_ref().map(|a| a.id);
        let end = Instant::now() + CONNECT_WAIT + DIRECT_WAIT;
        let mut linked = None;
        loop {
            let news = self.mesh.news.notified();
            self.mesh.tend(&self.wanted());
            let seen = self.mesh.seen();
            let race = self.seat().map(|s| s.replica.race().to_string());
            // This PC's vote may have been the one missing.
            if let Some(seat) = self.seat()
                && (seat.replica.following().is_some() || (seat.replica.serves() && seat.replica.voters().len() > 1))
            {
                return Ok(());
            }
            let hosts: Vec<&Seen<Says>> = seen.iter().filter(|p| p.says.as_ref().is_some_and(|s| s.hosting)).collect();
            if let Some(host) = hosts.iter().find(|p| Some(p.id) == to).or(hosts.first()) {
                return self.enter(host.id, replace).await;
            }
            if seen.iter().any(|p| p.says.is_some()) {
                // The others of the same race need time to choose a host.
                let same = seen.iter().any(|p| p.says.as_ref().is_some_and(|s| Some(&s.race) == race.as_ref()));
                let wait = if same { STUCK * 2 } else { STUCK };
                if linked.get_or_insert_with(Instant::now).elapsed() > wait {
                    return Err(NO_HOST.into());
                }
            } else {
                let why: Vec<_> = seen.iter().filter(|p| to.is_none_or(|to| p.id == to)).map(|p| self.mesh.refused(p.id)).collect();
                if why.is_empty() || why.iter().all(Option::is_some) {
                    return Err(self.mesh.why(why.into_iter().flatten().next().unwrap_or(Refusal::Away)));
                }
            }
            if Instant::now() > end {
                return Err(AWAY.into());
            }
            let _ = timeout(STEP, news).await;
        }
    }

    /// The PCs to be linked to: those of the race, and those that the linked ones know.
    fn wanted(&self) -> Vec<EndpointAddr> {
        let mine = self.seat().map(|s| s.pcs()).unwrap_or_default();
        let theirs = self.mesh.seen().into_iter().filter_map(|p| p.says).flat_map(|s| s.pcs);
        mine.into_iter().chain(theirs).filter_map(|pc| self.mesh.addr_of(&pc.pc, &pc.addr)).chain(self.to.clone()).collect()
    }

    // ---- The keeper ----

    async fn tend(self: Arc<Self>) {
        loop {
            self.mesh.tend(&self.wanted());
            if let Some(seat) = self.seat() {
                seat.replica.tend().await;
            }
            sleep(TICK).await;
        }
    }

    async fn keep(self: Arc<Self>) {
        loop {
            sleep(STEP).await;
            self.step(&mut *self.turn.lock().await).await;
        }
    }

    /// Looks at who hosts, and does what this PC has to do about it.
    async fn step(&self, turn: &mut Turn) {
        let Some(seat) = self.seat() else { return };
        if matches!(*self.way.borrow(), Way::Nowhere) {
            turn.way = None;
        }
        let seen = self.mesh.seen();
        let hosts = || seen.iter().filter_map(|p| Some((p, p.says.as_ref().filter(|s| s.hosting)?)));
        let ended = seat.ended().await;
        let mut other = None;
        // The race went on elsewhere while this PC was away.
        if !ended && let Some((host, theirs)) = hosts().find(|(_, s)| s.race != seat.replica.race()) {
            match compare(&seat.history().await.unwrap_or_default(), &theirs.history) {
                Standing::Contained => return self.try_to_enter(turn, host.id, false).await,
                Standing::Apart => other = Some(Other { id: host.id.to_string(), name: host.name.clone() }),
                // It comes to this one.
                Standing::Newer => {}
            }
        }

        if seat.replica.serves() && !self.must_listen(turn, &seat, &seen) {
            if !seat.hosting() && seat.host().await.is_ok() && !ended {
                self.log.log(Level::Info, "Équipe : ce PC héberge la course");
            }
        } else if seat.hosting() {
            self.log.log(Level::Warn, "Équipe : ce PC n'héberge plus la course");
            seat.unhost().await;
        }

        let host = seat.replica.following().and_then(|pc| pc.pc.parse().ok());
        let there = host.and_then(|id| self.mesh.conn(id));
        let (key, way) = match there {
            _ if ended => (Some(Key::Copy), Way::Here(seat.read_only())),
            _ if seat.hosting() => (Some(Key::Here), Way::Here(self.seat.lock().unwrap().as_ref().map(|s| s.1.clone()).unwrap_or_default())),
            Some(conn) => (Some(Key::There(conn.stable_id())), Way::There(conn)),
            None => (None, Way::Nowhere),
        };
        if key != turn.way {
            if key == Some(Key::Copy) {
                // The pages open on this PC come back to read only.
                seat.unhost().await;
            }
            if let (Some(Key::There(_)), Some(id)) = (&key, host) {
                let name = seen.iter().find(|p| p.id == id).map_or("un autre PC", |p| &p.name);
                self.log.log(Level::Info, format!("Équipe : la course est chez {name}"));
            }
            self.way.send_replace(way);
            turn.way = key;
        }
        if turn.way.is_some() {
            (turn.alone, turn.problem) = (None, None);
        } else {
            let alone = *turn.alone.get_or_insert_with(Instant::now);
            // A host that this PC no longer hears: it was away for too long, or sent away.
            if alone.elapsed() > AGAIN
                && let Some((host, _)) = hosts().find(|(_, s)| s.race == seat.replica.race())
            {
                self.try_to_enter(turn, host.id, true).await;
            }
        }
        self.publish(turn, &seat, ended, other).await;
    }

    /// Alone to decide, this PC may be behind: the others may have gone on without it.
    fn must_listen(&self, turn: &Turn, seat: &Seat, seen: &[Seen<Says>]) -> bool {
        let Some(until) = turn.listen else { return false };
        let heard = |pc: &PcInfo| pc.pc == self.me.pc || seen.iter().any(|p| p.says.is_some() && p.id.to_string() == pc.pc);
        seat.replica.voters().len() == 1 && Instant::now() < until && !seat.pcs().iter().all(heard)
    }

    async fn try_to_enter(&self, turn: &mut Turn, host: EndpointId, same_race: bool) {
        if turn.tried.is_some_and(|t| t.elapsed() < AGAIN) {
            return;
        }
        let Some(seat) = self.seat() else { return };
        // Another host may be chosen meanwhile: this one is then not waited for.
        let chosen = async {
            while !self.seat().is_some_and(|s| Arc::ptr_eq(&s, &seat)) || !(seat.replica.serves() || seat.replica.following().is_some()) {
                sleep(STEP).await;
            }
        };
        let entered = tokio::select! {
            r = self.enter(host, false) => r,
            _ = chosen, if same_race => Ok(()),
        };
        turn.tried = Some(Instant::now());
        turn.problem = entered.err();
        if let Some(why) = &turn.problem {
            self.log.log(Level::Warn, format!("Équipe : {why}"));
        }
    }

    async fn publish(&self, turn: &Turn, seat: &Seat, ended: bool, other: Option<Other>) {
        let seen = self.mesh.seen();
        let role = match (&turn.way, turn.alone) {
            _ if ended => Role::Ended,
            (Some(Key::There(_)), _) => Role::Member,
            (Some(_), _) => Role::Host,
            (None, Some(t)) if t.elapsed() > STUCK => Role::Stuck,
            (None, _) => Role::Searching,
        };
        let host = seat.replica.following().map(|p| p.pc);
        let mut pcs: BTreeMap<String, Pc> = BTreeMap::new();
        for pc in seat.pcs().into_iter().filter(|p| p.pc != self.me.pc) {
            pcs.insert(pc.pc.clone(), Pc { hosting: host.as_ref() == Some(&pc.pc), id: pc.pc, name: pc.name, link: LinkState::Connecting, rtt_ms: None });
        }
        for p in &seen {
            let id = p.id.to_string();
            if p.says.is_some() && !pcs.contains_key(&id) {
                pcs.insert(id.clone(), Pc { id: id.clone(), name: p.name.clone(), link: p.link, rtt_ms: None, hosting: false });
            }
            if let Some(pc) = pcs.get_mut(&id) {
                (pc.link, pc.rtt_ms) = (p.link, p.rtt_ms);
                pc.hosting |= p.says.as_ref().is_some_and(|s| s.hosting);
            }
        }
        let mut newer = None;
        if role == Role::Stuck {
            let mine = seat.history().await.unwrap_or_default();
            let further = |s: &Says| compare(&s.history, &mine) == Standing::Newer;
            newer = seen.iter().find(|p| p.says.as_ref().is_some_and(further)).map(|p| p.name.clone());
        }
        let refused = |why| seen.iter().any(|p| self.mesh.refused(p.id) == Some(why));
        let problem = match role {
            Role::Searching | Role::Stuck if refused(Refusal::BadCode) => Some(self.mesh.why(Refusal::BadCode)),
            Role::Searching | Role::Stuck => turn.problem.clone().or_else(|| refused(Refusal::NotDirect).then(|| NOT_DIRECT.into())),
            _ => None,
        };
        let code = if self.mesh.found() { self.mesh.invite().encode(Kind::Team) } else { String::new() };
        let next = TeamLink { role, code, pcs: pcs.into_values().collect(), takeover: self.takeover(seat).filter(|_| !ended), problem, other, newer, stopped_at: None };
        self.state.send_if_modified(|s| {
            let changed = *s != next;
            *s = next;
            changed
        });
    }

    async fn say_goodbye(&self, seat: &Seat) {
        let r = &seat.replica;
        if r.serves() && r.pcs().len() > 1 {
            let _ = timeout(GOODBYE, async {
                while !r.all_have_all() {
                    sleep(Duration::from_millis(50)).await;
                }
            })
            .await;
            if !r.hand_over().await {
                return;
            }
        }
        let _ = timeout(GOODBYE, async {
            loop {
                let host = r.following().and_then(|h| self.mesh.conn(h.pc.parse().ok()?));
                if let Some(conn) = host
                    && http::post(&conn, "/race/leave", r.id().to_string().into(), ANSWER_LIMIT).await.is_ok()
                {
                    return;
                }
                sleep(Duration::from_millis(50)).await;
            }
        })
        .await;
    }
}

/// Carries the votes and the entries of the race.
struct Wires(Weak<Mesh>);

impl Peers for Wires {
    fn call(&self, to: &PcInfo, body: Vec<u8>) -> Reply {
        let conn = to.pc.parse().ok().and_then(|id| self.0.upgrade()?.conn(id));
        Box::pin(async move {
            let conn = conn.ok_or(std::io::ErrorKind::NotConnected)?;
            Ok(http::post(&conn, "/race/raft", body, RAFT_LIMIT).await.map_err(std::io::Error::other)?.to_vec())
        })
    }
}

/// Writes the host's copy in the file `to`.
async fn download(conn: &Connection, to: &Path) -> Result<(), String> {
    let text = |e: &dyn std::fmt::Display| e.to_string();
    let req = Request::get("/race/copy").header("host", proxy::HOST).body(Body::empty()).map_err(|e| text(&e))?;
    let res = timeout(ENTER * 2, http::send(conn, req)).await.map_err(|e| text(&e))?.map_err(|e| text(&e))?;
    if res.status() != StatusCode::OK {
        return Err(format!("réponse {}", res.status()));
    }
    let mut file = std::fs::File::create(to).map_err(|e| text(&e))?;
    let mut body = res.into_body();
    while let Some(frame) = timeout(STALLED, body.frame()).await.map_err(|e| text(&e))? {
        if let Ok(data) = frame.map_err(|e| text(&e))?.into_data() {
            file.write_all(&data).map_err(|e| text(&e))?;
        }
    }
    file.sync_all().map_err(|e| text(&e))
}

// ---- What a PC answers inside a link ----

#[derive(Clone)]
struct At {
    me: Arc<Inner>,
    /// Who asks: its identity is proven by the link.
    from: EndpointId,
}

async fn raft(State(at): State<At>, body: Bytes) -> Response {
    match at.me.seat() {
        Some(seat) => seat.replica.answer(&body).await.into_response(),
        None => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

async fn enter(State(at): State<At>, body: Bytes) -> Response {
    let Ok(mut ask) = serde_json::from_slice::<Enter>(&body) else { return StatusCode::BAD_REQUEST.into_response() };
    let Ok(seat) = at.me.hosting() else { return StatusCode::SERVICE_UNAVAILABLE.into_response() };
    (ask.me.pc, ask.me.name) = (at.from.to_string(), clean_name(&ask.me.name));
    if ask.me.name.is_empty() {
        return StatusCode::BAD_REQUEST.into_response();
    }
    Json(seat.enter(ask).await).into_response()
}

async fn leave(State(at): State<At>, id: String) -> StatusCode {
    let (Ok(seat), Ok(id)) = (at.me.hosting(), id.parse::<NodeId>()) else { return StatusCode::SERVICE_UNAVAILABLE };
    let from = at.from.to_string();
    if seat.replica.pcs().iter().any(|(i, pc)| *i == id && pc.pc == from) {
        seat.replica.dismiss(id).await;
    }
    StatusCode::NO_CONTENT
}

async fn state(State(at): State<At>) -> Json<Says> {
    Json(at.me.says().await)
}

/// By small pieces with pauses: the host may be driving, and its connection must stay free.
async fn copy(State(at): State<At>) -> Response {
    let Ok(seat) = at.me.hosting() else { return StatusCode::SERVICE_UNAVAILABLE.into_response() };
    match seat.copy().await {
        Ok(copy) => {
            let pieces = futures_util::stream::unfold(Bytes::from(copy), |mut left| async move {
                if left.is_empty() {
                    return None;
                }
                sleep(Duration::from_millis(50)).await;
                let piece = left.split_to(left.len().min(64 * 1024));
                Some((Ok::<_, std::io::Error>(piece), left))
            });
            Body::from_stream(pieces).into_response()
        }
        Err(e) => {
            at.me.log.log(Level::Warn, format!("Équipe : copie impossible : {e:#}"));
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// The server of the race; it refuses by itself when this PC does not host.
async fn server(State(at): State<At>, req: Request) -> Response {
    let router = at.me.seat.lock().unwrap().as_ref().map(|s| s.1.clone());
    match router {
        Some(r) => r.oneshot(req).await.into_response(),
        None => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}
