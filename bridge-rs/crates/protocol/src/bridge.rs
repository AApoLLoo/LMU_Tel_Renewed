//! Bridge → server messages (WebSocket, JSON text frames tagged by `t`).

use crate::site::FieldLap;
use crate::units::{Vec3, Wheels};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum BridgeMessage {
    Hello(Hello),
    Presence(Presence),
    Car(Car),
    Field(Field),
    Env(Env),
    SessionStarted(SessionStarted),
    LapCompleted(LapCompleted),
    LapHistory(LapHistory),
    RunStarted(RunStarted),
}

/// First message on every connection.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct Hello {
    pub protocol_version: u16,
    pub bridge_version: String,
    pub team_id: String,
    pub token: String,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum DriverState {
    #[default]
    Idle,
    Driving,
    Pit,
    Spectate,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SessionKind {
    #[default]
    Test,
    Practice,
    Qualify,
    Warmup,
    Race,
}

/// 1 Hz, always sent.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct Presence {
    pub state: DriverState,
    pub driver_name: String,
    pub vehicle_index: Option<u32>,
    pub session_kind: SessionKind,
}

/// 20 Hz, own car only, only while this bridge's driver is the active one.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Car {
    pub lap: Option<u32>,
    pub lap_distance_m: Option<f64>,
    pub gear: Option<i32>,
    pub rpm: Option<f64>,
    pub max_rpm: Option<f64>,
    pub speed_kmh: Option<f64>,
    pub inputs: Inputs,
    pub fuel_l: Option<f64>,
    pub fuel_capacity_l: Option<f64>,
    /// Virtual energy left, 0–1.
    pub ve_fraction: Option<f64>,
    pub oil_temp_c: Option<f64>,
    pub water_temp_c: Option<f64>,
    pub turbo_kpa: Option<f64>,
    pub engine_torque_nm: Option<f64>,
    pub steering_torque_nm: Option<f64>,
    pub local_velocity: Option<Vec3>,
    pub local_acceleration: Option<Vec3>,
    pub tyres: Tyres,
    pub brakes: Brakes,
    pub electronics: Electronics,
    pub hybrid: Hybrid,
    pub damage: Damage,
    pub delta_best_s: Option<f64>,
    pub lap_invalidated: bool,
    pub gap_car_ahead_s: Option<f64>,
    pub gap_car_behind_s: Option<f64>,
    /// Track-limit steps collected (LMU's `mTrackLimitsSteps`): points × steps per point.
    #[serde(default)]
    pub track_limits_steps: Option<u8>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Inputs {
    /// 0–1
    pub throttle: Option<f64>,
    /// 0–1
    pub brake: Option<f64>,
    /// 0–1
    pub clutch: Option<f64>,
    /// −1 (left) to 1 (right)
    pub steering: Option<f64>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Tyres {
    /// Average of the three surface readings (inner, centre, outer).
    pub surface_c: Wheels<Option<f64>>,
    pub carcass_c: Wheels<Option<f64>>,
    pub inner_layer_c: Wheels<Option<f64>>,
    pub pressure_kpa: Wheels<Option<f64>>,
    /// Tread left, 0–1 (1 = new).
    pub wear: Wheels<Option<f64>>,
    pub compound: Wheels<Option<String>>,
    pub flat: Wheels<bool>,
    pub detached: Wheels<bool>,
    /// Temperature the tyre works best at, °C.
    #[serde(default)]
    pub optimal_c: Wheels<Option<f64>>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Brakes {
    pub temp_c: Wheels<Option<f64>>,
    /// Wear from LMU's REST API, 0–1.
    pub wear: Wheels<Option<f64>>,
    /// Rear brake bias, 0–1.
    pub rear_bias: Option<f64>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Electronics {
    pub tc: Option<u8>,
    pub tc_max: Option<u8>,
    pub tc_slip: Option<u8>,
    pub tc_cut: Option<u8>,
    pub abs: Option<u8>,
    pub abs_max: Option<u8>,
    pub motor_map: Option<u8>,
    pub brake_migration: Option<u8>,
    pub anti_sway_front: Option<u8>,
    pub anti_sway_rear: Option<u8>,
    pub tc_active: bool,
    pub abs_active: bool,
    pub speed_limiter_active: bool,
    pub headlights: bool,
    pub wiper_state: Option<u8>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Hybrid {
    /// Battery charge, 0–1.
    pub battery_fraction: Option<f64>,
    pub motor_rpm: Option<f64>,
    pub motor_torque_nm: Option<f64>,
    pub motor_temp_c: Option<f64>,
    /// LMU's raw motor state (0 unavailable, 1 inactive, 2 propulsion, 3 regeneration).
    pub motor_state: Option<u8>,
    #[serde(default)]
    pub regen_kw: Option<f64>,
    /// State of charge, 0–1.
    #[serde(default)]
    pub soc: Option<f64>,
    /// Lift-and-coast progress, 0–100.
    #[serde(default)]
    pub lift_and_coast: Option<u8>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Damage {
    /// Severity of the 8 body zones, 0–2.
    pub dents: [u8; 8],
    pub overheating: bool,
    /// From LMU's REST API, 0–1.
    pub aero: Option<f64>,
    pub suspension: Wheels<Option<f64>>,
}

/// 2 Hz: session state and the whole field.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Field {
    pub session: SessionInfo,
    pub vehicles: Vec<FieldVehicle>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct SessionInfo {
    pub kind: SessionKind,
    pub track: String,
    pub track_length_m: Option<f64>,
    pub elapsed_s: Option<f64>,
    pub end_s: Option<f64>,
    pub remaining_s: Option<f64>,
    pub max_laps: Option<i32>,
    /// LMU game phase (5 green, 6 full-course yellow, 8 over…).
    pub game_phase: u8,
    pub yellow_flag_state: i8,
    /// 1 where a local yellow is out.
    pub sector_flags: [i8; 3],
    pub time_of_day_s: Option<f64>,
    pub ambient_c: Option<f64>,
    pub track_c: Option<f64>,
    /// 0–1
    pub raining: Option<f64>,
    /// 0–1
    pub cloud_coverage: Option<f64>,
    pub wetness_avg: Option<f64>,
    pub wetness_min: Option<f64>,
    pub wetness_max: Option<f64>,
    pub wind: Option<Vec3>,
    /// Track-limit steps per point and per penalty; `None` when the session has none.
    #[serde(default)]
    pub track_limits_steps_per_point: Option<u8>,
    #[serde(default)]
    pub track_limits_steps_per_penalty: Option<u8>,
    /// LMU's raw `mTrackGripLevel`: the header does not say what each level means.
    #[serde(default)]
    pub grip_level: Option<u8>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct FieldVehicle {
    pub id: i32,
    pub is_player: bool,
    pub driver: String,
    pub vehicle: String,
    pub class: String,
    pub position: Option<u32>,
    pub class_position: Option<u32>,
    pub laps: Option<u32>,
    pub best_lap_s: Option<f64>,
    pub last_lap_s: Option<f64>,
    pub estimated_lap_s: Option<f64>,
    pub gap_leader_s: Option<f64>,
    pub gap_next_s: Option<f64>,
    pub laps_behind_leader: Option<i32>,
    pub laps_behind_next: Option<i32>,
    pub lap_distance_m: Option<f64>,
    pub sector: u8,
    pub in_pits: bool,
    pub in_garage: bool,
    pub pit_state: u8,
    pub pit_stops: u32,
    pub penalties: u32,
    /// Laps since the car last left the pits (tracked by the bridge).
    pub stint_laps: Option<u32>,
    pub finish_status: i8,
    pub fuel_fraction: Option<f64>,
    pub x: Option<f64>,
    pub z: Option<f64>,
    /// Sector times of the last lap, split (not cumulative).
    #[serde(default)]
    pub last_sectors_s: [Option<f64>; 3],
    /// The game shows this car the blue flag.
    #[serde(default)]
    pub blue_flag: bool,
    /// When its lap began, on the session's clock.
    #[serde(default)]
    pub lap_start_s: Option<f64>,
}

/// Every 5 s: data from LMU's REST API.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Env {
    #[ts(type = "number | null")]
    pub time_scale: Option<i64>,
    #[ts(type = "number | null")]
    pub private_qualifying: Option<i64>,
    pub track_clock_s: Option<f64>,
    pub ve_current: Option<f64>,
    pub ve_max: Option<f64>,
    pub expected_fuel_per_lap: Option<f64>,
    pub expected_ve_per_lap: Option<f64>,
    pub penalty_time_s: Option<f64>,
    pub steering_wheel_range_deg: Option<f64>,
    /// Raw LMU `/rest/strategy/pitstop-estimate` response.
    #[ts(type = "unknown")]
    pub pit_estimate: Option<serde_json::Value>,
    /// Raw LMU `/rest/strategy/usage` response.
    #[ts(type = "unknown")]
    pub stint_usage: Option<serde_json::Value>,
    pub forecast: Option<Forecast>,
    #[serde(default)]
    pub pit_stop_times: Option<PitStopTimes>,
    /// Tyres available for the event (`SESSSET_tires_available_in_garage`).
    #[serde(default)]
    #[ts(type = "number | null")]
    pub tyres_available: Option<i64>,
    /// New tyres left in the garage.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub tyres_new: Option<i64>,
    /// Compounds the car can take.
    #[serde(default)]
    pub compounds: Vec<Compound>,
    /// The car's setup, adjustable settings only.
    #[serde(default)]
    pub setup: Vec<SetupValue>,
    /// Contacts of every car, oldest first.
    #[serde(default)]
    pub contacts: Vec<Contact>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Compound {
    pub name: String,
    /// Temperature it works best at, °C.
    pub optimal_c: Option<f64>,
}

/// One setting of the garage. `value` runs from `min` to `max`, both included; `text` is what the game shows for it.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct SetupValue {
    /// LMU's name: `VM_REAR_WING`, `WM_CAMBER-W_FL`…
    pub key: String,
    pub value: f64,
    pub min: f64,
    pub max: f64,
    pub text: String,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Contact {
    pub driver: String,
    /// What was hit: another driver, or LMU's word for scenery (`Immovable`…).
    pub with: String,
    /// Session time, seconds.
    pub at_s: f64,
}

/// LMU's pit crew times (`pitStopTimes.times`). Concurrent operations run together; the others
/// add up after them.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct PitStopTimes {
    pub fuel_fill_lps: Option<f64>,
    pub fuel_insert_s: Option<f64>,
    pub fuel_remove_s: Option<f64>,
    pub fuel_concurrent: bool,
    /// Virtual energy, % per second.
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

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Forecast {
    pub practice: Vec<ForecastNode>,
    pub qualify: Vec<ForecastNode>,
    pub race: Vec<ForecastNode>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct ForecastNode {
    /// Position in the session, 0 = start, 1 = finish.
    pub start_fraction: f64,
    #[ts(type = "number | null")]
    pub sky: Option<i64>,
    pub temp_c: Option<f64>,
    /// 0–100
    pub rain_chance: Option<f64>,
    /// 0–100
    #[serde(default)]
    pub humidity: Option<f64>,
    #[serde(default)]
    pub wind_kmh: Option<f64>,
    /// Eighths of a turn clockwise from north.
    #[serde(default)]
    pub wind_direction: Option<u8>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct SessionStarted {
    /// `<team>_<KIND>_<unix time>`
    pub session_id: String,
    pub kind: SessionKind,
    pub track: String,
    pub driver_name: String,
    /// Seconds the game session has been running: lets the server match drivers in the same session and spot a restart.
    #[serde(default)]
    pub elapsed_s: Option<f64>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct LapCompleted {
    pub session_id: String,
    pub lap: u32,
    pub lap_time: Option<f64>,
    /// `null` when refuelled during the lap.
    pub fuel_used: Option<f64>,
    pub ve_used: Option<f64>,
    pub invalidated: bool,
    pub pit_lap: bool,
    /// Split sector times; `None` without a lap time.
    #[serde(default)]
    pub sectors_s: [Option<f64>; 3],
    /// Tyre wear left at the end of the lap (1 = new), FL FR RL RR.
    #[serde(default)]
    pub tyre_wear: [Option<f64>; 4],
    /// Time stopped in the pit box during the lap, in seconds; `None` when the car did not stop.
    #[serde(default)]
    pub stationary_s: Option<f64>,
}

/// The car left the pits after stopping there: a run begins.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct RunStarted {
    pub session_id: String,
    /// Number the lap in progress will have in `LapCompleted`: the out lap, 0 for the first one of a session.
    pub first_lap: u32,
    pub vehicle: String,
    pub class: String,
    pub compound: Option<String>,
    pub fuel_l: Option<f64>,
    /// Average wetness of the racing line, 0–1.
    pub wetness: Option<f64>,
    /// As the garage last had it; empty when it was never read.
    #[serde(default)]
    pub setup: Vec<SetupValue>,
    /// Session clock when it left: tells leaving again on the same lap from the same run said twice.
    pub left_s: Option<f64>,
}

/// Laps the game remembers from before the bridge was there; the server keeps those it does not know.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct LapHistory {
    pub session_id: String,
    pub laps: Vec<FieldLap>,
}
