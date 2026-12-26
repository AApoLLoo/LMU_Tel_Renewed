mod common;
use common::*;
use protocol::*;
use std::time::Duration;

/// max leads "nmfs", lea is a member, bob is not.
async fn setup() -> (TestApp, String, String, String) {
    setup_with(|_| {}).await
}

async fn setup_with(tweak: impl FnOnce(&mut std::collections::HashMap<&'static str, String>)) -> (TestApp, String, String, String) {
    let app = TestApp::spawn_with(tweak).await;
    let max = register(&app, "max").await;
    let lea = register(&app, "lea").await;
    let bob = register(&app, "bob").await;
    create_team(&app, &max, "nmfs", None).await;
    join(&app, &lea, "nmfs").await;
    (app, max, lea, bob)
}

fn driving() -> BridgeMessage {
    BridgeMessage::Presence(Presence { state: DriverState::Driving, driver_name: "x".into(), vehicle_index: Some(0), session_kind: SessionKind::Race })
}

fn changed(name: &str) -> ServerMessage {
    ServerMessage::ActiveDriverChanged { active_driver: Some(name.into()) }
}

#[tokio::test(flavor = "multi_thread")]
async fn bad_token_rejected_and_closed_with_reason() {
    let (app, ..) = setup().await;
    let mut b = FakeBridge::connect(&app, "not-a-token", "nmfs").await;
    assert!(matches!(b.recv().await, ServerMessage::Rejected { reason: RejectReason::BadToken, .. }));
    b.expect_closed_with("bad_token").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn not_member_rejected() {
    let (app, _, _, bob) = setup().await;
    let mut b = FakeBridge::connect(&app, &bob, "nmfs").await;
    assert!(matches!(b.recv().await, ServerMessage::Rejected { reason: RejectReason::NotMember, .. }));
    b.expect_closed_with("not_member").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn bad_version_rejected() {
    let (app, max, ..) = setup().await;
    let mut b = FakeBridge::raw(&app).await;
    b.send(BridgeMessage::Hello(Hello { protocol_version: 2, bridge_version: "x".into(), team_id: "nmfs".into(), token: max })).await;
    assert!(matches!(b.recv().await, ServerMessage::Rejected { reason: RejectReason::BadVersion, .. }));
    b.expect_closed_with("bad_version").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn no_hello_closes_after_timeout() {
    let (app, ..) = setup_with(|v| {
        v.insert("HELLO_TIMEOUT_MS", "300".into());
    })
    .await;
    let mut b = FakeBridge::raw(&app).await;
    b.closed_reason().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn welcome_gives_active_driver() {
    let (app, max, lea, _) = setup().await;
    let mut m = FakeBridge::connect(&app, &max, "nmfs").await;
    assert_eq!(m.recv().await, ServerMessage::Welcome { active_driver: None });
    m.send(driving()).await;
    assert_eq!(m.recv().await, changed("max"));
    let mut l = FakeBridge::connect(&app, &lea, "nmfs").await;
    assert_eq!(l.recv().await, ServerMessage::Welcome { active_driver: Some("max".into()) });
}

#[tokio::test(flavor = "multi_thread")]
async fn second_driver_gets_active_driver_changed() {
    let (app, max, lea, _) = setup().await;
    let mut m = FakeBridge::connect(&app, &max, "nmfs").await;
    m.recv().await;
    m.send(driving()).await;
    assert_eq!(m.recv().await, changed("max"));
    let mut l = FakeBridge::connect(&app, &lea, "nmfs").await;
    l.recv().await;
    l.send(driving()).await;
    assert_eq!(l.recv().await, changed("lea"));
    assert_eq!(m.recv().await, changed("lea"));
}

#[tokio::test(flavor = "multi_thread")]
async fn reconnect_overlap_keeps_active_driver() {
    let (app, max, lea, _) = setup().await;
    let mut old = FakeBridge::connect(&app, &max, "nmfs").await;
    old.recv().await;
    old.send(driving()).await;
    assert_eq!(old.recv().await, changed("max"));
    let mut watcher = FakeBridge::connect(&app, &lea, "nmfs").await;
    watcher.recv().await;
    // Same account reconnects (network blip) before the old socket is closed.
    let mut new = FakeBridge::connect(&app, &max, "nmfs").await;
    assert_eq!(new.recv().await, ServerMessage::Welcome { active_driver: Some("max".into()) });
    new.send(driving()).await;
    old.close().await;
    assert_eq!(new.recv_within(Duration::from_millis(500)).await, None);
    assert_eq!(watcher.recv_within(Duration::from_millis(100)).await, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn garbage_gives_error_and_keeps_connection() {
    let (app, max, ..) = setup().await;
    let mut m = FakeBridge::connect(&app, &max, "nmfs").await;
    m.recv().await;
    m.send_text("{not json".into()).await;
    assert!(matches!(m.recv().await, ServerMessage::Error { .. }));
    m.send(driving()).await;
    assert_eq!(m.recv().await, changed("max"));
}

#[tokio::test(flavor = "multi_thread")]
async fn oversized_frame_closes() {
    let (app, max, ..) = setup().await;
    let mut m = FakeBridge::connect(&app, &max, "nmfs").await;
    m.recv().await;
    m.send_text("x".repeat(300 * 1024)).await;
    m.closed_reason().await;
}

/// A database that does not answer for a moment must not sign anybody out.
#[tokio::test(flavor = "multi_thread")]
async fn a_database_error_is_not_a_bad_token() {
    let (app, max, ..) = setup().await;
    sqlx::query("ALTER TABLE users RENAME TO away").execute(&app.db).await.unwrap();
    assert_eq!(call(&app, "GET", "/api/me", Some(&max), None).await.0, 500);
    let mut b = FakeBridge::raw(&app).await;
    b.send(BridgeMessage::Hello(Hello { protocol_version: PROTOCOL_VERSION, bridge_version: "t".into(), team_id: "nmfs".into(), token: max.clone() })).await;
    assert_eq!(b.recv_within(Duration::from_secs(2)).await, None, "closed without a word: the bridge tries again");
    let mut s = FakeSite::raw(&app, SITE_ORIGIN).await;
    s.send(SiteRequest::Hello { protocol_version: SITE_PROTOCOL_VERSION, token: max, team_id: "nmfs".into(), light: false }).await;
    assert_eq!(s.recv_within(Duration::from_secs(2)).await, None);
}
