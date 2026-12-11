//! What the UI can ask for: account, team choice, options. `Core` holds the logic and is tested
//! without Tauri; the `#[tauri::command]` functions only lock it and (re)start the engine.

use crate::api::{ApiError, Lineup, ServerApi};
use crate::auth_store::TokenStore;
use crate::config::Config;
use crate::engine::{Engine, EngineParams, ServerStatus, SourceFactory, UiState};
use crate::log::{LogLine, LogSink};
use lmu_reader::{GameSource, ShmNames, ShmSource};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use ts_rs::TS;

#[derive(Serialize, TS, Debug, Clone, PartialEq)]
pub struct BootState {
    pub logged_in: bool,
    /// (id, label) of the chosen team.
    pub team: Option<(String, String)>,
    pub config: Config,
    pub version: String,
}

const EXPIRED: &str = "Session expirée, reconnecte-toi";

fn readable(e: ApiError) -> String {
    match e {
        ApiError::Unauthorized => "Pseudo ou mot de passe incorrect".into(),
        ApiError::Network(_) => "Serveur injoignable, vérifie ta connexion ou l'adresse du serveur".into(),
        ApiError::Server(code, _) => format!("Le serveur a répondu par une erreur ({code}), réessaie plus tard"),
    }
}

pub struct Core {
    dir: PathBuf,
    tokens: Arc<dyn TokenStore>,
    config: Config,
}

impl Core {
    /// `dir` is `%APPDATA%\FBT Bridge`. The second value is a config read error, for the logs.
    pub fn load(dir: PathBuf, tokens: Arc<dyn TokenStore>) -> (Core, Option<String>) {
        let (config, err) = Config::load(&dir);
        (Core { dir, tokens, config }, err)
    }

    fn save(&self) -> Result<(), String> {
        self.config.save(&self.dir).map_err(|e| format!("Impossible d'enregistrer les réglages : {e}"))
    }

    pub fn boot_state(&self) -> BootState {
        BootState {
            logged_in: self.tokens.get().is_some(),
            team: self.config.team_id.clone().map(|id| (id, self.config.team_label.clone().unwrap_or_default())),
            config: self.config.clone(),
            version: env!("CARGO_PKG_VERSION").into(),
        }
    }

    pub async fn login(&mut self, username: &str, password: &str) -> Result<(), String> {
        let session = ServerApi::new(&self.config.server_url).login(username, password).await.map_err(readable)?;
        self.tokens.set(&session.token)?;
        self.config.username = Some(session.username);
        self.save()
    }

    pub fn logout(&mut self) {
        self.tokens.clear();
    }

    /// An expired token logs the user out.
    pub async fn list_teams(&mut self) -> Result<Vec<Lineup>, String> {
        let token = self.tokens.get().ok_or(EXPIRED)?;
        match ServerApi::new(&self.config.server_url).my_lineups(&token).await {
            Err(ApiError::Unauthorized) => {
                self.logout();
                Err(EXPIRED.into())
            }
            r => r.map_err(readable),
        }
    }

    pub fn choose_team(&mut self, team_id: String, label: String) -> Result<(), String> {
        self.config.team_id = Some(team_id);
        self.config.team_label = Some(label);
        self.save()
    }

    pub fn set_options(&mut self, record_laps: bool, debug: bool, server_url: String) -> Result<(), String> {
        let url = server_url.trim().trim_end_matches('/');
        match reqwest::Url::parse(url) {
            Ok(u) if matches!(u.scheme(), "http" | "https") => {}
            _ => return Err("Adresse du serveur invalide (attendu : https://…)".into()),
        }
        self.config.record_laps = record_laps;
        self.config.debug = debug;
        self.config.server_url = url.into();
        self.save()
    }

    /// `None` until the user is logged in and has chosen a team.
    pub fn engine_params(&self) -> Option<EngineParams> {
        let token = self.tokens.get()?;
        self.config.team_id.as_ref()?;
        Some(EngineParams {
            config: self.config.clone(),
            token,
            username: self.config.username.clone().unwrap_or_default(),
            laps_dir: self.dir.join("laps"),
            lmu_rest_url: lmu_reader::rest::DEFAULT_BASE_URL.into(),
        })
    }
}

/// Writes the types the UI uses to `dir`.
pub fn export_ui_bindings(dir: &Path) {
    UiState::export_all_to(dir).expect("export UiState");
    BootState::export_all_to(dir).expect("export BootState");
    Lineup::export_all_to(dir).expect("export Lineup");
    LogLine::export_all_to(dir).expect("export LogLine");
}

// ---- Tauri glue ----

pub struct AppState {
    pub core: tokio::sync::Mutex<Core>,
    pub engine: std::sync::Mutex<Option<Engine>>,
}

fn stop_engine(app: &AppHandle) {
    if let Some(e) = app.state::<AppState>().engine.lock().unwrap().take() {
        e.stop();
    }
}

/// Stops the running engine and starts a new one with the current settings, if logged in with a team.
/// Must run inside the async runtime.
pub fn restart_engine(app: &AppHandle, core: &Core) {
    stop_engine(app);
    let Some(params) = core.engine_params() else { return };
    let factory: SourceFactory = Box::new(|| ShmSource::open(&ShmNames::lmu()).map(|s| Box::new(s) as Box<dyn GameSource>));
    let log = LogSink::new({
        let app = app.clone();
        move |line| {
            let _ = app.emit("log", line);
        }
    });
    let engine = Engine::start(factory, params, log);
    let mut ui = engine.ui_state();
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        // Ends when the engine stops (its reader drops the sender).
        while ui.changed().await.is_ok() {
            let state = ui.borrow_and_update().clone();
            let _ = app2.emit("ui-state", &state);
            if state.server == ServerStatus::Unauthorized {
                app2.state::<AppState>().core.lock().await.logout();
                stop_engine(&app2);
                let _ = app2.emit("auth-expired", ());
                break;
            }
        }
    });
    *app.state::<AppState>().engine.lock().unwrap() = Some(engine);
}

#[tauri::command]
pub async fn login(app: AppHandle, state: State<'_, AppState>, username: String, password: String) -> Result<(), String> {
    let mut core = state.core.lock().await;
    core.login(&username, &password).await?;
    restart_engine(&app, &core);
    Ok(())
}

#[tauri::command]
pub async fn logout(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.core.lock().await.logout();
    stop_engine(&app);
    Ok(())
}

#[tauri::command]
pub async fn list_teams(app: AppHandle, state: State<'_, AppState>) -> Result<Vec<Lineup>, String> {
    let mut core = state.core.lock().await;
    let r = core.list_teams().await;
    if r.is_err() && !core.boot_state().logged_in {
        stop_engine(&app);
        let _ = app.emit("auth-expired", ());
    }
    r
}

#[tauri::command]
pub async fn choose_team(app: AppHandle, state: State<'_, AppState>, team_id: String, label: String) -> Result<(), String> {
    let mut core = state.core.lock().await;
    core.choose_team(team_id, label)?;
    restart_engine(&app, &core);
    Ok(())
}

#[tauri::command]
pub async fn get_boot_state(state: State<'_, AppState>) -> Result<BootState, String> {
    Ok(state.core.lock().await.boot_state())
}

#[tauri::command]
pub async fn set_options(app: AppHandle, state: State<'_, AppState>, record_laps: bool, debug: bool, server_url: String) -> Result<(), String> {
    let mut core = state.core.lock().await;
    core.set_options(record_laps, debug, server_url)?;
    if app.state::<AppState>().engine.lock().unwrap().is_some() {
        restart_engine(&app, &core);
    }
    Ok(())
}
