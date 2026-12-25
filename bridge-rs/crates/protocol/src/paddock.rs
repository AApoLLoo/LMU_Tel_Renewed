//! The Paddock: garages of teams that know each other.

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
