use nmfs_bridge_lib::config::Config;
use nmfs_bridge_lib::engine::{Engine, EngineParams, GameStatus, SourceFactory, UiState};
use nmfs_bridge_lib::log::LogSink;
use futures_util::StreamExt;
use lmu_reader::testing::SnapBuilder;
use lmu_reader::{FrameStatus, GameSource, ReaderError, ReplaySource, Snapshot};
use protocol::{BridgeMessage, DriverState};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::net::TcpListener;
use tokio_tungstenite::accept_async;
use tokio_tungstenite::tungstenite::Message;

const FPS: u64 = 60;

/// 3 s of driving at 60 frames/s; lap 1 → 2 halfway, 3 m per frame, fuel going down.
fn race_frames() -> Vec<Snapshot> {
    let mut b = SnapBuilder::new();
    b.session(10, false).speed_ms(50.0);
    (0..3 * FPS)
        .map(|i| {
            let lap = if i < 90 { 1 } else { 2 };
            b.lap(lap).fuel(60.0 - i as f64 * 0.01).lap_dist((i % 90) as f64 * 3.0);
            b.snapshot()
        })
        .collect()
}

fn params(server: String, laps_dir: std::path::PathBuf) -> EngineParams {
    EngineParams {
        config: Config { team_id: Some("nmfs".into()), record_laps: true, server_url: server, ..Config::default() },
        token: "jwt".into(),
        username: "Max".into(),
        laps_dir,
        lmu_rest_url: "http://127.0.0.1:9".into(),
    }
}

/// Fake team server: accepts one bridge and records every message type it receives.
async fn fake_server() -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let got = Arc::new(Mutex::new(Vec::new()));
    let g = got.clone();
    tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        let mut ws = accept_async(stream).await.unwrap();
        while let Some(Ok(m)) = ws.next().await {
            if let Message::Text(t) = m {
                let msg: BridgeMessage = serde_json::from_str(&t).unwrap();
                let v = serde_json::to_value(&msg).unwrap();
                g.lock().unwrap().push(v["t"].as_str().unwrap().to_string());
            }
        }
    });
    (url, got)
}

fn factory_once(frames: Vec<Snapshot>) -> SourceFactory {
    let frames = Mutex::new(Some(frames));
    Box::new(move || match frames.lock().unwrap().take() {
        Some(f) => Ok(Box::new(ReplaySource::from_snapshots(f, Duration::from_millis(1000 / FPS))) as Box<dyn GameSource>),
        None => Err(ReaderError::GameNotRunning),
    })
}

#[tokio::test(flavor = "multi_thread")]
async fn sends_expected_rates_and_records_lap() {
    let (url, got) = fake_server().await;
    let dir = tempfile::tempdir().unwrap();
    let engine = Engine::start(factory_once(race_frames()), params(url, dir.path().into()), LogSink::discard());
    tokio::time::sleep(Duration::from_millis(3600)).await;
    engine.stop();
    let got = got.lock().unwrap();
    let count: HashMap<&str, usize> = got.iter().fold(HashMap::new(), |mut m, t| {
        *m.entry(t.as_str()).or_default() += 1;
        m
    });
    assert_eq!(got.first().map(String::as_str), Some("hello"));
    let c = |k| count.get(k).copied().unwrap_or(0);
    assert!((50..=70).contains(&c("car")), "car: {count:?}");
    assert!((5..=8).contains(&c("field")), "field: {count:?}");
    assert!(c("env") >= 1, "env: {count:?}");
    assert!((2..=4).contains(&c("presence")), "presence: {count:?}");
    assert_eq!(c("session_started"), 1, "{count:?}");
    assert_eq!(c("lap_completed"), 1, "{count:?}");
    let queued = std::fs::read_dir(dir.path()).unwrap().filter_map(Result::ok).filter(|e| e.path().extension().is_some_and(|x| x == "json")).count();
    assert_eq!(queued, 1, "lap file not queued");
}

#[tokio::test(flavor = "multi_thread")]
async fn sends_the_circuit_from_the_garage() {
    use wiremock::matchers::{header, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};
    let http = MockServer::start().await;
    // A square of 4 km; the car stands near its corner, 100 m into the lap.
    let side = |i: i32| match i / 100 {
        0 => (i * 10, 0),
        1 => (1000, (i - 100) * 10),
        2 => (1000 - (i - 200) * 10, 1000),
        _ => (0, 1000 - (i - 300) * 10),
    };
    let map: Vec<_> = (0..400).map(side).map(|(x, z)| serde_json::json!({"type": 0, "x": x, "y": 0, "z": z})).chain([serde_json::json!({"type": 1, "x": 3, "y": 0, "z": 4})]).collect();
    Mock::given(method("GET")).and(path("/rest/watch/trackmap")).respond_with(ResponseTemplate::new(200).set_body_json(map)).mount(&http).await;
    Mock::given(method("POST"))
        .and(path("/api/teams/nmfs/track"))
        .and(header("authorization", "Bearer jwt"))
        .respond_with(ResponseTemplate::new(200))
        .expect(2)
        .mount(&http)
        .await;
    let mut b = SnapBuilder::new();
    b.session(10, false).set_info(|i| {
        i.mLapDist = 4000.0;
        i.mTrackName[0] = b'M' as _;
    }).set_scoring(0, |s| {
        s.mInGarageStall = true;
        s.mLapDist = 100.0;
        s.mPos = lmu_reader::bindings::TelemVect3::from_xyz([0.0, 0.0, 5.0]);
    });
    let mut frames: Vec<Snapshot> = (0..2 * FPS).map(|_| b.snapshot()).collect();
    // Then it leaves and goes through the three sectors (LMU calls the last one 0).
    // The circuit goes out once a second: the last sector lasts long enough for two more turns, one of which sends.
    for (sector, dist, seconds) in [(1, 110.0, 0.5), (2, 120.0, 0.5), (0, 130.0, 2.5)] {
        b.set_scoring(0, |s| {
            s.mInGarageStall = false;
            s.mSector = sector;
            s.mLapDist = dist;
        });
        frames.extend((0..(FPS as f64 * seconds) as u64).map(|_| b.snapshot()));
    }
    let dir = tempfile::tempdir().unwrap();
    let engine = Engine::start(factory_once(frames), EngineParams { lmu_rest_url: http.uri(), ..params(http.uri(), dir.path().into()) }, LogSink::discard());
    let sent = async || -> Vec<protocol::TrackUpload> {
        http.received_requests().await.unwrap().iter().filter(|r| r.url.path() == "/api/teams/nmfs/track").map(|r| r.body_json().unwrap()).collect()
    };
    let limit = Instant::now() + Duration::from_secs(20);
    while sent().await.len() < 2 && Instant::now() < limit {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    // The next turn sends nothing more.
    tokio::time::sleep(Duration::from_millis(1200)).await;
    engine.stop();
    let sent = sent().await;
    assert_eq!(sent.iter().map(|t| t.sectors_m).collect::<Vec<_>>(), [None, Some([115.0, 125.0])]);
    let body = &sent[0];
    assert_eq!(body.pit, [[3.0, 4.0]]);
    assert!(!body.track.is_empty());
    let line = body.points[0];
    assert!(line.d < 10.0 && line.x.abs() < 1.0 && (line.z - 105.0).abs() < 11.0, "{line:?}");
}

#[tokio::test(flavor = "multi_thread")]
async fn sends_past_laps_and_garage_data() {
    use futures_util::SinkExt;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};
    let game = MockServer::start().await;
    let lap = |driver: &str, total: u32, time: f64| serde_json::json!({"carClass": "GT3", "driverName": driver, "lapTime": time, "pitting": false, "sectorTime1": 27.0, "sectorTime2": 66.0, "slotID": 0, "totalLaps": total, "vehicleName": "NMFS #59"});
    let history = serde_json::json!({"0": [lap("Lea", 2, 104.0), lap("Max V", 3, 103.0), lap("Max V", 4, -1.0), lap("Max V", 5, 102.0)]});
    Mock::given(method("GET")).and(path("/rest/watch/standings/history")).respond_with(ResponseTemplate::new(200).set_body_json(history)).mount(&game).await;
    // The server says who drives: past laps are only taken from that driver.
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let got = Arc::new(Mutex::new(Vec::<BridgeMessage>::new()));
    let g = got.clone();
    tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        let mut ws = accept_async(stream).await.unwrap();
        ws.send(Message::text(serde_json::json!({"t": "welcome", "active_driver": "Max"}).to_string())).await.unwrap();
        while let Some(Ok(m)) = ws.next().await {
            if let Message::Text(t) = m {
                g.lock().unwrap().push(serde_json::from_str(&t).unwrap());
            }
        }
    });
    // In the garage, on lap 4 of the game's count: lap 4 is still to be driven.
    let mut b = SnapBuilder::new();
    b.session(1, false).lap(4).set_info(|i| i.mInRealtime = false).set_scoring(0, |s| {
        for (c, n) in s.mDriverName.iter_mut().zip(b"Max V") {
            *c = *n as _;
        }
    });
    let frames = (0..3 * FPS).map(|_| b.snapshot()).collect();
    let dir = tempfile::tempdir().unwrap();
    let engine = Engine::start(factory_once(frames), EngineParams { lmu_rest_url: game.uri(), ..params(url, dir.path().into()) }, LogSink::discard());
    tokio::time::sleep(Duration::from_millis(3200)).await;
    engine.stop();
    let got = got.lock().unwrap();
    let past: Vec<_> = got.iter().filter_map(|m| if let BridgeMessage::LapHistory(h) = m { Some(h) } else { None }).collect();
    assert_eq!(past.len(), 1, "sent once per connection");
    assert_eq!(past[0].laps.iter().map(|l| (l.lap, l.lap_time)).collect::<Vec<_>>(), [(2, Some(104.0)), (3, Some(103.0)), (4, None)], "the car has done 4 laps");
    assert_eq!(past[0].laps[0].sectors_s, [Some(27.0), Some(39.0), Some(38.0)]);
    // Our own: the teammate's lap is theirs, and laps are numbered as the live ones, from the out lap 0.
    let own: Vec<_> = got.iter().filter_map(|m| if let BridgeMessage::LapCompleted(l) = m { Some((l.lap, l.lap_time, l.invalidated, l.fuel_used)) } else { None }).collect();
    assert_eq!(own, [(2, Some(103.0), false, None), (3, None, true, None)]);
    assert!(got.iter().any(|m| matches!(m, BridgeMessage::Env(_))), "the garage's data is sent without driving");
}

/// Gives `Timeout` forever, like a game that stopped publishing frames.
struct Frozen;
impl GameSource for Frozen {
    fn next_frame(&mut self, _: &mut Snapshot, timeout: Duration) -> Result<FrameStatus, ReaderError> {
        std::thread::sleep(timeout);
        Ok(FrameStatus::Timeout)
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn game_lost_then_back() {
    let (url, _) = fake_server().await;
    let dir = tempfile::tempdir().unwrap();
    let calls = Mutex::new(0);
    let frames = Mutex::new(Some(race_frames()));
    let factory: SourceFactory = Box::new(move || {
        let mut n = calls.lock().unwrap();
        *n += 1;
        match *n {
            1 => Ok(Box::new(Frozen) as Box<dyn GameSource>),
            2 | 3 => Err(ReaderError::GameNotRunning),
            _ => Ok(Box::new(ReplaySource::from_snapshots(frames.lock().unwrap().take().unwrap_or_default(), Duration::from_millis(16)))),
        }
    });
    let engine = Engine::start(factory, params(url, dir.path().into()), LogSink::discard());
    let mut ui = engine.ui_state();
    let mut seen: Vec<GameStatus> = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline && seen.last() != Some(&GameStatus::OnTrack) {
        if tokio::time::timeout(Duration::from_millis(500), ui.changed()).await.is_ok() {
            let g = ui.borrow().game;
            if seen.last() != Some(&g) {
                seen.push(g);
            }
        }
    }
    engine.stop();
    let pos = |g| seen.iter().position(|s| *s == g).unwrap_or_else(|| panic!("{g:?} never seen in {seen:?}"));
    assert!(pos(GameStatus::NoFrames) < pos(GameStatus::NotRunning), "{seen:?}");
    assert!(pos(GameStatus::NotRunning) < pos(GameStatus::OnTrack), "{seen:?}");
}

/// Getting into the car is told at once: the server refuses the car's data from someone it does not know to be driving.
#[tokio::test(flavor = "multi_thread")]
async fn the_server_knows_who_drives_before_the_car_moves() {
    let dir = tempfile::tempdir().unwrap();
    let server = nmfs_server::embedded::start(nmfs_server::embedded::EmbeddedConfig {
        db_path: dir.path().join("nmfs.db"),
        site_dir: dir.path().into(),
        port: 0,
        username: "pilote".into(),
        team_id: "seul".into(),
        extra: Default::default(),
    })
    .await
    .unwrap();
    // In the garage until just after a presence went out.
    let mut b = SnapBuilder::new();
    b.session(10, false).set_info(|i| i.mInRealtime = false);
    let mut frames: Vec<Snapshot> = (0..FPS * 5 / 4).map(|_| b.snapshot()).collect();
    b.set_info(|i| i.mInRealtime = true);
    frames.extend((0..FPS).map(|_| b.snapshot()));
    let (log, lines) = LogSink::collect();
    let mut p = params(server.origin.clone(), dir.path().join("laps"));
    (p.token, p.username, p.config.team_id) = (server.token.clone(), "pilote".into(), Some("seul".into()));
    let engine = Engine::start(factory_once(frames), p, log);
    let mut ui = engine.ui_state();
    tokio::time::timeout(Duration::from_secs(5), ui.wait_for(|s| s.driver.active_driver.is_some())).await.expect("driving").unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    engine.stop();
    server.stop().await;
    let lines: Vec<String> = lines.lock().unwrap().iter().map(|l| l.text.clone()).collect();
    assert!(!lines.iter().any(|l| l.contains("Un autre pilote")), "{lines:?}");
}

struct Breaks(ReplaySource, u32);

impl GameSource for Breaks {
    fn next_frame(&mut self, out: &mut Snapshot, wait: Duration) -> Result<FrameStatus, ReaderError> {
        self.1 += 1;
        if self.1 > 60 { Err(ReaderError::GameNotRunning) } else { self.0.next_frame(out, wait) }
    }
}

/// Otherwise the app would refuse to change mode or to update itself until it is started again.
#[tokio::test(flavor = "multi_thread")]
async fn nobody_drives_once_the_game_is_gone() {
    let (url, _) = fake_server().await;
    let dir = tempfile::tempdir().unwrap();
    let frames = Mutex::new(Some(race_frames()));
    let factory: SourceFactory = Box::new(move || match frames.lock().unwrap().take() {
        Some(f) => Ok(Box::new(Breaks(ReplaySource::from_snapshots(f, Duration::from_millis(16)), 0))),
        None => Err(ReaderError::GameNotRunning),
    });
    let engine = Engine::start(factory, params(url, dir.path().into()), LogSink::discard());
    let mut ui = engine.ui_state();
    let wait = Duration::from_secs(5);
    tokio::time::timeout(wait, ui.wait_for(|s| s.driver.state == DriverState::Driving)).await.expect("driving").unwrap();
    let gone = tokio::time::timeout(wait, ui.wait_for(|s| s.game == GameStatus::NotRunning)).await.expect("gone").unwrap().clone();
    engine.stop();
    assert_eq!((gone.driver.state, gone.position), (DriverState::Idle, None));
}

/// What an engine that was replaced still says is about the previous mode.
#[tokio::test(flavor = "multi_thread")]
async fn an_engine_knows_its_own_state() {
    let dir = tempfile::tempdir().unwrap();
    let one = || Engine::start(factory_once(Vec::new()), params("http://127.0.0.1:9".into(), dir.path().into()), LogSink::discard());
    let (old, new) = (one(), one());
    let ui = old.ui_state();
    assert!(old.publishes(&ui) && !new.publishes(&ui));
    old.stop();
    new.stop();
}

#[tokio::test(flavor = "multi_thread")]
async fn ui_state_throttled() {
    let (url, _) = fake_server().await;
    let dir = tempfile::tempdir().unwrap();
    let engine = Engine::start(factory_once(race_frames()), params(url, dir.path().into()), LogSink::discard());
    let mut ui = engine.ui_state();
    tokio::time::sleep(Duration::from_millis(500)).await;
    ui.borrow_and_update();
    let start = Instant::now();
    let mut changes = 0;
    while start.elapsed() < Duration::from_secs(1) {
        if tokio::time::timeout(Duration::from_secs(1) - start.elapsed().min(Duration::from_secs(1)), ui.changed()).await.is_ok_and(|r| r.is_ok()) {
            changes += 1;
            ui.borrow_and_update();
        }
    }
    engine.stop();
    assert!((1..=5).contains(&changes), "{changes} UI updates in 1 s");
    let s: UiState = ui.borrow().clone();
    assert_eq!(s.game, GameStatus::OnTrack);
    assert!(s.fuel_l.is_some());
}

/// Replays a capture made in the real game (`cargo run -p lmu-reader --example capture -- captures/reel.nmfscap 120`).
/// Run by hand: `cargo test -p nmfs-bridge --test engine_replay -- --ignored replay_real_capture`.
#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn replay_real_capture() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../captures/reel.nmfscap");
    if !path.exists() {
        eprintln!("{} absent: nothing to replay", path.display());
        return;
    }
    let (url, got) = fake_server().await;
    let dir = tempfile::tempdir().unwrap();
    let source = Mutex::new(Some(ReplaySource::from_file(&path).expect("readable capture")));
    let factory: SourceFactory = Box::new(move || match source.lock().unwrap().take() {
        Some(s) => Ok(Box::new(s) as Box<dyn GameSource>),
        None => Err(ReaderError::GameNotRunning),
    });
    let engine = Engine::start(factory, params(url, dir.path().into()), LogSink::discard());
    let mut ui = engine.ui_state();
    let mut on_track = false;
    let deadline = Instant::now() + Duration::from_secs(20);
    while Instant::now() < deadline && !on_track {
        if tokio::time::timeout(Duration::from_millis(500), ui.changed()).await.is_ok() {
            on_track = ui.borrow().game == GameStatus::OnTrack;
        }
    }
    tokio::time::sleep(Duration::from_secs(3)).await;
    let s: UiState = ui.borrow().clone();
    engine.stop();
    assert!(on_track, "never on track");
    let got = got.lock().unwrap();
    assert!(got.iter().filter(|t| *t == "car").count() > 20, "few car messages: {got:?}");
    println!("position {:?} fuel {:?} lap {:?} last lap {:?}", s.position, s.fuel_l, s.lap, s.last_lap_time);
}

#[tokio::test(flavor = "multi_thread")]
async fn run_carries_the_last_garage_setup() {
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};
    let game = MockServer::start().await;
    let garage = serde_json::json!({"VM_REAR_WING": {"available": true, "minValue": 0, "maxValue": 7, "value": 1, "stringValue": "6.0 deg"}});
    Mock::given(method("GET")).and(path("/rest/garage/getPlayerGarageData")).respond_with(ResponseTemplate::new(200).set_body_json(garage)).mount(&game).await;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let got = Arc::new(Mutex::new(Vec::<protocol::RunStarted>::new()));
    let g = got.clone();
    tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        let mut ws = accept_async(stream).await.unwrap();
        while let Some(Ok(m)) = ws.next().await {
            if let Message::Text(t) = m {
                if let BridgeMessage::RunStarted(r) = serde_json::from_str(&t).unwrap() {
                    g.lock().unwrap().push(r);
                }
            }
        }
    });
    let mut b = SnapBuilder::new();
    b.session(1, false).lap(0).fuel(50.0).in_pits(true);
    let mut frames: Vec<Snapshot> = (0..2 * FPS).map(|_| b.snapshot()).collect();
    b.in_pits(false).speed_ms(50.0);
    frames.extend((0..FPS / 2).map(|_| b.snapshot()));
    let dir = tempfile::tempdir().unwrap();
    let engine = Engine::start(factory_once(frames), EngineParams { lmu_rest_url: game.uri(), ..params(url, dir.path().into()) }, LogSink::discard());
    tokio::time::sleep(Duration::from_millis(3000)).await;
    engine.stop();
    let got = got.lock().unwrap();
    assert_eq!(got.len(), 1, "{got:?}");
    assert_eq!((got[0].first_lap, got[0].fuel_l), (0, Some(50.0)));
    assert_eq!(got[0].setup, [protocol::SetupValue { key: "VM_REAR_WING".into(), value: 1.0, min: 0.0, max: 6.0, text: "6.0 deg".into() }]);
}
