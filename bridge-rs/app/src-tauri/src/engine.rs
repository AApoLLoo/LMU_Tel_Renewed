//! Orchestrates reading, sending, recording and UI state.

use crate::api::{ApiError, ServerApi};
use crate::config::Config;
use crate::convert::{self, cstr, scoring_for};
use crate::lap_queue::{LapQueue, run_uploader};
use crate::link::{LinkHandle, LinkStatus, spawn_link, ws_url};
use crate::log::LogSink;
use crate::race::{RaceTracker, StintTracker};
use crate::rates::{GAME_RETRY, Scheduler, UI};
use crate::recorder::LapRecorder;
use crate::track;
use lmu_reader::rest::{RestData, RestPoller};
use lmu_reader::{FrameStatus, GameSource, ReaderError, Snapshot};
use protocol::{BridgeMessage, DriverState, Field, Hello, PROTOCOL_VERSION, Presence, SessionKind, TrackUpload};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::watch;
use tokio::task::JoinHandle;
use ts_rs::TS;

const FRAME_WAIT: Duration = Duration::from_millis(200);
/// Without a new frame for this long, the game is considered gone and the source is reopened.
const NO_FRAMES: Duration = Duration::from_secs(2);
const QUEUE_MAX_BYTES: u64 = 500 * 1024 * 1024;
const REST_POLL: Duration = Duration::from_millis(100);
const TRACK_RETRY: Duration = Duration::from_secs(5);
const DEBUG_DUMP: Duration = Duration::from_secs(3);

pub type SourceFactory = Box<dyn Fn() -> Result<Box<dyn GameSource>, ReaderError> + Send>;

pub struct EngineParams {
    pub config: Config,
    pub token: String,
    pub username: String,
    pub laps_dir: PathBuf,
    pub lmu_rest_url: String,
}

#[derive(Serialize, TS, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum GameStatus {
    #[default]
    NotRunning,
    NoFrames,
    InMenu,
    OnTrack,
}

#[derive(Serialize, TS, Debug, Clone, PartialEq, Default)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ServerStatus {
    #[default]
    Connecting,
    Connected,
    Retrying { in_s: u32 },
    PresenceOnly,
    Unauthorized,
    Refused { message: String },
    Stopped,
}

#[derive(Serialize, TS, Debug, Clone, PartialEq, Default)]
pub struct DriverStatus {
    pub state: DriverState,
    pub active_driver: Option<String>,
    pub me_active: bool,
}

#[derive(Serialize, TS, Debug, Clone, PartialEq, Default)]
pub struct UiState {
    pub game: GameStatus,
    pub server: ServerStatus,
    pub driver: DriverStatus,
    pub position: Option<u32>,
    pub class_position: Option<u32>,
    pub class_name: Option<String>,
    pub lap: Option<u32>,
    pub stint_laps: Option<u32>,
    pub fuel_l: Option<f64>,
    pub ve_fraction: Option<f64>,
    pub last_lap_time: Option<f64>,
    pub last_lap_fuel: Option<f64>,
    pub track: Option<String>,
    pub session: Option<SessionKind>,
    pub record_laps: bool,
    #[ts(type = "number")]
    pub laps_pending: usize,
    #[ts(type = "number | null")]
    pub last_packet_age_ms: Option<u64>,
}

pub struct Engine {
    stop: Arc<AtomicBool>,
    ui: watch::Receiver<UiState>,
    tasks: Vec<JoinHandle<()>>,
}

impl Engine {
    /// Must be called inside a tokio runtime.
    pub fn start(source_factory: SourceFactory, p: EngineParams, log: LogSink) -> Engine {
        let stop = Arc::new(AtomicBool::new(false));
        let game_up = Arc::new(AtomicBool::new(false));
        let session_reset = Arc::new(AtomicBool::new(false));
        let (ui_tx, ui) = watch::channel(UiState { record_laps: p.config.record_laps, ..UiState::default() });
        let team_id = p.config.team_id.clone().unwrap_or_default();

        let hello = Hello { protocol_version: PROTOCOL_VERSION, bridge_version: env!("CARGO_PKG_VERSION").into(), team_id: team_id.clone(), token: p.token.clone() };
        let link = spawn_link(ws_url(&p.config.server_url), hello, p.username.clone(), log.clone());

        let queue = Arc::new(Mutex::new(LapQueue::open(p.laps_dir.clone(), QUEUE_MAX_BYTES)));
        if let Some(e) = queue.lock().unwrap().last_error() {
            log.error(format!("Enregistrement des tours désactivé : {e}"));
        }
        let (token_tx, token_rx) = watch::channel(Some(p.token.clone()));
        let uploader = tokio::spawn({
            let (q, api, log) = (queue.clone(), ServerApi::new(&p.config.server_url), log.clone());
            async move {
                let _keep_token_open = token_tx;
                run_uploader(q, api, token_rx, log).await
            }
        });

        let (track_tx, track_rx) = watch::channel(None);
        let track = tokio::spawn(run_track_uploader(track_rx, ServerApi::new(&p.config.server_url), p.token.clone(), team_id.clone(), log.clone()));

        let (rest_tx, rest_rx) = watch::channel(RestData::default());
        let rest = tokio::spawn({
            let (stop, game_up, session_reset) = (stop.clone(), game_up.clone(), session_reset.clone());
            let mut poller = RestPoller::new(&p.lmu_rest_url);
            async move {
                while !stop.load(Ordering::Relaxed) {
                    if session_reset.swap(false, Ordering::Relaxed) {
                        poller.reset_session();
                    }
                    if game_up.load(Ordering::Relaxed) {
                        let data = poller.poll(Instant::now()).await.clone();
                        rest_tx.send_replace(data);
                    }
                    tokio::time::sleep(REST_POLL).await;
                }
            }
        });

        let reader = Reader {
            factory: source_factory,
            link,
            rest: rest_rx,
            queue,
            ui: ui_tx,
            log,
            me: p.username,
            record_laps: p.config.record_laps,
            debug: p.config.debug,
            game_up,
            session_reset,
            track: track_tx,
            track_sent: false,
            tracker: RaceTracker::new(team_id),
        };
        let stop_flag = stop.clone();
        std::thread::Builder::new().name("lmu-reader".into()).spawn(move || reader.run(&stop_flag)).expect("reader thread");

        Engine { stop, ui, tasks: vec![uploader, rest, track] }
    }

    pub fn ui_state(&self) -> watch::Receiver<UiState> {
        self.ui.clone()
    }

    /// Stops every task. The reader thread exits within one frame wait; the link closes when it does.
    pub fn stop(self) {
        self.stop.store(true, Ordering::Relaxed);
        for t in &self.tasks {
            t.abort();
        }
    }
}

struct Reader {
    factory: SourceFactory,
    link: LinkHandle,
    rest: watch::Receiver<RestData>,
    queue: Arc<Mutex<LapQueue>>,
    ui: watch::Sender<UiState>,
    log: LogSink,
    me: String,
    record_laps: bool,
    debug: bool,
    game_up: Arc<AtomicBool>,
    session_reset: Arc<AtomicBool>,
    track: watch::Sender<Option<TrackUpload>>,
    /// The circuit of this session was handed to the uploader.
    track_sent: bool,
    tracker: RaceTracker,
}

/// Sends each circuit once, again while the server cannot be reached. The map also builds up from laps, so any refusal is final.
async fn run_track_uploader(mut rx: watch::Receiver<Option<TrackUpload>>, api: ServerApi, token: String, team: String, log: LogSink) {
    while rx.changed().await.is_ok() {
        let Some(t) = rx.borrow_and_update().clone() else { continue };
        while let Err(e) = api.upload_track(&token, &team, &t).await {
            match e {
                ApiError::Network(_) => tokio::time::sleep(TRACK_RETRY).await,
                ApiError::Server(404 | 405, _) => break, // a server older than this route
                e => {
                    log.warn(format!("Carte du circuit non envoyée : {e}"));
                    break;
                }
            }
        }
    }
}

#[derive(Default)]
struct Live {
    game: GameStatus,
    state: DriverState,
    field: Option<Field>,
    last_lap_time: Option<f64>,
    last_lap_fuel: Option<f64>,
    debug_last: std::collections::BTreeMap<&'static str, String>,
}

fn unix_now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

impl Reader {
    fn send(&self, live: &mut Live, kind: &'static str, m: BridgeMessage) {
        if self.debug {
            live.debug_last.insert(kind, serde_json::to_string(&m).unwrap_or_default());
        }
        // Full channel = link offline or slow: live data is dropped on purpose.
        let _ = self.link.tx.try_send(m);
    }

    fn run(mut self, stop: &AtomicBool) {
        let mut source: Option<Box<dyn GameSource>> = None;
        let mut next_open = Instant::now();
        let mut last_frame = Instant::now();
        let mut snap = Snapshot::new();
        let mut sched = Scheduler::default();
        let mut stints = StintTracker::default();
        let mut recorder = LapRecorder::default();
        let mut live = Live::default();
        let (mut last_ui, mut last_debug) = (Instant::now() - UI, Instant::now());

        while !stop.load(Ordering::Relaxed) {
            let now = Instant::now();
            match source.as_mut() {
                None => {
                    if now >= next_open {
                        next_open = now + GAME_RETRY;
                        match (self.factory)() {
                            Ok(s) => {
                                source = Some(s);
                                last_frame = now;
                                live.game = GameStatus::NoFrames;
                                self.log.info("Jeu détecté");
                            }
                            Err(ReaderError::GameNotRunning) => live.game = GameStatus::NotRunning,
                            Err(e) => {
                                live.game = GameStatus::NotRunning;
                                self.log.warn(format!("Lecture du jeu impossible : {e}"));
                            }
                        }
                    } else {
                        std::thread::sleep(Duration::from_millis(50));
                    }
                }
                Some(src) => match src.next_frame(&mut snap, FRAME_WAIT) {
                    Ok(FrameStatus::NewFrame) => {
                        last_frame = now;
                        self.on_frame(&snap, now, &mut sched, &mut stints, &mut recorder, &mut live);
                    }
                    Ok(_) if now.duration_since(last_frame) > NO_FRAMES => {
                        source = None;
                        next_open = now + GAME_RETRY;
                        live.game = GameStatus::NoFrames;
                        live.state = DriverState::Idle;
                    }
                    Ok(_) => {}
                    Err(e) => {
                        self.log.warn(format!("Lecture du jeu interrompue : {e}"));
                        source = None;
                        live.game = GameStatus::NotRunning;
                    }
                },
            }
            self.game_up.store(source.is_some(), Ordering::Relaxed);

            if now.duration_since(last_ui) >= UI {
                last_ui = now;
                self.publish_ui(&snap, &live);
            }
            if self.debug && now.duration_since(last_debug) >= DEBUG_DUMP {
                last_debug = now;
                for (k, v) in &live.debug_last {
                    self.log.debug(format!("{k}: {v}"));
                }
            }
        }
    }

    fn on_frame(&mut self, snap: &Snapshot, now: Instant, sched: &mut Scheduler, stints: &mut StintTracker, recorder: &mut LapRecorder, live: &mut Live) {
        let ev = self.tracker.update(snap, unix_now());
        live.state = ev.presence_state;
        live.game = if snap.player_index().is_some() { GameStatus::OnTrack } else { GameStatus::InMenu };
        if let Some(s) = ev.session_started {
            self.log.info(format!("Nouvelle session : {}", s.session_id));
            self.session_reset.store(true, Ordering::Relaxed);
            *stints = StintTracker::default();
            recorder.reset();
            self.track_sent = false;
            self.send(live, "session_started", BridgeMessage::SessionStarted(s));
        }
        let idx = snap.player_index();
        let driving = matches!(live.state, DriverState::Driving | DriverState::Pit);
        let driver_name = idx
            .and_then(|i| snap.telemetry(i))
            .and_then(|t| scoring_for(snap, t.mID))
            .map(|s| cstr(&{ s.mDriverName }))
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| self.me.clone());

        if let Some(lap) = ev.lap_completed {
            live.last_lap_time = lap.lap_time;
            live.last_lap_fuel = lap.fuel_used;
            if self.record_laps {
                if let Some(upload) = recorder.finish_lap(&lap, &driver_name) {
                    if let Err(e) = self.queue.lock().unwrap().push(&upload) {
                        self.log.error(format!("Tour {} non enregistré : {e}", lap.lap));
                    }
                }
            }
            self.send(live, "lap_completed", BridgeMessage::LapCompleted(lap));
        }
        if let (true, true, Some(i)) = (self.record_laps, driving, idx) {
            recorder.sample(snap, i);
        }

        let due = sched.due(now);
        if due.presence {
            let p = Presence {
                state: live.state,
                driver_name: driver_name.clone(),
                vehicle_index: idx.map(|i| i as u32),
                session_kind: convert::session_kind(snap.scoring_info().mSession),
            };
            self.send(live, "presence", BridgeMessage::Presence(p));
            self.send_track(snap);
        }
        let Some(i) = idx.filter(|_| driving) else {
            live.field = None;
            return;
        };
        if due.car {
            let car = convert::car(snap, &self.rest.borrow(), i);
            if let Some(car) = car {
                self.send(live, "car", BridgeMessage::Car(car));
            }
        }
        if due.field {
            let mut f = convert::field(snap);
            stints.apply(&mut f);
            live.field = Some(f.clone());
            self.send(live, "field", BridgeMessage::Field(f));
        }
        if due.env {
            let env = convert::env(&self.rest.borrow());
            self.send(live, "env", BridgeMessage::Env(env));
        }
    }

    /// Hands the game's circuit to the uploader, once per session, as soon as it matches where the cars are.
    fn send_track(&mut self, snap: &Snapshot) {
        if self.track_sent {
            return;
        }
        let info = snap.scoring_info();
        let track = cstr(&{ info.mTrackName });
        let rest = self.rest.borrow();
        let Some(map) = rest.track_map.as_ref().filter(|_| !track.is_empty()) else { return };
        let cars: Vec<_> = (0..snap.vehicle_count())
            .filter_map(|i| snap.vehicle_scoring(i))
            .map(|v| {
                let [x, _, z] = { v.mPos }.xyz();
                (x, z, v.mLapDist)
            })
            .collect();
        if let Some(points) = track::outline(map, info.mLapDist, &cars) {
            self.track.send_replace(Some(TrackUpload { track, points }));
            self.track_sent = true;
        }
    }

    fn publish_ui(&self, snap: &Snapshot, live: &Live) {
        let link = self.link.status.borrow().clone();
        let (server, active_driver, last_sent) = match link {
            LinkStatus::Connecting => (ServerStatus::Connecting, None, None),
            LinkStatus::Connected { active_driver, last_sent } => (ServerStatus::Connected, active_driver, last_sent),
            LinkStatus::Backoff { retry_in } => (ServerStatus::Retrying { in_s: retry_in.as_secs() as u32 }, None, None),
            LinkStatus::PresenceOnly { active_driver } => (ServerStatus::PresenceOnly, active_driver, None),
            LinkStatus::Unauthorized => (ServerStatus::Unauthorized, None, None),
            LinkStatus::Refused { message } => (ServerStatus::Refused { message }, None, None),
            LinkStatus::Stopped => (ServerStatus::Stopped, None, None),
        };
        let me_active = server == ServerStatus::Connected && active_driver.as_deref().is_none_or(|a| a == self.me);
        let telem = snap.player_index().and_then(|i| snap.telemetry(i)).filter(|_| live.game == GameStatus::OnTrack);
        let mine = live.field.as_ref().and_then(|f| f.vehicles.iter().find(|v| v.is_player));
        let info = snap.scoring_info();
        let on = live.game != GameStatus::NotRunning && live.game != GameStatus::NoFrames;
        self.ui.send_replace(UiState {
            game: live.game,
            server,
            driver: DriverStatus { state: live.state, active_driver, me_active },
            position: mine.and_then(|v| v.position),
            class_position: mine.and_then(|v| v.class_position),
            class_name: mine.map(|v| v.class.clone()),
            lap: telem.and_then(|t| u32::try_from(t.mLapNumber).ok()),
            stint_laps: mine.and_then(|v| v.stint_laps),
            fuel_l: telem.and_then(|t| convert::finite(t.mFuel)),
            ve_fraction: telem.and_then(|t| convert::finite(t.mVirtualEnergy as f64)),
            last_lap_time: live.last_lap_time,
            last_lap_fuel: live.last_lap_fuel,
            track: on.then(|| cstr(&{ info.mTrackName })).filter(|t| !t.is_empty()),
            session: on.then(|| convert::session_kind(info.mSession)),
            record_laps: self.record_laps,
            laps_pending: self.queue.lock().unwrap().pending().len(),
            last_packet_age_ms: last_sent.map(|t| t.elapsed().as_millis() as u64),
        });
    }
}
