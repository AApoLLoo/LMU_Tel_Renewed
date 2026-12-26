//! NMFS application: reads LMU, talks to the team server, drives the UI.

pub mod api;
pub mod auth_store;
pub mod backup;
pub mod commands;
pub mod config;
pub mod convert;
pub mod downloads;
pub mod engine;
pub mod lap_queue;
pub mod link;
pub mod log;
pub mod notify;
pub mod old_name;
pub mod paddock;
pub mod peer;
pub mod race;
pub mod rates;
pub mod recorder;
pub mod report;
pub mod setups;
pub mod shell;
pub mod solo;
pub mod strategies;
pub mod team;
pub mod team_keys;
pub mod track;

use auth_store::KeyringStore;
use commands::{AppState, Core};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};

const UPDATE_EVERY: std::time::Duration = std::time::Duration::from_secs(6 * 3600);
const ACCOUNT_KEY: &str = "nmfs-bridge";
const TEAM_KEY: &str = "nmfs-bridge-equipe";
const PADDOCK_KEY: &str = "nmfs-bridge-paddock";

/// The data folder, once what the app kept under its old name is taken over.
fn data_dir() -> Result<PathBuf, String> {
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    // The folder first: while the old app runs, it keeps its keys too.
    let take_over = || {
        let dir = old_name::folder(&appdata)?;
        for (old, new) in [("fbt-bridge", ACCOUNT_KEY), ("fbt-bridge-equipe", TEAM_KEY)] {
            old_name::key(&KeyringStore::new(old), &KeyringStore::new(new))?;
        }
        Ok::<_, String>(dir)
    };
    // The old app may be closing.
    for _ in 0..10 {
        if let Ok(dir) = take_over() {
            return Ok(dir);
        }
        std::thread::sleep(std::time::Duration::from_millis(300));
    }
    take_over()
}

/// Before there is a window to say it in.
fn say(text: &str) {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn MessageBoxW(window: *const std::ffi::c_void, text: *const u16, title: *const u16, kind: u32) -> i32;
    }
    const ERROR: u32 = 0x10;
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (text, title) = (wide(text), wide("NMFS"));
    // SAFETY: both texts end with a zero and outlive the call.
    unsafe { MessageBoxW(std::ptr::null(), text.as_ptr(), title.as_ptr(), ERROR) };
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

pub fn run() {
    let dir = match data_dir() {
        Ok(dir) => dir,
        Err(e) => return say(&format!("NMFS n'a pas pu reprendre les données de FBT Bridge, et ne démarre pas pour ne rien perdre.\n\nQuitte FBT Bridge (clic droit sur son icône près de l'heure, puis Quitter), puis relance NMFS.\n\n{e}")),
    };
    let copied = backup::before_update(&dir, env!("CARGO_PKG_VERSION"), &backup::date_name());
    report::keep_in(&dir);
    let (core, config_error) = Core::load(dir, Arc::new(KeyringStore::new(ACCOUNT_KEY)), Arc::new(KeyringStore::new(TEAM_KEY)), Arc::new(KeyringStore::new(PADDOCK_KEY)));
    if let Some(dir) = setups::game_dir() {
        let _ = core.paddock.game.set(dir);
    }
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
            commands::get_update,
            commands::install_update,
            commands::set_mode,
            commands::retry_solo,
            commands::set_panel,
            commands::reload_site,
            commands::team_open,
            commands::team_join,
            commands::team_leave,
            commands::team_end,
            commands::team_restart,
            commands::team_follow,
            commands::team_read,
            commands::team_new_code,
            commands::get_team,
            commands::get_backups,
            commands::restore_backup,
            commands::remove_backup,
            commands::write_report
        ])
        .setup(move |app| {
            shell::build_window(app)?;
            let open = MenuItem::with_id(app, "open", "Ouvrir", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quitter", true, None::<&str>)?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().expect("icon").clone())
                .tooltip("NMFS")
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
                let front = handle.clone();
                let _ = core.notifier.show.set(notify::toasts(move || show_main(&front)));
                let _ = core.downloads.show.set(Box::new(downloads::show));
                if let Ok(dir) = app.path().download_dir() {
                    let _ = core.downloads.dir.set(dir);
                }
                core.log = commands::app_log(&handle);
                core.open_space(&commands::site_dir(&handle)).await;
            });
            tauri::async_runtime::spawn(async move {
                let journal = commands::app_log(&handle);
                match copied {
                    Ok(None) => {}
                    Ok(Some(name)) => journal.info(format!("Nouvelle version : tes données ont été copiées dans la sauvegarde « {name} »")),
                    Err(e) => journal.error(format!("Tes données n'ont pas pu être copiées avant la nouvelle version : {e}")),
                }
                if let Some(e) = config_error {
                    journal.warn(e);
                }
                let state = handle.state::<AppState>();
                let core = state.core.lock().await;
                commands::follow_race(&handle, &core);
                commands::restart_engine(&handle, &core);
                shell::open_site(&handle, &core);
                drop(core);
                // The app stays open for days, beside the clock.
                loop {
                    commands::check_update(handle.clone()).await;
                    tokio::time::sleep(UPDATE_EVERY).await;
                }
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
        .expect("error while running NMFS");
}
