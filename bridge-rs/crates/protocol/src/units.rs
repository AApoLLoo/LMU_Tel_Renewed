use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Per-wheel values, always `[FL, FR, RL, RR]`.
pub type Wheels<T> = [T; 4];

#[derive(Serialize, Deserialize, TS, Debug, Clone, Copy, Default, PartialEq)]
pub struct Vec3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}
