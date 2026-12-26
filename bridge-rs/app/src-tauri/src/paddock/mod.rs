//! The Paddock: teams that know each other see where each one's race is. Every PC is linked to all
//! the others, as in a team race; none of them hosts anything for the rest.

mod book;
mod ghosts;
mod page;

use crate::auth_store::TokenStore;
use crate::log::{Level, LogSink};
use crate::notify::Notifier;
use crate::peer::mesh::{self, Net};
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
use book::{Book, Known, MAX_PCS};
use ghosts::Ghosts;
use iroh::{EndpointAddr, EndpointId};
use nmfs_server::guest::{Door, VISITS, WHO};
use nmfs_server::race::Pass;
use nmfs_server::store::now_ms;
use protocol::{Garage, GarageCard, GarageLevel, GarageLive, GaragePc, GarageVisit, Ghost, MyGarage, PaddockInfo, PaddockState, Seal, SetupFile};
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
    /// The same on all the PCs of a race. `None` for a driver alone: this PC's own identity.
    id: Option<String>,
    way: watch::Receiver<Way>,
    /// What lets a visitor in.
    token: String,
    team_id: String,
}

impl House {
    pub fn alone(door: Door) -> House {
        let way = Way::Here(Router::new().nest(VISITS, door.router));
        House { id: None, way: watch::channel(way).1, token: door.token, team_id: door.team_id }
    }

    /// `way` leads to the host of the race, wherever it is.
    pub(crate) fn team(way: watch::Receiver<Way>, visit: Pass, garage: String) -> House {
        House { id: Some(garage), way, token: visit.token, team_id: visit.team_id }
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
    id: String,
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
        let mut keys = TeamKeys::load(&*self.keys)?;
        keys.joined = None;
        keys.save(&*self.keys)?;
        self.now.lock().unwrap().room = None;
        // Chosen for the garages of this Paddock.
        self.show_setup.store(false, Ordering::Relaxed);
        room.leave().await;
        room.ghosts.lock().unwrap().forget();
        Book { me: room.book.lock().unwrap().me.clone(), ..Book::default() }.write(&self.dir)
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
        Ok(Book { me, ..Book::default() })
    }

    async fn room(&self, keys: &TeamKeys, secret: [u8; 16], to: Option<EndpointAddr>, book: Book) -> Result<Arc<Room>, String> {
        let (rendezvous, log) = {
            let now = self.now.lock().unwrap();
            (now.rendezvous, now.log.clone())
        };
        let mesh = Mesh::new(NET, &keys.key, secret, book.me.clone(), rendezvous, self.relay.clone(), log.clone()).await?;
        let to = to.map(|a| mesh.everywhere(a));
        let room = Arc::new(Room { mesh, dir: self.dir.clone(), mine: self.mine.clone(), game: self.game.clone(), book: Mutex::new(book), ghosts: Mutex::new(Ghosts::read(&self.dir)), to, keeper: Mutex::default(), log });
        // Weak: the links hold what they answer with, and the room holds the links.
        let weak = Arc::downgrade(&room);
        room.mesh.open(Box::new(move |from| weak.upgrade().map(|r| r.routes(from)).unwrap_or_default()));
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
        loop {
            self.step().await;
            let now = list();
            if now != written || at.elapsed() > WRITE_EVERY {
                self.write();
                (written, at) = (now, Instant::now());
            }
            sleep(TICK).await;
        }
    }

    /// Takes the laps that the others have and this PC has not.
    async fn share(&self) {
        let mut read: HashMap<EndpointId, u64> = HashMap::new();
        let mut tried: HashMap<(EndpointId, String), Instant> = HashMap::new();
        loop {
            sleep(TICK).await;
            let there: Vec<_> = self.mesh.seen().into_iter().filter_map(|p| Some((p.id, p.says?.ghosts, self.mesh.conn(p.id)?))).collect();
            for (id, theirs, conn) in &there {
                let mine = self.ghosts.lock().unwrap().digest();
                if !has_news(mine, *theirs, read.get(id).copied()) {
                    continue;
                }
                let Ok(Ok(list)) = timeout(CONNECT_WAIT, http::get(conn, "/paddock/ghosts", ghosts::LIST_LIMIT)).await else { continue };
                read.insert(*id, *theirs);
                self.learned(serde_json::from_slice::<Vec<Ghost>>(&list).map_err(|e| e.to_string()).and_then(|l| self.ghosts.lock().unwrap().learn(l, now_ms())));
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
                    if self.learned(kept) {
                        break;
                    }
                }
            }
        }
    }

    fn learned(&self, done: Result<(), String>) -> bool {
        done.map_err(|e| self.log.log(Level::Warn, format!("Défis du Paddock : {e}"))).is_ok()
    }

    fn write(&self) {
        if let Err(e) = self.book.lock().unwrap().write(&self.dir) {
            self.log.log(Level::Warn, e);
        }
    }

    async fn step(&self) {
        self.ask_card().await;
        self.look();
        let wanted: Vec<_> = {
            let book = self.book.lock().unwrap();
            let first = self.to.clone().filter(|a| !book.pcs.iter().any(|k| k.id == a.id.to_string()));
            book.pcs.iter().filter(|k| !k.left).filter_map(|k| self.mesh.addr_of(&k.id, &k.addr)).chain(first).collect()
        };
        self.mesh.tend(&wanted);
    }

    /// Notes who is here, and whom they know.
    fn look(&self) {
        let (me, now) = (self.id(), now_ms());
        let mut book = self.book.lock().unwrap();
        for (id, name, says) in self.mesh.seen().into_iter().filter_map(|p| Some((p.id, p.name, p.says?))) {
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
        let Some(h) = &mine.house else { return Shown { id: self.id(), name: me, level: GarageLevel::Closed, live: None, setup: false, setups: 0, visit: None, seal: None, engineer: None, lost: true } };
        let name = mine.card.as_ref().and_then(|(c, _)| c.name.clone()).unwrap_or(if h.id.is_some() { "Course en équipe".into() } else { me });
        let card = mine.card.as_ref().filter(|(_, at)| at.elapsed() < STALE).map(|(c, _)| c.clone());
        let lost = card.is_none();
        let card = card.unwrap_or_default();
        let visit = Some(GarageVisit { token: h.token.clone(), team_id: h.team_id.clone(), engineer: false });
        // The setup of a team's car is never shown.
        let mine_to_show = h.id.is_none() && card.level == GarageLevel::Open;
        Shown { id: h.id.clone().unwrap_or_else(|| self.id()), name, level: card.level, live: card.live, setup: mine_to_show && show_setup, setups: if mine_to_show { offered } else { 0 }, visit, seal: card.seal, engineer: card.engineer, lost }
    }

    fn offered(&self) -> Vec<SetupFile> {
        if self.shown().setups == 0 { Vec::new() } else { self.book.lock().unwrap().offered.clone() }
    }

    fn info(&self) -> PaddockInfo {
        let mine = self.shown();
        let house = self.mine.lock().unwrap().house.as_ref().map(|h| h.team_id.clone());
        let seen = self.mesh.seen();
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
        PaddockInfo {
            name: book.name.clone(),
            code: if self.mesh.found() { self.mesh.invite().encode(Kind::Paddock) } else { String::new() },
            seen_by: others as u32,
            mine: house.map(|team_id| MyGarage { team_id, name: mine.name, level: mine.level, show_setup: book.show_setup, offered: book.offered.iter().map(|s| s.id.clone()).collect(), engineer: mine.engineer }),
            garages,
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
    let whole = at.asked.fetch_add(1, Ordering::Relaxed) % LIST_OUT_OF < LIST_IN;
    let book = at.room.book.lock().unwrap();
    let pcs = if whole { book.pcs.clone() } else { Vec::new() };
    Json(Says { paddock: book.name.clone(), addr: at.room.mesh.plain_addr(), garage, pcs, ghosts: at.room.ghosts.lock().unwrap().digest() })
}

/// Theirs is asked for only when it differs from mine, and once for each change.
fn has_news(mine: u64, theirs: u64, read: Option<u64>) -> bool {
    mine != 0 && theirs != 0 && theirs != mine && read != Some(theirs)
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
