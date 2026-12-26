mod common;
use common::*;
use protocol::*;
use serde_json::json;
use std::time::Duration;

/// max leads "nmfs" and drives; lea and eng are members watching the site.
struct Race {
    app: TestApp,
    max: String,
    lea: String,
    eng: String,
}

async fn setup() -> Race {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    let lea = register(&app, "lea").await;
    let eng = register(&app, "eng").await;
    create_team(&app, &max, "nmfs", None).await;
    join(&app, &lea, "nmfs").await;
    join(&app, &eng, "nmfs").await;
    Race { app, max, lea, eng }
}

/// max's bridge, connected and active driver.
async fn driver(r: &Race) -> FakeBridge {
    let mut b = FakeBridge::connect(&r.app, &r.max, "nmfs").await;
    b.recv().await;
    b.send(BridgeMessage::Presence(Presence { state: DriverState::Driving, driver_name: "Max".into(), vehicle_index: Some(0), session_kind: SessionKind::Race })).await;
    assert!(matches!(b.recv().await, ServerMessage::ActiveDriverChanged { .. }));
    b.send(BridgeMessage::SessionStarted(SessionStarted { session_id: "nmfs_RACE_1000".into(), kind: SessionKind::Race, track: "Spa".into(), driver_name: "Max".into(), elapsed_s: None })).await;
    b
}

fn lap(n: u32) -> BridgeMessage {
    BridgeMessage::LapCompleted(LapCompleted { session_id: "nmfs_RACE_1000".into(), lap: n, lap_time: Some(130.0), fuel_used: Some(2.5), ve_used: Some(0.04), invalidated: false, pit_lap: false, sectors_s: [None; 3], tyre_wear: [None; 4], stationary_s: None })
}

fn is_lap(n: u32) -> impl Fn(&SiteEvent) -> bool {
    move |e| matches!(e, SiteEvent::Lap(l) if l.lap == n)
}

#[tokio::test(flavor = "multi_thread")]
async fn bad_origin_rejected() {
    let r = setup().await;
    let mut s = FakeSite::raw(&r.app, "http://evil.test").await;
    s.send(SiteRequest::Hello { protocol_version: SITE_PROTOCOL_VERSION, token: r.lea.clone(), team_id: "nmfs".into(), light: false }).await;
    assert!(matches!(s.recv().await, SiteEvent::Rejected { reason: SiteRejectReason::BadOrigin, .. }));
    s.expect_closed_with("bad_origin").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn site_hello_checks_token_and_membership() {
    let r = setup().await;
    let bob = register(&r.app, "bob").await;
    let mut s = FakeSite::connect(&r.app, "nope", "nmfs").await;
    assert!(matches!(s.recv().await, SiteEvent::Rejected { reason: SiteRejectReason::BadToken, .. }));
    let mut s = FakeSite::connect(&r.app, &bob, "nmfs").await;
    assert!(matches!(s.recv().await, SiteEvent::Rejected { reason: SiteRejectReason::NotMember, .. }));
    let mut s = FakeSite::connect(&r.app, &r.max, "nmfs").await;
    assert_eq!(s.recv().await, SiteEvent::Welcome { role: TeamRole::Leader });
}

#[tokio::test(flavor = "multi_thread")]
async fn snapshot_after_hello_has_laps_and_strategy() {
    let r = setup().await;
    let mut b = driver(&r).await;
    let (mut first, _) = FakeSite::join(&r.app, &r.eng, "nmfs").await;
    b.send(lap(1)).await;
    b.send(lap(2)).await;
    first.wait_for(is_lap(2)).await;
    first.send(SiteRequest::StrategyEdit { base_version: 0, plan: json!({"stints": 6}) }).await;
    first.wait_for(|e| matches!(e, SiteEvent::Strategy(_))).await;

    let mut s = FakeSite::connect(&r.app, &r.lea, "nmfs").await;
    assert_eq!(s.recv().await, SiteEvent::Welcome { role: TeamRole::Member });
    let SiteEvent::Snapshot(snap) = s.recv().await else { panic!("snapshot expected") };
    assert_eq!(snap.laps.iter().map(|l| l.lap).collect::<Vec<_>>(), [1, 2]);
    assert_eq!(snap.session.unwrap().track, "Spa");
    assert_eq!(snap.active_driver.as_deref(), Some("max"));
    assert_eq!((snap.strategy.version, snap.strategy.plan), (1, json!({"stints": 6})));
    assert_eq!(snap.averages.laps_used, 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn car_throttled_to_10hz() {
    let r = setup().await;
    let mut b = driver(&r).await;
    let (mut s, _) = FakeSite::join(&r.app, &r.eng, "nmfs").await;
    let reader = tokio::spawn(async move {
        let mut laps = Vec::new();
        while let Some(e) = s.recv_within(Duration::from_millis(600)).await {
            if let SiteEvent::Car(c) = e {
                laps.push(c.lap.unwrap());
            }
        }
        laps
    });
    // interval keeps 40/s on average even with a coarse OS timer (sleep(25 ms) drifts on Windows).
    let mut pace = tokio::time::interval(Duration::from_millis(25));
    for i in 1..=40 {
        pace.tick().await;
        b.send(BridgeMessage::Car(Car { lap: Some(i), ..Car::default() })).await;
    }
    let got = reader.await.unwrap();
    assert!((8..=12).contains(&got.len()), "received {} cars: {got:?}", got.len());
    assert_eq!(got.last(), Some(&40));
}

#[tokio::test(flavor = "multi_thread")]
async fn lap_reaches_every_site_once() {
    let r = setup().await;
    let mut b = driver(&r).await;
    let (mut s1, _) = FakeSite::join(&r.app, &r.eng, "nmfs").await;
    let (mut s2, _) = FakeSite::join(&r.app, &r.lea, "nmfs").await;
    b.send(lap(1)).await;
    b.send(lap(1)).await;
    b.send(lap(2)).await;
    for s in [&mut s1, &mut s2] {
        let mut ones = 0;
        loop {
            match s.recv().await {
                SiteEvent::Lap(l) if l.lap == 1 => ones += 1,
                SiteEvent::Lap(l) if l.lap == 2 => break,
                _ => {}
            }
        }
        assert_eq!(ones, 1);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn strategy_conflict_to_author_only() {
    let r = setup().await;
    let (mut a, _) = FakeSite::join(&r.app, &r.eng, "nmfs").await;
    let (mut b, _) = FakeSite::join(&r.app, &r.lea, "nmfs").await;
    a.send(SiteRequest::StrategyEdit { base_version: 0, plan: json!({"a": 1}) }).await;
    let v1 = a.wait_for(|e| matches!(e, SiteEvent::Strategy(_))).await;
    assert_eq!(b.wait_for(|e| matches!(e, SiteEvent::Strategy(_))).await, v1);
    b.send(SiteRequest::StrategyEdit { base_version: 0, plan: json!({"b": 2}) }).await;
    let SiteEvent::Strategy(doc) = v1 else { unreachable!() };
    assert_eq!(b.recv().await, SiteEvent::StrategyConflict { current: doc.clone() });
    assert_eq!(doc.edited_by.as_deref(), Some("eng"));
    assert_eq!(a.recv_within(Duration::from_millis(300)).await, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn chat_broadcast_and_too_long_rejected() {
    let r = setup().await;
    let (mut a, _) = FakeSite::join(&r.app, &r.eng, "nmfs").await;
    let (mut b, _) = FakeSite::join(&r.app, &r.lea, "nmfs").await;
    a.send(SiteRequest::ChatSend { text: "box this lap".into() }).await;
    for s in [&mut a, &mut b] {
        match s.recv().await {
            SiteEvent::Chat(c) => assert_eq!((c.from.as_str(), c.text.as_str()), ("eng", "box this lap")),
            other => panic!("{other:?}"),
        }
    }
    b.send(SiteRequest::ChatSend { text: "x".repeat(1001) }).await;
    assert!(matches!(b.recv().await, SiteEvent::Error { .. }));
    assert_eq!(a.recv_within(Duration::from_millis(300)).await, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn deleted_team_closes_site_socket() {
    let r = setup().await;
    let (mut s, _) = FakeSite::join(&r.app, &r.eng, "nmfs").await;
    let (status, _) = call(&r.app, "DELETE", "/api/teams/nmfs", Some(&r.max), None).await;
    assert_eq!(status, 200);
    s.closed_reason().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn reconnect_gets_fresh_snapshot() {
    let r = setup().await;
    let mut b = driver(&r).await;
    let (s, snap) = FakeSite::join(&r.app, &r.eng, "nmfs").await;
    assert!(snap.laps.is_empty());
    s.close().await;
    b.send(lap(1)).await;
    let (mut watcher, _) = FakeSite::join(&r.app, &r.lea, "nmfs").await;
    b.send(lap(2)).await;
    watcher.wait_for(is_lap(2)).await;
    let (_, snap) = FakeSite::join(&r.app, &r.eng, "nmfs").await;
    assert_eq!(snap.laps.iter().map(|l| l.lap).collect::<Vec<_>>(), [1, 2]);
}

#[tokio::test(flavor = "multi_thread")]
async fn removed_member_loses_live_access() {
    let r = setup().await;
    let (mut site, _) = FakeSite::join(&r.app, &r.lea, "nmfs").await;
    let mut bridge = FakeBridge::connect(&r.app, &r.lea, "nmfs").await;
    bridge.recv().await;
    let (keep, _) = FakeSite::join(&r.app, &r.eng, "nmfs").await;
    let (status, _) = call(&r.app, "DELETE", "/api/teams/nmfs/members/lea", Some(&r.max), None).await;
    assert_eq!(status, 200);
    site.closed_reason().await;
    bridge.closed_reason().await;
    drop(keep);
}

fn rival_field(at: f64, laps: u32, in_pits: bool, pit_stops: u32) -> BridgeMessage {
    let rival = FieldVehicle { id: 9, vehicle: "Rival #9".into(), driver: "Rival".into(), class: "Hypercar".into(), laps: Some(laps), in_pits, pit_stops, last_lap_s: Some(101.0), ..FieldVehicle::default() };
    BridgeMessage::Field(Field { session: SessionInfo { elapsed_s: Some(at), ..SessionInfo::default() }, vehicles: vec![rival] })
}

fn past_lap(lap: u32, sectors_s: [Option<f64>; 3]) -> FieldLap {
    FieldLap { vehicle_id: 9, vehicle: "Rival #9".into(), driver: "Rival".into(), class: "Hypercar".into(), lap, lap_time: Some(101.0), pit: false, sectors_s, end_s: None }
}

#[tokio::test(flavor = "multi_thread")]
async fn laps_from_before_the_bridge_complete_the_history() {
    let r = setup().await;
    let mut b = driver(&r).await;
    let (mut watching, _) = FakeSite::join(&r.app, &r.eng, "nmfs").await;
    b.send(rival_field(100.0, 2, false, 0)).await;
    b.send(rival_field(200.0, 3, false, 0)).await;
    watching.wait_for(|e| matches!(e, SiteEvent::FieldLap(l) if l.lap == 3)).await;
    let splits = [Some(30.0), Some(35.0), Some(36.0)];
    let sent = BridgeMessage::LapHistory(LapHistory { session_id: "nmfs_RACE_1000".into(), laps: vec![past_lap(1, splits), past_lap(2, splits), past_lap(3, splits), past_lap(4, splits)] });
    // Sent again after each reconnection: nothing is counted twice.
    b.send(sent.clone()).await;
    b.send(sent).await;
    let laps = |h: &FieldHistory| h.laps.iter().map(|l| l.lap).collect::<Vec<_>>();
    watching.wait_for(|e| matches!(e, SiteEvent::FieldHistory(h) if laps(h) == [1, 2, 4])).await;
    // The live field sees lap 4 end after the game's history already had it.
    b.send(rival_field(300.0, 4, false, 0)).await;
    b.send(rival_field(400.0, 5, false, 0)).await;
    watching.wait_for(|e| matches!(e, SiteEvent::FieldLap(l) if l.lap == 5)).await;
    let (_, snap) = FakeSite::join(&r.app, &r.lea, "nmfs").await;
    assert_eq!(laps(&snap.field_history), [1, 2, 3, 4, 5]);
    assert_eq!(snap.field_history.laps[0].sectors_s, splits);
    let s3: f64 = sqlx::query_scalar("SELECT sector3 FROM field_laps WHERE session_id = 'nmfs_RACE_1000' AND lap = 1").fetch_one(&r.app.db).await.unwrap();
    assert_eq!(s3, 36.0);
    // Laps of another session are not this one's.
    b.send(BridgeMessage::LapHistory(LapHistory { session_id: "nmfs_RACE_5".into(), laps: vec![past_lap(9, splits)] })).await;
    b.send(rival_field(500.0, 6, false, 0)).await;
    watching.wait_for(|e| matches!(e, SiteEvent::FieldLap(l) if l.lap == 6)).await;
    let (_, snap) = FakeSite::join(&r.app, &r.lea, "nmfs").await;
    assert_eq!(laps(&snap.field_history), [1, 2, 3, 4, 5, 6]);
}

/// Our car, second in its class, among three.
fn race_field(at: f64, phase: u8, laps: u32, position: u32, finish_status: i8) -> BridgeMessage {
    let car = |id: i32, class: &str| FieldVehicle { id, vehicle: format!("Auto {id}"), driver: format!("Pilote {id}"), class: class.into(), laps: Some(laps), ..FieldVehicle::default() };
    let me = FieldVehicle { is_player: true, position: Some(position), class_position: Some(position - 1), finish_status, lap_start_s: Some(at - 0.3), ..car(1, "GT3") };
    BridgeMessage::Field(Field { session: SessionInfo { elapsed_s: Some(at), game_phase: phase, ..SessionInfo::default() }, vehicles: vec![car(2, "LMP2"), me, car(3, "GT3")] })
}

#[tokio::test(flavor = "multi_thread")]
async fn a_race_is_kept_to_be_told_again() {
    let r = setup().await;
    let bob = register(&r.app, "bob").await;
    let mut b = driver(&r).await;
    let (mut watching, _) = FakeSite::join(&r.app, &r.eng, "nmfs").await;
    watching.send(SiteRequest::StrategyEdit { base_version: 0, plan: json!({ "stints": 6 }) }).await;
    watching.wait_for(|e| matches!(e, SiteEvent::Strategy(_))).await;
    let record = async || {
        let (status, v) = call(&r.app, "GET", "/api/sessions/nmfs_RACE_1000/race", Some(&r.eng), None).await;
        assert_eq!(status, 200, "{v}");
        serde_json::from_value::<RaceRecord>(v).unwrap()
    };
    for (at, phase, laps) in [(100.0, 5, 1), (150.0, 6, 1), (170.0, 6, 1), (190.0, 5, 1), (230.0, 5, 2)] {
        b.send(race_field(at, phase, laps, 3, 0)).await;
    }
    b.send(lap(1)).await;
    watching.wait_for(is_lap(1)).await;
    let running = record().await;
    assert_eq!((running.session.track.as_str(), running.laps.len(), running.stints.len()), ("Spa", 1, 1));
    assert_eq!(running.cautions, [Caution { from_s: 150.0, to_s: Some(190.0) }]);
    let ends: Vec<_> = running.field.laps.iter().map(|l| (l.vehicle_id, l.end_s)).collect();
    assert_eq!(ends, [(1, Some(229.7)), (2, Some(230.0)), (3, Some(230.0))]);
    assert_eq!((running.result, running.plan, running.seal), (None, None, None));

    // The leader ends the session while we are on our last lap.
    b.send(race_field(325.0, 8, 2, 3, 0)).await;
    b.send(race_field(330.0, 8, 3, 3, 1)).await;
    b.send(lap(2)).await;
    watching.wait_for(is_lap(2)).await;
    let flag = record().await;
    let result = flag.result.unwrap();
    let place = |r: &RaceResult| (r.finish_status, r.position, r.class_position, r.cars, r.class_cars, r.laps);
    assert_eq!(place(&result), (1, Some(3), Some(2), 3, 2, Some(3)));
    assert_eq!((result.vehicle_id, result.vehicle.as_str(), result.class.as_str()), (1, "Auto 1", "GT3"));
    assert_eq!(flag.plan, Some(json!({ "stints": 6 })));
    // Someone else is penalised after the flag; the lap back to the pits is none of the race's.
    b.send(race_field(340.0, 8, 4, 2, 1)).await;
    // The standings go blank as the session closes.
    let BridgeMessage::Field(mut blank) = race_field(345.0, 8, 4, 2, 1) else { unreachable!() };
    for v in &mut blank.vehicles {
        (v.position, v.class_position) = (None, None);
    }
    b.send(BridgeMessage::Field(blank)).await;
    b.send(lap(3)).await;
    watching.wait_for(is_lap(3)).await;
    let last = record().await.result.unwrap();
    assert_eq!(place(&last), (1, Some(2), Some(1), 3, 2, Some(3)));
    assert_eq!(last.ended_at_ms, result.ended_at_ms);

    // Only a race has a result.
    let practice = "nmfs_PRACTICE_2000";
    b.send(BridgeMessage::SessionStarted(SessionStarted { session_id: practice.into(), kind: SessionKind::Practice, track: "Spa".into(), driver_name: "Max".into(), elapsed_s: None })).await;
    b.send(race_field(30.0, 8, 0, 2, 1)).await;
    let BridgeMessage::LapCompleted(slow) = lap(1) else { unreachable!() };
    b.send(BridgeMessage::LapCompleted(LapCompleted { session_id: practice.into(), lap_time: Some(125.0), invalidated: true, ..slow.clone() })).await;
    b.send(BridgeMessage::LapCompleted(LapCompleted { session_id: practice.into(), lap: 2, lap_time: None, ..slow.clone() })).await;
    b.send(BridgeMessage::LapCompleted(LapCompleted { session_id: practice.into(), lap: 3, ..slow })).await;
    watching.wait_for(is_lap(3)).await;
    let (status, v) = call(&r.app, "GET", "/api/teams/nmfs/season", Some(&r.eng), None).await;
    assert_eq!(status, 200, "{v}");
    let season: Vec<SeasonSession> = serde_json::from_value(v).unwrap();
    let told: Vec<_> = season.iter().map(|s| (s.session.kind, s.drivers.clone(), s.best_lap_s, s.result.as_ref().map(place))).collect();
    let max = |laps, driven_s| vec![DriverTime { driver: "max".into(), laps, driven_s }];
    assert_eq!(told, [(SessionKind::Practice, max(3, 255.0), Some(130.0), None), (SessionKind::Race, max(3, 390.0), Some(130.0), Some(place(&last)))]);

    for path in ["/api/sessions/nmfs_RACE_1000/race", "/api/teams/nmfs/season"] {
        assert_eq!(call(&r.app, "GET", path, Some(&bob), None).await.0, 403, "{path}");
    }
    assert_eq!(call(&r.app, "GET", "/api/sessions/nmfs_RACE_1/race", Some(&r.eng), None).await.0, 404);
}

#[tokio::test(flavor = "multi_thread")]
async fn garage_data_arrives_while_nobody_drives() {
    let r = setup().await;
    let (mut watching, _) = FakeSite::join(&r.app, &r.eng, "nmfs").await;
    let mut b = FakeBridge::connect(&r.app, &r.lea, "nmfs").await;
    let env = |text: &str| BridgeMessage::Env(Env { setup: vec![SetupValue { key: "VM_REAR_WING".into(), text: text.into(), ..SetupValue::default() }], ..Env::default() });
    b.send(env("6.0 deg")).await;
    watching.wait_for(|e| matches!(e, SiteEvent::Env(e) if e.setup[0].text == "6.0 deg")).await;
    // Someone drives: their car is the one shown.
    let mut max = driver(&r).await;
    b.send(env("1.0 deg")).await;
    b.wait_for(|m| matches!(m, ServerMessage::Rejected { reason: RejectReason::NotActiveDriver, .. })).await;
    max.send(env("7.0 deg")).await;
    watching.wait_for(|e| matches!(e, SiteEvent::Env(e) if e.setup[0].text == "7.0 deg")).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn snapshot_carries_field_history() {
    let r = setup().await;
    let mut b = driver(&r).await;
    let (mut watching, _) = FakeSite::join(&r.app, &r.eng, "nmfs").await;
    b.send(rival_field(100.0, 1, false, 0)).await;
    b.send(rival_field(200.0, 2, false, 0)).await;
    b.send(rival_field(210.0, 2, true, 1)).await;
    b.send(rival_field(240.0, 2, false, 1)).await;
    b.send(rival_field(300.0, 3, false, 1)).await;
    watching.wait_for(|e| matches!(e, SiteEvent::FieldStop(s) if s.pit_in_s == Some(210.0))).await;
    watching.wait_for(|e| matches!(e, SiteEvent::FieldLap(l) if l.lap == 3 && l.pit)).await;

    let (_, snap) = FakeSite::join(&r.app, &r.lea, "nmfs").await;
    assert_eq!(snap.field_history.laps.iter().map(|l| l.lap).collect::<Vec<_>>(), [2, 3]);
    assert_eq!(snap.field_history.stops.len(), 1);
    let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM field_laps WHERE session_id = 'nmfs_RACE_1000'").fetch_one(&r.app.db).await.unwrap();
    assert_eq!(rows, 2);
}
