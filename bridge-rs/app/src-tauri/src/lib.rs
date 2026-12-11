//! FBT Bridge application: reads LMU, talks to the team server, drives the UI.

pub mod convert;
pub mod race;
pub mod rates;

pub fn run() {
    tauri::Builder::default().run(tauri::generate_context!()).expect("error while running FBT Bridge");
}
