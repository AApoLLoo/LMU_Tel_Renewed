use nmfs_bridge_lib::link::{LinkStatus, spawn_link, ws_url};
use nmfs_bridge_lib::log::LogSink;
use futures_util::{SinkExt, StreamExt};
use protocol::*;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{WebSocketStream, accept_async};

type Ws = WebSocketStream<tokio::net::TcpStream>;

async fn fake_server_on(listener: TcpListener) -> mpsc::UnboundedReceiver<Ws> {
    let (tx, rx) = mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            if let Ok(ws) = accept_async(stream).await {
                let _ = tx.send(ws);
            }
        }
    });
    rx
}

async fn fake_server() -> (String, mpsc::UnboundedReceiver<Ws>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws/bridge", listener.local_addr().unwrap());
    (url, fake_server_on(listener).await)
}

fn hello() -> Hello {
    Hello { protocol_version: PROTOCOL_VERSION, bridge_version: "test".into(), team_id: "nmfs".into(), token: "jwt".into() }
}

async fn next_msg(ws: &mut Ws) -> BridgeMessage {
    loop {
        match tokio::time::timeout(Duration::from_secs(3), ws.next()).await.expect("no message").unwrap().unwrap() {
            Message::Text(t) => return serde_json::from_str(&t).unwrap(),
            _ => continue,
        }
    }
}

async fn send(ws: &mut Ws, m: ServerMessage) {
    ws.send(Message::text(serde_json::to_string(&m).unwrap())).await.unwrap();
}

async fn wait_status(rx: &mut tokio::sync::watch::Receiver<LinkStatus>, f: impl Fn(&LinkStatus) -> bool) {
    tokio::time::timeout(Duration::from_secs(5), rx.wait_for(|s| f(s))).await.expect("status not reached").unwrap();
}

fn car() -> BridgeMessage {
    BridgeMessage::Car(Car::default())
}

fn presence() -> BridgeMessage {
    BridgeMessage::Presence(Presence { state: DriverState::Driving, driver_name: "Max".into(), vehicle_index: Some(0), session_kind: SessionKind::Race })
}

#[test]
fn ws_url_from_server_url() {
    assert_eq!(ws_url("https://api.example.com"), "wss://api.example.com/ws/bridge");
    assert_eq!(ws_url("http://localhost:5000/"), "ws://localhost:5000/ws/bridge");
}

#[tokio::test]
async fn sends_hello_first() {
    let (url, mut conns) = fake_server().await;
    let _link = spawn_link(url, hello(), "Max".into(), LogSink::discard());
    let mut ws = conns.recv().await.unwrap();
    match next_msg(&mut ws).await {
        BridgeMessage::Hello(h) => assert_eq!(h.protocol_version, 1),
        m => panic!("first message was {m:?}"),
    }
}

#[tokio::test]
async fn reconnects_with_backoff() {
    let (url, mut conns) = fake_server().await;
    tokio::spawn(async move {
        while let Some(mut ws) = conns.recv().await {
            let _ = ws.close(None).await;
        }
    });
    let mut link = spawn_link(url, hello(), "Max".into(), LogSink::discard());
    wait_status(&mut link.status, |s| *s == LinkStatus::Backoff { retry_in: Duration::from_secs(1) }).await;
    wait_status(&mut link.status, |s| *s == LinkStatus::Backoff { retry_in: Duration::from_secs(2) }).await;
}

#[tokio::test]
async fn presence_only_when_not_active() {
    let (url, mut conns) = fake_server().await;
    let mut link = spawn_link(url, hello(), "Max".into(), LogSink::discard());
    let mut ws = conns.recv().await.unwrap();
    next_msg(&mut ws).await;
    send(&mut ws, ServerMessage::Welcome { active_driver: Some("Léa".into()) }).await;
    send(&mut ws, ServerMessage::Rejected { reason: RejectReason::NotActiveDriver, message: "Léa roule".into() }).await;
    wait_status(&mut link.status, |s| matches!(s, LinkStatus::PresenceOnly { .. })).await;
    for m in [car(), presence(), BridgeMessage::RunStarted(RunStarted::default())] {
        link.tx.try_send(m).unwrap();
    }
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Presence(_)));
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::RunStarted(_)), "for the server to judge, as laps are");
    send(&mut ws, ServerMessage::ActiveDriverChanged { active_driver: Some("Max".into()) }).await;
    wait_status(&mut link.status, |s| matches!(s, LinkStatus::Connected { .. })).await;
    link.tx.try_send(car()).unwrap();
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Car(_)));
}

/// The start of a run is kept like a lap; when the driver goes back to the garage on the lap they left it, only the last start counts.
#[tokio::test]
async fn runs_are_sent_again_with_the_laps() {
    let (url, mut conns) = fake_server().await;
    let link = spawn_link(url, hello(), "Max".into(), LogSink::discard());
    let started = BridgeMessage::SessionStarted(SessionStarted { session_id: "nmfs_TEST_1".into(), kind: SessionKind::Test, track: "Spa".into(), driver_name: "Max".into(), elapsed_s: None });
    let run = |first_lap, fuel| BridgeMessage::RunStarted(RunStarted { session_id: "nmfs_TEST_1".into(), first_lap, fuel_l: Some(fuel), ..RunStarted::default() });
    let lap = BridgeMessage::LapCompleted(LapCompleted { session_id: "nmfs_TEST_1".into(), lap: 1, lap_time: Some(138.4), fuel_used: None, ve_used: None, invalidated: false, pit_lap: false, sectors_s: [None; 3], tyre_wear: [None; 4], stationary_s: None });
    let mut ws = conns.recv().await.unwrap();
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Hello(_)));
    for m in [started, presence(), run(0, 50.0), lap.clone(), run(2, 40.0), run(2, 20.0)] {
        link.tx.try_send(m.clone()).unwrap();
        assert_eq!(next_msg(&mut ws).await, m);
    }
    drop(ws);
    let mut ws = tokio::time::timeout(Duration::from_secs(5), conns.recv()).await.unwrap().unwrap();
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Hello(_)));
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::SessionStarted(_)));
    link.tx.try_send(presence()).unwrap();
    for m in [presence(), run(0, 50.0), lap, run(2, 20.0)] {
        assert_eq!(next_msg(&mut ws).await, m);
    }
}

/// The server only knows who drives from the presence: before it, the driver's own data would be refused.
#[tokio::test]
async fn live_data_waits_for_the_presence() {
    let (url, mut conns) = fake_server().await;
    let link = spawn_link(url, hello(), "Max".into(), LogSink::discard());
    let mut ws = conns.recv().await.unwrap();
    next_msg(&mut ws).await;
    for m in [car(), presence(), car()] {
        link.tx.try_send(m).unwrap();
    }
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Presence(_)));
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Car(_)));
}

#[tokio::test]
async fn bad_token_stops_link() {
    let (url, mut conns) = fake_server().await;
    let mut link = spawn_link(url, hello(), "Max".into(), LogSink::discard());
    let mut ws = conns.recv().await.unwrap();
    next_msg(&mut ws).await;
    send(&mut ws, ServerMessage::Rejected { reason: RejectReason::BadToken, message: "expiré".into() }).await;
    wait_status(&mut link.status, |s| *s == LinkStatus::Unauthorized).await;
    assert!(tokio::time::timeout(Duration::from_secs(3), conns.recv()).await.is_err(), "link reconnected after a bad token");
}

#[tokio::test]
async fn not_member_stops_link() {
    let (url, mut conns) = fake_server().await;
    let (log, lines) = LogSink::collect();
    let mut link = spawn_link(url, hello(), "Max".into(), log);
    let mut ws = conns.recv().await.unwrap();
    next_msg(&mut ws).await;
    send(&mut ws, ServerMessage::Rejected { reason: RejectReason::NotMember, message: "Rejoins l'équipe".into() }).await;
    wait_status(&mut link.status, |s| matches!(s, LinkStatus::Refused { .. })).await;
    assert!(lines.lock().unwrap().iter().any(|l| l.text.contains("Rejoins l'équipe")));
    assert!(tokio::time::timeout(Duration::from_secs(2), conns.recv()).await.is_err());
}

#[tokio::test]
async fn drops_messages_while_disconnected() {
    let port = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port();
    let url = format!("ws://127.0.0.1:{port}/ws/bridge");
    let link = spawn_link(url, hello(), "Max".into(), LogSink::discard());
    for _ in 0..100 {
        let _ = link.tx.try_send(car());
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    let mut conns = fake_server_on(TcpListener::bind(("127.0.0.1", port)).await.unwrap()).await;
    let mut ws = tokio::time::timeout(Duration::from_secs(5), conns.recv()).await.unwrap().unwrap();
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Hello(_)));
    link.tx.try_send(presence()).unwrap();
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Presence(_)));
}

#[tokio::test]
async fn session_start_sent_on_every_connection_with_fresh_elapsed_time() {
    let port = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port();
    let url = format!("ws://127.0.0.1:{port}/ws/bridge");
    let link = spawn_link(url, hello(), "Max".into(), LogSink::discard());
    let started = SessionStarted { session_id: "nmfs_RACE_1".into(), kind: SessionKind::Race, track: "Le Mans".into(), driver_name: "Max".into(), elapsed_s: Some(100.0) };
    let sent_at = std::time::Instant::now();
    // Emitted before the first connection: survives the stale-message purge.
    link.tx.try_send(BridgeMessage::SessionStarted(started.clone())).unwrap();
    link.tx.try_send(car()).unwrap();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let mut conns = fake_server_on(TcpListener::bind(("127.0.0.1", port)).await.unwrap()).await;
    // The game session kept running while the bridge waited: the elapsed time is brought up to date.
    let check = |m: BridgeMessage| {
        let BridgeMessage::SessionStarted(s) = m else { panic!("expected session start, got {m:?}") };
        let since = sent_at.elapsed().as_secs_f64();
        let elapsed = s.elapsed_s.unwrap();
        assert_eq!(s.session_id, started.session_id);
        assert!(elapsed > 100.0 + since - 0.3 && elapsed <= 100.0 + since, "elapsed {elapsed}, {since} s since the announcement");
    };
    let mut ws = tokio::time::timeout(Duration::from_secs(5), conns.recv()).await.unwrap().unwrap();
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Hello(_)));
    check(next_msg(&mut ws).await);
    // Server drops the connection: the bridge reconnects and announces it again, still up to date.
    ws.close(None).await.unwrap();
    let mut ws = tokio::time::timeout(Duration::from_secs(5), conns.recv()).await.unwrap().unwrap();
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Hello(_)));
    check(next_msg(&mut ws).await);
}

#[tokio::test]
async fn laps_completed_while_offline_sent_after_first_presence() {
    let port = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port();
    let url = format!("ws://127.0.0.1:{port}/ws/bridge");
    let link = spawn_link(url, hello(), "Max".into(), LogSink::discard());
    let started = SessionStarted { session_id: "nmfs_RACE_1".into(), kind: SessionKind::Race, track: "Le Mans".into(), driver_name: "Max".into(), elapsed_s: None };
    let lap = LapCompleted { session_id: "nmfs_RACE_1".into(), lap: 3, lap_time: Some(211.4), fuel_used: Some(3.1), ve_used: None, invalidated: false, pit_lap: false, sectors_s: [None; 3], tyre_wear: [None; 4], stationary_s: None };
    link.tx.try_send(BridgeMessage::SessionStarted(started)).unwrap();
    link.tx.try_send(BridgeMessage::LapCompleted(lap.clone())).unwrap();
    link.tx.try_send(car()).unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    let mut conns = fake_server_on(TcpListener::bind(("127.0.0.1", port)).await.unwrap()).await;
    let mut ws = tokio::time::timeout(Duration::from_secs(5), conns.recv()).await.unwrap().unwrap();
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Hello(_)));
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::SessionStarted(_)));
    // The server drops a bridge's presence when it disconnects: laps count once it is back in the car.
    link.tx.try_send(presence()).unwrap();
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Presence(_)));
    assert_eq!(next_msg(&mut ws).await, BridgeMessage::LapCompleted(lap));
}

/// The host of a race may die just after it received a lap: nothing says that it was recorded.
#[tokio::test]
async fn a_lap_during_the_takeover_is_kept() {
    let (url, mut conns) = fake_server().await;
    let link = spawn_link(url, hello(), "Max".into(), LogSink::discard());
    let started = |id: &str| BridgeMessage::SessionStarted(SessionStarted { session_id: id.into(), kind: SessionKind::Race, track: "Le Mans".into(), driver_name: "Max".into(), elapsed_s: None });
    let lap = |n| BridgeMessage::LapCompleted(LapCompleted { session_id: "nmfs_RACE_1".into(), lap: n, lap_time: Some(211.4), fuel_used: None, ve_used: None, invalidated: false, pit_lap: false, sectors_s: [None; 3], tyre_wear: [None; 4], stationary_s: None });
    let mut ws = conns.recv().await.unwrap();
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Hello(_)));
    for m in [started("nmfs_RACE_1"), presence(), lap(1), lap(2)] {
        link.tx.try_send(m.clone()).unwrap();
        assert_eq!(next_msg(&mut ws).await, m);
    }
    drop(ws);
    let mut ws = tokio::time::timeout(Duration::from_secs(5), conns.recv()).await.unwrap().unwrap();
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::Hello(_)));
    assert!(matches!(next_msg(&mut ws).await, BridgeMessage::SessionStarted(_)));
    link.tx.try_send(presence()).unwrap();
    for m in [presence(), lap(1), lap(2)] {
        assert_eq!(next_msg(&mut ws).await, m);
    }
    // Once is enough on a connection, and another session's laps are not this one's.
    for m in [presence(), started("nmfs_RACE_2"), presence()] {
        link.tx.try_send(m.clone()).unwrap();
        assert_eq!(next_msg(&mut ws).await, m);
    }
}
