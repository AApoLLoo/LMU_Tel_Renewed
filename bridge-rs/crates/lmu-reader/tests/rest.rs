use lmu_reader::rest::RestPoller;
use std::time::{Duration, Instant};
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn fixture(name: &str) -> serde_json::Value {
    let p = format!("{}/tests/fixtures/rest/{name}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

async fn serve(server: &MockServer, route: &str, body: serde_json::Value) {
    Mock::given(method("GET")).and(path(route)).respond_with(ResponseTemplate::new(200).set_body_json(body)).mount(server).await;
}

#[tokio::test]
async fn parses_repair_and_refuel() {
    let server = MockServer::start().await;
    serve(&server, "/rest/garage/UIScreen/RepairAndRefuel", fixture("repair_and_refuel.json")).await;
    let mut p = RestPoller::new(&server.uri());
    let d = p.poll(Instant::now()).await;
    assert_eq!(d.current_virtual_energy, Some(612.5));
    assert_eq!(d.max_virtual_energy, Some(950.0));
    assert_eq!(d.aero_damage, Some(0.12));
    assert_eq!(d.brake_wear, Some([0.91, 0.92, 0.95, 0.96]));
    assert_eq!(d.suspension_damage, Some([0.0, 0.05, 0.0, 0.0]));
    assert_eq!(d.track_clock_time, Some(52300.0));
}

#[tokio::test]
async fn parses_session_garage_weather_and_pit() {
    let server = MockServer::start().await;
    serve(&server, "/rest/sessions", fixture("sessions.json")).await;
    serve(&server, "/rest/garage/getPlayerGarageData", fixture("garage.json")).await;
    serve(&server, "/rest/sessions/weather", fixture("weather.json")).await;
    serve(&server, "/rest/strategy/pitstop-estimate", fixture("pitstop_estimate.json")).await;
    let mut p = RestPoller::new(&server.uri());
    let d = p.poll(Instant::now()).await.clone();
    assert_eq!(d.time_scale, Some(2));
    assert_eq!(d.private_qualifying, Some(1));
    assert_eq!(d.steering_wheel_range, Some(540.0));
    assert!((d.expected_fuel_consumption.unwrap() - 90.0 / 31.0).abs() < 1e-9);
    assert!((d.expected_virtual_energy_consumption.unwrap() - 100.0 / 12.5).abs() < 1e-9);
    assert_eq!(d.penalty_time, Some(10.0));
    assert_eq!(d.pit_stop_estimate.unwrap()["total"], 42.5);
    let race = d.forecast.unwrap().race;
    assert_eq!(race.len(), 5);
    assert_eq!(race[2].rain_chance, Some(80.0));
    assert_eq!(race[2].start_fraction, 0.5);
    assert_eq!(race[0].temp_c, Some(21.4));
}

#[tokio::test]
async fn missing_key_is_none() {
    let server = MockServer::start().await;
    serve(&server, "/rest/garage/UIScreen/RepairAndRefuel", serde_json::json!({})).await;
    let mut p = RestPoller::new(&server.uri());
    let d = p.poll(Instant::now()).await;
    assert_eq!(d.current_virtual_energy, None);
    assert_eq!(d.aero_damage, None);
    assert_eq!(d.brake_wear, None);
}

#[tokio::test]
async fn slow_route_times_out() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({})).set_delay(Duration::from_secs(3)))
        .mount(&server)
        .await;
    let mut p = RestPoller::new(&server.uri());
    let start = Instant::now();
    let d = p.poll(Instant::now()).await;
    assert!(start.elapsed() < Duration::from_millis(1500), "took {:?}", start.elapsed());
    assert_eq!(d.current_virtual_energy, None);
}

#[tokio::test]
async fn non_repeating_routes_polled_once_per_session() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/rest/sessions/weather"))
        .respond_with(ResponseTemplate::new(200).set_body_json(fixture("weather.json")))
        .expect(2)
        .mount(&server)
        .await;
    let mut p = RestPoller::new(&server.uri());
    let t0 = Instant::now();
    p.poll(t0).await;
    p.poll(t0 + Duration::from_secs(10)).await;
    p.reset_session();
    p.poll(t0 + Duration::from_secs(20)).await;
}

#[tokio::test]
async fn track_map_keeps_the_racing_line_and_waits_for_the_circuit() {
    let server = MockServer::start().await;
    let route = "/rest/watch/trackmap";
    // In the menus the game answers 200 with null: the circuit is not there yet.
    Mock::given(method("GET")).and(path(route)).respond_with(ResponseTemplate::new(200).set_body_json(serde_json::Value::Null)).up_to_n_times(1).mount(&server).await;
    serve(&server, route, serde_json::json!([
        {"type": 0, "x": -2.5, "y": -0.4, "z": -73.4}, {"type": 0, "x": -3.1, "y": -0.4, "z": -78.7},
        {"type": 1, "x": 9.0, "y": 0.0, "z": 9.0}, {"type": 12, "x": 8.0, "y": 0.0, "z": 8.0}])).await;
    let mut p = RestPoller::new(&server.uri());
    let t0 = Instant::now();
    assert_eq!(p.poll(t0).await.track_map, None);
    let d = p.poll(t0 + Duration::from_secs(6)).await;
    assert_eq!(d.track_map, Some(vec![[-2.5, -73.4], [-3.1, -78.7]]));
    assert_eq!(d.pit_lane, [[9.0, 9.0]]);
}

/// Shapes copied from the game's answers (Monza, GT3, 2026-12-25).
#[tokio::test]
async fn reads_setup_tyres_contacts_and_past_laps() {
    let server = MockServer::start().await;
    let setting = |v: f64, max: f64, text: &str| serde_json::json!({"value": v, "minValue": 0, "maxValue": max, "stringValue": text, "available": true});
    serve(&server, "/rest/garage/getPlayerGarageData", serde_json::json!({
        "VM_REAR_WING": setting(1.0, 7.0, "6.0 deg"),
        "WM_CAMBER-W_FL": setting(30.0, 33.0, "-2.0 deg"),
        "VM_GEAR_1": setting(0.0, 1.0, "Fixed"),
        "VM_PITSTOP_1": setting(60.0, 121.0, "N/A"),
        "VM_FUEL_CAPACITY": setting(0.0, 1.0, "86.0l (0.0 tours)"),
        "symmetric": true
    })).await;
    serve(&server, "/rest/garage/UIScreen/TireManagement", serde_json::json!({
        "expectedUsage": {"fuelConsumption": 3.236, "virtualEnergyFractionPerLap": 0.0384},
        "optimalCompoundConditions": {"compounds": [{"optimalTemperature": 92, "type": "Medium"}, {"optimalTemperature": 50, "type": "Wet"}]},
        "tireInventory": {"maxAvailableTires": 56, "newTires": 52}
    })).await;
    serve(&server, "/rest/watch/getIncidentsList/1", serde_json::json!([{"contactWith": "Immovable", "et": 35.9, "player": "Max"}])).await;
    serve(&server, "/rest/watch/standings/history", serde_json::json!({"0": [
        {"carClass": "GT3", "driverName": "Max", "lapTime": -1, "pitting": true, "sectorTime1": -1, "sectorTime2": -1, "slotID": 0, "totalLaps": 0, "vehicleName": "NMFS #59"},
        {"carClass": "GT3", "driverName": "Max", "lapTime": 104.78, "pitting": false, "sectorTime1": 27.0, "sectorTime2": 66.84, "slotID": 0, "totalLaps": 2, "vehicleName": "NMFS #59"}]})).await;
    let mut p = RestPoller::new(&server.uri());
    let d = p.poll(Instant::now()).await;
    let keys: Vec<_> = d.setup.iter().map(|s| (s.key.as_str(), s.value, s.min, s.max, s.text.as_str())).collect();
    assert_eq!(keys, [("VM_REAR_WING", 1.0, 0.0, 6.0, "6.0 deg"), ("WM_CAMBER-W_FL", 30.0, 0.0, 32.0, "-2.0 deg")]);
    assert_eq!((d.expected_fuel_consumption, d.expected_virtual_energy_consumption), (Some(3.236), Some(3.84)));
    assert_eq!(d.tyres_new, Some(52));
    assert_eq!(d.compounds.iter().map(|c| (c.name.as_str(), c.optimal_c)).collect::<Vec<_>>(), [("Medium", Some(92.0)), ("Wet", Some(50.0))]);
    assert_eq!((d.contacts[0].driver.as_str(), d.contacts[0].with.as_str(), d.contacts[0].at_s), ("Max", "Immovable", 35.9));
    let laps = d.lap_history.as_ref().unwrap();
    assert_eq!(laps.len(), 1, "the line of a car that has done no lap is not a lap");
    assert_eq!((laps[0].total_laps, laps[0].lap_time, laps[0].sector2, laps[0].vehicle.as_str()), (2, 104.78, 66.84, "NMFS #59"));
}

#[tokio::test]
async fn forecast_reads_humidity_and_wind() {
    let server = MockServer::start().await;
    let v = |x: f64| serde_json::json!({"currentValue": x});
    serve(&server, "/rest/sessions/weather", serde_json::json!({"RACE": {"START": {"WNV_HUMIDITY": v(60.0), "WNV_WINDSPEED": v(4.0), "WNV_WINDDIRECTION": v(3.0)}}})).await;
    let mut p = RestPoller::new(&server.uri());
    let n = p.poll(Instant::now()).await.forecast.clone().unwrap().race[0].clone();
    assert_eq!((n.humidity, n.wind_kmh, n.wind_direction), (Some(60.0), Some(14.4), Some(3)));
}

#[tokio::test]
async fn repeating_route_respects_interval() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/rest/strategy/usage"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({"me": []})))
        .expect(2)
        .mount(&server)
        .await;
    let mut p = RestPoller::new(&server.uri());
    let t0 = Instant::now();
    p.poll(t0).await;
    p.poll(t0 + Duration::from_millis(500)).await;
    p.poll(t0 + Duration::from_millis(1100)).await;
}
