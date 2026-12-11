use fbt_bridge_lib::config::Config;
use fbt_bridge_lib::engine::{Engine, EngineParams, GameStatus, SourceFactory, UiState};
use fbt_bridge_lib::log::LogSink;
use futures_util::StreamExt;
use lmu_reader::testing::SnapBuilder;
use lmu_reader::{FrameStatus, GameSource, ReaderError, ReplaySource, Snapshot};
use protocol::BridgeMessage;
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
        config: Config { team_id: Some("fbt".into()), record_laps: true, server_url: server, ..Config::default() },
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

/// Replays a capture made in the real game (`cargo run -p lmu-reader --example capture -- captures/reel.fbtcap 120`).
/// Run by hand: `cargo test -p fbt-bridge --test engine_replay -- --ignored replay_real_capture`.
#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn replay_real_capture() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../captures/reel.fbtcap");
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
