//! Direct links between all the PCs of a team. Each one calls and answers; inside a link, both ends
//! can ask the other for something.

use super::Says;
use crate::log::{Level, LogSink};
use crate::share::{CONNECT_WAIT, DIRECT_WAIT, HELLO_LIMIT, INDIRECT_MAX, LinkState, NOT_DIRECT, RETRY, TICK, clean_name, closed_with, http, is_direct, wait_direct};
use axum::Router;
use nmfs_server::replica::{PcInfo, Peers, Reply};
use iroh::endpoint::{Connection, VarInt, default_relay_mode, presets};
use iroh::{Endpoint, EndpointAddr, EndpointId, RelayMode, RelayUrl, SecretKey};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::{Duration, Instant};
use tokio::sync::Notify;
use tokio::task::JoinSet;

/// Changes when two versions of the app no longer understand each other.
const ALPN: &[u8] = b"nmfs/equipe/2";
/// A PC that says nothing for this long is not counted on…
const SILENT: Duration = Duration::from_secs(4);
/// …and for this long, its link is dead: another one is needed.
const DEAD: Duration = Duration::from_secs(10);
/// Before calling again a PC that refused the code.
const REFUSED: Duration = Duration::from_secs(60);
const SAYS_LIMIT: usize = 256 * 1024;
const RAFT_LIMIT: usize = 16 * 1024 * 1024;

// Why a link was closed, told to the other end. 0 is an app that quits.
const BAD_CODE: u32 = 1;
const INDIRECT: u32 = 3;

#[derive(Serialize, Deserialize)]
struct Hello {
    secret: [u8; 16],
    name: String,
}

#[derive(Serialize, Deserialize)]
struct Welcome {
    name: String,
}

/// Why a PC could not be linked.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Refusal {
    /// Trying again may work.
    Away,
    NotDirect,
    BadCode,
}

impl Refusal {
    fn closed(conn: &Connection) -> Refusal {
        match closed_with(conn) {
            Some(BAD_CODE) => Refusal::BadCode,
            Some(INDIRECT) => Refusal::NotDirect,
            _ => Refusal::Away,
        }
    }

    pub fn text(self) -> &'static str {
        match self {
            Refusal::Away => "Ce PC ne répond pas : vérifie que la course y est ouverte",
            Refusal::NotDirect => NOT_DIRECT,
            Refusal::BadCode => "Ce code n'est plus bon : demande le code actuel",
        }
    }
}

struct Line {
    conn: Connection,
    bad_since: Option<Instant>,
}

struct Peer {
    name: String,
    addr: EndpointAddr,
    /// Both ends may call at the same time: the last link is used.
    lines: Vec<Line>,
    rtt_ms: Option<u32>,
    heard: Instant,
    says: Option<Says>,
    calling: bool,
    next_call: Instant,
    refused: Option<Refusal>,
}

impl Peer {
    fn new(addr: EndpointAddr) -> Peer {
        let now = Instant::now();
        Peer { name: String::new(), addr, lines: Vec::new(), rtt_ms: None, heard: now, says: None, calling: false, next_call: now, refused: None }
    }

    fn conn(&self) -> Option<&Connection> {
        self.lines.iter().map(|l| &l.conn).rev().find(|c| c.close_reason().is_none())
    }

    fn alive(&self) -> bool {
        self.conn().is_some() && self.heard.elapsed() < SILENT
    }
}

/// A PC as the others see it at the moment.
#[derive(Clone)]
pub(super) struct Seen {
    pub id: EndpointId,
    pub name: String,
    pub link: LinkState,
    pub rtt_ms: Option<u32>,
    /// It answers. What it said last.
    pub says: Option<Says>,
}

/// What a PC answers inside a link with another one.
type Routes = Box<dyn Fn(EndpointId) -> Router + Send + Sync>;

pub(super) struct Mesh {
    endpoint: Endpoint,
    secret: Mutex<[u8; 16]>,
    name: String,
    rendezvous: bool,
    log: LogSink,
    peers: Mutex<BTreeMap<EndpointId, Peer>>,
    routes: OnceLock<Routes>,
    tasks: Mutex<JoinSet<()>>,
    /// Something changed about a PC.
    pub news: Notify,
}

fn close(conn: &Connection, code: u32) {
    conn.close(VarInt::from_u32(code), b"");
}

impl Mesh {
    pub async fn new(key: &[u8; 32], secret: [u8; 16], name: String, rendezvous: bool, log: LogSink) -> Result<Arc<Mesh>, String> {
        let relay = if rendezvous { default_relay_mode() } else { RelayMode::Disabled };
        let endpoint = Endpoint::builder(presets::Minimal).secret_key(SecretKey::from_bytes(key)).relay_mode(relay).alpns(vec![ALPN.to_vec()]);
        let endpoint = endpoint.bind().await.map_err(|e| format!("Course en équipe impossible : {e}"))?;
        Ok(Arc::new(Mesh { endpoint, secret: Mutex::new(secret), name, rendezvous, log, peers: Mutex::default(), routes: OnceLock::new(), tasks: Mutex::default(), news: Notify::new() }))
    }

    /// Answers the other PCs from now on.
    pub fn open(self: &Arc<Self>, routes: Routes) {
        let _ = self.routes.set(routes);
        self.spawn(self.clone().accept());
    }

    pub fn id(&self) -> EndpointId {
        self.endpoint.id()
    }

    /// Where this PC can be called, and the secret to say then.
    pub fn invite(&self) -> crate::share::Invite {
        crate::share::Invite { addr: self.endpoint.addr(), secret: *self.secret.lock().unwrap() }
    }

    /// Whether the other PCs can find this one.
    pub fn found(&self) -> bool {
        !self.rendezvous || self.endpoint.addr().relay_urls().next().is_some()
    }

    /// How the others call this PC when no rendezvous helps them.
    pub fn plain_addr(&self) -> String {
        if self.rendezvous { String::new() } else { serde_json::to_string(&self.endpoint.addr()).expect("address serializes") }
    }

    /// Where to call a PC of the race.
    pub fn addr_of(&self, pc: &PcInfo) -> Option<EndpointAddr> {
        if self.rendezvous { Some(self.everywhere(EndpointAddr::new(pc.pc.parse().ok()?))) } else { serde_json::from_str(&pc.addr).ok() }
    }

    /// By every rendezvous: a PC may have moved to another one since its address was given.
    pub fn everywhere(&self, addr: EndpointAddr) -> EndpointAddr {
        if !self.rendezvous {
            return addr;
        }
        default_relay_mode().relay_map().urls::<Vec<RelayUrl>>().into_iter().fold(addr, EndpointAddr::with_relay_url)
    }

    fn spawn(&self, task: impl Future<Output = ()> + Send + 'static) {
        let mut tasks = self.tasks.lock().unwrap();
        while tasks.try_join_next().is_some() {}
        tasks.spawn(task);
    }

    /// To call each second: calls the PCs of `wanted` that are not linked, and cuts the dead links.
    pub fn tend(self: &Arc<Self>, wanted: &[EndpointAddr]) {
        let mut peers = self.peers.lock().unwrap();
        for addr in wanted.iter().filter(|a| a.id != self.id()) {
            peers.entry(addr.id).or_insert_with(|| Peer::new(addr.clone())).addr = addr.clone();
        }
        let wanted: BTreeSet<_> = wanted.iter().map(|a| a.id).collect();
        peers.retain(|id, p| wanted.contains(id) || !p.lines.is_empty());
        for p in peers.values_mut() {
            let dead = p.heard.elapsed() > DEAD;
            for l in &mut p.lines {
                let rtt = is_direct(&l.conn);
                if rtt.is_some() {
                    l.bad_since = None;
                } else if l.bad_since.get_or_insert_with(Instant::now).elapsed() > INDIRECT_MAX {
                    close(&l.conn, INDIRECT);
                }
                p.rtt_ms = rtt.map(|d| d.as_millis() as u32);
                if dead {
                    close(&l.conn, 0);
                }
            }
            if p.conn().is_none() && !p.calling && p.next_call <= Instant::now() {
                p.calling = true;
                self.spawn(self.clone().call(p.addr.clone()));
            }
        }
    }

    async fn call(self: Arc<Self>, addr: EndpointAddr) {
        let r = self.reach(&addr).await;
        if let Some(p) = self.peers.lock().unwrap().get_mut(&addr.id) {
            p.calling = false;
            p.next_call = Instant::now() + if matches!(r, Err(Refusal::BadCode)) { REFUSED } else { RETRY };
            p.refused = r.as_ref().err().copied();
        }
        match r {
            Ok((conn, name)) => self.add(conn, &name),
            Err(_) => self.news.notify_waiters(),
        }
    }

    async fn reach(&self, addr: &EndpointAddr) -> Result<(Connection, String), Refusal> {
        let Ok(Ok(conn)) = tokio::time::timeout(CONNECT_WAIT, self.endpoint.connect(addr.clone(), ALPN)).await else { return Err(Refusal::Away) };
        if !wait_direct(&conn).await {
            close(&conn, INDIRECT);
            return Err(Refusal::NotDirect);
        }
        let hello = serde_json::to_vec(&Hello { secret: *self.secret.lock().unwrap(), name: self.name.clone() }).expect("hello serializes");
        let answer = tokio::time::timeout(CONNECT_WAIT, async {
            let (mut send, mut recv) = conn.open_bi().await.ok()?;
            send.write_all(&hello).await.ok()?;
            send.finish().ok()?;
            serde_json::from_slice::<Welcome>(&recv.read_to_end(HELLO_LIMIT).await.ok()?).ok()
        });
        match answer.await {
            Ok(Some(w)) => Ok((conn, w.name)),
            _ => Err(Refusal::closed(&conn)),
        }
    }

    async fn accept(self: Arc<Self>) {
        while let Some(incoming) = self.endpoint.accept().await {
            let me = self.clone();
            self.spawn(async move {
                let Ok(Ok(conn)) = tokio::time::timeout(CONNECT_WAIT, async { incoming.await }).await else { return };
                match me.welcome(&conn).await {
                    Ok(name) => me.add(conn, &name),
                    Err(code) => close(&conn, code),
                }
            });
        }
    }

    /// Checks the code. The error tells the other PC why not.
    async fn welcome(&self, conn: &Connection) -> Result<String, u32> {
        let hello = tokio::time::timeout(DIRECT_WAIT + CONNECT_WAIT, async {
            let (send, mut recv) = conn.accept_bi().await.ok()?;
            Some((send, serde_json::from_slice::<Hello>(&recv.read_to_end(HELLO_LIMIT).await.ok()?).ok()?))
        });
        let (mut send, hello) = hello.await.ok().flatten().ok_or(BAD_CODE)?;
        if hello.secret != *self.secret.lock().unwrap() {
            return Err(BAD_CODE);
        }
        if !wait_direct(conn).await {
            return Err(INDIRECT);
        }
        // The code may have changed meanwhile.
        if hello.secret != *self.secret.lock().unwrap() {
            return Err(BAD_CODE);
        }
        let welcome = serde_json::to_vec(&Welcome { name: self.name.clone() }).expect("welcome serializes");
        if send.write_all(&welcome).await.is_ok() {
            let _ = send.finish();
        }
        Ok(hello.name)
    }

    fn add(self: &Arc<Self>, conn: Connection, name: &str) {
        let id = conn.remote_id();
        let mut name = clean_name(name);
        if name.is_empty() {
            name = "Pilote".into();
        }
        let Some(router) = self.routes.get().map(|r| r(id)) else { return };
        {
            let mut peers = self.peers.lock().unwrap();
            let p = peers.entry(id).or_insert_with(|| Peer::new(EndpointAddr::new(id)));
            if p.conn().is_none() {
                self.log.log(Level::Info, format!("Équipe : relié à {name}"));
            }
            (p.name, p.heard, p.refused) = (name, Instant::now(), None);
            p.rtt_ms = is_direct(&conn).map(|d| d.as_millis() as u32);
            p.lines.push(Line { conn: conn.clone(), bad_since: None });
        }
        self.spawn(self.clone().listen(conn.clone()));
        let me = self.clone();
        self.spawn(async move {
            http::serve(conn.clone(), router).await;
            conn.closed().await;
            me.lost(&conn);
        });
        self.news.notify_waiters();
    }

    fn lost(&self, conn: &Connection) {
        {
            let mut peers = self.peers.lock().unwrap();
            let Some(p) = peers.get_mut(&conn.remote_id()) else { return };
            p.lines.retain(|l| l.conn.stable_id() != conn.stable_id());
            if !p.lines.is_empty() {
                return;
            }
            (p.rtt_ms, p.says) = (None, None);
            if Refusal::closed(conn) == Refusal::BadCode {
                (p.refused, p.next_call) = (Some(Refusal::BadCode), Instant::now() + REFUSED);
            }
            self.log.log(Level::Info, format!("Équipe : liaison coupée avec {}", p.name));
        }
        self.news.notify_waiters();
    }

    /// Asks a PC each second what it sees of the race.
    async fn listen(self: Arc<Self>, conn: Connection) {
        while conn.close_reason().is_none() {
            let state = tokio::time::timeout(TICK * 2, http::get(&conn, "/race/state", "", SAYS_LIMIT)).await;
            if let Ok(Ok(bytes)) = state
                && let Ok(says) = serde_json::from_slice::<Says>(&bytes)
                && let Some(p) = self.peers.lock().unwrap().get_mut(&conn.remote_id())
            {
                (p.says, p.heard) = (Some(says), Instant::now());
            }
            self.news.notify_waiters();
            tokio::time::sleep(TICK).await;
        }
    }

    pub fn conn(&self, id: EndpointId) -> Option<Connection> {
        self.peers.lock().unwrap().get(&id)?.conn().cloned()
    }

    /// The PCs linked to this one, or that it calls.
    pub fn seen(&self) -> Vec<Seen> {
        let peers = self.peers.lock().unwrap();
        let link = |p: &Peer| match p.refused {
            _ if p.alive() => LinkState::Direct,
            Some(Refusal::NotDirect) => LinkState::NotDirect,
            _ => LinkState::Connecting,
        };
        peers.iter().map(|(id, p)| Seen { id: *id, name: p.name.clone(), link: link(p), rtt_ms: p.rtt_ms, says: p.says.clone().filter(|_| p.alive()) }).collect()
    }

    /// Why the last call to a PC failed.
    pub fn refused(&self, id: EndpointId) -> Option<Refusal> {
        self.peers.lock().unwrap().get(&id)?.refused
    }

    /// The code given so far opens nothing more, and the linked PCs are sent away.
    pub fn new_code(&self, secret: [u8; 16]) {
        *self.secret.lock().unwrap() = secret;
        for p in std::mem::take(&mut *self.peers.lock().unwrap()).into_values() {
            p.lines.iter().for_each(|l| close(&l.conn, BAD_CODE));
        }
    }

    /// Says nothing more: the others see a PC that died.
    pub fn cut(&self) {
        self.tasks.lock().unwrap().abort_all();
    }

    pub async fn stop(&self) {
        self.cut();
        let _ = tokio::time::timeout(TICK * 3, self.endpoint.close()).await;
    }
}

/// Carries the votes and the entries of the race.
pub(super) struct Wires(pub Weak<Mesh>);

impl Peers for Wires {
    fn call(&self, to: &PcInfo, body: Vec<u8>) -> Reply {
        let conn = to.pc.parse().ok().and_then(|id| self.0.upgrade()?.conn(id));
        Box::pin(async move {
            let conn = conn.ok_or(std::io::ErrorKind::NotConnected)?;
            Ok(http::post(&conn, "/race/raft", body, RAFT_LIMIT).await.map_err(std::io::Error::other)?.to_vec())
        })
    }
}
