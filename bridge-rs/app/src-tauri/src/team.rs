//! A team race from PC to PC: one PC hosts the team's server, the others reach it through a direct
//! encrypted link. For the rest of a member's app, it is a server on their own PC.

use crate::log::{Level, LogSink};
use crate::share::proxy::{self, Link};
use crate::share::{CONNECT_WAIT, DIRECT_WAIT, HELLO_LIMIT, INDIRECT_MAX, Invite, Kind, LinkState, NOT_DIRECT, RETRY, TICK, clean_name, closed_with, http, is_direct, wait_direct};
use fbt_server::embedded::{Members, Pass};
use iroh::endpoint::{Connection, VarInt, default_relay_mode, presets};
use iroh::{Endpoint, EndpointAddr, EndpointId, RelayMode, RelayUrl, SecretKey};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tokio::net::TcpListener;
use tokio::sync::watch;
use tokio::task::JoinSet;
use ts_rs::TS;

/// Changes when two versions of the app no longer understand each other.
const ALPN: &[u8] = b"nmfs/equipe/1";
/// PCs linked to the host.
const MAX_PCS: usize = 15;
/// Kept from one launch to the next when free: the site's settings belong to its address.
pub const PORT: u16 = 47801;

// Why a link was closed, told to the other end. 0 is an app that quits: it may come back.
const BAD_CODE: u32 = 1;
const FULL: u32 = 2;
const INDIRECT: u32 = 3;
const REPLACED: u32 = 4;
const NAME_TAKEN: u32 = 5;
const ENDED: u32 = 6;

#[derive(Serialize, TS, Debug, Clone, PartialEq)]
pub struct Pc {
    pub id: String,
    pub name: String,
    pub link: LinkState,
    pub rtt_ms: Option<u32>,
}

/// The team race as this PC sees it.
#[derive(Serialize, TS, Debug, Clone, PartialEq, Default)]
pub struct TeamLink {
    pub hosting: bool,
    /// To send to the team. Empty until the rendezvous answers.
    pub code: String,
    /// The PCs linked to this one: the whole team at the host's, the host alone at a member's.
    pub pcs: Vec<Pc>,
    /// Why the host is not there, when it is known.
    pub problem: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Hello {
    secret: [u8; 16],
    name: String,
}

#[derive(Serialize, Deserialize)]
struct Welcome {
    host: String,
    pass: Pass,
}

pub fn new_secret<const N: usize>() -> Result<[u8; N], String> {
    let mut secret = [0; N];
    getrandom::fill(&mut secret).map_err(|e| format!("Course en équipe impossible : {e}"))?;
    Ok(secret)
}

/// How the other PCs see the PC of this key.
pub fn pc_id(key: &[u8; 32]) -> String {
    SecretKey::from_bytes(key).public().to_string()
}

async fn endpoint(key: &[u8; 32], rendezvous: bool, udp_port: u16) -> Result<Endpoint, String> {
    let relay = if rendezvous { default_relay_mode() } else { RelayMode::Disabled };
    let builder = Endpoint::builder(presets::Minimal).secret_key(SecretKey::from_bytes(key)).relay_mode(relay).alpns(vec![ALPN.to_vec()]);
    let failed = |e: String| format!("Course en équipe impossible : {e}");
    let builder = if udp_port == 0 { builder } else { builder.bind_addr((Ipv4Addr::UNSPECIFIED, udp_port)).map_err(|e| failed(e.to_string()))? };
    builder.bind().await.map_err(|e| failed(e.to_string()))
}

fn close(conn: &Connection, code: u32) {
    conn.close(VarInt::from_u32(code), b"");
}

/// The travel time of a direct link. Cuts a link that stays indirect.
fn check(conn: &Connection, bad_since: &mut Option<Instant>) -> Option<u32> {
    let rtt = is_direct(conn).map(|d| d.as_millis() as u32);
    if rtt.is_some() {
        *bad_since = None;
    } else if bad_since.get_or_insert_with(Instant::now).elapsed() > INDIRECT_MAX {
        close(conn, INDIRECT);
    }
    rtt
}

// ---- The host ----

pub struct HostConfig {
    /// Who this PC is: the code stays good as long as the key and the secret are the same.
    pub key: [u8; 32],
    pub secret: [u8; 16],
    pub name: String,
    pub members: Members,
    /// False in tests: addresses are given directly, and the host comes back at the same port.
    pub rendezvous: bool,
    /// 0: any.
    pub udp_port: u16,
    pub log: LogSink,
}

struct Linked {
    name: String,
    /// `None` while the PC is away.
    conn: Option<Connection>,
    rtt_ms: Option<u32>,
    bad_since: Option<Instant>,
}

struct HostInner {
    endpoint: Endpoint,
    secret: Mutex<[u8; 16]>,
    name: String,
    members: Members,
    rendezvous: bool,
    log: LogSink,
    pcs: Mutex<BTreeMap<EndpointId, Linked>>,
    state: watch::Sender<TeamLink>,
    tasks: Mutex<JoinSet<()>>,
}

pub struct Host(Arc<HostInner>);

impl Host {
    /// Does not wait for the Internet: the race runs on this PC meanwhile.
    pub async fn start(c: HostConfig) -> Result<Host, String> {
        let inner = Arc::new(HostInner {
            endpoint: endpoint(&c.key, c.rendezvous, c.udp_port).await?,
            secret: Mutex::new(c.secret),
            name: c.name,
            members: c.members,
            rendezvous: c.rendezvous,
            log: c.log,
            pcs: Mutex::default(),
            state: watch::Sender::default(),
            tasks: Mutex::default(),
        });
        inner.publish();
        inner.spawn(inner.clone().accept());
        inner.spawn(inner.clone().watch_links());
        Ok(Host(inner))
    }

    pub fn invite(&self) -> Invite {
        self.0.invite()
    }

    pub fn state(&self) -> watch::Receiver<TeamLink> {
        self.0.state.subscribe()
    }

    /// The old code opens nothing more, and the linked PCs are sent away.
    pub fn new_code(&self, secret: [u8; 16]) {
        *self.0.secret.lock().unwrap() = secret;
        for pc in std::mem::take(&mut *self.0.pcs.lock().unwrap()).into_values() {
            pc.conn.inspect(|c| close(c, BAD_CODE));
        }
        self.0.publish();
    }

    /// `ended`: the race is over, not only this app.
    pub async fn stop(self, ended: bool) {
        let me = self.0;
        me.tasks.lock().unwrap().abort_all();
        if ended {
            me.pcs.lock().unwrap().values().filter_map(|p| p.conn.as_ref()).for_each(|c| close(c, ENDED));
        }
        let _ = tokio::time::timeout(TICK * 3, me.endpoint.close()).await;
    }
}

impl HostInner {
    fn invite(&self) -> Invite {
        Invite { addr: self.endpoint.addr(), secret: *self.secret.lock().unwrap() }
    }

    fn spawn(&self, task: impl Future<Output = ()> + Send + 'static) {
        let mut tasks = self.tasks.lock().unwrap();
        while tasks.try_join_next().is_some() {}
        tasks.spawn(task);
    }

    fn publish(&self) {
        let invite = self.invite();
        let ready = !self.rendezvous || invite.addr.relay_urls().next().is_some();
        let link = |p: &Linked| if p.conn.is_some() { LinkState::Direct } else { LinkState::Connecting };
        let next = TeamLink {
            hosting: true,
            code: if ready { invite.encode(Kind::Team) } else { String::new() },
            pcs: self.pcs.lock().unwrap().iter().map(|(id, p)| Pc { id: id.to_string(), name: p.name.clone(), link: link(p), rtt_ms: p.rtt_ms }).collect(),
            problem: None,
        };
        set(&self.state, next);
    }

    async fn accept(self: Arc<Self>) {
        while let Some(incoming) = self.endpoint.accept().await {
            let me = self.clone();
            self.spawn(async move {
                let Ok(Ok(conn)) = tokio::time::timeout(CONNECT_WAIT, async { incoming.await }).await else { return };
                if let Err(code) = me.welcome(&conn).await {
                    return close(&conn, code);
                }
                http::serve(conn.clone(), me.members.router()).await;
                conn.closed().await;
                me.lost(&conn);
            });
        }
    }

    /// Checks the code and gives the PC its account. The error tells it why not.
    async fn welcome(&self, conn: &Connection) -> Result<(), u32> {
        let hello = tokio::time::timeout(DIRECT_WAIT + CONNECT_WAIT, async {
            let (send, mut recv) = conn.accept_bi().await.ok()?;
            Some((send, serde_json::from_slice::<Hello>(&recv.read_to_end(HELLO_LIMIT).await.ok()?).ok()?))
        });
        let (mut send, hello) = hello.await.ok().flatten().ok_or(BAD_CODE)?;
        let good = || hello.secret == *self.secret.lock().unwrap();
        if !good() {
            return Err(BAD_CODE);
        }
        if !wait_direct(conn).await {
            return Err(INDIRECT);
        }
        let id = conn.remote_id();
        let name = clean_name(&hello.name);
        // SQLite compares names the same way.
        let same = |n: &str| n.eq_ignore_ascii_case(&name);
        let free = |pcs: &BTreeMap<EndpointId, Linked>| !name.is_empty() && !same(&self.name) && !pcs.iter().any(|(k, p)| *k != id && same(&p.name));
        if !free(&self.pcs.lock().unwrap()) {
            return Err(NAME_TAKEN);
        }
        let pass = self.members.enroll(&id.to_string(), &name).await.map_err(|e| {
            self.log.log(Level::Warn, format!("Équipe : {name} n'a pas pu entrer : {e}"));
            0u32 // it tries again
        })?;
        {
            let mut pcs = self.pcs.lock().unwrap();
            // The code may have changed, or the name been taken, while the PC was let in.
            if !good() {
                return Err(BAD_CODE);
            }
            if !free(&pcs) {
                return Err(NAME_TAKEN);
            }
            if !pcs.contains_key(&id) && pcs.values().filter(|p| p.conn.is_some()).count() >= MAX_PCS {
                return Err(FULL);
            }
            let old = pcs.insert(id, Linked { name: name.clone(), conn: Some(conn.clone()), rtt_ms: None, bad_since: None });
            old.and_then(|p| p.conn).inspect(|c| close(c, REPLACED));
        }
        self.log.log(Level::Info, format!("Équipe : {name} est relié"));
        self.publish();
        let welcome = serde_json::to_vec(&Welcome { host: self.name.clone(), pass }).expect("welcome serializes");
        if send.write_all(&welcome).await.is_ok() {
            let _ = send.finish();
        }
        Ok(())
    }

    fn lost(&self, conn: &Connection) {
        {
            let mut pcs = self.pcs.lock().unwrap();
            let Some(p) = pcs.get_mut(&conn.remote_id()) else { return };
            if p.conn.as_ref().is_none_or(|c| c.stable_id() != conn.stable_id()) {
                return; // already replaced
            }
            (p.conn, p.rtt_ms) = (None, None);
            self.log.log(Level::Info, format!("Équipe : {} n'est plus relié", p.name));
        }
        self.publish();
    }

    /// Also catches the address of the rendezvous, known some time after the start.
    async fn watch_links(self: Arc<Self>) {
        loop {
            tokio::time::sleep(TICK).await;
            for p in self.pcs.lock().unwrap().values_mut() {
                if let Some(c) = &p.conn {
                    p.rtt_ms = check(c, &mut p.bad_since);
                }
            }
            self.publish();
        }
    }
}

fn set(state: &watch::Sender<TeamLink>, next: TeamLink) {
    state.send_if_modified(|s| {
        let changed = *s != next;
        *s = next;
        changed
    });
}

// ---- A member ----

/// What a member keeps to come back.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Entry {
    pub host: String,
    pub pass: Pass,
}

pub struct MemberConfig {
    pub key: [u8; 32],
    pub invite: Invite,
    pub name: String,
    /// From an earlier time: the app then starts without waiting for the host.
    pub entry: Option<Entry>,
    pub site_dir: PathBuf,
    /// Tried first; any free port if it is taken.
    pub port: u16,
    pub rendezvous: bool,
    pub log: LogSink,
}

struct MemberInner {
    endpoint: Endpoint,
    /// The host, by every rendezvous: its own may have changed since the code was made.
    host: EndpointAddr,
    invite: Invite,
    name: String,
    entry: Mutex<Entry>,
    link: Link,
    state: watch::Sender<TeamLink>,
    log: LogSink,
}

pub struct Member {
    /// The address of the race on this PC.
    pub origin: String,
    inner: Arc<MemberInner>,
    _tasks: JoinSet<()>,
}

enum Refusal {
    /// Trying again may work.
    Away,
    NotDirect,
    Final(String),
}

impl Refusal {
    fn closed(code: Option<u32>) -> Refusal {
        match code {
            Some(BAD_CODE) => Refusal::Final("Ce code n'est plus bon : demande le code actuel".into()),
            Some(FULL) => Refusal::Final(format!("La course est complète ({} PC)", MAX_PCS + 1)),
            Some(NAME_TAKEN) => Refusal::Final("Ce nom est déjà pris dans l'équipe : choisis-en un autre".into()),
            Some(INDIRECT) => Refusal::NotDirect,
            _ => Refusal::Away,
        }
    }

    fn text(self) -> String {
        match self {
            Refusal::Away => "L'hôte ne répond pas : vérifie que sa course est ouverte".into(),
            Refusal::NotDirect => NOT_DIRECT.into(),
            Refusal::Final(m) => m,
        }
    }
}

async fn call(endpoint: &Endpoint, host: &EndpointAddr, secret: [u8; 16], name: &str) -> Result<(Connection, Entry), Refusal> {
    let Ok(Ok(conn)) = tokio::time::timeout(CONNECT_WAIT, endpoint.connect(host.clone(), ALPN)).await else { return Err(Refusal::Away) };
    if !wait_direct(&conn).await {
        close(&conn, INDIRECT);
        return Err(Refusal::NotDirect);
    }
    let hello = serde_json::to_vec(&Hello { secret, name: name.into() }).expect("hello serializes");
    let answer = tokio::time::timeout(CONNECT_WAIT, async {
        let (mut send, mut recv) = conn.open_bi().await.ok()?;
        send.write_all(&hello).await.ok()?;
        send.finish().ok()?;
        serde_json::from_slice::<Welcome>(&recv.read_to_end(HELLO_LIMIT).await.ok()?).ok()
    });
    match answer.await {
        Ok(Some(w)) => Ok((conn, Entry { host: clean_name(&w.host), pass: w.pass })),
        _ => Err(Refusal::closed(closed_with(&conn))),
    }
}

impl Member {
    /// The first time, returns once linked to the host.
    pub async fn start(c: MemberConfig) -> Result<Member, String> {
        let endpoint = endpoint(&c.key, c.rendezvous, 0).await?;
        let r = Self::open(c, endpoint.clone()).await;
        if r.is_err() {
            endpoint.close().await;
        }
        r
    }

    async fn open(c: MemberConfig, endpoint: Endpoint) -> Result<Member, String> {
        let name = clean_name(&c.name);
        if name.is_empty() {
            return Err("Indique ton nom de pilote".into());
        }
        if c.invite.addr.id == endpoint.id() {
            return Err("C'est le code de ton propre PC : envoie-le à ton équipe".into());
        }
        let mut host = c.invite.addr.clone();
        if c.rendezvous {
            host = default_relay_mode().relay_map().urls::<Vec<RelayUrl>>().into_iter().fold(host, EndpointAddr::with_relay_url);
        }
        let (conn, entry) = match c.entry {
            Some(e) => (None, e),
            None => {
                let (conn, e) = call(&endpoint, &host, c.invite.secret, &name).await.map_err(Refusal::text)?;
                (Some(conn), e)
            }
        };
        let listener = match TcpListener::bind((Ipv4Addr::LOCALHOST, c.port)).await {
            Ok(l) => l,
            Err(_) => TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.map_err(|e| e.to_string())?,
        };
        let origin = format!("http://{}", listener.local_addr().map_err(|e| e.to_string())?);
        let link = Link::default();
        let page = proxy::whole(link.clone(), &c.site_dir, &origin);
        let inner = Arc::new(MemberInner { endpoint, host, invite: c.invite, name, entry: Mutex::new(entry), link, state: watch::Sender::default(), log: c.log });
        inner.publish(LinkState::Connecting, None, None);
        let mut tasks = JoinSet::new();
        tasks.spawn(async move {
            let _ = axum::serve(listener, page).await;
        });
        tasks.spawn(inner.clone().keep(conn));
        Ok(Member { origin, inner, _tasks: tasks })
    }

    /// What the host gave last.
    pub fn entry(&self) -> Entry {
        self.inner.entry.lock().unwrap().clone()
    }

    pub fn host_id(&self) -> String {
        self.inner.host.id.to_string()
    }

    pub fn state(&self) -> watch::Receiver<TeamLink> {
        self.inner.state.subscribe()
    }

    pub async fn stop(mut self) {
        self._tasks.shutdown().await;
        let _ = tokio::time::timeout(TICK * 3, self.inner.endpoint.close()).await;
    }
}

impl MemberInner {
    fn publish(&self, link: LinkState, rtt_ms: Option<u32>, problem: Option<String>) {
        let host = Pc { id: self.host.id.to_string(), name: self.entry.lock().unwrap().host.clone(), link, rtt_ms };
        set(&self.state, TeamLink { hosting: false, code: self.invite.encode(Kind::Team), pcs: vec![host], problem });
    }

    /// Stays linked to the host, and waits for it when it is away.
    async fn keep(self: Arc<Self>, mut conn: Option<Connection>) {
        let mut ended = false;
        loop {
            if let Some(c) = conn.take() {
                self.log.log(Level::Info, format!("Équipe : relié à {}", self.entry.lock().unwrap().host));
                *self.link.lock().unwrap() = Some(c.clone());
                let mut bad_since = None;
                let mut rtt = check(&c, &mut bad_since);
                loop {
                    self.publish(LinkState::Direct, rtt, None);
                    tokio::select! {
                        _ = c.closed() => break,
                        _ = tokio::time::sleep(TICK) => rtt = check(&c, &mut bad_since),
                    }
                }
                *self.link.lock().unwrap() = None;
                let why = closed_with(&c);
                ended = why == Some(ENDED);
                self.log.log(Level::Warn, String::from(if ended { "Équipe : l'hôte a terminé la course" } else { "Équipe : liaison coupée avec l'hôte" }));
                if let Refusal::Final(m) = Refusal::closed(why) {
                    return self.publish(LinkState::Connecting, None, Some(m));
                }
                if why == Some(REPLACED) {
                    return self.publish(LinkState::Connecting, None, Some("Cette course est ouverte dans une autre fenêtre de l'appli".into()));
                }
            }
            self.publish(LinkState::Connecting, None, ended.then(|| "L'hôte a terminé la course".into()));
            match call(&self.endpoint, &self.host, self.invite.secret, &self.name).await {
                Ok((c, entry)) => {
                    *self.entry.lock().unwrap() = entry;
                    conn = Some(c);
                }
                Err(Refusal::Final(m)) => {
                    self.log.log(Level::Warn, format!("Équipe : {m}"));
                    return self.publish(LinkState::Connecting, None, Some(m));
                }
                Err(Refusal::NotDirect) => {
                    self.publish(LinkState::NotDirect, None, None);
                    tokio::time::sleep(RETRY).await;
                }
                Err(Refusal::Away) => tokio::time::sleep(RETRY).await,
            }
        }
    }
}
