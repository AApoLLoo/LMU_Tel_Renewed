use nmfs_bridge_lib::api::ServerApi;
use nmfs_bridge_lib::lap_queue::{LapQueue, run_uploader};
use nmfs_bridge_lib::log::{Level, LogSink};
use protocol::LapUpload;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::watch;
use wiremock::matchers::{header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn lap(n: u32) -> LapUpload {
    LapUpload { session_id: "s".into(), lap: n, driver_name: "Max".into(), lap_time: None, invalidated: false, avg_speed_kmh: 0.0, samples: vec![] }
}

async fn wait_empty(q: &Arc<Mutex<LapQueue>>) -> bool {
    for _ in 0..80 {
        if q.lock().unwrap().pending().is_empty() {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    false
}

#[tokio::test]
async fn uploader_retries_then_deletes() {
    let server = MockServer::start().await;
    Mock::given(method("POST")).and(path("/api/laps")).respond_with(ResponseTemplate::new(500)).up_to_n_times(1).mount(&server).await;
    Mock::given(method("POST"))
        .and(path("/api/laps"))
        .and(header("authorization", "Bearer jwt"))
        .respond_with(ResponseTemplate::new(200))
        .mount(&server)
        .await;
    let dir = tempfile::tempdir().unwrap();
    let q = Arc::new(Mutex::new(LapQueue::open(dir.path().into(), 1 << 30)));
    q.lock().unwrap().push(&lap(1)).unwrap();
    let (_tx, rx) = watch::channel(Some("jwt".to_string()));
    let task = tokio::spawn(run_uploader(q.clone(), ServerApi::new(&server.uri()), rx, LogSink::discard()));
    assert!(wait_empty(&q).await, "lap not uploaded");
    assert_eq!(server.received_requests().await.unwrap().len(), 2);
    task.abort();
}

#[tokio::test]
async fn uploader_survives_restart() {
    let server = MockServer::start().await;
    Mock::given(method("POST")).and(path("/api/laps")).respond_with(ResponseTemplate::new(200)).mount(&server).await;
    let dir = tempfile::tempdir().unwrap();
    LapQueue::open(dir.path().into(), 1 << 30).push(&lap(7)).unwrap();
    let q = Arc::new(Mutex::new(LapQueue::open(dir.path().into(), 1 << 30)));
    let (_tx, rx) = watch::channel(Some("jwt".to_string()));
    let task = tokio::spawn(run_uploader(q.clone(), ServerApi::new(&server.uri()), rx, LogSink::discard()));
    assert!(wait_empty(&q).await);
    let body: serde_json::Value = server.received_requests().await.unwrap()[0].body_json().unwrap();
    assert_eq!(body["lap"], 7);
    task.abort();
}

#[tokio::test]
async fn uploader_stops_on_unauthorized() {
    let server = MockServer::start().await;
    Mock::given(method("POST")).and(path("/api/laps")).respond_with(ResponseTemplate::new(401)).mount(&server).await;
    let dir = tempfile::tempdir().unwrap();
    let q = Arc::new(Mutex::new(LapQueue::open(dir.path().into(), 1 << 30)));
    q.lock().unwrap().push(&lap(1)).unwrap();
    let (_tx, rx) = watch::channel(Some("jwt".to_string()));
    let done = tokio::time::timeout(Duration::from_secs(3), run_uploader(q.clone(), ServerApi::new(&server.uri()), rx, LogSink::discard())).await;
    assert!(done.is_ok(), "uploader kept retrying with a refused token");
    assert_eq!(q.lock().unwrap().pending().len(), 1);
}

#[tokio::test]
async fn rejected_lap_is_dropped_and_next_sent() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/laps"))
        .respond_with(ResponseTemplate::new(422).set_body_json(serde_json::json!({"error": "Tu ne fais pas partie de cette équipe"})))
        .up_to_n_times(1)
        .mount(&server)
        .await;
    Mock::given(method("POST")).and(path("/api/laps")).respond_with(ResponseTemplate::new(201)).mount(&server).await;
    let dir = tempfile::tempdir().unwrap();
    let q = Arc::new(Mutex::new(LapQueue::open(dir.path().into(), 1 << 30)));
    q.lock().unwrap().push(&lap(1)).unwrap();
    q.lock().unwrap().push(&lap(2)).unwrap();
    let (_tx, rx) = watch::channel(Some("jwt".to_string()));
    let (log, lines) = LogSink::collect();
    let task = tokio::spawn(run_uploader(q.clone(), ServerApi::new(&server.uri()), rx, log));
    assert!(wait_empty(&q).await, "queue not emptied");
    // No backoff after a rejection: both laps went out back to back.
    assert_eq!(server.received_requests().await.unwrap().len(), 2);
    let warns: Vec<String> = lines.lock().unwrap().iter().filter(|l| l.level == Level::Warn).map(|l| l.text.clone()).collect();
    assert_eq!(warns, ["Tour refusé par le serveur : Tu ne fais pas partie de cette équipe, supprimé de la file"]);
    task.abort();
}

/// Files left by a power cut: neither may hold the laps that follow.
#[tokio::test(flavor = "multi_thread")]
async fn damaged_laps_do_not_hold_the_others() {
    let server = MockServer::start().await;
    Mock::given(method("POST")).and(path("/api/laps")).and(wiremock::matchers::body_string("")).respond_with(ResponseTemplate::new(400)).mount(&server).await;
    Mock::given(method("POST")).and(path("/api/laps")).respond_with(ResponseTemplate::new(201)).mount(&server).await;
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a_00001.json"), b"").unwrap();
    let q = Arc::new(Mutex::new(LapQueue::open(dir.path().into(), 1 << 30)));
    q.lock().unwrap().push(&lap(2)).unwrap();
    let (_tx, rx) = watch::channel(Some("jwt".to_string()));
    let task = tokio::spawn(run_uploader(q.clone(), ServerApi::new(&server.uri()), rx, LogSink::discard()));
    assert!(wait_empty(&q).await, "queue not emptied");
    task.abort();
}

/// Read again now and then, not in a tight loop.
#[tokio::test]
async fn an_unreadable_lap_leaves_time_to_the_rest() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("a_00001.json")).unwrap();
    let q = Arc::new(Mutex::new(LapQueue::open(dir.path().into(), 1 << 30)));
    let (_tx, rx) = watch::channel(Some("jwt".to_string()));
    let (done, ran) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async {
            tokio::spawn(run_uploader(q, ServerApi::new("http://127.0.0.1:9"), rx, LogSink::discard()));
            tokio::time::sleep(Duration::from_millis(200)).await;
            let _ = done.send(());
        });
    });
    assert!(ran.recv_timeout(Duration::from_secs(3)).is_ok(), "the uploader never gives way");
}
