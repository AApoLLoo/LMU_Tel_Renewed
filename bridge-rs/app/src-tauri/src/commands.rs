//! What the UI can ask for: account, team choice, options. `Core` holds the logic and is tested
//! without Tauri; the `#[tauri::command]` functions only lock it and (re)start the engine.

use crate::api::{ApiError, Lineup, ServerApi};
use crate::auth_store::TokenStore;
use crate::config::{Config, DEFAULT_SITE_URL};
use crate::engine::{Engine, EngineParams, ServerStatus, SourceFactory, UiState};
use crate::log::{Level, LogLine, LogSink};
use crate::shell::{apply_layout, open_site, site_start};
use lmu_reader::{GameSource, ShmNames, ShmSource};
use protocol::DriverState;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, State, Url};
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
        ApiError::Rejected(reason) => reason,
        ApiError::Server(code, _) => format!("Le serveur a répondu par une erreur ({code}), réessaie plus tard"),
    }
}

fn web_address(raw: &str, what: &str) -> Result<String, String> {
    let url = raw.trim().trim_end_matches('/');
    match Url::parse(url) {
        Ok(u) if matches!(u.scheme(), "http" | "https") => Ok(url.into()),
        _ => Err(format!("Adresse du {what} invalide (attendu : https://…)")),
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

    pub fn set_options(&mut self, record_laps: bool, debug: bool, server_url: String, site_url: String) -> Result<(), String> {
        let server_url = web_address(&server_url, "serveur")?;
        let site_url = web_address(&site_url, "site")?;
        self.config.record_laps = record_laps;
        self.config.debug = debug;
        self.config.server_url = server_url;
        self.config.site_url = site_url;
        self.save()
    }

    /// The page the site opens on, and the token that signs it in.
    pub fn site_session(&self) -> (Url, Option<String>) {
        let token = self.tokens.get();
        let site = Url::parse(&self.config.site_url).unwrap_or_else(|_| Url::parse(DEFAULT_SITE_URL).expect("default site address"));
        (site_start(&site, token.is_some(), self.config.team_id.as_deref()), token)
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
    pub update: tokio::sync::Mutex<Option<tauri_plugin_updater::Update>>,
    /// The bridge shows its full column rather than the bar.
    pub panel_open: AtomicBool,
}

fn stop_engine(app: &AppHandle) {
    if let Some(e) = app.state::<AppState>().engine.lock().unwrap().take() {
        e.stop();
    }
}

/// The token is gone: stops the telemetry, and both pages go back to signed out.
fn session_expired(app: &AppHandle, core: &Core) {
    stop_engine(app);
    let _ = app.emit("auth-expired", ());
    open_site(app, core);
}

/// Stops the running engine and starts a new one with the current settings, if logged in with a team.
/// Must run inside the async runtime.
pub fn restart_engine(app: &AppHandle, core: &Core) {
    stop_engine(app);
    let Some(params) = core.engine_params() else { return };
    let factory: SourceFactory = Box::new(|| ShmSource::open(&ShmNames::lmu()).map(|s| Box::new(s) as Box<dyn GameSource>));
    let engine = Engine::start(factory, params, app_log(app));
    let mut ui = engine.ui_state();
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        // Ends when the engine stops (its reader drops the sender).
        while ui.changed().await.is_ok() {
            let state = ui.borrow_and_update().clone();
            let _ = app2.emit("ui-state", &state);
            if state.server == ServerStatus::Unauthorized {
                let state = app2.state::<AppState>();
                let mut core = state.core.lock().await;
                core.logout();
                session_expired(&app2, &core);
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
    open_site(&app, &core);
    Ok(())
}

#[tauri::command]
pub async fn logout(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let mut core = state.core.lock().await;
    core.logout();
    stop_engine(&app);
    open_site(&app, &core);
    Ok(())
}

#[tauri::command]
pub async fn list_teams(app: AppHandle, state: State<'_, AppState>) -> Result<Vec<Lineup>, String> {
    let mut core = state.core.lock().await;
    let r = core.list_teams().await;
    if r.is_err() && !core.boot_state().logged_in {
        session_expired(&app, &core);
    }
    r
}

#[tauri::command]
pub async fn choose_team(app: AppHandle, state: State<'_, AppState>, team_id: String, label: String) -> Result<(), String> {
    let mut core = state.core.lock().await;
    core.choose_team(team_id, label)?;
    restart_engine(&app, &core);
    open_site(&app, &core);
    Ok(())
}

#[tauri::command]
pub async fn get_boot_state(state: State<'_, AppState>) -> Result<BootState, String> {
    Ok(state.core.lock().await.boot_state())
}

#[tauri::command]
pub async fn set_options(app: AppHandle, state: State<'_, AppState>, record_laps: bool, debug: bool, server_url: String, site_url: String) -> Result<(), String> {
    let mut core = state.core.lock().await;
    let old_site = core.site_session().0;
    core.set_options(record_laps, debug, server_url, site_url)?;
    if app.state::<AppState>().engine.lock().unwrap().is_some() {
        restart_engine(&app, &core);
    }
    if core.site_session().0 != old_site {
        open_site(&app, &core);
    }
    Ok(())
}

/// The bridge's page asks for its full column, or for the bar only.
#[tauri::command]
pub async fn set_panel(app: AppHandle, state: State<'_, AppState>, open: bool) -> Result<(), String> {
    state.panel_open.store(open, Ordering::Relaxed);
    if let Some(window) = app.get_window("main") {
        apply_layout(&window);
    }
    Ok(())
}

#[tauri::command]
pub async fn reload_site(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    open_site(&app, &*state.core.lock().await);
    Ok(())
}

pub fn app_log(app: &AppHandle) -> LogSink {
    let app = app.clone();
    LogSink::new(move |line| {
        let _ = app.emit("log", line);
    })
}

/// An update never installs while the driver is in the car: the restart would cut the telemetry.
pub fn can_install_update(state: &UiState) -> bool {
    !matches!(state.driver.state, DriverState::Driving | DriverState::Pit)
}

#[derive(Serialize, Clone)]
struct UpdateAvailable {
    version: String,
}

/// Called once at startup; tells the UI when a newer signed release exists.
pub async fn check_update(app: AppHandle) {
    use tauri_plugin_updater::UpdaterExt;
    let found = match app.updater() {
        Ok(u) => u.check().await,
        Err(e) => Err(e),
    };
    match found {
        Ok(Some(update)) => {
            let _ = app.emit("update-available", UpdateAvailable { version: update.version.clone() });
            *app.state::<AppState>().update.lock().await = Some(update);
        }
        Ok(None) => {}
        Err(e) => app_log(&app).log(Level::Warn, format!("Vérification des mises à jour impossible : {e}")),
    }
}

#[tauri::command]
pub async fn install_update(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let ui = state.engine.lock().unwrap().as_ref().map(|e| e.ui_state().borrow().clone()).unwrap_or_default();
    if !can_install_update(&ui) {
        return Err("Mise à jour impossible pendant que tu roules : réessaie depuis les menus du jeu".into());
    }
    let update = state.update.lock().await.take().ok_or("Aucune mise à jour disponible")?;
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| format!("Échec de la mise à jour : {e}"))?;
    app.restart()
}
