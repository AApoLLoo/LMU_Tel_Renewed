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
    RepairAndRefuel,
    PitEstimate,
    Usage,
}

/// (route, path, polling interval; `None` = once per session)
const ROUTES: [(Route, &str, Option<Duration>); 6] = [
    (Route::Weather, "/rest/sessions/weather", None),
    (Route::Sessions, "/rest/sessions", None),
    (Route::Garage, "/rest/garage/getPlayerGarageData", None),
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
        resp.json().await.ok()
    }
}

fn apply(d: &mut RestData, route: Route, body: Option<&Value>) {
    let v = body.unwrap_or(&Value::Null);
    match route {
        Route::Weather => d.forecast = body.map(forecast),
        Route::Sessions => {
            d.time_scale = v.pointer("/SESSSET_race_timescale/currentValue").and_then(Value::as_i64);
            d.private_qualifying = v.pointer("/SESSSET_private_qual/currentValue").and_then(Value::as_i64);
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
        }
        Route::PitEstimate => {
            d.penalty_time = num(v, "/penalties");
            d.pit_stop_estimate = body.cloned();
        }
        Route::Usage => d.stint_usage = body.cloned(),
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
}
