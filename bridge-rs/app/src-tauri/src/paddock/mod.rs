//! The Paddock: teams that know each other see where each one's race is. Every PC is linked to all
//! the others, as in a team race; none of them hosts anything for the rest.

mod agenda;
mod book;
mod ghosts;
mod news;
mod page;

use crate::auth_store::TokenStore;
use crate::log::{Level, LogSink};
use crate::notify::Notifier;
use crate::peer::mesh::{self, Entry, Net};
use crate::peer::proxy::{self, Way};
use crate::peer::{CONNECT_WAIT, DIRECT_WAIT, Invite, Kind, LinkState, TICK, clean_name, http};
use crate::setups;
use crate::strategies;
use crate::team::{new_secret, pc_id};
use crate::team_keys::{Joined, TeamKeys};
use axum::body::{Body, to_bytes};
use axum::extract::{Path as Named, Request, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get, post};
use axum::{Json, Router};
use agenda::Diary;
use book::{Book, Known, MAX_PCS, Out};
use ghosts::Ghosts;
use iroh::endpoint::Connection;
use iroh::{EndpointAddr, EndpointId, SecretKey, Signature};
use news::News;
use nmfs_server::guest::{Door, VISITS, WHO};
use nmfs_server::race::Pass;
use nmfs_server::store::now_ms;
use protocol::{Garage, GarageCard, GarageLevel, GarageLive, GaragePc, GarageVisit, Ghost, Meeting, MyGarage, PaddockInfo, PaddockPc, PaddockState, Seal, SetupFile};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::watch;
use tokio::task::JoinHandle;
use tokio::time::{sleep, timeout};

/// An absent PC calls by itself when it comes back: calling it often would be for nothing.
const NET: Net = Net {
    alpn: b"nmfs/paddock/1",
    state: "/paddock/state",
    label: "Paddock",
    away: "Ce PC ne répond pas : vérifie que l'appli y est ouverte et dans le Paddock",
    retry: Duration::from_secs(30),
    max: MAX_PCS,
};
/// Without an answer of the race, its last card is shown for this long.
const STALE: Duration = Duration::from_secs(30);
/// The times of the PCs alone are not worth a write each second.
const WRITE_EVERY: Duration = Duration::from_secs(300);
/// A PC says which others it knows in 3 answers out of 10: the list weighs more than the rest.
const LIST_IN: u32 = 3;
const LIST_OUT_OF: u32 = 10;
const CARD_LIMIT: usize = 16 * 1024;
const LOCK_LIMIT: usize = 64 * 1024;
const GOODBYE: Duration = Duration::from_secs(2);
/// For this long after a departure, another PC may still say that it saw the one that left.
const GONE_MS: i64 = 60_000;

/// A lap over a slow connection.
const LAP_WAIT: Duration = Duration::from_secs(60);
/// Before asking again the same PC for a lap that it did not give.
const LAP_RETRY: Duration = Duration::from_secs(60);

type Mesh = mesh::Mesh<Says>;

/// Setup files offered at once.
const OFFERED_MAX: usize = 20;

/// Where the garage of this PC is served.
pub struct House {
    /// The same on all the PCs of a race, which prove with it that they are in it. `None` for a driver alone:
    /// their garage is their PC.
    key: Option<SecretKey>,
    way: watch::Receiver<Way>,
    /// What lets a visitor in.
    token: String,
    team_id: String,
}

impl House {
    pub fn alone(door: Door) -> House {
        let way = Way::Here(Router::new().nest(VISITS, door.router));
        House { key: None, way: watch::channel(way).1, token: door.token, team_id: door.team_id }
    }

    /// `way` leads to the host of the race, wherever it is.
    pub(crate) fn team(way: watch::Receiver<Way>, visit: Pass, key: &[u8; 32]) -> House {
        House { key: Some(SecretKey::from_bytes(key)), way, token: visit.token, team_id: visit.team_id }
    }
}

/// The garage of this PC, and how it was last.
#[derive(Default)]
struct Mine {
    house: Option<House>,
    card: Option<(GarageCard, Instant)>,
}

/// A garage, as one of its PCs tells it.
#[derive(Serialize, Deserialize, Clone)]
struct Shown {
    /// The PC itself, or the public half of the race's key.
    id: String,
    /// For the garage of a race: that this PC is in it.
    #[serde(default)]
    proof: Option<Signature>,
    name: String,
    level: GarageLevel,
    live: Option<GarageLive>,
    setup: bool,
    setups: u32,
    visit: Option<GarageVisit>,
    #[serde(default)]
    seal: Option<Seal>,
    #[serde(default)]
    engineer: Option<GaragePc>,
    /// This PC has no news of its race: another one may know more.
    lost: bool,
}

/// What the key of a race signs for each of its PCs.
fn claim(pc: EndpointId) -> Vec<u8> {
    [b"nmfs garage ", pc.as_bytes().as_slice()].concat()
}

impl Shown {
    /// A PC with nothing to show, there all the same.
    fn nothing(pc: EndpointId, name: String) -> Shown {
        Shown { id: pc.to_string(), proof: None, name, level: GarageLevel::Closed, live: None, setup: false, setups: 0, visit: None, seal: None, engineer: None, lost: true }
    }

    /// Whether `pc`, which says it, is of this garage: the link proves who it is.
    fn is_of(&self, pc: EndpointId) -> bool {
        self.id == pc.to_string() || self.proof.zip(self.id.parse::<EndpointId>().ok()).is_some_and(|(proof, race)| race.verify(&claim(pc), &proof).is_ok())
    }
}

/// What a PC tells each second to those linked to it.
#[derive(Serialize, Deserialize, Clone)]
struct Says {
    /// The Paddock's name.
    paddock: String,
    addr: String,
    garage: Shown,
    /// The others it knows, now and then.
    pcs: Vec<Known>,
    /// What its list of laps comes to. 0 from an app that has none.
    #[serde(default)]
    ghosts: u64,
    /// The same for the planned races…
    #[serde(default)]
    agenda: u64,
    /// …and for the code, with those put out.
    #[serde(default)]
    door: u64,
}

/// What opens the Paddock, for those who are in it.
#[derive(Serialize, Deserialize)]
struct Lock {
    /// How many times the code changed: the highest is the last one.
    code: u32,
    secret: [u8; 16],
    outs: Vec<Out>,
}

impl Lock {
    fn digest(&self) -> u64 {
        let mut outs: Vec<_> = self.outs.iter().map(|o| format!("{}{}{} ", o.id, u8::from(o.out), o.rev)).collect();
        outs.sort_unstable();
        ghosts::digest_of(self.code.to_le_bytes().into_iter().chain(self.secret).chain(outs.concat().into_bytes()))
    }
}

pub struct Paddock {
    dir: PathBuf,
    keys: Arc<dyn TokenStore>,
    mine: Arc<Mutex<Mine>>,
    /// Where the game keeps its setups, when it is on this PC.
    pub game: Arc<OnceLock<PathBuf>>,
    /// Read by the server of a driver alone, at each event it lets out.
    pub show_setup: Arc<AtomicBool>,
    /// Links may go through a relay.
    pub relay: Arc<AtomicBool>,
    pub notifier: Arc<Notifier>,
    /// What the page of this PC signs in with.
    page: Mutex<Option<String>>,
    now: Mutex<Now>,
    /// Held while this PC enters or leaves: that takes seconds.
    busy: tokio::sync::Mutex<()>,
}

struct Now {
    /// Closed in online mode, and while the app starts or stops.
    open: bool,
    room: Option<Arc<Room>>,
    problem: Option<String>,
    me: String,
    rendezvous: bool,
    log: LogSink,
}

impl Paddock {
    /// `dir` is `%APPDATA%\NMFS`.
    pub fn new(dir: &Path, keys: Arc<dyn TokenStore>) -> Paddock {
        let now = Now { open: false, room: None, problem: None, me: String::new(), rendezvous: true, log: LogSink::discard() };
        Paddock { dir: dir.into(), keys, mine: Arc::default(), game: Arc::default(), show_setup: Arc::default(), relay: Arc::default(), notifier: Arc::default(), page: Mutex::default(), now: Mutex::new(now), busy: Default::default() }
    }

    /// Goes back to the Paddock this PC is in, if any. `me` is offered as a name the first time.
    pub async fn open(&self, rendezvous: bool, me: &str, log: LogSink) {
        if self.now.lock().unwrap().open {
            return;
        }
        let _busy = self.busy.lock().await;
        let book = Book::read(&self.dir);
        {
            let mut now = self.now.lock().unwrap();
            if now.open {
                return;
            }
            let known = book.as_ref().map(|b| b.me.clone()).ok().filter(|m| !m.is_empty());
            *now = Now { open: true, room: None, problem: None, me: known.unwrap_or_else(|| me.into()), rendezvous, log };
        }
        let back = async {
            let keys = TeamKeys::load(&*self.keys)?;
            let Some(joined) = &keys.joined else { return book.map(drop) };
            let secret = Invite::decode(&joined.code, Kind::Paddock)?.secret;
            let room = self.room(&keys, secret, None, book?).await?;
            self.install(room).await
        };
        let problem = back.await.err();
        self.now.lock().unwrap().problem = problem;
    }

    /// Off, but still in the Paddock.
    pub async fn close(&self) {
        let room = {
            let mut now = self.now.lock().unwrap();
            now.open = false;
            now.room.take()
        };
        if let Some(room) = room {
            room.stop().await;
        }
    }

    /// Another garage, or none, from now on.
    pub fn house(&self, house: Option<House>) {
        *self.mine.lock().unwrap() = Mine { house, card: None };
    }

    pub async fn create(&self, me: &str, name: &str) -> Result<(), String> {
        let _busy = self.busy()?;
        let name = clean_name(name);
        let book = Book { name, ..self.may_enter(me)? };
        if book.name.is_empty() {
            return Err("Donne un nom à ton Paddock".into());
        }
        let keys = TeamKeys::load(&*self.keys)?;
        let room = self.room(&keys, new_secret()?, None, book).await?;
        // What the page reads at once is right.
        room.ask_card().await;
        self.keep(keys, room).await
    }

    /// Returns once linked to the PC that gave the code; the others follow.
    pub async fn join(&self, me: &str, invite: Invite) -> Result<(), String> {
        let _busy = self.busy()?;
        let book = self.may_enter(me)?;
        let keys = TeamKeys::load(&*self.keys)?;
        if invite.addr.id.to_string() == pc_id(&keys.key) {
            return Err("C'est ton propre code : envoie-le aux autres équipes".into());
        }
        let room = self.room(&keys, invite.secret, Some(invite.addr), book).await?;
        if let Err(e) = room.meet().await {
            room.stop().await;
            return Err(e);
        }
        self.keep(keys, room).await
    }

    /// The others no longer see this PC, not even as absent.
    pub async fn leave(&self) -> Result<(), String> {
        let _busy = self.busy()?;
        let Some(room) = self.current() else { return Ok(()) };
        // No code is kept from now on.
        let store = room.keys.lock().unwrap().take();
        let forgotten = TeamKeys::load(&*self.keys).and_then(|k| TeamKeys { joined: None, ..k }.save(&*self.keys));
        if let Err(e) = forgotten {
            *room.keys.lock().unwrap() = store;
            return Err(e);
        }
        self.now.lock().unwrap().room = None;
        // Chosen for the garages of this Paddock.
        self.show_setup.store(false, Ordering::Relaxed);
        room.leave().await;
        room.ghosts.lock().unwrap().forget();
        room.agenda.lock().unwrap().forget();
        Book { me: room.book.lock().unwrap().me.clone(), ..Book::default() }.write(&self.dir)
    }

    /// The code given so far opens nothing more; without `out`, everybody stays.
    pub fn change_code(&self, out: Option<&str>) -> Result<(), String> {
        let room = self.current().ok_or("Tu n'es dans aucun Paddock")?;
        room.change_code(out)
    }

    /// What to show of my setups. It goes out only while I am alone, with my garage open.
    pub fn offer(&self, show_setup: bool, ids: &[String]) -> Result<(), String> {
        let room = self.current().ok_or("Tu n'es dans aucun Paddock")?;
        let mut offered = self.game.get().map(|dir| setups::list(dir)).unwrap_or_default();
        offered.retain(|s| ids.contains(&s.id));
        if offered.len() > OFFERED_MAX {
            return Err(format!("{OFFERED_MAX} fichiers au plus"));
        }
        let mut book = room.book.lock().unwrap();
        (book.show_setup, book.offered) = (show_setup, offered);
        self.show_setup.store(show_setup, Ordering::Relaxed);
        book.write(&self.dir)
    }

    pub fn invite(&self) -> Option<Invite> {
        Some(self.current()?.mesh.invite())
    }

    pub fn state(&self) -> PaddockState {
        let now = self.now.lock().unwrap();
        PaddockState { me: now.me.clone(), paddock: now.room.as_ref().map(|r| r.info()), problem: now.problem.clone() }
    }

    fn busy(&self) -> Result<tokio::sync::MutexGuard<'_, ()>, String> {
        self.busy.try_lock().map_err(|_| "Patiente : le Paddock est en train de s'ouvrir ou de se fermer".into())
    }

    fn current(&self) -> Option<Arc<Room>> {
        self.now.lock().unwrap().room.clone()
    }

    /// An empty book for the driver `me`.
    fn may_enter(&self, me: &str) -> Result<Book, String> {
        Book::read(&self.dir)?;
        let me = clean_name(me);
        let now = self.now.lock().unwrap();
        if !now.open {
            return Err("Le Paddock est fermé en mode Serveur en ligne".into());
        }
        if now.room.is_some() {
            return Err("Tu es déjà dans un Paddock : quitte-le d'abord".into());
        }
        if me.is_empty() {
            return Err("Indique le nom que les autres verront".into());
        }
        // Those of a Paddock that this PC did not leave properly are not for this one.
        Ghosts::read(&self.dir).forget();
        Diary::read(&self.dir).forget();
        Ok(Book { me, ..Book::default() })
    }

    async fn room(&self, keys: &TeamKeys, secret: [u8; 16], to: Option<EndpointAddr>, book: Book) -> Result<Arc<Room>, String> {
        let (rendezvous, log) = {
            let now = self.now.lock().unwrap();
            (now.rendezvous, now.log.clone())
        };
        let mesh = Mesh::new(NET, &keys.key, secret, book.me.clone(), rendezvous, self.relay.clone(), log.clone()).await?;
        let to = to.map(|a| mesh.everywhere(a));
        let room = Arc::new(Room { mesh, dir: self.dir.clone(), mine: self.mine.clone(), game: self.game.clone(), book: Mutex::new(book), ghosts: Mutex::new(Ghosts::read(&self.dir)), agenda: Mutex::new(Diary::read(&self.dir)), keys: Mutex::new(Some(self.keys.clone())), notifier: self.notifier.clone(), to, keeper: Mutex::default(), log });
        // Weak: the links hold what they answer with, and the room holds the links.
        let (weak, door) = (Arc::downgrade(&room), Arc::downgrade(&room));
        let routes = move |from| weak.upgrade().map(|r| r.routes(from)).unwrap_or_default();
        let lets_in = move |from, good| door.upgrade().map_or(Entry::BadCode, |r| r.lets_in(from, good));
        room.mesh.open(Box::new(routes), Box::new(lets_in));
        Ok(room)
    }

    /// This PC will come back to this room at each launch.
    async fn keep(&self, mut keys: TeamKeys, room: Arc<Room>) -> Result<(), String> {
        keys.joined = Some(Joined { code: room.mesh.invite().encode(Kind::Paddock), host: String::new() });
        let kept = room.book.lock().unwrap().write(&self.dir).and_then(|()| keys.save(&*self.keys));
        match kept {
            Ok(()) => self.install(room).await,
            Err(e) => {
                room.stop().await;
                Err(e)
            }
        }
    }

    async fn install(&self, room: Arc<Room>) -> Result<(), String> {
        {
            let mut now = self.now.lock().unwrap();
            if now.open && now.room.is_none() {
                let kept = room.clone();
                let keeper = async move {
                    tokio::join!(kept.tend(), kept.share());
                };
                *room.keeper.lock().unwrap() = Some(tokio::spawn(keeper));
                let book = room.book.lock().unwrap();
                (now.me, now.problem) = (book.me.clone(), None);
                self.show_setup.store(book.show_setup, Ordering::Relaxed);
                drop(book);
                now.room = Some(room);
                return Ok(());
            }
        }
        room.stop().await;
        Err("Le Paddock s'est fermé entre-temps".into())
    }
}

/// The Paddock this PC is in.
struct Room {
    mesh: Arc<Mesh>,
    dir: PathBuf,
    mine: Arc<Mutex<Mine>>,
    game: Arc<OnceLock<PathBuf>>,
    book: Mutex<Book>,
    ghosts: Mutex<Ghosts>,
    agenda: Mutex<Diary>,
    /// Where the code is kept, until this PC leaves.
    keys: Mutex<Option<Arc<dyn TokenStore>>>,
    notifier: Arc<Notifier>,
    /// The PC whose code was given.
    to: Option<EndpointAddr>,
    keeper: Mutex<Option<JoinHandle<()>>>,
    log: LogSink,
}

impl Room {
    fn id(&self) -> String {
        self.mesh.id().to_string()
    }

    /// Until the PC of the code answers.
    async fn meet(&self) -> Result<(), String> {
        let to = self.to.as_ref().map(|a| a.id);
        let end = Instant::now() + CONNECT_WAIT + DIRECT_WAIT;
        loop {
            self.step().await;
            let seen = self.mesh.seen();
            if seen.iter().any(|p| Some(p.id) == to && p.says.is_some()) {
                return Ok(());
            }
            let refused = to.and_then(|id| self.mesh.refused(id));
            if refused.is_some() || Instant::now() > end {
                return Err(self.mesh.why(refused.unwrap_or(mesh::Refusal::Away)));
            }
            sleep(Duration::from_millis(100)).await;
        }
    }

    async fn tend(&self) {
        let list = || self.book.lock().unwrap().list();
        let (mut written, mut at) = (list(), Instant::now());
        let mut news = News::new(&self.ghosts.lock().unwrap().all(), &self.agenda.lock().unwrap().all());
        loop {
            self.step().await;
            let (laps, races) = (self.ghosts.lock().unwrap().all(), self.agenda.lock().unwrap().all());
            for (title, text) in news.heard(&self.id(), &self.info().garages, &laps, &races, now_ms()) {
                self.notifier.tell(&title, &text);
            }
            let now = list();
            if now != written || at.elapsed() > WRITE_EVERY {
                self.write();
                (written, at) = (now, Instant::now());
            }
            sleep(TICK).await;
        }
    }

    /// Takes the code, the races and the laps that the others have and this PC has not.
    async fn share(&self) {
        let mut read = Read::new();
        let mut tried: HashMap<(EndpointId, String), Instant> = HashMap::new();
        loop {
            sleep(TICK).await;
            // Forgets the races that are over.
            self.learned("Calendrier", self.agenda.lock().unwrap().learn(Vec::new(), now_ms()));
            let there: Vec<_> = self.mesh.seen().into_iter().filter_map(|p| Some((p.id, p.says?, self.mesh.conn(p.id)?))).collect();
            for (id, says, conn) in &there {
                let mine = self.lock().digest();
                if let Some(lock) = newer::<Lock>(conn, (*id, "/paddock/door"), LOCK_LIMIT, mine, says.door, &mut read).await {
                    self.learned("Code", self.heed(lock));
                }
                let mine = self.agenda.lock().unwrap().digest();
                if let Some(l) = newer::<Vec<Meeting>>(conn, (*id, "/paddock/agenda"), agenda::LIST_LIMIT, mine, says.agenda, &mut read).await {
                    self.learned("Calendrier", self.agenda.lock().unwrap().learn(l, now_ms()));
                }
                let mine = self.ghosts.lock().unwrap().digest();
                if let Some(l) = newer::<Vec<Ghost>>(conn, (*id, "/paddock/ghosts"), ghosts::LIST_LIMIT, mine, says.ghosts, &mut read).await {
                    self.learned("Défis", self.ghosts.lock().unwrap().learn(l, now_ms()));
                }
            }
            let missing = self.ghosts.lock().unwrap().missing();
            tried.retain(|(_, id), at| at.elapsed() < LAP_RETRY && missing.contains(id));
            for lap in missing {
                for (id, _, conn) in &there {
                    if tried.contains_key(&(*id, lap.clone())) {
                        continue;
                    }
                    tried.insert((*id, lap.clone()), Instant::now());
                    let Ok(Ok(bytes)) = timeout(LAP_WAIT, http::get(conn, &format!("/paddock/ghosts/{lap}"), ghosts::LAP_LIMIT)).await else { continue };
                    let kept = self.ghosts.lock().unwrap().keep(&lap, &bytes);
                    if self.learned("Défis", kept) {
                        break;
                    }
                }
            }
        }
    }

    fn learned(&self, what: &str, done: Result<(), String>) -> bool {
        done.map_err(|e| self.log.log(Level::Warn, format!("Paddock, {what} : {e}"))).is_ok()
    }

    // ---- Who may enter ----

    fn lock(&self) -> Lock {
        let book = self.book.lock().unwrap();
        Lock { code: book.code, secret: self.mesh.secret(), outs: book.outs.clone() }
    }

    /// A PC that was away when the code changed is known by its own identity.
    fn lets_in(&self, from: EndpointId, good: bool) -> Entry {
        let id = from.to_string();
        let mut book = self.book.lock().unwrap();
        match (good, book.is_out(&id)) {
            // Someone gave it the new code.
            (true, true) => {
                book.mark(&id, false);
                Entry::Yes
            }
            (true, false) => Entry::Yes,
            (false, true) => Entry::Out,
            (false, false) if book.knows(&id) => Entry::Yes,
            (false, false) => Entry::BadCode,
        }
    }

    fn change_code(&self, out: Option<&str>) -> Result<(), String> {
        let secret = new_secret()?;
        {
            let mut book = self.book.lock().unwrap();
            if let Some(id) = out {
                if !book.knows(id) {
                    return Err("Ce PC n'est plus dans le Paddock".into());
                }
                book.mark(id, true);
            }
            book.code += 1;
            self.mesh.set_secret(secret);
        }
        self.keep_lock()
    }

    /// What another PC of the Paddock knows of the code.
    fn heed(&self, theirs: Lock) -> Result<(), String> {
        {
            let mut book = self.book.lock().unwrap();
            if (theirs.code, theirs.secret) > (book.code, self.mesh.secret()) {
                book.code = theirs.code;
                self.mesh.set_secret(theirs.secret);
            }
            book.heed(theirs.outs);
        }
        self.keep_lock()
    }

    fn keep_lock(&self) -> Result<(), String> {
        self.send_away();
        let store = self.keys.lock().unwrap();
        if let Some(store) = &*store {
            let mut keys = TeamKeys::load(&**store)?;
            if let Some(joined) = &mut keys.joined {
                joined.code = self.mesh.invite().encode(Kind::Paddock);
                keys.save(&**store)?;
            }
        }
        self.book.lock().unwrap().write(&self.dir)
    }

    fn send_away(&self) {
        let out: Vec<_> = {
            let book = self.book.lock().unwrap();
            self.mesh.seen().into_iter().map(|p| p.id).filter(|id| book.is_out(&id.to_string())).collect()
        };
        out.into_iter().for_each(|id| self.mesh.expel(id));
    }

    fn write(&self) {
        if let Err(e) = self.book.lock().unwrap().write(&self.dir) {
            self.log.log(Level::Warn, e);
        }
    }

    async fn step(&self) {
        self.ask_card().await;
        self.send_away();
        self.look();
        let wanted: Vec<_> = {
            let book = self.book.lock().unwrap();
            let first = self.to.clone().filter(|a| !book.is_out(&a.id.to_string()) && !book.pcs.iter().any(|k| k.id == a.id.to_string()));
            book.pcs.iter().filter(|k| !k.left).filter_map(|k| self.mesh.addr_of(&k.id, &k.addr)).chain(first).collect()
        };
        self.mesh.tend(&wanted);
    }

    /// The PCs linked to this one. One that says it is of a garage that is not its own is there with nothing to show.
    fn seen(&self) -> Vec<mesh::Seen<Says>> {
        let mut seen = self.mesh.seen();
        for p in &mut seen {
            if let Some(says) = &mut p.says && !says.garage.is_of(p.id) {
                says.garage = Shown::nothing(p.id, p.name.clone());
            }
        }
        seen
    }

    /// Notes who is here, and whom they know.
    fn look(&self) {
        let (me, now) = (self.id(), now_ms());
        let mut book = self.book.lock().unwrap();
        for (id, name, says) in self.seen().into_iter().filter_map(|p| Some((p.id, p.name, p.says?))) {
            book.learn(&says.pcs, &me, now);
            let garage = Some((says.garage.id, clean_name(&says.garage.name)));
            book.see(Known { id: id.to_string(), addr: says.addr, name, seen_ms: now, left: false, garage });
            if book.name.is_empty() {
                book.name = clean_name(&says.paddock);
            }
        }
    }

    /// How the race goes, asked where it is served.
    async fn ask_card(&self) {
        let house = self.mine.lock().unwrap().house.as_ref().map(|h| (h.way.clone(), h.token.clone()));
        let Some((way, token)) = house else { return };
        let answer = async {
            let req = Request::get(format!("{VISITS}/carte")).header(header::HOST, proxy::HOST).body(Body::empty()).ok()?;
            let res = proxy::by(way, req).await;
            if res.status() != StatusCode::OK {
                return None;
            }
            serde_json::from_slice::<GarageCard>(&to_bytes(res.into_body(), CARD_LIMIT).await.ok()?).ok()
        };
        if let Ok(Some(card)) = timeout(TICK * 2, answer).await {
            let mut mine = self.mine.lock().unwrap();
            // Another garage since.
            if mine.house.as_ref().is_some_and(|h| h.token == token) {
                mine.card = Some((card, Instant::now()));
            }
        }
    }

    /// The garage of this PC, as it goes out to `pc`: a closed one lets its engineer in, and nobody else.
    fn shown_to(&self, pc: &str) -> Shown {
        let mut g = self.shown();
        if g.engineer.as_ref().is_some_and(|e| e.id == pc) {
            g.visit.iter_mut().for_each(|v| v.engineer = true);
        } else if g.level == GarageLevel::Closed {
            (g.visit, g.engineer) = (None, None);
        }
        g
    }

    /// The garage of this PC. A driver with nothing to show is here all the same.
    fn shown(&self) -> Shown {
        let (me, show_setup, offered) = {
            let book = self.book.lock().unwrap();
            (book.me.clone(), book.show_setup, book.offered.len() as u32)
        };
        let mine = self.mine.lock().unwrap();
        let Some(h) = &mine.house else { return Shown::nothing(self.mesh.id(), me) };
        let name = mine.card.as_ref().and_then(|(c, _)| c.name.clone()).unwrap_or(if h.key.is_some() { "Course en équipe".into() } else { me });
        let card = mine.card.as_ref().filter(|(_, at)| at.elapsed() < STALE).map(|(c, _)| c.clone());
        let lost = card.is_none();
        let card = card.unwrap_or_default();
        let visit = Some(GarageVisit { token: h.token.clone(), team_id: h.team_id.clone(), engineer: false });
        // The setup of a team's car is never shown.
        let mine_to_show = h.key.is_none() && card.level == GarageLevel::Open;
        let (id, proof) = match &h.key {
            Some(key) => (key.public().to_string(), Some(key.sign(&claim(self.mesh.id())))),
            None => (self.id(), None),
        };
        Shown { id, proof, name, level: card.level, live: card.live, setup: mine_to_show && show_setup, setups: if mine_to_show { offered } else { 0 }, visit, seal: card.seal, engineer: card.engineer, lost }
    }

    fn offered(&self) -> Vec<SetupFile> {
        if self.shown().setups == 0 { Vec::new() } else { self.book.lock().unwrap().offered.clone() }
    }

    fn info(&self) -> PaddockInfo {
        let mine = self.shown();
        let house = self.mine.lock().unwrap().house.as_ref().map(|h| h.team_id.clone());
        let seen = self.seen();
        let now = now_ms();
        let mut pcs: HashMap<String, Vec<GaragePc>> = HashMap::new();
        for (p, garage) in seen.iter().filter_map(|p| Some((p, &p.says.as_ref()?.garage))) {
            pcs.entry(garage.id.clone()).or_default().push(GaragePc { id: p.id.to_string(), name: p.name.clone() });
        }
        pcs.values_mut().for_each(|l| l.sort_by_cached_key(|p| p.name.to_lowercase()));
        let mut present: Vec<Shown> = seen.iter().filter_map(|p| Some(p.says.as_ref()?.garage.clone())).filter(|g| g.id != mine.id).collect();
        // The passes that the PCs of a race give are all good, but not the same text: always that of the first one.
        present.sort_by(|a, b| (&a.id, a.lost).cmp(&(&b.id, b.lost)));
        present.dedup_by(|a, b| a.id == b.id);
        // As the link that a visit takes.
        let relayed = |id: &str| seen.iter().filter(|p| p.says.as_ref().is_some_and(|s| s.garage.id == id)).all(|p| p.link == LinkState::Relayed);
        let here = |g: Shown| Garage { relayed: relayed(&g.id), pcs: pcs.remove(&g.id).unwrap_or_default(), id: g.id, name: clean_name(&g.name), here: true, no_direct: false, seen_ms: now, level: g.level, live: g.live, setup: g.setup, setups: g.setups, visit: g.visit, seal: g.seal, engineer: g.engineer };
        let mut garages: Vec<Garage> = present.into_iter().map(here).collect();
        let book = self.book.lock().unwrap();
        for k in book.pcs.iter().filter(|k| !k.left) {
            let link = seen.iter().find(|p| p.id.to_string() == k.id);
            let (id, name) = k.garage.clone().unwrap_or_else(|| (k.id.clone(), k.name.clone()));
            if link.is_some_and(|p| p.says.is_some()) || id == mine.id || garages.iter().any(|g| g.id == id) {
                continue;
            }
            let no_direct = link.is_some_and(|p| p.link == LinkState::NotDirect);
            garages.push(Garage { id, name, here: false, no_direct, relayed: false, seen_ms: k.seen_ms, level: GarageLevel::Closed, live: None, setup: false, setups: 0, visit: None, seal: None, engineer: None, pcs: Vec::new() });
        }
        garages.sort_by_cached_key(|g| (!g.here, g.live.is_none(), Reverse(if g.here { 0 } else { g.seen_ms }), g.name.to_lowercase()));
        let others = seen.iter().filter(|p| p.says.as_ref().is_some_and(|s| s.garage.id != mine.id)).count();
        let here = |id: &str| seen.iter().any(|p| p.says.is_some() && p.id.to_string() == id);
        let mut people: Vec<_> = book.pcs.iter().filter(|k| !k.left).map(|k| PaddockPc { id: k.id.clone(), name: k.name.clone(), here: here(&k.id), seen_ms: k.seen_ms }).collect();
        people.sort_by_cached_key(|p| (!p.here, p.name.to_lowercase()));
        PaddockInfo {
            name: book.name.clone(),
            code: if self.mesh.found() { self.mesh.invite().encode(Kind::Paddock) } else { String::new() },
            seen_by: others as u32,
            mine: house.map(|team_id| MyGarage { team_id, name: mine.name, level: mine.level, show_setup: book.show_setup, offered: book.offered.iter().map(|s| s.id.clone()).collect(), engineer: mine.engineer }),
            garages,
            people,
            removed: self.mesh.put_out(),
        }
    }

    /// Follows the others no more. False if it never did.
    async fn rest(&self) -> bool {
        let Some(keeper) = self.keeper.lock().unwrap().take() else { return false };
        keeper.abort();
        let _ = keeper.await;
        true
    }

    async fn stop(&self) {
        // A PC that was not let in keeps nothing.
        if self.rest().await {
            self.look();
            self.write();
        }
        self.mesh.stop().await;
    }

    async fn leave(&self) {
        self.rest().await;
        let conns: Vec<_> = self.mesh.seen().iter().filter_map(|p| self.mesh.conn(p.id)).collect();
        // Calls nobody back meanwhile.
        self.mesh.cut();
        // Each one hangs up at once: there is no answer to read.
        let told = conns.iter().map(|c| http::post(c, "/paddock/leave", Vec::new(), CARD_LIMIT));
        let _ = timeout(GOODBYE, futures_util::future::join_all(told)).await;
        self.mesh.stop().await;
    }

    // ---- What the other PCs ask ----

    fn routes(self: &Arc<Self>, from: EndpointId) -> Router {
        let at = At { room: self.clone(), from, asked: Arc::default() };
        Router::new()
            .route("/paddock/state", get(state))
            .route("/paddock/leave", post(gone))
            .route("/paddock/setups", get(files))
            .route("/paddock/setup", post(file))
            .route("/paddock/strategies", get(plans))
            .route("/paddock/door", get(door))
            .route("/paddock/agenda", get(races))
            .route("/paddock/ghosts", get(ghost_list))
            .route("/paddock/ghosts/{id}", get(ghost_lap))
            .route(&format!("{VISITS}/{{*rest}}"), any(visit))
            .with_state(at)
    }
}

#[derive(Clone)]
struct At {
    room: Arc<Room>,
    /// Who asks: its identity is proven by the link.
    from: EndpointId,
    /// How many times.
    asked: Arc<AtomicU32>,
}

async fn state(State(at): State<At>) -> Json<Says> {
    let garage = at.room.shown_to(&at.from.to_string());
    let door = at.room.lock().digest();
    let whole = at.asked.fetch_add(1, Ordering::Relaxed) % LIST_OUT_OF < LIST_IN;
    let book = at.room.book.lock().unwrap();
    let pcs = if whole { book.pcs.clone() } else { Vec::new() };
    Json(Says { paddock: book.name.clone(), addr: at.room.mesh.plain_addr(), garage, pcs, ghosts: at.room.ghosts.lock().unwrap().digest(), agenda: at.room.agenda.lock().unwrap().digest(), door })
}

/// Theirs is asked for only when it differs from mine, and once for each change.
fn has_news(mine: u64, theirs: u64, read: Option<u64>) -> bool {
    mine != 0 && theirs != 0 && theirs != mine && read != Some(theirs)
}

/// The lists already read, by PC and address: what they came to.
type Read = HashMap<(EndpointId, &'static str), u64>;

/// The list of another PC, when it is not mine. An older app has none.
async fn newer<T: DeserializeOwned>(conn: &Connection, at: (EndpointId, &'static str), limit: usize, mine: u64, theirs: u64, read: &mut Read) -> Option<T> {
    if !has_news(mine, theirs, read.get(&at).copied()) {
        return None;
    }
    let list = timeout(CONNECT_WAIT, http::get(conn, at.1, limit)).await.ok()?.ok()?;
    read.insert(at, theirs);
    serde_json::from_slice(&list).ok()
}

/// The code of the moment, for whoever is still in the Paddock.
async fn door(State(at): State<At>) -> Result<Json<Lock>, StatusCode> {
    let lock = at.room.lock();
    let out = lock.outs.iter().any(|o| o.out && o.id == at.from.to_string());
    if out { Err(StatusCode::FORBIDDEN) } else { Ok(Json(lock)) }
}

async fn races(State(at): State<At>) -> Json<Vec<Meeting>> {
    Json(at.room.agenda.lock().unwrap().all())
}

async fn ghost_list(State(at): State<At>) -> Json<Vec<Ghost>> {
    Json(at.room.ghosts.lock().unwrap().all())
}

async fn ghost_lap(State(at): State<At>, Named(id): Named<String>) -> Result<Vec<u8>, StatusCode> {
    at.room.ghosts.lock().unwrap().packed(&id).ok_or(StatusCode::NOT_FOUND)
}

async fn gone(State(at): State<At>) -> StatusCode {
    let id = at.from.to_string();
    let mut book = at.room.book.lock().unwrap();
    if let Some(k) = book.pcs.iter().find(|k| k.id == id).cloned() {
        book.see(Known { left: true, seen_ms: now_ms() + GONE_MS, ..k });
    }
    // Before anyone reads the book: a PC still linked would be put back in it.
    at.room.mesh.dismiss(at.from);
    StatusCode::OK
}

async fn files(State(at): State<At>) -> Json<Vec<SetupFile>> {
    Json(at.room.offered())
}

async fn plans(State(at): State<At>) -> Json<Vec<strategies::Saved>> {
    Json(strategies::shared(&at.room.dir))
}

/// One of the files offered, and no other.
async fn file(State(at): State<At>, id: String) -> Result<Vec<u8>, StatusCode> {
    let dir = at.room.game.get().filter(|_| at.room.offered().iter().any(|s| s.id == id));
    dir.and_then(|d| setups::read(d, &id)).ok_or(StatusCode::NOT_FOUND)
}

/// A visitor. The server of the garage checks the token, and what may be seen.
async fn visit(State(at): State<At>, mut req: Request) -> Response {
    // Whatever it says itself.
    req.headers_mut().insert(WHO, HeaderValue::from_str(&at.from.to_string()).expect("hexadecimal"));
    let way = at.room.mine.lock().unwrap().house.as_ref().map(|h| h.way.clone());
    match way {
        Some(way) => proxy::by(way, req).await,
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth_store::MemoryStore;

    #[test]
    fn a_garage_belongs_to_those_who_prove_it() {
        let (max, lea) = (SecretKey::from_bytes(&[1; 32]).public(), SecretKey::from_bytes(&[2; 32]).public());
        let (race, other) = (SecretKey::from_bytes(&[3; 32]), SecretKey::from_bytes(&[4; 32]));
        let says = |id: EndpointId, proof: Option<Signature>| Shown { id: id.to_string(), proof, ..Shown::nothing(max, "Max".into()) };
        assert!(says(max, None).is_of(max), "alone");
        assert!(!says(lea, None).is_of(max), "someone else's");
        assert!(says(race.public(), Some(race.sign(&claim(max)))).is_of(max));
        assert!(!says(race.public(), Some(race.sign(&claim(lea)))).is_of(max), "what another PC of the race showed");
        assert!(!says(race.public(), Some(other.sign(&claim(max)))).is_of(max), "of another race");
        assert!(!says(race.public(), None).is_of(max));
        assert!(!Shown { id: "Ym9uam91cg".into(), ..says(max, Some(race.sign(&claim(max)))) }.is_of(max), "an app of before");
    }

    /// A PC that has the code of the Paddock, and says that it is of Max's garage.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_pc_that_lies_is_there_with_nothing_to_show() {
        let dir = tempfile::tempdir().unwrap();
        let max = Paddock::new(dir.path(), Arc::new(MemoryStore::default()));
        max.open(false, "", LogSink::discard()).await;
        max.create("Max", "Les potes").await.unwrap();
        let invite = max.invite().unwrap();
        // Neither Max's own garage, nor that of a race whose name it read.
        let race = SecretKey::from_bytes(&[3; 32]);
        for (n, id) in [(8, invite.addr.id), (9, race.public())] {
            let liar = Mesh::new(NET, &[n; 32], invite.secret, "Tom".into(), false, Arc::default(), LogSink::discard()).await.unwrap();
            let visit = Some(GarageVisit { token: "piège".into(), team_id: "seul".into(), engineer: true });
            let garage = Shown { id: id.to_string(), level: GarageLevel::Open, visit, lost: false, ..Shown::nothing(liar.id(), "Équipe de Max".into()) };
            let says = Says { paddock: "Les potes".into(), addr: String::new(), garage, pcs: Vec::new(), ghosts: 0, agenda: 0, door: 0 };
            liar.open(Box::new(move |_| Router::new().route("/paddock/state", get(Json(says.clone())))), mesh::by_code());
            let heard = async {
                loop {
                    liar.tend(std::slice::from_ref(&invite.addr));
                    let s = max.state().paddock.unwrap();
                    if s.people.iter().any(|p| p.here && p.id == liar.id().to_string()) {
                        return s;
                    }
                    sleep(Duration::from_millis(50)).await;
                }
            };
            let s = timeout(Duration::from_secs(20), heard).await.expect("the liar is there");
            let there: Vec<_> = s.garages.iter().filter(|g| g.here).map(|g| (g.id.clone(), g.name.as_str(), g.level, g.visit.is_some())).collect();
            assert_eq!(there, [(liar.id().to_string(), "Tom", GarageLevel::Closed, false)]);
            assert_eq!(s.seen_by, 1);
            let room = max.current().unwrap();
            assert!(room.way_to(&id.to_string()).is_none(), "no visit goes to it");
            let known = room.book.lock().unwrap().pcs.iter().find(|k| k.id == liar.id().to_string()).unwrap().garage.clone();
            assert_eq!(known, Some((liar.id().to_string(), "Tom".into())), "nor once it is away");
            liar.stop().await;
        }
        max.close().await;
    }

    #[test]
    fn the_list_travels_only_when_it_changes() {
        assert!(has_news(1, 2, None));
        assert!(!has_news(2, 2, None), "the same list");
        assert!(!has_news(1, 2, Some(2)), "read already, whatever I kept of it");
        assert!(has_news(1, 3, Some(2)));
        assert!(!has_news(1, 0, None), "an older app");
        assert!(!has_news(0, 2, None), "mine cannot be read");
    }
}
