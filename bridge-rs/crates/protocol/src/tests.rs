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
            team_id: "fbt-24h".into(),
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
            session_id: "fbt-24h_RACE_1765400000".into(),
            kind: SessionKind::Race,
            track: "Le Mans".into(),
            driver_name: "Max".into(),
        }),
        BridgeMessage::LapCompleted(LapCompleted {
            session_id: "s".into(),
            lap: 12,
            lap_time: Some(211.442),
            fuel_used: None,
            ve_used: Some(0.081),
            invalidated: false,
            pit_lap: true,
        }),
    ]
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
