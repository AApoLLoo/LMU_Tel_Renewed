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
}

/// What a garage says of itself to the whole Paddock.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq, Default)]
pub struct GarageCard {
    pub level: GarageLevel,
    /// `None` for a driver alone: their own name.
    pub name: Option<String>,
    /// `None` when closed, or when nobody drives.
    pub live: Option<GarageLive>,
}
