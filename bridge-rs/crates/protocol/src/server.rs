//! Server → bridge messages.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum ServerMessage {
    Welcome { active_driver: Option<String> },
    ActiveDriverChanged { active_driver: Option<String> },
    Rejected { reason: RejectReason, message: String },
    Error { message: String },
}

#[derive(Serialize, Deserialize, TS, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RejectReason {
    NotMember,
    NotActiveDriver,
    BadVersion,
    BadToken,
}
