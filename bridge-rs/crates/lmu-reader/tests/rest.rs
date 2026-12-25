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
    assert_eq!(p.poll(t0 + Duration::from_secs(6)).await.track_map, Some(vec![[-2.5, -73.4], [-3.1, -78.7]]));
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
