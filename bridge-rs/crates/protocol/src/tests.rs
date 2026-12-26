use super::*;
use serde_json::{Value, json};

fn sample_car() -> Car {
    Car { rpm: None, gear: Some(4), speed_kmh: Some(212.5), ..Car::default() }
}

fn bridge_messages() -> Vec<BridgeMessage> {
    vec![
        BridgeMessage::Hello(Hello {
            protocol_version: PROTOCOL_VERSION,
            bridge_version: "0.1.0".into(),
            team_id: "nmfs-24h".into(),
            token: "jwt".into(),
        }),
        BridgeMessage::Presence(Presence {
            state: DriverState::Driving,
            driver_name: "Max".into(),
            vehicle_index: Some(3),
            session_kind: SessionKind::Race,
        }),
        BridgeMessage::Car(sample_car()),
        BridgeMessage::Field(Field {
            vehicles: vec![FieldVehicle { id: 7, position: Some(1), ..FieldVehicle::default() }],
            ..Field::default()
        }),
        BridgeMessage::Env(Env { penalty_time_s: Some(10.0), ..Env::default() }),
        BridgeMessage::SessionStarted(SessionStarted {
            session_id: "nmfs-24h_RACE_1765400000".into(),
            kind: SessionKind::Race,
            track: "Le Mans".into(),
            driver_name: "Max".into(),
            elapsed_s: Some(3600.0),
        }),
        BridgeMessage::LapCompleted(LapCompleted {
            session_id: "s".into(),
            lap: 12,
            sectors_s: [Some(70.1), Some(71.2), None],
            tyre_wear: [Some(0.9), Some(0.9), Some(0.92), None],
            stationary_s: Some(24.5),
            lap_time: Some(211.442),
            fuel_used: None,
            ve_used: Some(0.081),
            invalidated: false,
            pit_lap: true,
        }),
        BridgeMessage::RunStarted(run_started()),
    ]
}

fn run_started() -> RunStarted {
    RunStarted {
        session_id: "s".into(),
        first_lap: 0,
        vehicle: "NMFS #59".into(),
        class: "GT3".into(),
        compound: Some("Medium".into()),
        fuel_l: Some(86.0),
        wetness: None,
        setup: vec![SetupValue { key: "VM_REAR_WING".into(), value: 1.0, min: 0.0, max: 6.0, text: "6.0 deg".into() }],
        left_s: Some(61.5),
    }
}

#[test]
fn a_run_is_its_start_and_what_is_said_of_it() {
    let run = Run { start: run_started(), name: "Base".into(), note: String::new(), test_id: None };
    let v = serde_json::to_value(&run).unwrap();
    assert_eq!((&v["first_lap"], &v["name"], &v["test_id"]), (&json!(0), &json!("Base"), &Value::Null));
    assert_eq!(serde_json::from_value::<Run>(v).unwrap(), run);
}

fn server_messages() -> Vec<ServerMessage> {
    vec![
        ServerMessage::Welcome { active_driver: Some("Max".into()) },
        ServerMessage::ActiveDriverChanged { active_driver: None },
        ServerMessage::Rejected { reason: RejectReason::NotActiveDriver, message: "x".into() },
        ServerMessage::Error { message: "boom".into() },
    ]
}

#[test]
fn hello_serializes_with_tag() {
    let v = serde_json::to_value(&bridge_messages()[0]).unwrap();
    assert_eq!(v["t"], "hello");
    assert_eq!(v["protocol_version"], 1);
}

#[test]
fn roundtrip_every_message() {
    for m in bridge_messages() {
        let back: BridgeMessage = serde_json::from_str(&serde_json::to_string(&m).unwrap()).unwrap();
        assert_eq!(back, m);
    }
    for m in server_messages() {
        let back: ServerMessage = serde_json::from_str(&serde_json::to_string(&m).unwrap()).unwrap();
        assert_eq!(back, m);
    }
}

#[test]
fn missing_value_is_null() {
    let v = serde_json::to_value(BridgeMessage::Car(sample_car())).unwrap();
    assert!(v["rpm"].is_null());
    assert_eq!(v["t"], "car");
}

#[test]
fn rejected_reason_is_snake_case() {
    let v = serde_json::to_value(&server_messages()[2]).unwrap();
    assert_eq!(v, json!({"t": "rejected", "reason": "not_active_driver", "message": "x"}));
}

#[test]
fn unknown_type_is_error() {
    assert!(serde_json::from_value::<BridgeMessage>(json!({"t": "nope"})).is_err());
}

#[test]
fn lap_upload_roundtrip() {
    let up = LapUpload {
        session_id: "s".into(),
        lap: 3,
        driver_name: "Max".into(),
        lap_time: Some(200.0),
        invalidated: false,
        avg_speed_kmh: 180.0,
        samples: vec![LapSample { distance_m: 10.0, speed_kmh: 150.0, ..LapSample::default() }],
    };
    let v: Value = serde_json::to_value(&up).unwrap();
    assert_eq!(v["samples"][0]["distance_m"], 10.0);
    assert_eq!(serde_json::from_value::<LapUpload>(v).unwrap(), up);
}

/// Writes every exported type to `bindings/` (run with `--ignored` after changing a type).
#[test]
#[ignore]
fn export_bindings() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("bindings");
    export_all(&dir);
}

#[test]
fn bindings_are_up_to_date() {
    let tmp = tempfile::tempdir().unwrap();
    export_all(tmp.path());
    let committed = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("bindings");
    for entry in std::fs::read_dir(tmp.path()).unwrap() {
        let entry = entry.unwrap();
        let fresh = std::fs::read_to_string(entry.path()).unwrap();
        let old = std::fs::read_to_string(committed.join(entry.file_name())).unwrap_or_default();
        assert_eq!(
            normalize(&old),
            normalize(&fresh),
            "{:?} is stale: run `cargo test -p protocol -- --ignored export_bindings` and commit",
            entry.file_name()
        );
    }
}

fn normalize(s: &str) -> String {
    s.replace("\r\n", "\n")
}

fn site_requests() -> Vec<SiteRequest> {
    vec![
        SiteRequest::Hello { protocol_version: SITE_PROTOCOL_VERSION, token: "jwt".into(), team_id: "nmfs".into(), light: false },
        SiteRequest::StrategyEdit { base_version: 3, plan: json!({"stints": [1, 2]}) },
        SiteRequest::ChatSend { text: "box box".into() },
    ]
}

fn site_events() -> Vec<SiteEvent> {
    let lap = LapRecord {
        session_id: "nmfs_RACE_1".into(),
        lap: 4,
        sectors_s: [Some(70.1), Some(71.2), Some(70.1)],
        tyre_wear: [Some(0.9), Some(0.9), Some(0.92), None],
        stationary_s: Some(24.5),
        driver: "max".into(),
        lap_time: Some(211.4),
        fuel_used: None,
        ve_used: Some(0.08),
        invalidated: false,
        pit_lap: true,
    };
    let session = SessionSummary { session_id: "nmfs_RACE_1".into(), kind: SessionKind::Race, track: "Le Mans".into(), started_at_ms: 1 };
    let strategy = StrategyDoc { version: 2, plan: json!({"a": 1}), edited_by: Some("léa".into()) };
    let chat = ChatLine { from: "léa".into(), text: "ok".into(), at_ms: 5 };
    let presence = PresenceEntry { user: "max".into(), state: DriverState::Driving, in_game_name: "Max V".into(), last_seen_ms: 9 };
    vec![
        SiteEvent::Welcome { role: TeamRole::Leader },
        SiteEvent::Rejected { reason: SiteRejectReason::BadOrigin, message: "x".into() },
        SiteEvent::Snapshot(Snapshot {
            session: Some(session.clone()),
            laps: vec![lap.clone()],
            stints: vec![Stint { driver: "max".into(), first_lap: 1, last_lap: 4, laps: 4 }],
            averages: Averages { fuel_per_lap: Some(2.9), ve_per_lap: None, lap_time: Some(211.0), laps_used: 3 },
            presence: vec![presence.clone()],
            active_driver: Some("max".into()),
            strategy: strategy.clone(),
            chat: vec![chat.clone()],
            car: Some(sample_car()),
            field: None,
            env: None,
            field_history: FieldHistory {
                laps: vec![FieldLap { vehicle_id: 9, vehicle: "Rival #9".into(), driver: "Rival".into(), class: "LMP2".into(), lap: 3, lap_time: Some(101.0), pit: true, sectors_s: [None; 3], end_s: None }],
                stops: vec![FieldStop { vehicle_id: 9, vehicle: "Rival #9".into(), lap: 3, pit_in_s: None, pit_out_s: None }],
            },
            cautions: vec![Caution { from_s: 60.0, to_s: None }],
        }),
        SiteEvent::Car(sample_car()),
        SiteEvent::Field(Field::default()),
        SiteEvent::Env(Env::default()),
        SiteEvent::Lap(lap),
        SiteEvent::Stints { stints: vec![] },
        SiteEvent::Averages(Averages::default()),
        SiteEvent::Presence { drivers: vec![presence] },
        SiteEvent::ActiveDriver { name: None },
        SiteEvent::Session(session),
        SiteEvent::Strategy(strategy.clone()),
        SiteEvent::StrategyConflict { current: strategy },
        SiteEvent::Chat(chat),
        SiteEvent::FieldLap(FieldLap { vehicle_id: 1, vehicle: "A".into(), driver: "a".into(), class: "GT3".into(), lap: 1, lap_time: None, pit: false, sectors_s: [None; 3], end_s: None }),
        SiteEvent::FieldStop(FieldStop { vehicle_id: 1, vehicle: "A".into(), lap: 1, pit_in_s: Some(1.0), pit_out_s: Some(2.0) }),
        SiteEvent::Error { message: "boom".into() },
    ]
}

#[test]
fn site_hello_serializes_with_tag() {
    let v = serde_json::to_value(&site_requests()[0]).unwrap();
    assert_eq!(v["t"], "hello");
    assert_eq!(v["protocol_version"], 1);
    assert_eq!(v["team_id"], "nmfs");
}

#[test]
fn roundtrip_every_site_message() {
    for m in site_requests() {
        let s = serde_json::to_string(&m).unwrap();
        assert_eq!(serde_json::from_str::<SiteRequest>(&s).unwrap(), m, "{s}");
    }
    for m in site_events() {
        let s = serde_json::to_string(&m).unwrap();
        assert_eq!(serde_json::from_str::<SiteEvent>(&s).unwrap(), m, "{s}");
    }
    let v = serde_json::to_value(SiteEvent::StrategyConflict { current: StrategyDoc::default() }).unwrap();
    assert_eq!(v["t"], "strategy_conflict");
}

/// What an app of the Paddock's first stage says.
#[test]
fn an_older_card_is_understood() {
    let live: GarageLive = serde_json::from_value(json!({
        "track": "Spa", "kind": "race", "driver": "Max", "class": "GT3", "class_position": 5, "class_cars": 14,
        "remaining_s": 22320.0, "in_pits": false, "yellow": false, "best_lap_s": 138.2, "last_lap_s": null
    }))
    .unwrap();
    assert_eq!((live.ahead, live.behind, live.finished), (None, None, false));
    let hello = serde_json::from_value(json!({ "t": "hello", "protocol_version": 1, "token": "jwt", "team_id": "nmfs" })).unwrap();
    assert_eq!(site_requests()[0], hello, "a full page");
}

#[test]
fn empty_strategy_is_version_0() {
    let d = StrategyDoc::default();
    assert_eq!(d.version, 0);
    assert_eq!(d.plan, json!({}));
    assert_eq!(d.edited_by, None);
}

/// JSON numbers arrive as `number` in JavaScript: a `bigint` type would lie to the site.
#[test]
fn no_bigint_in_bindings() {
    let tmp = tempfile::tempdir().unwrap();
    export_all(tmp.path());
    for entry in std::fs::read_dir(tmp.path()).unwrap() {
        let path = entry.unwrap().path();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(!text.contains("bigint"), "{path:?} has a bigint field: add #[ts(type = \"number\")]");
    }
}

/// A bridge older than the sector fields still sends laps the server can read.
#[test]
fn old_lap_completed_without_sectors_still_parses() {
    let old = r#"{"t":"lap_completed","session_id":"nmfs_RACE_1","lap":3,"lap_time":101.5,"fuel_used":2.1,"ve_used":null,"invalidated":false,"pit_lap":false}"#;
    let BridgeMessage::LapCompleted(l) = serde_json::from_str::<BridgeMessage>(old).unwrap() else { panic!("not a lap") };
    assert_eq!(l.sectors_s, [None, None, None]);
    assert_eq!((l.tyre_wear, l.stationary_s), ([None; 4], None));
}
