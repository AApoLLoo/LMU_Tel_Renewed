//! Messages exchanged between the bridge, the server and the site (`site` module). Single source of truth;
//! TypeScript types are generated into `bindings/`.
//!
//! Units: seconds, km/h, °C, kPa, litres, metres; virtual energy and wear as fractions 0–1.
//! Wheels are `[FL, FR, RL, RR]`. A missing or non-finite value is `null`, never 0.

pub mod bridge;
pub mod lap;
pub mod paddock;
pub mod server;
pub mod site;
pub mod units;

pub use bridge::*;
pub use lap::*;
pub use paddock::*;
pub use server::*;
pub use site::*;
pub use units::*;

pub const PROTOCOL_VERSION: u16 = 1;

#[cfg(test)]
mod tests;

/// Writes the TypeScript bindings of every message (and the types they use) into `dir`.
pub fn export_all(dir: &std::path::Path) {
    use ts_rs::TS;
    BridgeMessage::export_all_to(dir).expect("export BridgeMessage");
    ServerMessage::export_all_to(dir).expect("export ServerMessage");
    LapUpload::export_all_to(dir).expect("export LapUpload");
    SiteRequest::export_all_to(dir).expect("export SiteRequest");
    SiteEvent::export_all_to(dir).expect("export SiteEvent");
    Training::export_all_to(dir).expect("export Training");
    DrivenRun::export_all_to(dir).expect("export DrivenRun");
    Storage::export_all_to(dir).expect("export Storage");
    RaceRecord::export_all_to(dir).expect("export RaceRecord");
    SeasonSession::export_all_to(dir).expect("export SeasonSession");
    PracticeTest::export_all_to(dir).expect("export PracticeTest");
    PaddockState::export_all_to(dir).expect("export PaddockState");
    SetupFile::export_all_to(dir).expect("export SetupFile");
    GameSetups::export_all_to(dir).expect("export GameSetups");
    Seal::export_all_to(dir).expect("export Seal");
    GhostList::export_all_to(dir).expect("export GhostList");
    Agenda::export_all_to(dir).expect("export Agenda");
    BestLap::export_all_to(dir).expect("export BestLap");
}
