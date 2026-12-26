//! Site ↔ server messages (WebSocket `/ws/site`, JSON text frames tagged by `t`).
//! The server owns the race state; the site displays it and edits the shared strategy.

use crate::bridge::{Car, DriverState, Env, Field, RunStarted, SessionKind};
use crate::paddock::Seal;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub const SITE_PROTOCOL_VERSION: u16 = 1;

/// Site → server.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum SiteRequest {
    /// First message; the token never goes in the URL.
    Hello {
        protocol_version: u16,
        token: String,
        team_id: String,
        /// Without laps nor history, and the car twice a second: for a screen among others.
        #[serde(default)]
        light: bool,
    },
    /// Replaces the plan if `base_version` is still the current version.
    StrategyEdit {
        #[ts(type = "number")]
        base_version: i64,
        #[ts(type = "unknown")]
        plan: serde_json::Value,
    },
    ChatSend { text: String },
}

/// Server → site.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum SiteEvent {
    Welcome { role: TeamRole },
    Rejected { reason: SiteRejectReason, message: String },
    Snapshot(Snapshot),
    Car(Car),
    Field(Field),
    Env(Env),
    Lap(LapRecord),
    Stints { stints: Vec<Stint> },
    Averages(Averages),
    Presence { drivers: Vec<PresenceEntry> },
    ActiveDriver { name: Option<String> },
    Session(SessionSummary),
    Strategy(StrategyDoc),
    StrategyConflict { current: StrategyDoc },
    Chat(ChatLine),
    FieldLap(FieldLap),
    FieldStop(FieldStop),
    /// Laps to add to the history, from before the bridge was there.
    FieldHistory(FieldHistory),
    /// A run was recorded: `GET /api/sessions/{id}/training` has it.
    RunStarted { session_id: String, first_lap: u32 },
    Error { message: String },
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TeamRole {
    Leader,
    Member,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SiteRejectReason {
    BadToken,
    NotMember,
    BadVersion,
    BadOrigin,
    /// A garage of the Paddock, closed or full: the message says which.
    Closed,
}

/// One completed lap of the live session, as the active driver's bridge reported it.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct LapRecord {
    pub session_id: String,
    pub lap: u32,
    /// Account name of the driver.
    pub driver: String,
    pub lap_time: Option<f64>,
    pub fuel_used: Option<f64>,
    pub ve_used: Option<f64>,
    pub invalidated: bool,
    pub pit_lap: bool,
    /// Split sector times; `None` for laps recorded before sectors were kept.
    #[serde(default)]
    pub sectors_s: [Option<f64>; 3],
    /// Tyre wear left at the end of the lap (1 = new); `None` for laps recorded before it was kept.
    #[serde(default)]
    pub tyre_wear: [Option<f64>; 4],
    /// Time stopped in the pit box during the lap, in seconds.
    #[serde(default)]
    pub stationary_s: Option<f64>,
}

/// A run between two pit stops, with its driver.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct Stint {
    pub driver: String,
    pub first_lap: u32,
    pub last_lap: u32,
    pub laps: u32,
}

/// Over the last valid laps (not invalidated, not pit laps, value present).
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Averages {
    pub fuel_per_lap: Option<f64>,
    pub ve_per_lap: Option<f64>,
    pub lap_time: Option<f64>,
    pub laps_used: u32,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct PresenceEntry {
    /// Account name.
    pub user: String,
    pub state: DriverState,
    pub in_game_name: String,
    #[ts(type = "number")]
    pub last_seen_ms: u64,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct SessionSummary {
    pub session_id: String,
    pub kind: SessionKind,
    pub track: String,
    #[ts(type = "number")]
    pub started_at_ms: u64,
}

/// The team's shared plan. Its shape belongs to the site; the server only versions it.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct StrategyDoc {
    /// 0 until the first edit.
    #[ts(type = "number")]
    pub version: i64,
    #[ts(type = "unknown")]
    pub plan: serde_json::Value,
    pub edited_by: Option<String>,
}

impl Default for StrategyDoc {
    fn default() -> Self {
        Self { version: 0, plan: serde_json::json!({}), edited_by: None }
    }
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct ChatLine {
    pub from: String,
    pub text: String,
    #[ts(type = "number")]
    pub at_ms: u64,
}

/// A run out of the pits: how it began, and what the team says of it.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct Run {
    /// Without a vehicle for a run noted in a session recorded before runs were.
    #[serde(flatten)]
    pub start: RunStarted,
    pub name: String,
    pub note: String,
    #[ts(type = "number | null")]
    pub test_id: Option<i64>,
}

/// What a test looks for.
#[derive(Serialize, Deserialize, TS, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TestGoal {
    Pace,
    LongRun,
    Saving,
    Setup,
}

/// The next run out of the pits takes the active test, which is then done.
#[derive(Serialize, Deserialize, TS, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TestState {
    Todo,
    Active,
    Done,
}

/// `GET /api/teams/{id}/tests`: what the driver sets out to try.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Eq)]
pub struct PracticeTest {
    #[ts(type = "number")]
    pub id: i64,
    pub goal: TestGoal,
    pub name: String,
    pub laps: u32,
    pub state: TestState,
}

/// `GET /api/sessions/{id}/training`
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Training {
    pub laps: Vec<LapRecord>,
    pub runs: Vec<Run>,
}

/// A run among all those of a space: `GET /api/teams/{id}/runs`.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct DrivenRun {
    #[serde(flatten)]
    pub run: Run,
    pub track: String,
    pub kind: SessionKind,
    /// When its session began.
    #[ts(type = "number")]
    pub at_ms: i64,
    /// Empty without a lap that counts.
    pub driver: String,
    /// Its valid laps away from the pits, the first one left aside.
    pub laps_s: Vec<f64>,
}

/// `GET /api/teams/{id}/storage`
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct Storage {
    #[ts(type = "number")]
    pub file_bytes: i64,
    /// The latest first.
    pub sessions: Vec<StoredSession>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct StoredSession {
    pub id: String,
    pub kind: SessionKind,
    pub track: String,
    #[ts(type = "number")]
    pub started_at_ms: i64,
    /// Those with their traces.
    pub laps: u32,
    #[ts(type = "number")]
    pub bytes: i64,
}

/// A lap completed by any car of the session, seen in the field the active bridge sends.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct FieldLap {
    pub vehicle_id: i32,
    /// The car's name: with `vehicle_id`, tells a reused id from the same car.
    pub vehicle: String,
    pub driver: String,
    pub class: String,
    pub lap: u32,
    pub lap_time: Option<f64>,
    /// The car was seen in the pits during this lap.
    pub pit: bool,
    /// Split sector times; `None` for laps recorded before they were kept.
    #[serde(default)]
    pub sectors_s: [Option<f64>; 3],
    /// On the session's clock; `None` for a lap nobody saw end.
    #[serde(default)]
    pub end_s: Option<f64>,
}

/// A pit stop of any car; times in session seconds, `None` when the stop was only counted (not seen).
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct FieldStop {
    pub vehicle_id: i32,
    pub vehicle: String,
    pub lap: u32,
    pub pit_in_s: Option<f64>,
    pub pit_out_s: Option<f64>,
}

/// Every car's laps and stops in the current session.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct FieldHistory {
    pub laps: Vec<FieldLap>,
    pub stops: Vec<FieldStop>,
}

/// A full-course yellow, on the session's clock; without an end while it runs.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct Caution {
    pub from_s: f64,
    pub to_s: Option<f64>,
}

/// How a race ended for the space's own car.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct RaceResult {
    /// LMU's: 1 finished, 2 retired, 3 disqualified; 0 when the session ended first.
    pub finish_status: i8,
    pub position: Option<u32>,
    pub class_position: Option<u32>,
    pub cars: u32,
    pub class_cars: u32,
    pub laps: Option<u32>,
    pub vehicle_id: i32,
    pub vehicle: String,
    pub class: String,
    #[ts(type = "number")]
    pub ended_at_ms: i64,
}

/// `GET /api/sessions/{id}/race`: all that is kept of a session, to tell it again.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct RaceRecord {
    pub session: SessionSummary,
    pub laps: Vec<LapRecord>,
    pub stints: Vec<Stint>,
    pub field: FieldHistory,
    pub cautions: Vec<Caution>,
    /// `None` for a race left before its end, or kept before results were.
    pub result: Option<RaceResult>,
    /// The strategy as it was at the end.
    #[ts(type = "unknown")]
    pub plan: Option<serde_json::Value>,
    pub seal: Option<Seal>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct DriverTime {
    pub driver: String,
    pub laps: u32,
    /// The time of those that have one.
    pub driven_s: f64,
}

/// A session among all those of a space: `GET /api/teams/{id}/season`.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct SeasonSession {
    #[serde(flatten)]
    pub session: SessionSummary,
    pub drivers: Vec<DriverTime>,
    pub best_lap_s: Option<f64>,
    pub result: Option<RaceResult>,
}

/// Everything a site needs when it (re)connects.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct Snapshot {
    pub session: Option<SessionSummary>,
    pub laps: Vec<LapRecord>,
    pub stints: Vec<Stint>,
    pub averages: Averages,
    pub presence: Vec<PresenceEntry>,
    pub active_driver: Option<String>,
    pub strategy: StrategyDoc,
    pub chat: Vec<ChatLine>,
    pub car: Option<Car>,
    pub field: Option<Field>,
    pub env: Option<Env>,
    #[serde(default)]
    pub field_history: FieldHistory,
    /// The yellows of the session, the one that is out included. Missing from an older app.
    #[serde(default)]
    pub cautions: Vec<Caution>,
}
