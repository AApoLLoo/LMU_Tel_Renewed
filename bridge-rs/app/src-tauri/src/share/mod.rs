//! A session shared with friends, from PC to PC. Every PC is linked to every other: each one keeps
//! its own data, and shows the friends a read-only door inside the encrypted link.

mod code;
pub(crate) mod http;
pub(crate) mod proxy;

pub use code::{Invite, Kind};

use crate::log::{Level, LogSink};
use axum::Router;
use axum::http::HeaderValue;
use nmfs_server::guest::Door;
use iroh::endpoint::{Connection, VarInt, default_relay_mode, presets};
use iroh::{Endpoint, EndpointAddr, EndpointId, RelayMode};
use proxy::Mine;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::watch;
use tokio::task::{JoinHandle, JoinSet};
use ts_rs::TS;

/// Changes when two versions of the app no longer understand each other.
const ALPN: &[u8] = b"nmfs/partage/1";
/// Drivers in one share, this one included.
const MAX_DRIVERS: usize = 8;
const RENDEZVOUS_WAIT: Duration = Duration::from_secs(15);
pub(crate) const CONNECT_WAIT: Duration = Duration::from_secs(20);
/// Time the two PCs have to find a direct way: nothing is sent before.
pub(crate) const DIRECT_WAIT: Duration = Duration::from_secs(20);
/// A link that stays indirect longer than this is cut.
pub(crate) const INDIRECT_MAX: Duration = Duration::from_secs(5);
pub(crate) const RETRY: Duration = Duration::from_secs(3);
/// A friend lost for this long is forgotten.
const FORGET: Duration = Duration::from_secs(300);
pub(crate) const TICK: Duration = Duration::from_secs(1);
/// Ticks between two readings of a friend's setup files.
const SETUPS_EVERY: u32 = 5;
pub(crate) const HELLO_LIMIT: usize = 64 * 1024;
const SETUP_LIST_LIMIT: usize = 256 * 1024;
pub const SETUP_LIMIT: usize = 256 * 1024;

// Why a link was closed, told to the other end.
const LEFT: u32 = 0;
const BAD_CODE: u32 = 1;
const FULL: u32 = 2;
const INDIRECT: u32 = 3;
const REPLACED: u32 = 4;

pub(crate) const NOT_DIRECT: &str = "Pas de liaison directe possible entre vos deux connexions Internet";

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct SetupFile {
    /// `circuit/fichier.svm`
    pub id: String,
    pub track: String,
    pub name: String,
}

#[derive(Serialize, TS, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LinkState {
    Connecting,
    Direct,
    /// The two connections do not let each other through; tried again now and then.
    NotDirect,
}

#[derive(Serialize, TS, Debug, Clone, PartialEq)]
pub struct Friend {
    pub id: String,
    pub name: String,
    pub link: LinkState,
    pub rtt_ms: Option<u32>,
    pub setups: Vec<SetupFile>,
}

#[derive(Serialize, TS, Debug, Clone, PartialEq, Default)]
pub struct ShareState {
    /// To send to other friends; any driver's code opens the same share.
    pub code: String,
    pub peers: Vec<Friend>,
}

pub struct ShareConfig {
    /// Shown to the friends.
    pub name: String,
    /// What the friends reach of this PC.
    pub friends: Door,
    /// What my own pages read of this PC, to compare laps.
    pub mine: Door,
    /// The setup files offered, under `/partage/`.
    pub files: Router,
    pub site_dir: PathBuf,
    /// False in tests: addresses are given directly.
    pub rendezvous: bool,
    pub log: LogSink,
}

/// A friend's dashboard on this PC.
pub struct View {
    pub origin: String,
    pub token: String,
    pub team_id: String,
}

/// First message of the one who calls.
#[derive(Serialize, Deserialize)]
struct Hello {
    secret: [u8; 16],
    #[serde(flatten)]
    me: Card,
}

/// Answer of the one who is called.
#[derive(Serialize, Deserialize)]
struct Welcome {
    #[serde(flatten)]
    me: Card,
    /// The other drivers, to call in turn.
    others: Vec<EndpointAddr>,
}

/// Who a driver is, and what opens their door.
#[derive(Serialize, Deserialize, Clone)]
struct Card {
    name: String,
    addr: EndpointAddr,
    token: String,
    team_id: String,
}

struct Peer {
    card: Card,
    link: Arc<Mutex<Option<Connection>>>,
    state: LinkState,
    rtt_ms: Option<u32>,
    setups: Vec<SetupFile>,
    /// Since when the link is down or indirect.
    bad_since: Option<Instant>,
    origin: String,
    page: JoinHandle<()>,
}

impl Drop for Peer {
    fn drop(&mut self) {
        self.page.abort();
    }
}

struct Inner {
    endpoint: Endpoint,
    /// The same for every driver of the share: joining takes the one of the code.
    secret: Mutex<[u8; 16]>,
    name: String,
    friends: Door,
    mine: Mine,
    files: Router,
    site_dir: PathBuf,
    log: LogSink,
    peers: Mutex<BTreeMap<EndpointId, Peer>>,
    state: watch::Sender<ShareState>,
    tasks: Mutex<JoinSet<()>>,
}

#[derive(Clone)]
pub struct Share(Arc<Inner>);

/// A name as shown: the friend chose it, so its length and characters are checked.
pub fn clean_name(raw: &str) -> String {
    raw.chars().filter(|c| !c.is_control()).collect::<String>().trim().chars().take(32).collect()
}

pub(crate) fn is_direct(conn: &Connection) -> Option<Duration> {
    conn.paths().iter().find(|p| p.is_selected() && p.is_ip()).map(|p| p.rtt())
}

pub(crate) async fn wait_direct(conn: &Connection) -> bool {
    let direct = async {
        while is_direct(conn).is_none() {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    tokio::select! {
        r = tokio::time::timeout(DIRECT_WAIT, direct) => r.is_ok(),
        _ = conn.closed() => false,
    }
}

/// What the other end said when it closed.
pub(crate) fn closed_with(conn: &Connection) -> Option<u32> {
    match conn.close_reason()? {
        iroh::endpoint::ConnectionError::ApplicationClosed(c) => u32::try_from(c.error_code.into_inner()).ok(),
        _ => None,
    }
}

enum Refusal {
    /// Trying again may work.
    Unreachable,
    NotDirect,
    Final(String),
}

impl Refusal {
    fn text(self) -> String {
        match self {
            Refusal::Unreachable => "Ce pilote ne répond pas : vérifie que son partage est toujours ouvert".into(),
            Refusal::NotDirect => NOT_DIRECT.into(),
            Refusal::Final(m) => m,
        }
    }
}

impl Share {
    pub async fn start(c: ShareConfig) -> Result<Share, String> {
        let name = clean_name(&c.name);
        if name.is_empty() {
            return Err("Indique le nom que tes amis verront".into());
        }
        let relay = if c.rendezvous { default_relay_mode() } else { RelayMode::Disabled };
        let endpoint = Endpoint::builder(presets::Minimal).relay_mode(relay).alpns(vec![ALPN.to_vec()]).bind().await.map_err(|e| format!("Partage impossible : {e}"))?;
        if c.rendezvous && tokio::time::timeout(RENDEZVOUS_WAIT, endpoint.online()).await.is_err() {
            endpoint.close().await;
            return Err("Partage impossible : vérifie ta connexion Internet".into());
        }
        let mut secret = [0; 16];
        getrandom::fill(&mut secret).map_err(|e| format!("Partage impossible : {e}"))?;
        let token = HeaderValue::from_str(&format!("Bearer {}", c.mine.token)).map_err(|e| e.to_string())?;
        let inner = Arc::new(Inner {
            endpoint,
            secret: Mutex::new(secret),
            name,
            friends: c.friends,
            mine: Mine { router: c.mine.router, token, team_id: c.mine.team_id },
            files: c.files,
            site_dir: c.site_dir,
            log: c.log,
            peers: Mutex::default(),
            state: watch::Sender::default(),
            tasks: Mutex::default(),
        });
        inner.publish();
        inner.spawn(inner.clone().accept());
        inner.spawn(inner.clone().watch_links());
        Ok(Share(inner))
    }

    pub fn invite(&self) -> Invite {
        self.0.invite()
    }

    /// Returns once linked to the driver who gave the code; the others follow.
    pub async fn join(&self, invite: Invite) -> Result<(), String> {
        let me = &self.0;
        if invite.addr.id == me.endpoint.id() {
            return Err("C'est ton propre code : envoie-le à un ami".into());
        }
        *me.secret.lock().unwrap() = invite.secret;
        let conn = me.clone().call(&invite.addr).await.map_err(Refusal::text)?;
        me.spawn(me.clone().keep(invite.addr, Some(conn)));
        Ok(())
    }

    pub fn state(&self) -> watch::Receiver<ShareState> {
        self.0.state.subscribe()
    }

    pub fn view(&self, id: &str) -> Option<View> {
        let peers = self.0.peers.lock().unwrap();
        let p = peers.iter().find(|(k, _)| k.to_string() == id)?.1;
        Some(View { origin: p.origin.clone(), token: p.card.token.clone(), team_id: p.card.team_id.clone() })
    }

    /// The bytes of a setup file a friend offers, with the friend's name.
    pub async fn setup(&self, peer: &str, id: &str) -> Result<(String, SetupFile, Vec<u8>), String> {
        let gone = || "Ce setup n'est plus proposé".to_string();
        let (conn, card, file) = {
            let peers = self.0.peers.lock().unwrap();
            let p = peers.iter().find(|(k, _)| k.to_string() == peer).ok_or_else(gone)?.1;
            let file = p.setups.iter().find(|s| s.id == id).ok_or_else(gone)?.clone();
            let conn = p.link.lock().unwrap().clone().ok_or("Liaison coupée avec ce pilote")?;
            (conn, p.card.clone(), file)
        };
        let path = format!("/partage/setup?id={}", url_encode(id));
        let bytes = tokio::time::timeout(CONNECT_WAIT, http::get(&conn, &path, &card.token, SETUP_LIMIT)).await.map_err(|_| "Ce pilote ne répond pas")?.map_err(|_| gone())?;
        Ok((card.name, file, bytes.to_vec()))
    }

    /// Tells the friends, then closes everything. The code is dead.
    pub async fn stop(self) {
        let me = self.0;
        me.tasks.lock().unwrap().abort_all();
        me.peers.lock().unwrap().clear();
        let _ = tokio::time::timeout(Duration::from_secs(3), async {
            me.endpoint.close().await;
        })
        .await;
    }
}

fn url_encode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

impl Inner {
    fn invite(&self) -> Invite {
        Invite { addr: self.endpoint.addr(), secret: *self.secret.lock().unwrap() }
    }

    fn spawn(&self, task: impl Future<Output = ()> + Send + 'static) {
        let mut tasks = self.tasks.lock().unwrap();
        while tasks.try_join_next().is_some() {}
        tasks.spawn(task);
    }

    fn card(&self) -> Card {
        Card { name: self.name.clone(), addr: self.endpoint.addr(), token: self.friends.token.clone(), team_id: self.friends.team_id.clone() }
    }

    fn publish(&self) {
        let peers = self.peers.lock().unwrap();
        let next = ShareState {
            code: self.invite().encode(Kind::Share),
            peers: peers.iter().map(|(id, p)| Friend { id: id.to_string(), name: p.card.name.clone(), link: p.state, rtt_ms: p.rtt_ms, setups: p.setups.clone() }).collect(),
        };
        self.state.send_if_modified(|s| {
            let changed = *s != next;
            *s = next;
            changed
        });
    }

    /// Keeps the link that just opened, in place of an older one with the same friend. False when the share is full.
    async fn add(self: &Arc<Self>, mut card: Card, conn: &Connection) -> bool {
        let id = conn.remote_id();
        card.name = clean_name(&card.name);
        if card.name.is_empty() {
            card.name = "Pilote".into();
        }
        // The address is what the friend says; the identity is the proven one.
        card.addr = EndpointAddr::from_parts(id, card.addr.addrs);
        let Ok(page) = HeaderValue::from_str(&format!("Bearer {}", card.token)) else { return false };
        let Ok(listener) = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).await else { return false };
        let Ok(at) = listener.local_addr() else { return false };
        let mut peers = self.peers.lock().unwrap();
        if let Some(p) = peers.get_mut(&id) {
            if let Some(old) = p.link.lock().unwrap().replace(conn.clone()) {
                old.close(VarInt::from_u32(REPLACED), b"");
            }
            p.card = card;
            (p.state, p.bad_since) = (LinkState::Direct, None);
        } else {
            if peers.len() + 1 >= MAX_DRIVERS {
                return false;
            }
            self.log.log(Level::Info, format!("Partage : {} est relié", card.name));
            let origin = format!("http://{at}");
            let link = Arc::new(Mutex::new(Some(conn.clone())));
            let router = proxy::router(link.clone(), self.mine.clone(), page, &self.site_dir, &origin);
            let page = tokio::spawn(async move {
                let _ = axum::serve(listener, router).await;
            });
            peers.insert(id, Peer { card, link, state: LinkState::Direct, rtt_ms: None, setups: Vec::new(), bad_since: None, origin, page });
        }
        drop(peers);
        self.publish();
        let router = self.friends.router.clone().merge(self.files.clone());
        self.spawn(http::serve(conn.clone(), router));
        true
    }

    /// The link is down. `gone`: the friend left, and is not expected back.
    fn lost(&self, conn: &Connection, gone: bool) {
        let mut peers = self.peers.lock().unwrap();
        let id = conn.remote_id();
        let Some(p) = peers.get_mut(&id) else { return };
        let mut link = p.link.lock().unwrap();
        if link.as_ref().is_none_or(|c| c.stable_id() != conn.stable_id()) {
            return; // already replaced
        }
        *link = None;
        drop(link);
        self.log.log(Level::Info, format!("Partage : {} {}", p.card.name, if gone { "est parti" } else { "ne répond plus" }));
        if gone {
            peers.remove(&id);
        } else {
            (p.state, p.rtt_ms) = (LinkState::Connecting, None);
            p.bad_since.get_or_insert_with(Instant::now);
        }
        drop(peers);
        self.publish();
    }

    /// Waits for the end of a link. True when the friend left on purpose.
    async fn until_closed(&self, conn: &Connection) -> bool {
        conn.closed().await;
        let gone = closed_with(conn) == Some(LEFT);
        self.lost(conn, gone);
        gone
    }

    async fn accept(self: Arc<Self>) {
        while let Some(incoming) = self.endpoint.accept().await {
            let me = self.clone();
            self.spawn(async move {
                let Ok(Ok(conn)) = tokio::time::timeout(CONNECT_WAIT, async { incoming.await }).await else { return };
                let refuse = |code: u32| conn.close(VarInt::from_u32(code), b"");
                let hello = tokio::time::timeout(DIRECT_WAIT + CONNECT_WAIT, async {
                    let (send, mut recv) = conn.accept_bi().await.ok()?;
                    Some((send, serde_json::from_slice::<Hello>(&recv.read_to_end(HELLO_LIMIT).await.ok()?).ok()?))
                });
                let Ok(Some((mut send, hello))) = hello.await else { return refuse(BAD_CODE) };
                if hello.secret != *me.secret.lock().unwrap() {
                    return refuse(BAD_CODE);
                }
                if !wait_direct(&conn).await {
                    return refuse(INDIRECT);
                }
                if !me.add(hello.me, &conn).await {
                    return refuse(FULL);
                }
                let others = me.peers.lock().unwrap().iter().filter(|(id, _)| **id != conn.remote_id()).map(|(_, p)| p.card.addr.clone()).collect();
                let welcome = serde_json::to_vec(&Welcome { me: me.card(), others }).expect("welcome serializes");
                if send.write_all(&welcome).await.is_ok() {
                    let _ = send.finish();
                }
                me.until_closed(&conn).await;
            });
        }
    }

    /// Calls a driver and exchanges cards. The drivers it names are called in turn.
    async fn call(self: Arc<Self>, addr: &EndpointAddr) -> Result<Connection, Refusal> {
        let conn = match tokio::time::timeout(CONNECT_WAIT, self.endpoint.connect(addr.clone(), ALPN)).await {
            Ok(Ok(c)) => c,
            _ => return Err(Refusal::Unreachable),
        };
        if !wait_direct(&conn).await {
            conn.close(VarInt::from_u32(INDIRECT), b"");
            return Err(Refusal::NotDirect);
        }
        let secret = *self.secret.lock().unwrap();
        let hello = serde_json::to_vec(&Hello { secret, me: self.card() }).expect("hello serializes");
        let answer = tokio::time::timeout(CONNECT_WAIT, async {
            let (mut send, mut recv) = conn.open_bi().await.ok()?;
            send.write_all(&hello).await.ok()?;
            send.finish().ok()?;
            serde_json::from_slice::<Welcome>(&recv.read_to_end(HELLO_LIMIT).await.ok()?).ok()
        })
        .await;
        let Ok(Some(welcome)) = answer else {
            return Err(match closed_with(&conn) {
                Some(BAD_CODE) => Refusal::Final("Ce code n'est plus bon : demande le code actuel".into()),
                Some(FULL) => Refusal::Final(format!("Ce partage est complet ({MAX_DRIVERS} pilotes)")),
                Some(INDIRECT) => Refusal::NotDirect,
                _ => Refusal::Unreachable,
            });
        };
        if !self.add(welcome.me, &conn).await {
            conn.close(VarInt::from_u32(FULL), b"");
            return Err(Refusal::Final(format!("Ce partage est complet ({MAX_DRIVERS} pilotes)")));
        }
        for other in welcome.others.into_iter().take(MAX_DRIVERS) {
            if other.id != self.endpoint.id() && !self.peers.lock().unwrap().contains_key(&other.id) {
                self.spawn(self.clone().keep(other, None));
            }
        }
        Ok(conn)
    }

    /// Calls again each time the link drops, until the friend leaves or stays silent too long.
    /// Boxed: `call` starts it for the drivers it learns of.
    fn keep(self: Arc<Self>, addr: EndpointAddr, first: Option<Connection>) -> std::pin::Pin<Box<dyn Future<Output = ()> + Send>> {
        Box::pin(async move {
            let mut conn = first;
            let mut silent = Instant::now();
            loop {
                if let Some(c) = conn.take() {
                    if self.until_closed(&c).await || closed_with(&c) == Some(REPLACED) {
                        return;
                    }
                    silent = Instant::now();
                }
                match self.clone().call(&addr).await {
                    Ok(c) => conn = Some(c),
                    Err(Refusal::Final(m)) => return self.log.log(Level::Warn, format!("Partage : {m}")),
                    Err(e) => {
                        if silent.elapsed() > FORGET {
                            return self.log.log(Level::Warn, format!("Partage : {}", e.text()));
                        }
                        if let (Refusal::NotDirect, Some(p)) = (&e, self.peers.lock().unwrap().get_mut(&addr.id)) {
                            p.state = LinkState::NotDirect;
                        }
                        tokio::time::sleep(RETRY).await;
                    }
                }
            }
        })
    }

    /// Cuts the links that no longer go straight, forgets the friends lost for too long, reads the
    /// setups they offer.
    async fn watch_links(self: Arc<Self>) {
        for n in 0u32.. {
            tokio::time::sleep(TICK).await;
            let mut ask = Vec::new();
            self.peers.lock().unwrap().retain(|id, p| {
                let conn = p.link.lock().unwrap().clone();
                match conn.as_ref().map(|c| (c, is_direct(c))) {
                    Some((c, Some(rtt))) => {
                        (p.rtt_ms, p.bad_since) = (Some(rtt.as_millis() as u32), None);
                        if n % SETUPS_EVERY == 0 {
                            ask.push((*id, c.clone(), p.card.token.clone()));
                        }
                    }
                    Some((c, None)) if p.bad_since.get_or_insert_with(Instant::now).elapsed() > INDIRECT_MAX => c.close(VarInt::from_u32(INDIRECT), b""),
                    _ => {}
                }
                p.bad_since.is_none_or(|t| t.elapsed() < FORGET)
            });
            for (id, conn, token) in ask {
                let me = self.clone();
                self.spawn(async move {
                    let Ok(bytes) = http::get(&conn, "/partage/setups", &token, SETUP_LIST_LIMIT).await else { return };
                    let Ok(setups) = serde_json::from_slice(&bytes) else { return };
                    if let Some(p) = me.peers.lock().unwrap().get_mut(&id) {
                        p.setups = setups;
                    }
                    me.publish();
                });
            }
            self.publish();
        }
    }
}
