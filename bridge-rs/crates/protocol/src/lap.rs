//! Analysis lap, sent over HTTP (`POST /api/laps`), idempotent on `(session_id, lap)`.

use crate::units::Wheels;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct LapUpload {
    pub session_id: String,
    pub lap: u32,
    pub driver_name: String,
    pub lap_time: Option<f64>,
    pub invalidated: bool,
    pub avg_speed_kmh: f64,
    pub samples: Vec<LapSample>,
}

/// A circuit's outline as the game gives it, sent over HTTP (`POST /api/teams/{id}/track`).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct TrackUpload {
    pub track: String,
    pub points: Vec<TrackPoint>,
    /// The pit lane, `[x, z]` in driving order.
    #[serde(default)]
    pub pit: Vec<[f64; 2]>,
    /// Where sectors 2 and 3 start, metres from the line; `None` until a car was seen crossing both.
    #[serde(default)]
    pub sectors_m: Option<[f64; 2]>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq)]
pub struct TrackPoint {
    pub x: f64,
    pub z: f64,
    /// Distance from the line, metres.
    pub d: f64,
}

/// One point of the lap trace.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct LapSample {
    pub distance_m: f64,
    pub speed_kmh: f64,
    pub x: f64,
    pub z: f64,
    /// 0–1
    pub throttle: f64,
    /// 0–1
    pub brake: f64,
    pub throttle_raw: f64,
    pub brake_raw: f64,
    pub clutch_raw: f64,
    pub steering: f64,
    pub gear: i32,
    pub rpm: f64,
    pub fuel_l: f64,
    pub ve_fraction: Option<f64>,
    pub tyre_wear: Wheels<f64>,
    pub drag: f64,
    pub downforce_front: f64,
    pub downforce_rear: f64,
    pub suspension_deflection: Wheels<f64>,
    pub ride_height: Wheels<f64>,
    pub suspension_force: Wheels<f64>,
    pub brake_temp_c: Wheels<f64>,
    pub brake_pressure: Wheels<f64>,
    pub lateral_force: Wheels<f64>,
    pub longitudinal_force: Wheels<f64>,
    pub tyre_load: Wheels<f64>,
    pub tyre_carcass_c: Wheels<f64>,
    pub tyre_inner_layer_c: Wheels<f64>,
}
