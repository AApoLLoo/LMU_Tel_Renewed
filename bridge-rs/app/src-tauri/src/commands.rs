//! What the UI can ask for: account, team choice, options. `Core` holds the logic and is tested
//! without Tauri; the `#[tauri::command]` functions only lock it and (re)start the engine.

use crate::api::{ApiError, Lineup, ServerApi};
use crate::auth_store::TokenStore;
use crate::config::{Config, DEFAULT_SITE_URL, Mode};
use crate::engine::{Engine, EngineParams, ServerStatus, SourceFactory, UiState};
use crate::log::{Level, LogLine, LogSink};
use crate::shell::{Space, apply_layout, open_site, site_start};
use crate::setups::{self, Offered};
use crate::share::{Invite, SetupFile, Share, ShareConfig, ShareState};
use crate::solo;
use fbt_server::embedded::Embedded;
use fbt_server::guest::Since;
use lmu_reader::{GameSource, ShmNames, ShmSource};
use protocol::DriverState;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, State, Url};
use ts_rs::TS;

/// The server of the solo mode.
#[derive(Serialize, TS, Debug, Clone, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SoloState {
    /// Online mode.
    Off,
    Ready,
    Failed { message: String },
}

#[derive(Serialize, TS, Debug, Clone, PartialEq)]
pub struct BootState {
    pub logged_in: bool,
    /// (id, label) of the chosen team.
    pub team: Option<(String, String)>,
    pub config: Config,
    pub solo: SoloState,
    pub version: String,
}

/// The share as the bridge's page shows it.
#[derive(Serialize, TS, Debug, Clone, PartialEq)]
pub struct ShareInfo {
    /// `None` while nothing is shared.
    pub state: Option<ShareState>,
    pub show_setup: bool,
    /// Setup files offered to the friends.
    pub offered: Vec<String>,
    /// My setup files; `None` when the game is not found on this PC.
    pub my_setups: Option<Vec<SetupFile>>,
    /// The friend whose dashboard is open.
    pub viewing: Option<String>,
}

/// What friends may see beyond the telemetry; changes at once.
#[derive(Clone, Default)]
pub struct ShareOptions {
    show_setup: Arc<AtomicBool>,
    offered: Offered,
}

struct Sharing {
    share: Share,
    options: ShareOptions,
    viewing: Option<String>,
}

const NOT_SHARING: &str = "Aucun partage en cours";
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
    solo: Option<Embedded>,
    solo_error: String,
    sharing: Option<Sharing>,
}

/// Laps queued before the modes existed were meant for the server of the settings, now the online one.
fn move_old_laps(laps: &Path) -> std::io::Result<()> {
    let old: Vec<PathBuf> = match std::fs::read_dir(laps) {
        Ok(files) => files.filter_map(|f| Some(f.ok()?.path())).filter(|p| p.extension().is_some_and(|x| x == "json")).collect(),
        Err(_) => return Ok(()),
    };
    if old.is_empty() {
        return Ok(());
    }
    let online = laps.join("online");
    std::fs::create_dir_all(&online)?;
    old.iter().try_for_each(|p| std::fs::rename(p, online.join(p.file_name().unwrap_or_default())))
}

impl Core {
    /// `dir` is `%APPDATA%\FBT Bridge`. The second value is a read error, for the logs.
    pub fn load(dir: PathBuf, tokens: Arc<dyn TokenStore>) -> (Core, Option<String>) {
        let (config, err) = Config::load(&dir);
        let moved = move_old_laps(&dir.join("laps")).map_err(|e| format!("Tours en attente non repris : {e}"));
        (Core { dir, tokens, config, solo: None, solo_error: "Démarrage en cours".into(), sharing: None }, err.or(moved.err()))
    }

    /// Starts this PC's own server in solo mode; only stops it in online mode. A failure is
    /// reported by `boot_state`.
    pub async fn open_space(&mut self, site_dir: &Path) {
        self.close_space().await;
        if self.config.mode == Mode::Solo {
            match solo::start(&self.dir, site_dir).await {
                Ok(server) => self.solo = Some(server),
                Err(e) => self.solo_error = e,
            }
        }
    }

    pub async fn close_space(&mut self) {
        self.stop_share().await;
        if let Some(server) = self.solo.take() {
            server.stop().await;
        }
    }

    /// What a new share needs. It starts without this lock: linking takes seconds.
    pub async fn share_config(&self, name: &str, site_dir: &Path, log: LogSink) -> Result<(ShareConfig, ShareOptions), String> {
        let server = self.solo.as_ref().ok_or("Le partage direct marche en mode Seul")?;
        let options = ShareOptions::default();
        let door = |since, show| async move { server.door(since, show).await.map_err(|e| format!("Partage impossible : {e}")) };
        let config = ShareConfig {
            name: name.into(),
            friends: door(Since::LastSession, options.show_setup.clone()).await?,
            mine: door(Since::Always, Arc::default()).await?,
            files: setups::router(setups::game_dir().unwrap_or_default(), options.offered.clone()),
            site_dir: site_dir.into(),
            rendezvous: true,
            log,
        };
        Ok((config, options))
    }

    pub async fn install_share(&mut self, share: Share, options: ShareOptions, name: &str) -> Result<(), String> {
        if self.sharing.is_some() || self.solo.is_none() {
            share.stop().await;
            return Err("Un partage est déjà ouvert, ou le mode a changé".into());
        }
        self.sharing = Some(Sharing { share, options, viewing: None });
        self.config.share_name = name.trim().into();
        self.save()
    }

    pub async fn stop_share(&mut self) {
        if let Some(s) = self.sharing.take() {
            s.share.stop().await;
        }
    }

    pub fn share_info(&self) -> ShareInfo {
        let s = self.sharing.as_ref();
        ShareInfo {
            state: s.map(|s| s.share.state().borrow().clone()),
            show_setup: s.is_some_and(|s| s.options.show_setup.load(Ordering::Relaxed)),
            offered: s.map(|s| s.options.offered.lock().unwrap().iter().cloned().collect()).unwrap_or_default(),
            my_setups: setups::game_dir().map(|d| setups::list(&d)),
            viewing: s.and_then(|s| s.viewing.clone()),
        }
    }

    pub fn share_options(&mut self, show_setup: bool, offered: Vec<String>) -> Result<(), String> {
        let s = self.sharing.as_ref().ok_or(NOT_SHARING)?;
        s.options.show_setup.store(show_setup, Ordering::Relaxed);
        *s.options.offered.lock().unwrap() = offered.into_iter().collect();
        Ok(())
    }

    /// Opens a friend's dashboard, or mine again with `None`.
    pub fn view_friend(&mut self, id: Option<String>) -> Result<(), String> {
        let s = self.sharing.as_mut().ok_or(NOT_SHARING)?;
        if id.as_ref().is_some_and(|id| s.share.view(id).is_none()) {
            return Err("Ce pilote n'est plus dans le partage".into());
        }
        s.viewing = id;
        Ok(())
    }

    /// The friend being watched left: back to my own dashboard. True when it was the case.
    fn leave_lost_view(&mut self) -> bool {
        let Some(s) = self.sharing.as_mut() else { return false };
        let lost = s.viewing.as_ref().is_some_and(|id| s.share.view(id).is_none());
        if lost {
            s.viewing = None;
        }
        lost
    }

    pub async fn set_mode(&mut self, mode: Mode, site_dir: &Path) -> Result<(), String> {
        let old = std::mem::replace(&mut self.config.mode, mode);
        if let Err(e) = self.save() {
            self.config.mode = old;
            return Err(e);
        }
        self.open_space(site_dir).await;
        Ok(())
    }

    /// The server refused the token.
    async fn token_refused(&mut self) {
        match self.config.mode {
            Mode::Online => self.logout(),
            Mode::Solo => {
                self.close_space().await;
                self.solo_error = "La session locale a expiré".into();
            }
        }
    }

    fn token(&self) -> Option<String> {
        match self.config.mode {
            Mode::Solo => self.solo.as_ref().map(|s| s.token.clone()),
            Mode::Online => self.tokens.get(),
        }
    }

    fn save(&self) -> Result<(), String> {
        self.config.save(&self.dir).map_err(|e| format!("Impossible d'enregistrer les réglages : {e}"))
    }

    pub fn boot_state(&self) -> BootState {
        let (team, solo) = match (self.config.mode, &self.solo) {
            (Mode::Online, _) => (self.config.team_id.clone().map(|id| (id, self.config.team_label.clone().unwrap_or_default())), SoloState::Off),
            (Mode::Solo, Some(s)) => (Some((s.team_id.clone(), solo::TEAM_LABEL.into())), SoloState::Ready),
            (Mode::Solo, None) => (None, SoloState::Failed { message: self.solo_error.clone() }),
        };
        BootState {
            logged_in: self.token().is_some(),
            team,
            config: self.config.clone(),
            solo,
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

    /// The page the site opens on, and the token that signs it in. `None` when this PC's own
    /// server, which serves it, is not running.
    pub fn site_session(&self) -> Option<(Url, Option<String>)> {
        if let Some(v) = self.sharing.as_ref().and_then(|s| s.share.view(s.viewing.as_ref()?)) {
            return Some((site_start(&Url::parse(&v.origin).ok()?, true, Some(&v.team_id)), Some(v.token)));
        }
        let token = self.token();
        let (address, team) = match self.config.mode {
            Mode::Online => (&self.config.site_url, self.config.team_id.as_deref()),
            Mode::Solo => self.solo.as_ref().map(|s| (&s.origin, Some(s.team_id.as_str())))?,
        };
        let site = Url::parse(address).unwrap_or_else(|_| Url::parse(DEFAULT_SITE_URL).expect("default site address"));
        Some((site_start(&site, token.is_some(), team), token))
    }

    /// What the site shows at the moment.
    pub fn space(&self) -> Space {
        match (self.config.mode, self.sharing.as_ref().is_some_and(|s| s.viewing.is_some())) {
            (Mode::Online, _) => Space::Online,
            (Mode::Solo, false) => Space::Mine,
            (Mode::Solo, true) => Space::Friend,
        }
    }

    pub fn is_solo(&self) -> bool {
        self.config.mode == Mode::Solo
    }

    /// `None` until the user is logged in and has chosen a team.
    pub fn engine_params(&self) -> Option<EngineParams> {
        let token = self.token()?;
        let mut config = self.config.clone();
        if let Some(s) = &self.solo {
            config.server_url = s.origin.clone();
            config.team_id = Some(s.team_id.clone());
            config.username = Some(s.username.clone());
        }
        config.team_id.as_ref()?;
        Some(EngineParams {
            token,
            username: config.username.clone().unwrap_or_default(),
            config,
            laps_dir: self.dir.join("laps").join(if self.is_solo() { "solo" } else { "online" }),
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
    ShareInfo::export_all_to(dir).expect("export ShareInfo");
}

// ---- Tauri glue ----

pub struct AppState {
    pub core: tokio::sync::Mutex<Core>,
    pub engine: std::sync::Mutex<Option<Engine>>,
    pub update: tokio::sync::Mutex<Option<tauri_plugin_updater::Update>>,
    /// The bridge shows its full column rather than the bar.
    pub panel_open: AtomicBool,
}

/// The site shipped with the app.
pub fn site_dir(app: &AppHandle) -> PathBuf {
    if cfg!(debug_assertions) {
        return Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../site/dist-app");
    }
    app.path().resource_dir().unwrap_or_default().join("site")
}

/// Sends what is left, then ends the app.
pub async fn quit(app: AppHandle) {
    stop_engine(&app);
    let state = app.state::<AppState>();
    let close = async { state.core.lock().await.close_space().await };
    // A server that does not answer must not keep the app open.
    let _ = tokio::time::timeout(std::time::Duration::from_secs(3), close).await;
    app.exit(0);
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
                // Replaced while waiting (another mode, another login): its token is no longer ours.
                if state.engine.lock().unwrap().as_ref().is_some_and(|e| e.publishes(&ui)) {
                    core.token_refused().await;
                    session_expired(&app2, &core);
                }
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
pub async fn set_mode(app: AppHandle, state: State<'_, AppState>, mode: Mode) -> Result<(), String> {
    let mut core = state.core.lock().await;
    check_mode_change(&current_ui(&state))?;
    stop_engine(&app);
    let changed = core.set_mode(mode, &site_dir(&app)).await;
    restart_engine(&app, &core);
    open_site(&app, &core);
    changed
}

/// Tries again to start this PC's own server; the result is in the boot state.
#[tauri::command]
pub async fn retry_solo(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let mut core = state.core.lock().await;
    stop_engine(&app);
    core.open_space(&site_dir(&app)).await;
    restart_engine(&app, &core);
    open_site(&app, &core);
    Ok(())
}

/// Opens a share, or joins the one of `code`.
#[tauri::command]
pub async fn share_start(app: AppHandle, state: State<'_, AppState>, name: String, code: Option<String>) -> Result<(), String> {
    let invite = code.map(|c| Invite::decode(&c)).transpose()?;
    let (config, options) = state.core.lock().await.share_config(&name, &site_dir(&app), app_log(&app)).await?;
    let share = Share::start(config).await?;
    if let Some(invite) = invite
        && let Err(e) = share.join(invite).await
    {
        share.stop().await;
        return Err(e);
    }
    let mut changes = share.state();
    state.core.lock().await.install_share(share, options, &name).await?;
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        // Ends with the share.
        while changes.changed().await.is_ok() {
            let now = changes.borrow_and_update().clone();
            let state = app2.state::<AppState>();
            let mut core = state.core.lock().await;
            if core.leave_lost_view() {
                open_site(&app2, &core);
            }
            drop(core);
            let _ = app2.emit("share", Some(now));
        }
        let _ = app2.emit("share", None::<ShareState>);
    });
    Ok(())
}

#[tauri::command]
pub async fn share_stop(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let mut core = state.core.lock().await;
    let away = core.share_info().viewing.is_some();
    core.stop_share().await;
    if away {
        open_site(&app, &core);
    }
    Ok(())
}

#[tauri::command]
pub async fn get_share(state: State<'_, AppState>) -> Result<ShareInfo, String> {
    Ok(state.core.lock().await.share_info())
}

#[tauri::command]
pub async fn share_options(state: State<'_, AppState>, show_setup: bool, offered: Vec<String>) -> Result<(), String> {
    state.core.lock().await.share_options(show_setup, offered)
}

#[tauri::command]
pub async fn share_view(app: AppHandle, state: State<'_, AppState>, friend: Option<String>) -> Result<(), String> {
    let mut core = state.core.lock().await;
    core.view_friend(friend)?;
    open_site(&app, &core);
    Ok(())
}

/// Saves a friend's setup in the game, always as a new file; returns its name there.
#[tauri::command]
pub async fn share_save_setup(state: State<'_, AppState>, friend: String, id: String) -> Result<String, String> {
    // The friend may take seconds to answer: the rest of the app does not wait for it.
    let share = state.core.lock().await.sharing.as_ref().ok_or(NOT_SHARING)?.share.clone();
    let (from, file, bytes) = share.setup(&friend, &id).await?;
    let dir = setups::game_dir().ok_or("Le Mans Ultimate est introuvable sur ce PC")?;
    setups::save_new(&dir, &from, &file, &bytes)
}

#[tauri::command]
pub async fn get_boot_state(state: State<'_, AppState>) -> Result<BootState, String> {
    Ok(state.core.lock().await.boot_state())
}

#[tauri::command]
pub async fn set_options(app: AppHandle, state: State<'_, AppState>, record_laps: bool, debug: bool, server_url: String, site_url: String) -> Result<(), String> {
    let mut core = state.core.lock().await;
    let old_site = core.site_session().map(|s| s.0);
    core.set_options(record_laps, debug, server_url, site_url)?;
    if app.state::<AppState>().engine.lock().unwrap().is_some() {
        restart_engine(&app, &core);
    }
    if core.site_session().map(|s| s.0) != old_site {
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

fn current_ui(state: &AppState) -> UiState {
    state.engine.lock().unwrap().as_ref().map(|e| e.ui_state().borrow().clone()).unwrap_or_default()
}

/// The two spaces never share a stint.
pub fn check_mode_change(ui: &UiState) -> Result<(), String> {
    if on_track(ui) { Err("Reviens au garage avant de changer de mode".into()) } else { Ok(()) }
}

fn on_track(state: &UiState) -> bool {
    matches!(state.driver.state, DriverState::Driving | DriverState::Pit)
}

/// An update never installs while the driver is in the car: the restart would cut the telemetry.
pub fn can_install_update(state: &UiState) -> bool {
    !on_track(state)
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
    if !can_install_update(&current_ui(&state)) {
        return Err("Mise à jour impossible pendant que tu roules : réessaie depuis les menus du jeu".into());
    }
    let update = state.update.lock().await.take().ok_or("Aucune mise à jour disponible")?;
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| format!("Échec de la mise à jour : {e}"))?;
    app.restart()
}
