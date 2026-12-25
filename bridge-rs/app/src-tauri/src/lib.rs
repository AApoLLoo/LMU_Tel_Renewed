//! FBT Bridge application: reads LMU, talks to the team server, drives the UI.

pub mod api;
pub mod auth_store;
pub mod commands;
pub mod config;
pub mod convert;
pub mod engine;
pub mod lap_queue;
pub mod link;
pub mod log;
pub mod race;
pub mod rates;
pub mod recorder;
pub mod share;
pub mod setups;
pub mod shell;
pub mod solo;
pub mod team;
pub mod team_keys;
pub mod track;

use auth_store::KeyringStore;
use commands::{AppState, Core};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};

fn data_dir() -> PathBuf {
    std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir).join("FBT Bridge")
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

pub fn run() {
    let (core, config_error) = Core::load(data_dir(), Arc::new(KeyringStore::new("fbt-bridge")), Arc::new(KeyringStore::new("fbt-bridge-equipe")));
    tauri::Builder::default()
        // Must be first: a second launch only brings the running one forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppState { core: tokio::sync::Mutex::new(core), engine: std::sync::Mutex::new(None), update: tokio::sync::Mutex::new(None), panel_open: true.into() })
        .invoke_handler(tauri::generate_handler![
            commands::login,
            commands::logout,
            commands::list_teams,
            commands::choose_team,
            commands::get_boot_state,
            commands::set_options,
            commands::install_update,
            commands::set_mode,
            commands::retry_solo,
            commands::set_panel,
            commands::reload_site,
            commands::share_start,
            commands::share_stop,
            commands::get_share,
            commands::share_options,
            commands::share_view,
            commands::share_save_setup,
            commands::team_open,
            commands::team_join,
            commands::team_leave,
            commands::team_end,
            commands::team_restart,
            commands::team_follow,
            commands::team_read,
            commands::team_new_code,
            commands::get_team
        ])
        .setup(move |app| {
            shell::build_window(app)?;
            let open = MenuItem::with_id(app, "open", "Ouvrir", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quitter", true, None::<&str>)?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().expect("icon").clone())
                .tooltip("FBT Bridge")
                .menu(&Menu::with_items(app, &[&open, &quit])?)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => show_main(app),
                    "quit" => {
                        tauri::async_runtime::spawn(commands::quit(app.clone()));
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, e| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;

            let handle = app.handle().clone();
            let _ = tracing::subscriber::set_global_default(log::server_errors(commands::app_log(&handle)));
            // Before the page can ask for the boot state.
            tauri::async_runtime::block_on(async {
                let state = handle.state::<AppState>();
                let mut core = state.core.lock().await;
                core.log = commands::app_log(&handle);
                core.open_space(&commands::site_dir(&handle)).await;
            });
            tauri::async_runtime::spawn(async move {
                if let Some(e) = config_error {
                    let _ = handle.emit("log", log::LogLine { at_ms: 0, level: log::Level::Warn, text: e });
                }
                let state = handle.state::<AppState>();
                let core = state.core.lock().await;
                commands::follow_race(&handle, &core);
                commands::restart_engine(&handle, &core);
                shell::open_site(&handle, &core);
                drop(core);
                commands::check_update(handle.clone()).await;
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                // Closing hides to the tray; "Quitter" in the tray menu exits.
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let _ = window.hide();
                }
                WindowEvent::Resized(_) => shell::apply_layout(window),
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running FBT Bridge");
}
