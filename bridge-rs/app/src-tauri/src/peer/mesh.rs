//! Direct links between all the PCs of a group. Each one calls and answers; inside a link, both
//! ends can ask the other for something.

use super::{CONNECT_WAIT, DIRECT_WAIT, HELLO_LIMIT, INDIRECT_MAX, Invite, LinkState, NOT_DIRECT, TICK, clean_name, closed_with, http, is_direct, rtt, wait_direct};
use crate::log::{Level, LogSink};
use axum::Router;
use iroh::endpoint::{Builder, Connection, VarInt, default_relay_mode, presets};
use iroh::{Endpoint, EndpointAddr, EndpointId, RelayMode, RelayUrl, SecretKey};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::Notify;
use tokio::task::JoinSet;

/// What a group of PCs is linked for.
pub(crate) struct Net {
    /// Changes when two versions of the app no longer understand each other.
    pub alpn: &'static [u8],
    /// Where each PC says, once a second, what it sees.
    pub state: &'static str,
    /// Before its lines in the log.
    pub label: &'static str,
    /// To the driver, when the PC of the code does not answer.
    pub away: &'static str,
    /// Before calling again a PC that does not answer.
    pub retry: Duration,
    /// PCs at most, this one included.
    pub max: usize,
}

/// A PC that says nothing for this long is not counted on…
const SILENT: Duration = Duration::from_secs(4);
/// …and for this long, its link is dead: another one is needed.
const DEAD: Duration = Duration::from_secs(10);
/// Before calling again a PC that refused the code.
const REFUSED: Duration = Duration::from_secs(60);
const SAYS_LIMIT: usize = 256 * 1024;

// Why a link was closed, told to the other end. 0 is an app that quits.
const BAD_CODE: u32 = 1;
const FULL: u32 = 2;
const INDIRECT: u32 = 3;
const OUT: u32 = 4;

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
pub(crate) enum Refusal {
    /// Trying again may work.
    Away,
    NotDirect,
    BadCode,
    Full,
    /// The others put this PC out.
    Out,
}

impl Refusal {
    fn closed(conn: &Connection) -> Refusal {
        match closed_with(conn) {
            Some(BAD_CODE) => Refusal::BadCode,
            Some(FULL) => Refusal::Full,
            Some(INDIRECT) => Refusal::NotDirect,
            Some(OUT) => Refusal::Out,
            _ => Refusal::Away,
        }
    }
}

struct Line {
    conn: Connection,
    bad_since: Option<Instant>,
}

struct Peer<S> {
    name: String,
    addr: EndpointAddr,
    /// Both ends may call at the same time: the last link is used.
    lines: Vec<Line>,
    rtt_ms: Option<u32>,
    relayed: bool,
    heard: Instant,
    says: Option<S>,
    calling: bool,
    next_call: Instant,
    refused: Option<Refusal>,
}

impl<S> Peer<S> {
    fn new(addr: EndpointAddr) -> Peer<S> {
        let now = Instant::now();
        Peer { name: String::new(), addr, lines: Vec::new(), rtt_ms: None, relayed: false, heard: now, says: None, calling: false, next_call: now, refused: None }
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
pub(crate) struct Seen<S> {
    pub id: EndpointId,
    pub name: String,
    pub link: LinkState,
    pub rtt_ms: Option<u32>,
    /// It answers. What it said last.
    pub says: Option<S>,
}

/// What a PC answers inside a link with another one.
type Routes = Box<dyn Fn(EndpointId) -> Router + Send + Sync>;

/// What is said to a PC that calls.
pub(crate) enum Entry {
    Yes,
    BadCode,
    Out,
}

/// Whether a PC may enter, and whether it has the code of the moment.
type LetsIn = Box<dyn Fn(EndpointId, bool) -> Entry + Send + Sync>;

/// Whoever has the code enters, and nobody else.
pub(crate) fn by_code() -> LetsIn {
    Box::new(|_, good| if good { Entry::Yes } else { Entry::BadCode })
}

/// `S` is what each PC says once a second.
pub(crate) struct Mesh<S> {
    net: Net,
    endpoint: Endpoint,
    secret: Mutex<[u8; 16]>,
    name: String,
    rendezvous: bool,
    /// The driver accepts links that go through a relay. May change at any time.
    relay: Arc<AtomicBool>,
    log: LogSink,
    peers: Mutex<BTreeMap<EndpointId, Peer<S>>>,
    routes: OnceLock<Routes>,
    lets_in: OnceLock<LetsIn>,
    tasks: Mutex<JoinSet<()>>,
    /// Something changed about a PC.
    pub news: Notify,
}

fn close(conn: &Connection, code: u32) {
    conn.close(VarInt::from_u32(code), b"");
}

impl<S: DeserializeOwned + Clone + Send + 'static> Mesh<S> {
    pub async fn new(net: Net, key: &[u8; 32], secret: [u8; 16], name: String, rendezvous: bool, relay: Arc<AtomicBool>, log: LogSink) -> Result<Arc<Self>, String> {
        let relays = if rendezvous { default_relay_mode() } else { RelayMode::Disabled };
        let endpoint = Endpoint::builder(presets::Minimal).secret_key(SecretKey::from_bytes(key)).relay_mode(relays).alpns(vec![net.alpn.to_vec()]);
        Self::with(net, endpoint, secret, name, rendezvous, relay, log).await
    }

    async fn with(net: Net, endpoint: Builder, secret: [u8; 16], name: String, rendezvous: bool, relay: Arc<AtomicBool>, log: LogSink) -> Result<Arc<Self>, String> {
        let endpoint = endpoint.bind().await.map_err(|e| format!("Liaison impossible : {e}"))?;
        Ok(Arc::new(Mesh { net, endpoint, secret: Mutex::new(secret), name, rendezvous, relay, log, peers: Mutex::default(), routes: OnceLock::new(), lets_in: OnceLock::new(), tasks: Mutex::default(), news: Notify::new() }))
    }

    /// Answers the other PCs from now on.
    pub fn open(self: &Arc<Self>, routes: Routes, lets_in: LetsIn) {
        let _ = self.routes.set(routes);
        let _ = self.lets_in.set(lets_in);
        self.spawn(self.clone().accept());
    }

    pub fn id(&self) -> EndpointId {
        self.endpoint.id()
    }

    /// Where this PC can be called, and the secret to say then.
    pub fn invite(&self) -> Invite {
        Invite { addr: self.endpoint.addr(), secret: *self.secret.lock().unwrap() }
    }

    /// Whether the other PCs can find this one.
    pub fn found(&self) -> bool {
        !self.rendezvous || self.endpoint.addr().relay_urls().next().is_some()
    }

    /// How the others call this PC when no rendezvous helps them.
    pub fn plain_addr(&self) -> String {
        if self.rendezvous { String::new() } else { serde_json::to_string(&self.endpoint.addr()).expect("address serializes") }
    }

    /// Where to call the PC `id`, whose plain address is `addr`.
    pub fn addr_of(&self, id: &str, addr: &str) -> Option<EndpointAddr> {
        if self.rendezvous { Some(self.everywhere(EndpointAddr::new(id.parse().ok()?))) } else { serde_json::from_str(addr).ok() }
    }

    /// By every rendezvous: a PC may have moved to another one since its address was given.
    pub fn everywhere(&self, addr: EndpointAddr) -> EndpointAddr {
        if !self.rendezvous {
            return addr;
        }
        default_relay_mode().relay_map().urls::<Vec<RelayUrl>>().into_iter().fold(addr, EndpointAddr::with_relay_url)
    }

    fn may_relay(&self) -> bool {
        self.relay.load(Ordering::Relaxed)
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
                let direct = is_direct(&l.conn).is_some();
                if direct || self.may_relay() {
                    l.bad_since = None;
                } else if l.bad_since.get_or_insert_with(Instant::now).elapsed() > INDIRECT_MAX {
                    close(&l.conn, INDIRECT);
                }
                (p.rtt_ms, p.relayed) = (rtt(&l.conn).map(|d| d.as_millis() as u32), !direct);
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
            p.next_call = Instant::now() + if matches!(r, Err(Refusal::BadCode | Refusal::Full | Refusal::Out)) { REFUSED } else { self.net.retry };
            p.refused = r.as_ref().err().copied();
        }
        match r {
            Ok((conn, name)) => self.add(conn, &name),
            Err(_) => self.news.notify_waiters(),
        }
    }

    async fn reach(&self, addr: &EndpointAddr) -> Result<(Connection, String), Refusal> {
        let Ok(Ok(conn)) = tokio::time::timeout(CONNECT_WAIT, self.endpoint.connect(addr.clone(), self.net.alpn)).await else { return Err(Refusal::Away) };
        // With a relay, the direct way is still looked for, and taken as soon as it is found.
        if !self.may_relay() && !wait_direct(&conn, Instant::now() + DIRECT_WAIT).await {
            close(&conn, INDIRECT);
            return Err(Refusal::NotDirect);
        }
        let hello = serde_json::to_vec(&Hello { secret: *self.secret.lock().unwrap(), name: self.name.clone() }).expect("hello serializes");
        // The other PC may be the one that waits for a direct way.
        let answer = tokio::time::timeout(DIRECT_WAIT + CONNECT_WAIT, async {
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
        let end = Instant::now() + DIRECT_WAIT;
        let hello = tokio::time::timeout(DIRECT_WAIT + CONNECT_WAIT, async {
            let (send, mut recv) = conn.accept_bi().await.ok()?;
            Some((send, serde_json::from_slice::<Hello>(&recv.read_to_end(HELLO_LIMIT).await.ok()?).ok()?))
        });
        let (mut send, hello) = hello.await.ok().flatten().ok_or(BAD_CODE)?;
        let check = || {
            let good = hello.secret == *self.secret.lock().unwrap();
            match self.lets_in.get().map(|f| f(conn.remote_id(), good)) {
                Some(Entry::Yes) => Ok(()),
                Some(Entry::Out) => Err(OUT),
                Some(Entry::BadCode) | None => Err(BAD_CODE),
            }
        };
        check()?;
        if !self.may_relay() && !wait_direct(conn, end).await {
            return Err(INDIRECT);
        }
        // The code may have changed meanwhile.
        check()?;
        if self.is_full_for(conn.remote_id()) {
            return Err(FULL);
        }
        let welcome = serde_json::to_vec(&Welcome { name: self.name.clone() }).expect("welcome serializes");
        if send.write_all(&welcome).await.is_ok() {
            let _ = send.finish();
        }
        Ok(hello.name)
    }

    /// A PC already known always comes back.
    fn is_full_for(&self, id: EndpointId) -> bool {
        let peers = self.peers.lock().unwrap();
        !peers.contains_key(&id) && peers.len() + 1 >= self.net.max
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
                self.log.log(Level::Info, format!("{} : relié à {name}", self.net.label));
            }
            (p.name, p.heard, p.refused) = (name, Instant::now(), None);
            (p.rtt_ms, p.relayed) = (rtt(&conn).map(|d| d.as_millis() as u32), is_direct(&conn).is_none());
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
            if let why @ (Refusal::BadCode | Refusal::Out) = Refusal::closed(conn) {
                (p.refused, p.next_call) = (Some(why), Instant::now() + REFUSED);
            }
            self.log.log(Level::Info, format!("{} : liaison coupée avec {}", self.net.label, p.name));
        }
        self.news.notify_waiters();
    }

    /// Asks a PC each second what it sees.
    async fn listen(self: Arc<Self>, conn: Connection) {
        while conn.close_reason().is_none() {
            let state = tokio::time::timeout(TICK * 2, http::get(&conn, self.net.state, SAYS_LIMIT)).await;
            if let Ok(Ok(bytes)) = state
                && let Ok(says) = serde_json::from_slice::<S>(&bytes)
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
    pub fn seen(&self) -> Vec<Seen<S>> {
        let peers = self.peers.lock().unwrap();
        let link = |p: &Peer<S>| match p.refused {
            _ if p.alive() && p.relayed => LinkState::Relayed,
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

    /// Said to the driver.
    pub fn why(&self, refusal: Refusal) -> String {
        match refusal {
            Refusal::Away => self.net.away.into(),
            Refusal::NotDirect => NOT_DIRECT.into(),
            Refusal::BadCode => "Ce code n'est plus bon : demande le code actuel".into(),
            Refusal::Out => "Tu as été retiré de ce Paddock : demande le nouveau code".into(),
            Refusal::Full => format!("C'est complet : {} PC au plus", self.net.max),
        }
    }

    /// The code given so far opens nothing more, and the linked PCs are sent away.
    pub fn new_code(&self, secret: [u8; 16]) {
        *self.secret.lock().unwrap() = secret;
        for p in std::mem::take(&mut *self.peers.lock().unwrap()).into_values() {
            p.lines.iter().for_each(|l| close(&l.conn, BAD_CODE));
        }
    }

    pub fn secret(&self) -> [u8; 16] {
        *self.secret.lock().unwrap()
    }

    /// Another code from now on. Those already linked stay.
    pub fn set_secret(&self, secret: [u8; 16]) {
        *self.secret.lock().unwrap() = secret;
    }

    /// Nobody answers, and at least one PC says that this one was put out.
    pub fn put_out(&self) -> bool {
        let peers = self.peers.lock().unwrap();
        !peers.values().any(Peer::alive) && peers.values().any(|p| p.refused == Some(Refusal::Out))
    }

    /// It left: it is neither linked nor called any more.
    pub fn dismiss(&self, id: EndpointId) {
        self.hang_up(id, 0);
    }

    /// The same, and it is told why.
    pub fn expel(&self, id: EndpointId) {
        self.hang_up(id, OUT);
    }

    fn hang_up(&self, id: EndpointId, code: u32) {
        if let Some(p) = self.peers.lock().unwrap().remove(&id) {
            p.lines.iter().for_each(|l| close(&l.conn, code));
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

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::get;

    async fn pc(key: u8) -> Arc<Mesh<u8>> {
        let net = Net { alpn: b"nmfs/essai/1", state: "/state", label: "Essai", away: "absent", retry: Duration::from_millis(200), max: 2 };
        let mesh = Mesh::new(net, &[key; 32], [7; 16], format!("PC {key}"), false, Arc::default(), LogSink::discard()).await.unwrap();
        mesh.open(Box::new(move |_| Router::new().route("/state", get(async move || key.to_string()))), by_code());
        mesh
    }

    /// Calls `to` until this is so.
    async fn until(mesh: &Arc<Mesh<u8>>, to: &[EndpointAddr], so: impl Fn(&Mesh<u8>) -> bool) {
        let done = async {
            while !so(mesh) {
                mesh.tend(to);
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(20), done).await.expect("in time");
    }

    /// Two boxes that refuse each other, through the public relays. Needs the Internet: `--ignored`.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn a_relay_links_two_pcs_only_when_both_accept_it() {
        let far = async |key: u8, relay: &Arc<AtomicBool>| {
            let net = Net { alpn: b"nmfs/essai/1", state: "/state", label: "Essai", away: "absent", retry: Duration::from_millis(200), max: 3 };
            let endpoint = Endpoint::builder(presets::Minimal).secret_key(SecretKey::generate()).relay_mode(default_relay_mode()).alpns(vec![net.alpn.to_vec()]).clear_ip_transports();
            let mesh = Mesh::with(net, endpoint, [7; 16], format!("PC {key}"), true, relay.clone(), LogSink::discard()).await.unwrap();
            mesh.open(Box::new(move |_| Router::new().route("/state", get(async move || key.to_string()))), by_code());
            mesh
        };
        let (yes, no) = (Arc::new(AtomicBool::new(true)), Arc::new(AtomicBool::new(false)));
        let (a, b, c) = (far(1, &yes).await, far(2, &yes).await, far(3, &no).await);
        let found = async {
            while ![&a, &b, &c].iter().all(|m| m.found()) {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(20), found).await.expect("a relay answers");
        let at = [a.everywhere(EndpointAddr::new(a.id()))];
        until(&b, &at, |m| m.seen().iter().any(|p| p.says == Some(1) && p.link == LinkState::Relayed && p.rtt_ms.is_some())).await;
        // One of the two does not want it.
        let refused = async {
            while c.refused(a.id()) != Some(Refusal::NotDirect) {
                c.tend(&at);
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(30), refused).await.expect("refused by the caller");
        let to_c = [c.everywhere(EndpointAddr::new(c.id()))];
        let refused = async {
            while b.refused(c.id()) != Some(Refusal::NotDirect) {
                b.tend(&to_c);
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(50), refused).await.expect("refused by the one called");
        // It no longer wants it: cut at once.
        yes.store(false, Ordering::Relaxed);
        until(&a, &[], |m| m.seen().iter().all(|p| p.says.is_none())).await;
        for m in [a, b, c] {
            m.stop().await;
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_full_net_refuses_the_next_one() {
        let (a, b, c) = (pc(1).await, pc(2).await, pc(3).await);
        let (at, of_b) = ([a.invite().addr], [b.invite().addr]);
        until(&b, &at, |m| m.seen().iter().any(|p| p.says == Some(1))).await;
        until(&a, &of_b, |m| m.seen().iter().any(|p| p.says == Some(2))).await;
        until(&c, &at, |m| m.refused(a.id()) == Some(Refusal::Full)).await;
        assert!(a.why(Refusal::Full).contains('2'), "{}", a.why(Refusal::Full));
        // The one it knows comes back.
        b.stop().await;
        let b = pc(2).await;
        until(&b, &at, |m| m.seen().iter().any(|p| p.says == Some(1))).await;
        for m in [a, b, c] {
            m.stop().await;
        }
    }
}
