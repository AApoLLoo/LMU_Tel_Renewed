//! The Paddock: garages of teams that know each other.

use crate::bridge::SessionKind;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What the visitors of a garage see.
#[derive(Serialize, Deserialize, TS, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum GarageLevel {
    /// Its name only.
    #[default]
    Closed,
    /// What the game's standings show everyone.
    Timing,
    /// The dashboard, without strategy, chat or old sessions.
    Open,
}

/// The car just ahead or behind in the class, on the track and on the same lap.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct GarageNear {
    pub driver: String,
    pub gap_s: f64,
}

/// The race under way in a garage, as the game's standings show it.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct GarageLive {
    pub track: String,
    pub kind: SessionKind,
    /// Who is in the car.
    pub driver: String,
    pub class: String,
    pub class_position: Option<u32>,
    pub class_cars: u32,
    pub remaining_s: Option<f64>,
    pub in_pits: bool,
    /// Full course, or in one of the sectors.
    pub yellow: bool,
    pub best_lap_s: Option<f64>,
    pub last_lap_s: Option<f64>,
    #[serde(default)]
    pub ahead: Option<GarageNear>,
    #[serde(default)]
    pub behind: Option<GarageNear>,
    /// The car took the chequered flag.
    #[serde(default)]
    pub finished: bool,
}

/// The stops still to make, by the lap that ends with one, and how long the race should be.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct SealedPlan {
    pub stops: Vec<u32>,
    pub laps: u32,
}

/// A race's plan that its team can no longer change, beside what it did since.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct Seal {
    pub session_id: String,
    pub track: String,
    #[ts(type = "number")]
    pub at_ms: i64,
    /// Laps done when it was sealed.
    pub lap: u32,
    pub opened: bool,
    /// The car's race is finished: nothing will be added.
    pub over: bool,
    /// `None` for the other garages until it is opened.
    pub plan: Option<SealedPlan>,
    /// The stops made since.
    pub stops: Vec<u32>,
    pub laps: u32,
    /// At the flag.
    pub class_position: Option<u32>,
}

/// A PC of the Paddock, by its identity.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct GaragePc {
    pub id: String,
    pub name: String,
}

/// What a garage says of itself to the whole Paddock.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct GarageCard {
    pub level: GarageLevel,
    /// `None` for a driver alone: their own name.
    pub name: Option<String>,
    /// `None` when closed, or when nobody drives.
    pub live: Option<GarageLive>,
    /// Of its last race with one; `None` when closed.
    #[serde(default)]
    pub seal: Option<Seal>,
    /// Who helps with its strategy until the end of the stint.
    #[serde(default)]
    pub engineer: Option<GaragePc>,
}

/// What opens another garage, through this PC.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct GarageVisit {
    pub token: String,
    pub team_id: String,
    /// This PC is its engineer: strategy and chat too.
    #[serde(default)]
    pub engineer: bool,
}

/// A setup saved in the game.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct SetupFile {
    /// `circuit/fichier.svm`
    pub id: String,
    pub track: String,
    pub name: String,
}

/// `GET /pc/setups`: what is needed to make a setup from another.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct GameSetups {
    /// The game's folders, one per circuit.
    pub tracks: Vec<String>,
    pub files: Vec<GameSetup>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct GameSetup {
    #[serde(flatten)]
    pub file: SetupFile,
    /// The car and its class, as the game writes them.
    pub car: String,
    /// Those the garage has too, by its own names.
    pub notches: Vec<Notch>,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct Notch {
    /// `VM_REAR_WING`, `WM_CAMBER-W_FL`…
    pub key: String,
    pub value: i32,
    /// What the game wrote for it.
    pub text: String,
}

/// Another garage of the Paddock.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct Garage {
    pub id: String,
    pub name: String,
    /// One of its PCs answers.
    pub here: bool,
    /// Away because the two connections do not let each other through.
    pub no_direct: bool,
    /// Here, but through a relay.
    #[serde(default)]
    pub relayed: bool,
    #[ts(type = "number")]
    pub seen_ms: i64,
    pub level: GarageLevel,
    pub live: Option<GarageLive>,
    /// A visit shows the values of its car's setup.
    pub setup: bool,
    /// How many setup files it offers.
    pub setups: u32,
    /// `None` when there is nothing to visit.
    pub visit: Option<GarageVisit>,
    #[serde(default)]
    pub seal: Option<Seal>,
    #[serde(default)]
    pub engineer: Option<GaragePc>,
    /// Those of its PCs that are here.
    #[serde(default)]
    pub pcs: Vec<GaragePc>,
}

/// The garage of this PC, as the others see it.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct MyGarage {
    pub team_id: String,
    pub name: String,
    pub level: GarageLevel,
    /// Seen only alone and with the garage open.
    pub show_setup: bool,
    /// Setup files offered then, by id.
    pub offered: Vec<String>,
    #[serde(default)]
    pub engineer: Option<GaragePc>,
}

/// Someone of the Paddock, by PC.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct PaddockPc {
    pub id: String,
    pub name: String,
    pub here: bool,
    #[ts(type = "number")]
    pub seen_ms: i64,
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct PaddockInfo {
    pub name: String,
    /// To send to other teams. Empty until the rendezvous answers.
    pub code: String,
    /// PCs of other garages that are here now.
    pub seen_by: u32,
    pub mine: Option<MyGarage>,
    /// Those who drive, those who are here, then the others.
    pub garages: Vec<Garage>,
    /// All the other PCs, those here first.
    pub people: Vec<PaddockPc>,
    /// The others put this PC out.
    pub removed: bool,
}

/// What someone answers about a planned race.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct Coming {
    pub pc: String,
    pub name: String,
    pub coming: bool,
    /// Goes up at each change: the highest is the last one.
    pub rev: u32,
}

/// A race that someone of the Paddock proposes.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct Meeting {
    /// 16 hexadecimal digits.
    pub id: String,
    /// The PC of its author.
    pub pc: String,
    pub name: String,
    pub track: String,
    #[ts(type = "number")]
    pub start_ms: i64,
    /// How long it lasts, when it is known.
    pub hours: Option<f64>,
    pub note: String,
    pub coming: Vec<Coming>,
    pub gone: bool,
}

/// `GET /pc/paddock/agenda`, answered by the app itself.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct Agenda {
    /// This PC, as an author.
    pub me: String,
    /// The next one first.
    pub meetings: Vec<Meeting>,
    pub problem: Option<String>,
}

/// A lap left in the Paddock.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct Ghost {
    /// 16 hexadecimal digits.
    pub id: String,
    /// The challenge it answers; `None` for a challenge.
    pub of: Option<String>,
    /// The PC of its author.
    pub pc: String,
    pub name: String,
    pub track: String,
    pub class: String,
    pub vehicle: String,
    pub lap_time_s: f64,
    /// When it was left, then when it was withdrawn.
    #[ts(type = "number")]
    pub at_ms: i64,
    pub gone: bool,
}

/// `GET /pc/paddock/ghosts`, answered by the app itself.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct GhostList {
    /// This PC, as an author.
    pub me: String,
    pub ghosts: Vec<Ghost>,
    /// Those whose lap is not on this PC yet, by id.
    pub coming: Vec<String>,
    pub problem: Option<String>,
}

/// My best recorded lap on a circuit in a class.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct BestLap {
    pub session_id: String,
    pub lap: u32,
    pub lap_time_s: f64,
    pub track: String,
    pub class: String,
    pub vehicle: String,
    #[ts(type = "number")]
    pub at_ms: i64,
}

/// `GET /pc/paddock`, answered by the app itself.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
pub struct PaddockState {
    /// The driver's name.
    pub me: String,
    pub paddock: Option<PaddockInfo>,
    pub problem: Option<String>,
}
