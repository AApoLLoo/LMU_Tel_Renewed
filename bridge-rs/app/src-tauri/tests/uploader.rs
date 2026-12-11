use fbt_bridge_lib::api::ServerApi;
use fbt_bridge_lib::lap_queue::{LapQueue, run_uploader};
use fbt_bridge_lib::log::{Level, LogSink};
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
    let q = Arc::new(Mutex::new(LapQueue::open(dir.path().into(), 1 << 30, Duration::from_secs(3600))));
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
    LapQueue::open(dir.path().into(), 1 << 30, Duration::from_secs(3600)).push(&lap(7)).unwrap();
    let q = Arc::new(Mutex::new(LapQueue::open(dir.path().into(), 1 << 30, Duration::from_secs(3600))));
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
    let q = Arc::new(Mutex::new(LapQueue::open(dir.path().into(), 1 << 30, Duration::from_secs(3600))));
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
    let q = Arc::new(Mutex::new(LapQueue::open(dir.path().into(), 1 << 30, Duration::from_secs(3600))));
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
