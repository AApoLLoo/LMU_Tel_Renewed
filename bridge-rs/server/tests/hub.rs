mod common;
use common::*;
use nmfs_server::hub::{EditError, Hub, SiteOut, Timings};
use nmfs_server::store::Store;
use protocol::*;
use std::time::Duration;
use tokio::sync::{mpsc, watch};

/// A driver who speaks once stays: writing their laps may take long on a slow machine.
fn timings() -> Timings {
    Timings { presence_ttl: Duration::from_secs(60), tick: Duration::from_millis(50), idle_stop: Duration::from_millis(200) }
}

async fn setup() -> (TestApp, Hub) {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    create_team(&app, &max, "nmfs", None).await;
    let hub = Hub::with_timings(Store::local(app.db.clone()), timings());
    (app, hub)
}

struct Site {
    events: mpsc::Receiver<SiteEvent>,
    car: watch::Receiver<Option<Car>>,
}

fn site_out() -> (SiteOut, Site) {
    let (etx, events) = mpsc::channel(256);
    let (ctx, car) = watch::channel(None);
    let (ftx, _field) = watch::channel(None);
    (SiteOut { events: etx, car: ctx, field: ftx }, Site { events, car })
}

impl Site {
    /// Next event matching `pred`, within 10 s.
    async fn wait(&mut self, pred: impl Fn(&SiteEvent) -> bool) -> SiteEvent {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                let e = self.events.recv().await.expect("site channel open");
                if pred(&e) {
                    return e;
                }
            }
        })
        .await
        .expect("expected site event")
    }
}

fn bridge_out() -> (mpsc::Sender<ServerMessage>, mpsc::Receiver<ServerMessage>) {
    mpsc::channel(64)
}

fn presence(state: DriverState) -> BridgeMessage {
    BridgeMessage::Presence(Presence { state, driver_name: "x".into(), vehicle_index: Some(0), session_kind: SessionKind::Race })
}

fn session(id: &str) -> BridgeMessage {
    BridgeMessage::SessionStarted(SessionStarted { session_id: id.into(), kind: SessionKind::Race, track: "Le Mans".into(), driver_name: "Max".into(), elapsed_s: None })
}

fn lap(n: u32) -> BridgeMessage {
    BridgeMessage::LapCompleted(LapCompleted { session_id: "nmfs_RACE_1000".into(), lap: n, lap_time: Some(210.0 + n as f64), fuel_used: Some(3.0), ve_used: None, invalidated: false, pit_lap: false, sectors_s: [None; 3], tyre_wear: [None; 4], stationary_s: None })
}

#[tokio::test(flavor = "multi_thread")]
async fn laps_persist_and_reload_after_restart() {
    let (app, hub) = setup().await;
    let team = hub.team("nmfs");
    let (out, _rx) = bridge_out();
    let (conn, active) = team.bridge_join("max".into(), out).await;
    assert_eq!(active, None);
    let (so, mut site) = site_out();
    team.site_join("lea".into(), so).await;
    team.bridge_message(conn, presence(DriverState::Driving)).await;
    team.bridge_message(conn, session("nmfs_RACE_1000")).await;
    for n in 1..=3 {
        team.bridge_message(conn, lap(n)).await;
        site.wait(|e| matches!(e, SiteEvent::Lap(l) if l.lap == n)).await;
    }
    let before = match site.wait(|e| matches!(e, SiteEvent::Averages(_))).await {
        SiteEvent::Averages(a) => a,
        _ => unreachable!(),
    };

    let hub2 = Hub::with_timings(Store::local(app.db.clone()), timings());
    let (so, _s) = site_out();
    let (_, snap) = hub2.team("nmfs").site_join("lea".into(), so).await;
    assert_eq!(snap.session.as_ref().unwrap().session_id, "nmfs_RACE_1000");
    assert_eq!(snap.session.unwrap().track, "Le Mans");
    assert_eq!(snap.laps.iter().map(|l| l.lap).collect::<Vec<_>>(), [1, 2, 3]);
    assert_eq!(snap.laps[0].driver, "max");
    assert_eq!(snap.stints, vec![Stint { driver: "max".into(), first_lap: 1, last_lap: 3, laps: 3 }]);
    assert_eq!(snap.averages, before);
    assert_eq!(snap.active_driver, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn lap_sectors_survive_a_restart() {
    let (app, hub) = setup().await;
    let team = hub.team("nmfs");
    let (out, _rx) = bridge_out();
    let (conn, _) = team.bridge_join("max".into(), out).await;
    let (so, mut site) = site_out();
    team.site_join("lea".into(), so).await;
    team.bridge_message(conn, presence(DriverState::Driving)).await;
    team.bridge_message(conn, session("nmfs_RACE_1000")).await;
    let sectors = [Some(70.1), Some(71.2), None];
    let msg = BridgeMessage::LapCompleted(LapCompleted {
        session_id: "nmfs_RACE_1000".into(),
        lap: 1,
        lap_time: Some(211.0),
        fuel_used: Some(3.0),
        ve_used: None,
        invalidated: false,
        pit_lap: false,
        sectors_s: sectors,
        tyre_wear: [Some(0.9), Some(0.88), Some(0.91), None],
        stationary_s: Some(24.5),
    });
    team.bridge_message(conn, msg).await;
    site.wait(|e| matches!(e, SiteEvent::Lap(l) if l.lap == 1)).await;
    site.wait(|e| matches!(e, SiteEvent::Averages(_))).await;

    let hub2 = Hub::with_timings(Store::local(app.db.clone()), timings());
    let (so, _s) = site_out();
    let (_, snap) = hub2.team("nmfs").site_join("lea".into(), so).await;
    assert_eq!(snap.laps[0].sectors_s, sectors);
    assert_eq!((snap.laps[0].tyre_wear, snap.laps[0].stationary_s), ([Some(0.9), Some(0.88), Some(0.91), None], Some(24.5)));
}

#[tokio::test(flavor = "multi_thread")]
async fn presence_expires_and_active_driver_changes() {
    let (app, _) = setup().await;
    let hub = Hub::with_timings(Store::local(app.db.clone()), Timings { presence_ttl: Duration::from_millis(300), ..timings() });
    let team = hub.team("nmfs");
    let (lea_out, mut lea_rx) = bridge_out();
    let (max_out, _max_rx) = bridge_out();
    let (lea, _) = team.bridge_join("lea".into(), lea_out).await;
    let (max, _) = team.bridge_join("max".into(), max_out).await;
    let (so, mut site) = site_out();
    team.site_join("eng".into(), so).await;
    team.bridge_message(lea, presence(DriverState::Driving)).await;
    tokio::time::sleep(Duration::from_millis(20)).await;
    team.bridge_message(max, presence(DriverState::Driving)).await;
    site.wait(|e| matches!(e, SiteEvent::ActiveDriver { name: Some(n) } if n == "max")).await;
    // max's bridge goes silent without closing; lea keeps reporting.
    let keep_alive = {
        let team = team.clone();
        tokio::spawn(async move {
            loop {
                team.bridge_message(lea, presence(DriverState::Driving)).await;
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        })
    };
    site.wait(|e| matches!(e, SiteEvent::ActiveDriver { name: Some(n) } if n == "lea")).await;
    keep_alive.abort();
    let got = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            if let Some(ServerMessage::ActiveDriverChanged { active_driver: Some(n) }) = lea_rx.recv().await {
                if n == "lea" {
                    return;
                }
            }
        }
    })
    .await;
    assert!(got.is_ok(), "lea's bridge was told it is the active driver");
}

#[tokio::test(flavor = "multi_thread")]
async fn non_active_car_rejected_once() {
    let (_app, hub) = setup().await;
    let team = hub.team("nmfs");
    let (out, mut rx) = bridge_out();
    let (lea, _) = team.bridge_join("lea".into(), out).await;
    let (so, site) = site_out();
    team.site_join("eng".into(), so).await;
    team.bridge_message(lea, presence(DriverState::Spectate)).await;
    team.bridge_message(lea, BridgeMessage::Car(Car::default())).await;
    team.bridge_message(lea, BridgeMessage::Car(Car::default())).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    let mut rejected = 0;
    while let Ok(m) = rx.try_recv() {
        if matches!(m, ServerMessage::Rejected { reason: RejectReason::NotActiveDriver, .. }) {
            rejected += 1;
        }
    }
    assert_eq!(rejected, 1);
    assert!(site.car.borrow().is_none(), "car of a non-active driver never reaches the site");
}

#[tokio::test(flavor = "multi_thread")]
async fn active_car_reaches_site() {
    let (_app, hub) = setup().await;
    let team = hub.team("nmfs");
    let (out, _rx) = bridge_out();
    let (max, _) = team.bridge_join("max".into(), out).await;
    let (so, mut site) = site_out();
    team.site_join("eng".into(), so).await;
    team.bridge_message(max, presence(DriverState::Driving)).await;
    team.bridge_message(max, BridgeMessage::Car(Car { gear: Some(5), ..Car::default() })).await;
    tokio::time::timeout(Duration::from_secs(2), site.car.wait_for(|c| c.as_ref().is_some_and(|c| c.gear == Some(5)))).await.unwrap().unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn strategy_conflict_returns_current() {
    let (_app, hub) = setup().await;
    let team = hub.team("nmfs");
    let (so, mut site) = site_out();
    let (_, snap) = team.site_join("lea".into(), so).await;
    assert_eq!(snap.strategy.version, 0);
    let v1 = team.strategy_edit("lea".into(), 0, serde_json::json!({"stints": 3})).await.unwrap();
    assert_eq!((v1.version, v1.edited_by.as_deref()), (1, Some("lea")));
    site.wait(|e| matches!(e, SiteEvent::Strategy(d) if d.version == 1)).await;
    match team.strategy_edit("max".into(), 0, serde_json::json!({"stints": 4})).await {
        Err(EditError::Conflict(cur)) => assert_eq!(cur, v1),
        other => panic!("{other:?}"),
    }
    let big = serde_json::json!({"x": "a".repeat(300 * 1024)});
    assert!(matches!(team.strategy_edit("max".into(), 1, big).await, Err(EditError::TooLarge)));
}

#[tokio::test(flavor = "multi_thread")]
async fn chat_in_bursts_and_history_reloaded() {
    let (app, hub) = setup().await;
    let team = hub.team("nmfs");
    let (so, mut site) = site_out();
    team.site_join("lea".into(), so).await;
    team.chat("lea".into(), "box box".into()).await.unwrap();
    site.wait(|e| matches!(e, SiteEvent::Chat(c) if c.text == "box box" && c.from == "lea")).await;
    // Several short messages one after the other are all said…
    for n in 2..=10 {
        team.chat("lea".into(), format!("{n}")).await.unwrap();
    }
    // …but not without end.
    let mut refused = false;
    for _ in 0..100 {
        refused |= team.chat("lea".into(), "encore".into()).await.is_err();
    }
    assert!(refused, "one after the other without end");
    team.chat("max".into(), "ok".into()).await.unwrap();
    assert!(team.chat("max".into(), "x".repeat(1001)).await.is_err(), "too long");
    assert!(team.chat("max".into(), "   ".into()).await.is_err(), "empty");
    let hub2 = Hub::with_timings(Store::local(app.db.clone()), timings());
    let (so, _s) = site_out();
    let (_, snap) = hub2.team("nmfs").site_join("x".into(), so).await;
    let said: Vec<_> = snap.chat.iter().map(|c| c.text.as_str()).collect();
    assert_eq!((said[0], said[9], said[said.len() - 1]), ("box box", "10", "ok"));
}

/// Each host has its own clock: a line said later never bears an earlier time, or it would not be news.
#[tokio::test(flavor = "multi_thread")]
async fn a_new_host_whose_clock_is_behind() {
    let (app, hub) = setup().await;
    hub.team("nmfs").chat("lea".into(), "avant".into()).await.unwrap();
    sqlx::query("UPDATE chat_messages SET at = at + 600000").execute(&app.db).await.unwrap();
    let hub = Hub::with_timings(Store::local(app.db.clone()), timings());
    let team = hub.team("nmfs");
    let (so, _s) = site_out();
    team.site_join("max".into(), so).await;
    for text in ["après", "encore"] {
        team.chat("lea".into(), text.into()).await.unwrap();
    }
    let (so, _s) = site_out();
    let (_, snap) = team.site_join("tom".into(), so).await;
    let said: Vec<_> = snap.chat.iter().map(|c| c.at_ms).collect();
    assert!(said.len() == 3 && said.is_sorted_by(|a, b| a < b), "{said:?}");
}

/// The host changes in the middle of the engineer's stint: the next one never saw the car come in.
#[tokio::test(flavor = "multi_thread")]
async fn a_new_host_ends_the_invitation() {
    let (app, _) = setup().await;
    // Where each host sees the car: in the pits, or not.
    let drive = async |seen: &[bool]| {
        let hub = Hub::with_timings(Store::local(app.db.clone()), timings());
        let team = hub.team("nmfs");
        let (out, _rx) = bridge_out();
        let (conn, _) = team.bridge_join("max".into(), out).await;
        team.bridge_message(conn, presence(DriverState::Driving)).await;
        team.bridge_message(conn, session("nmfs_RACE_1000")).await;
        for &in_pits in seen {
            let me = FieldVehicle { is_player: true, in_pits, ..FieldVehicle::default() };
            team.bridge_message(conn, BridgeMessage::Field(Field { vehicles: vec![me], ..Field::default() })).await;
        }
        // Answered once all the rest is done.
        team.live().await;
    };
    drive(&[]).await;
    // Invited on the track or before their stint, and whether they are still there at the end.
    for (on_track, hosts, there) in [
        (true, vec![vec![false, true], vec![false]], false),
        (true, vec![vec![false], vec![true, false]], false),
        (true, vec![vec![false], vec![false, true]], true),
        (false, vec![vec![true], vec![false]], true),
        (false, vec![vec![true, false, true], vec![false]], false),
        (false, vec![vec![true], vec![false, true], vec![false]], false),
        (false, vec![vec![true, false], vec![true, false]], false),
    ] {
        sqlx::query("INSERT INTO engineers (team_id, pc, name, on_track) VALUES ('nmfs', 'pc-lea', 'Léa', $1) ON CONFLICT (team_id) DO UPDATE SET on_track = EXCLUDED.on_track").bind(on_track).execute(&app.db).await.unwrap();
        for seen in &hosts {
            drive(seen).await;
        }
        let left: i64 = sqlx::query_scalar("SELECT count(*) FROM engineers").fetch_one(&app.db).await.unwrap();
        assert_eq!(left == 1, there, "{on_track} {hosts:?}");
    }
}

/// In the pits, a stint begun is over too.
#[tokio::test(flavor = "multi_thread")]
async fn a_new_session_ends_the_stint_of_a_car_in_the_pits() {
    let (app, hub) = setup().await;
    let team = hub.team("nmfs");
    let (out, _rx) = bridge_out();
    let (conn, _) = team.bridge_join("max".into(), out).await;
    team.bridge_message(conn, presence(DriverState::Driving)).await;
    team.bridge_message(conn, session("nmfs_RACE_1000")).await;
    team.live().await;
    sqlx::query("INSERT INTO engineers (team_id, pc, name, on_track) VALUES ('nmfs', 'pc-lea', 'Léa', 1)").execute(&app.db).await.unwrap();
    let me = FieldVehicle { is_player: true, in_pits: true, ..FieldVehicle::default() };
    team.bridge_message(conn, BridgeMessage::Field(Field { vehicles: vec![me], ..Field::default() })).await;
    team.bridge_message(conn, session("nmfs_RACE_2000")).await;
    team.live().await;
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM engineers").fetch_one(&app.db).await.unwrap();
    assert_eq!(left, 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn idle_team_task_stops_and_restarts() {
    let (_app, hub) = setup().await;
    let (so, _s) = site_out();
    let (conn, _) = hub.team("nmfs").site_join("lea".into(), so).await;
    assert!(hub.is_running("nmfs"));
    hub.team("nmfs").site_leave(conn).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(!hub.is_running("nmfs"));
    let (so, _s) = site_out();
    let (_, snap) = hub.team("nmfs").site_join("lea".into(), so).await;
    assert_eq!(snap.strategy.version, 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn stopped_team_closes_its_clients() {
    let (_app, hub) = setup().await;
    let (so, mut site) = site_out();
    hub.team("nmfs").site_join("lea".into(), so).await;
    hub.stop_team("nmfs").await;
    let closed = tokio::time::timeout(Duration::from_secs(2), async { while site.events.recv().await.is_some() {} }).await;
    assert!(closed.is_ok(), "site channel closed when its team is deleted");
}

#[tokio::test(flavor = "multi_thread")]
async fn slow_site_is_dropped_others_continue() {
    let (_app, hub) = setup().await;
    let team = hub.team("nmfs");
    let (out, _rx) = bridge_out();
    let (max, _) = team.bridge_join("max".into(), out).await;
    let (slow_out, mut slow) = site_out(); // never read
    team.site_join("slow".into(), slow_out).await;
    let (ok_out, mut ok) = site_out();
    team.site_join("ok".into(), ok_out).await;
    let reader = tokio::spawn(async move {
        ok.wait(|e| matches!(e, SiteEvent::Lap(l) if l.lap == 120)).await;
    });
    team.bridge_message(max, presence(DriverState::Driving)).await;
    team.bridge_message(max, session("nmfs_RACE_1000")).await;
    for n in 1..=120 {
        team.bridge_message(max, lap(n)).await; // 3 events per lap: > 256 in all
    }
    reader.await.unwrap();
    let mut queued = 0;
    while slow.events.recv().await.is_some() {
        queued += 1;
    }
    assert!(queued <= 256, "the slow site's queue was closed once full ({queued} queued)");
}

#[tokio::test(flavor = "multi_thread")]
async fn unreadable_database_refuses_clients() {
    // A task that could not load its state must not serve (and later overwrite) an empty one.
    let db = sqlx::sqlite::SqlitePoolOptions::new().acquire_timeout(Duration::from_millis(300)).connect_lazy("sqlite:/no/such/folder/nmfs.db").unwrap();
    let hub = Hub::with_timings(Store::local(db), timings());
    let (so, mut site) = site_out();
    hub.team("nmfs").site_join("lea".into(), so).await;
    let closed = tokio::time::timeout(Duration::from_secs(3), async { while site.events.recv().await.is_some() {} }).await;
    assert!(closed.is_ok(), "site channel closed when the team state cannot be loaded");
}

#[tokio::test(flavor = "multi_thread")]
async fn restart_ignores_a_session_row_made_by_a_trace_upload() {
    let (app, hub) = setup().await;
    let team = hub.team("nmfs");
    let (out, _rx) = bridge_out();
    let (conn, _) = team.bridge_join("max".into(), out).await;
    let (so, mut site) = site_out();
    team.site_join("lea".into(), so).await;
    team.bridge_message(conn, presence(DriverState::Driving)).await;
    team.bridge_message(conn, session("nmfs_RACE_1000")).await;
    team.bridge_message(conn, lap(1)).await;
    site.wait(|e| matches!(e, SiteEvent::Lap(l) if l.lap == 1)).await;
    // Another driver's bridge uploaded a trace under its own id: a newer row with no track.
    sqlx::query("INSERT INTO sessions (id, team_id, kind, started_at) VALUES ('nmfs_RACE_2000', 'nmfs', 'race', (unixepoch() + 3600) * 1000)").execute(&app.db).await.unwrap();

    let hub2 = Hub::with_timings(Store::local(app.db.clone()), timings());
    let (so, _s) = site_out();
    let (_, snap) = hub2.team("nmfs").site_join("lea".into(), so).await;
    assert_eq!(snap.session.unwrap().session_id, "nmfs_RACE_1000");
    assert_eq!(snap.laps.len(), 1);
}

/// A bridge told once would keep sending 20 messages a second in vain at its next stint in the pits.
#[tokio::test(flavor = "multi_thread")]
async fn a_driver_back_out_of_the_car_is_told_again() {
    let (_app, hub) = setup().await;
    let team = hub.team("nmfs");
    let ((out, mut rx), (max_out, _max_rx)) = (bridge_out(), bridge_out());
    let (lea, _) = team.bridge_join("lea".into(), out).await;
    let (max, _) = team.bridge_join("max".into(), max_out).await;
    let mut told = 0;
    for _ in 0..2 {
        team.bridge_message(max, presence(DriverState::Driving)).await;
        team.bridge_message(lea, BridgeMessage::Car(Car::default())).await;
        team.bridge_message(max, presence(DriverState::Idle)).await;
        team.bridge_message(lea, presence(DriverState::Driving)).await;
        team.bridge_message(lea, presence(DriverState::Idle)).await;
    }
    tokio::time::sleep(Duration::from_millis(100)).await;
    while let Ok(m) = rx.try_recv() {
        told += matches!(m, ServerMessage::Rejected { .. }) as u32;
    }
    assert_eq!(told, 2);
}
