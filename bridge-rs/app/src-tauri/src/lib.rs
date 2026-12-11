//! FBT Bridge application: reads LMU, talks to the team server, drives the UI.

pub mod api;
pub mod auth_store;
pub mod config;
pub mod convert;
pub mod engine;
pub mod lap_queue;
pub mod link;
pub mod log;
pub mod race;
pub mod rates;
pub mod recorder;

pub fn run() {
    tauri::Builder::default().run(tauri::generate_context!()).expect("error while running FBT Bridge");
}
