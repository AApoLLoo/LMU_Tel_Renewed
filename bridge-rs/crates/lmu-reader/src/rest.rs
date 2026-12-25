//! Client for LMU's local REST API (port 6397). Every value is optional: a failed or slow route yields `None`.

use futures::future::join_all;
use serde::Serialize;
use serde_json::Value;
use std::time::{Duration, Instant};

pub const DEFAULT_BASE_URL: &str = "http://localhost:6397";
const TIMEOUT: Duration = Duration::from_secs(1);
/// Per-session routes are retried at this pace until they succeed once.
const ONCE_RETRY: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Route {
    Weather,
    Sessions,
    Garage,
    TrackMap,
    RepairAndRefuel,
    PitEstimate,
    Usage,
}

/// (route, path, polling interval; `None` = once per session)
const ROUTES: [(Route, &str, Option<Duration>); 7] = [
    (Route::Weather, "/rest/sessions/weather", None),
    (Route::Sessions, "/rest/sessions", None),
    (Route::Garage, "/rest/garage/getPlayerGarageData", None),
    (Route::TrackMap, "/rest/watch/trackmap", None),
    (Route::RepairAndRefuel, "/rest/garage/UIScreen/RepairAndRefuel", Some(Duration::from_millis(200))),
    (Route::PitEstimate, "/rest/strategy/pitstop-estimate", Some(Duration::from_secs(1))),
    (Route::Usage, "/rest/strategy/usage", Some(Duration::from_secs(1))),
];

/// Every route path, for tools that record raw responses.
pub fn route_paths() -> impl Iterator<Item = &'static str> {
    ROUTES.iter().map(|r| r.1)
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct RestData {
    pub time_scale: Option<i64>,
    pub private_qualifying: Option<i64>,
    pub track_clock_time: Option<f64>,
    pub current_virtual_energy: Option<f64>,
    pub max_virtual_energy: Option<f64>,
    pub aero_damage: Option<f64>,
    pub brake_wear: Option<[f64; 4]>,
    pub suspension_damage: Option<[f64; 4]>,
    pub steering_wheel_range: Option<f64>,
    pub expected_fuel_consumption: Option<f64>,
    pub expected_virtual_energy_consumption: Option<f64>,
    pub penalty_time: Option<f64>,
    /// Raw `/rest/strategy/pitstop-estimate` response.
    pub pit_stop_estimate: Option<Value>,
    /// Raw `/rest/strategy/usage` response.
    pub stint_usage: Option<Value>,
    pub forecast: Option<Forecast>,
    pub pit_stop_times: Option<PitStopTimes>,
    /// Tyres the team may use in the session (`SESSSET_tires_available_in_garage`).
    pub tyres_available: Option<i64>,
    /// The circuit's racing line, a closed loop of `[x, z]` that starts anywhere on the lap.
    pub track_map: Option<Vec<[f64; 2]>>,
}

/// Pit crew timings from RepairAndRefuel's `pitStopTimes.times` (seconds; fills per second).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct PitStopTimes {
    pub fuel_fill_lps: Option<f64>,
    pub fuel_insert_s: Option<f64>,
    pub fuel_remove_s: Option<f64>,
    pub fuel_concurrent: bool,
    pub ve_fill_pct_s: Option<f64>,
    pub ve_insert_s: Option<f64>,
    pub ve_remove_s: Option<f64>,
    pub ve_concurrent: bool,
    pub four_tyres_s: Option<f64>,
    pub two_tyres_s: Option<f64>,
    pub tyres_concurrent: bool,
    pub driver_change_s: Option<f64>,
    pub driver_concurrent: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Forecast {
    pub practice: Vec<ForecastNode>,
    pub qualify: Vec<ForecastNode>,
    pub race: Vec<ForecastNode>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ForecastNode {
    /// Position of the node in the session, 0 = start, 1 = finish.
    pub start_fraction: f64,
    pub sky: Option<i64>,
    pub temp_c: Option<f64>,
    pub rain_chance: Option<f64>,
}

pub struct RestPoller {
    client: reqwest::Client,
    base: String,
    data: RestData,
    next_due: [Option<Instant>; ROUTES.len()],
    done_once: [bool; ROUTES.len()],
}

impl RestPoller {
    pub fn new(base_url: &str) -> Self {
        let client = reqwest::Client::builder().timeout(TIMEOUT).build().expect("reqwest client");
        Self {
            client,
            base: base_url.trim_end_matches('/').to_string(),
            data: RestData::default(),
            next_due: [None; ROUTES.len()],
            done_once: [false; ROUTES.len()],
        }
    }

    pub fn data(&self) -> &RestData {
        &self.data
    }

    /// Fetches every route that is due, in parallel, and returns the merged data.
    pub async fn poll(&mut self, now: Instant) -> &RestData {
        let due: Vec<usize> = (0..ROUTES.len())
            .filter(|&i| !(ROUTES[i].2.is_none() && self.done_once[i]))
            .filter(|&i| self.next_due[i].is_none_or(|t| now >= t))
            .collect();
        let results = join_all(due.iter().map(|&i| self.fetch(ROUTES[i].1))).await;
        for (&i, body) in due.iter().zip(results) {
            let (route, _, interval) = ROUTES[i];
            let ok = body.is_some();
            apply(&mut self.data, route, body.as_ref());
            match interval {
                Some(every) => self.next_due[i] = Some(now + every),
                None if ok => self.done_once[i] = true,
                None => self.next_due[i] = Some(now + ONCE_RETRY),
            }
        }
        &self.data
    }

    /// New session: per-session routes are read again.
    pub fn reset_session(&mut self) {
        for (i, r) in ROUTES.iter().enumerate() {
            if r.2.is_none() {
                self.done_once[i] = false;
                self.next_due[i] = None;
            }
        }
    }

    async fn fetch(&self, path: &str) -> Option<Value> {
        let resp = self.client.get(format!("{}{path}", self.base)).send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }
        // `null` is how the game says "not now", in the menus for example.
        resp.json().await.ok().filter(|v: &Value| !v.is_null())
    }
}

fn apply(d: &mut RestData, route: Route, body: Option<&Value>) {
    let v = body.unwrap_or(&Value::Null);
    match route {
        Route::Weather => d.forecast = body.map(forecast),
        Route::Sessions => {
            d.time_scale = v.pointer("/SESSSET_race_timescale/currentValue").and_then(Value::as_i64);
            d.private_qualifying = v.pointer("/SESSSET_private_qual/currentValue").and_then(Value::as_i64);
            d.tyres_available = v.pointer("/SESSSET_tires_available_in_garage/currentValue").and_then(Value::as_i64);
        }
        Route::Garage => {
            let text = |key: &str| v.pointer(&format!("/{key}/stringValue")).and_then(Value::as_str);
            d.steering_wheel_range = text("VM_STEER_LOCK").and_then(|s| numbers_in(s).first().copied());
            d.expected_fuel_consumption = text("VM_FUEL_CAPACITY").and_then(ratio);
            d.expected_virtual_energy_consumption = text("VM_VIRTUAL_ENERGY").and_then(ratio);
        }
        Route::RepairAndRefuel => {
            d.current_virtual_energy = num(v, "/fuelInfo/currentVirtualEnergy");
            d.max_virtual_energy = num(v, "/fuelInfo/maxVirtualEnergy");
            d.aero_damage = num(v, "/wearables/body/aero");
            d.brake_wear = wheels(v, "/wearables/brakes");
            d.suspension_damage = wheels(v, "/wearables/suspension");
            d.track_clock_time = num(v, "/sessionTime/timeOfDay");
            d.pit_stop_times = v.pointer("/pitStopTimes/times").map(pit_stop_times);
        }
        Route::PitEstimate => {
            d.penalty_time = num(v, "/penalties");
            d.pit_stop_estimate = body.cloned();
        }
        Route::Usage => d.stint_usage = body.cloned(),
        Route::TrackMap => d.track_map = body.map(racing_line),
    }
}

/// Type 0 is the racing line; the others are the pit lane, the garages and the grid.
fn racing_line(v: &Value) -> Vec<[f64; 2]> {
    let points = v.as_array().map(Vec::as_slice).unwrap_or_default();
    points.iter().filter(|p| p["type"] == 0).filter_map(|p| Some([num(p, "/x")?, num(p, "/z")?])).collect()
}

fn pit_stop_times(t: &Value) -> PitStopTimes {
    let n = |k: &str| t.get(k).and_then(Value::as_f64).filter(|x| x.is_finite());
    let on = |k: &str| n(k).is_some_and(|x| x != 0.0);
    PitStopTimes {
        fuel_fill_lps: n("FuelFillRate"),
        fuel_insert_s: n("FuelInsert"),
        fuel_remove_s: n("FuelRemove"),
        fuel_concurrent: on("FuelTimeConcurrent"),
        // The game gives a fraction per second.
        ve_fill_pct_s: n("virtualEnergyFillRate").map(|r| r * 100.0),
        ve_insert_s: n("virtualEnergyInsert"),
        ve_remove_s: n("virtualEnergyRemove"),
        ve_concurrent: on("virtualEnergyTimeConcurrent"),
        four_tyres_s: n("FourTireChange"),
        two_tyres_s: n("TwoTireChange"),
        tyres_concurrent: on("TireTimeConcurrent"),
        driver_change_s: n("DriverChange"),
        driver_concurrent: on("DriverConcurrent"),
    }
}

fn num(v: &Value, ptr: &str) -> Option<f64> {
    v.pointer(ptr).and_then(Value::as_f64).filter(|x| x.is_finite())
}

fn wheels(v: &Value, ptr: &str) -> Option<[f64; 4]> {
    let a = v.pointer(ptr)?.as_array()?;
    let mut out = [0.0; 4];
    for (o, x) in out.iter_mut().zip(a) {
        *o = x.as_f64().filter(|x| x.is_finite())?;
    }
    (a.len() >= 4).then_some(out)
}

/// Decimal numbers found in a setup string, e.g. "90.0L / 31.0 laps" -> [90.0, 31.0].
fn numbers_in(s: &str) -> Vec<f64> {
    s.split(|c: char| !(c.is_ascii_digit() || c == '.'))
        .filter_map(|t| t.trim_matches('.').parse().ok())
        .collect()
}

/// "amount / laps" setup strings give the expected usage per lap.
fn ratio(s: &str) -> Option<f64> {
    match numbers_in(s)[..] {
        [a, b, ..] if b != 0.0 => Some(a / b),
        _ => None,
    }
}

fn forecast(v: &Value) -> Forecast {
    const NODES: [(&str, f64); 5] = [("START", 0.0), ("NODE_25", 0.25), ("NODE_50", 0.5), ("NODE_75", 0.75), ("FINISH", 1.0)];
    let session = |key: &str| -> Vec<ForecastNode> {
        let Some(s) = v.get(key) else { return Vec::new() };
        NODES
            .iter()
            .filter_map(|&(name, start_fraction)| {
                let n = s.get(name)?;
                Some(ForecastNode {
                    start_fraction,
                    sky: n.pointer("/WNV_SKY/currentValue").and_then(Value::as_i64),
                    temp_c: num(n, "/WNV_TEMPERATURE/currentValue"),
                    rain_chance: num(n, "/WNV_RAIN_CHANCE/currentValue"),
                })
            })
            .collect()
    };
    Forecast { practice: session("PRACTICE"), qualify: session("QUALIFY"), race: session("RACE") }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_and_ratio() {
        assert_eq!(numbers_in("540 deg"), vec![540.0]);
        assert_eq!(ratio("90.0L / 31.0 laps"), Some(90.0 / 31.0));
        assert_eq!(ratio("90.0L"), None);
        assert_eq!(ratio("5 / 0 laps"), None);
    }

    #[test]
    fn rest_reads_pit_stop_times_and_tyres_available() {
        let mut d = RestData::default();
        let rr = serde_json::json!({"pitStopTimes":{"times":{"FuelFillRate":3.4,"FuelInsert":1,"FuelRemove":1,"FuelTimeConcurrent":1,
            "virtualEnergyFillRate":0.025,"virtualEnergyInsert":0,"virtualEnergyTimeConcurrent":1,
            "FourTireChange":12,"TwoTireChange":4.5,"TireTimeConcurrent":0,"DriverChange":25,"DriverConcurrent":1}}});
        apply(&mut d, Route::RepairAndRefuel, Some(&rr));
        let p = d.pit_stop_times.clone().unwrap();
        assert_eq!(p.fuel_fill_lps, Some(3.4));
        assert_eq!(p.ve_fill_pct_s, Some(2.5));
        assert_eq!(p.ve_insert_s, Some(0.0));
        assert_eq!(p.ve_remove_s, None);
        assert!(p.fuel_concurrent && p.ve_concurrent && p.driver_concurrent && !p.tyres_concurrent);
        assert_eq!((p.four_tyres_s, p.two_tyres_s, p.driver_change_s), (Some(12.0), Some(4.5), Some(25.0)));

        apply(&mut d, Route::Sessions, Some(&serde_json::json!({"SESSSET_tires_available_in_garage":{"currentValue":56}})));
        assert_eq!(d.tyres_available, Some(56));
        apply(&mut d, Route::Sessions, Some(&serde_json::json!({})));
        assert_eq!(d.tyres_available, None);
        apply(&mut d, Route::RepairAndRefuel, Some(&serde_json::json!({})));
        assert_eq!(d.pit_stop_times, None);
    }
}
