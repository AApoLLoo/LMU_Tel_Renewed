//! What the UI can ask for: account, team choice, options. `Core` holds the logic and is tested
//! without Tauri; the `#[tauri::command]` functions only lock it and (re)start the engine.

use crate::api::{ApiError, Lineup, ServerApi};
use crate::auth_store::TokenStore;
use crate::config::{Config, DEFAULT_SITE_URL, Mode};
use crate::engine::{Engine, EngineParams, ServerStatus, SourceFactory, UiState};
use crate::log::{Level, LogLine, LogSink};
use crate::shell::{Space, apply_layout, open_site, site_start};
use crate::setups::{self, Offered};
use crate::share::{Invite, Kind, SetupFile, Share, ShareConfig, ShareState, clean_name};
use crate::solo;
use crate::team::{self, Entry, Host, HostConfig, Member, MemberConfig, TeamLink};
use crate::team_keys::{Joined, TeamKeys};
use fbt_server::embedded::{self, Embedded, EmbeddedConfig, HostKeys};
use fbt_server::guest::Since;
use lmu_reader::{GameSource, ShmNames, ShmSource};
use protocol::DriverState;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, State, Url};
use ts_rs::TS;

/// The server this PC runs, alone or for a team race.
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

/// The team race as the bridge's page shows it.
#[derive(Serialize, TS, Debug, Clone, PartialEq)]
pub struct TeamInfo {
    /// `None` outside a race.
    pub state: Option<TeamLink>,
    /// Who hosted the last race joined from this PC.
    pub last_host: Option<String>,
}

/// What answers at this PC's own address.
enum Here {
    Solo(Embedded),
    Host(Embedded, Host),
    /// The entry is the one in use, kept from an earlier launch: the host may have given another since.
    Member(Member, Entry),
}

const IN_RACE: &str = "Termine ou quitte d'abord la course en équipe, dans l'onglet Équipe";
const TEAM_LABEL: &str = "Course en équipe";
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
    team_keys: Arc<dyn TokenStore>,
    config: Config,
    here: Option<Here>,
    here_error: String,
    sharing: Option<Sharing>,
    pub log: LogSink,
    /// False in tests: no PC is looked for on the Internet.
    pub rendezvous: bool,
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
    pub fn load(dir: PathBuf, tokens: Arc<dyn TokenStore>, team_keys: Arc<dyn TokenStore>) -> (Core, Option<String>) {
        let (config, err) = Config::load(&dir);
        let moved = move_old_laps(&dir.join("laps")).map_err(|e| format!("Tours en attente non repris : {e}"));
        let core = Core { dir, tokens, team_keys, config, here: None, here_error: "Démarrage en cours".into(), sharing: None, log: LogSink::discard(), rendezvous: true };
        (core, err.or(moved.err()))
    }

    /// Starts what answers on this PC, alone or in a team race; only stops it in online mode. A
    /// failure is reported by `boot_state`.
    pub async fn open_space(&mut self, site_dir: &Path) {
        self.close_space().await;
        let opened = match self.config.mode {
            Mode::Online => return,
            Mode::Solo => solo::start(&self.dir, site_dir).await.map(Here::Solo),
            Mode::Team if self.config.hosting => self.host_race(site_dir).await,
            Mode::Team => self.back_in_race(site_dir).await,
        };
        match opened {
            Ok(here) => self.here = Some(here),
            Err(e) => self.here_error = e,
        }
    }

    /// The members of a race wait for this PC, which may come back.
    pub async fn close_space(&mut self) {
        self.close(false).await;
    }

    async fn close(&mut self, race_over: bool) {
        self.stop_share().await;
        match self.here.take() {
            None => {}
            Some(Here::Solo(server)) => server.stop().await,
            Some(Here::Host(server, host)) => {
                host.stop(race_over).await;
                server.stop().await;
            }
            Some(Here::Member(member, _)) => member.stop().await,
        }
    }

    async fn host_race(&self, site_dir: &Path) -> Result<Here, String> {
        let keys = TeamKeys::load(&*self.team_keys)?;
        let name = self.config.share_name.clone();
        let server = embedded::start(EmbeddedConfig {
            db_path: self.dir.join("equipe").join("fbt.db"),
            site_dir: site_dir.into(),
            port: team::PORT,
            username: name.clone(),
            team_id: "equipe".into(),
            host: Some(HostKeys { pc: team::pc_id(&keys.key), jwt_secret: keys.jwt.to_vec() }),
        });
        let server = server.await.map_err(|e| format!("Impossible d'ouvrir les données de l'équipe sur ce PC : {e:#}"))?;
        let config = HostConfig { key: keys.key, secret: keys.secret, name, members: server.members(), rendezvous: self.rendezvous, udp_port: 0, log: self.log.clone() };
        match Host::start(config).await {
            Ok(host) => Ok(Here::Host(server, host)),
            Err(e) => {
                server.stop().await;
                Err(e)
            }
        }
    }

    /// The race this PC was in when the app closed; the host may be away.
    async fn back_in_race(&self, site_dir: &Path) -> Result<Here, String> {
        let config = self.member_config(&self.config.share_name, None, site_dir)?;
        let Joined { entry, .. } = TeamKeys::load(&*self.team_keys)?.joined.ok_or("Aucune course à rejoindre")?;
        Ok(Here::Member(Member::start(MemberConfig { entry: Some(entry.clone()), ..config }).await?, entry))
    }

    /// What joining a race needs; the last one without a code. It starts without this lock: linking
    /// takes seconds.
    pub fn member_config(&self, name: &str, code: Option<&str>, site_dir: &Path) -> Result<MemberConfig, String> {
        let keys = TeamKeys::load(&*self.team_keys)?;
        let code = match code {
            Some(c) => c.to_string(),
            None => keys.joined.ok_or("Aucune course à rejoindre")?.code,
        };
        Ok(MemberConfig {
            key: keys.key,
            invite: Invite::decode(&code, Kind::Team)?,
            name: name.into(),
            entry: None,
            site_dir: site_dir.into(),
            port: team::PORT,
            rendezvous: self.rendezvous,
            log: self.log.clone(),
        })
    }

    /// Checked before the seconds that joining takes, and again after.
    pub fn may_enter_race(&self) -> Result<(), String> {
        if matches!(self.here, Some(Here::Host(..) | Here::Member(..))) { Err(IN_RACE.into()) } else { Ok(()) }
    }

    /// Enters the race that `member` is linked to.
    pub async fn install_member(&mut self, member: Member, name: &str) -> Result<(), String> {
        let entered = self.may_enter_race().and_then(|()| {
            let mut keys = TeamKeys::load(&*self.team_keys)?;
            let code = member.state().borrow().code.clone();
            keys.joined = Some(Joined { code, entry: member.entry() });
            keys.save(&*self.team_keys)?;
            self.enter_race(false, name)
        });
        if let Err(e) = entered {
            member.stop().await;
            return Err(e);
        }
        self.close(false).await;
        let entry = member.entry();
        self.here = Some(Here::Member(member, entry));
        Ok(())
    }

    fn enter_race(&mut self, hosting: bool, name: &str) -> Result<(), String> {
        let old = self.config.clone();
        (self.config.mode, self.config.hosting, self.config.share_name) = (Mode::Team, hosting, clean_name(name));
        self.save().inspect_err(|_| self.config = old)
    }

    /// Opens a race hosted by this PC. On a failure, the mode is the old one again.
    pub async fn open_race(&mut self, name: &str, site_dir: &Path) -> Result<(), String> {
        self.may_enter_race()?;
        if clean_name(name).is_empty() {
            return Err("Indique ton nom de pilote".into());
        }
        let old = self.config.clone();
        self.enter_race(true, name)?;
        self.open_space(site_dir).await;
        if self.here.is_some() {
            return Ok(());
        }
        let why = self.here_error.clone();
        self.config = old;
        self.save()?;
        self.open_space(site_dir).await;
        Err(why)
    }

    /// Back to the solo mode. When this PC hosts, the race is over for the whole team.
    pub async fn leave_race(&mut self, site_dir: &Path) -> Result<(), String> {
        if self.config.mode != Mode::Team {
            return Ok(());
        }
        self.config.mode = Mode::Solo;
        self.save().inspect_err(|_| self.config.mode = Mode::Team)?;
        self.close(true).await;
        self.open_space(site_dir).await;
        Ok(())
    }

    /// The code given so far opens nothing more.
    pub fn new_team_code(&mut self) -> Result<(), String> {
        let Some(Here::Host(_, host)) = &self.here else { return Err("Seul l'hôte de la course peut changer le code".into()) };
        let mut keys = TeamKeys::load(&*self.team_keys)?;
        keys.secret = team::new_secret()?;
        keys.save(&*self.team_keys)?;
        host.new_code(keys.secret);
        Ok(())
    }

    /// Follows the race; `None` outside one.
    pub fn team_link(&self) -> Option<tokio::sync::watch::Receiver<TeamLink>> {
        match &self.here {
            Some(Here::Host(_, host)) => Some(host.state()),
            Some(Here::Member(member, _)) => Some(member.state()),
            _ => None,
        }
    }

    pub fn team_info(&self) -> TeamInfo {
        let last_host = TeamKeys::load(&*self.team_keys).ok().and_then(|k| Some(k.joined?.entry.host));
        TeamInfo { state: self.team_link().map(|l| l.borrow().clone()), last_host }
    }

    /// What a new share needs. It starts without this lock: linking takes seconds.
    pub async fn share_config(&self, name: &str, site_dir: &Path, log: LogSink) -> Result<(ShareConfig, ShareOptions), String> {
        let Some(Here::Solo(server)) = &self.here else { return Err("Le partage direct marche en mode Seul".into()) };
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
        if self.sharing.is_some() || !matches!(self.here, Some(Here::Solo(_))) {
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

    /// Alone or online: a race has its own ways in and out.
    pub async fn set_mode(&mut self, mode: Mode, site_dir: &Path) -> Result<(), String> {
        self.may_enter_race()?;
        if mode == Mode::Team {
            return Err("Ouvre une course, ou rejoins-en une".into());
        }
        let old = std::mem::replace(&mut self.config.mode, mode);
        if let Err(e) = self.save() {
            self.config.mode = old;
            return Err(e);
        }
        self.open_space(site_dir).await;
        Ok(())
    }

    /// The server refused the token. True when the host of the race has given a newer one, now in use.
    pub async fn token_refused(&mut self) -> bool {
        if let Some(Here::Member(member, used)) = &mut self.here
            && member.entry() != *used
        {
            *used = member.entry();
            let entry = used.clone();
            let kept = TeamKeys::load(&*self.team_keys).and_then(|mut k| {
                k.joined.iter_mut().for_each(|j| j.entry = entry.clone());
                k.save(&*self.team_keys)
            });
            if let Err(e) = kept {
                self.log.log(Level::Warn, e);
            }
            return true;
        }
        match self.config.mode {
            Mode::Online => self.logout(),
            Mode::Solo | Mode::Team => {
                self.close_space().await;
                self.here_error = "La session a expiré".into();
            }
        }
        false
    }

    /// Address, token, team and account of what answers on this PC.
    fn local(&self) -> Option<(&str, &str, &str, &str)> {
        Some(match self.here.as_ref()? {
            Here::Solo(s) | Here::Host(s, _) => (&s.origin, &s.token, &s.team_id, &s.username),
            Here::Member(m, e) => (&m.origin, &e.pass.token, &e.pass.team_id, &e.pass.username),
        })
    }

    fn token(&self) -> Option<String> {
        match self.config.mode {
            Mode::Online => self.tokens.get(),
            Mode::Solo | Mode::Team => self.local().map(|l| l.1.into()),
        }
    }

    fn save(&self) -> Result<(), String> {
        self.config.save(&self.dir).map_err(|e| format!("Impossible d'enregistrer les réglages : {e}"))
    }

    pub fn boot_state(&self) -> BootState {
        let label = if self.is_solo() { solo::TEAM_LABEL } else { TEAM_LABEL };
        let (team, solo) = match (self.config.mode, self.local()) {
            (Mode::Online, _) => (self.config.team_id.clone().map(|id| (id, self.config.team_label.clone().unwrap_or_default())), SoloState::Off),
            (_, Some((_, _, team, _))) => (Some((team.into(), label.into())), SoloState::Ready),
            (_, None) => (None, SoloState::Failed { message: self.here_error.clone() }),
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
            Mode::Online => (self.config.site_url.as_str(), self.config.team_id.as_deref()),
            Mode::Solo | Mode::Team => self.local().map(|(origin, _, team, _)| (origin, Some(team)))?,
        };
        let site = Url::parse(address).unwrap_or_else(|_| Url::parse(DEFAULT_SITE_URL).expect("default site address"));
        Some((site_start(&site, token.is_some(), team), token))
    }

    /// What the site shows at the moment.
    pub fn space(&self) -> Space {
        match (self.config.mode, self.sharing.as_ref().is_some_and(|s| s.viewing.is_some())) {
            (Mode::Online, _) => Space::Online,
            (Mode::Team, _) => Space::Team,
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
        if let Some((origin, _, team, username)) = self.local() {
            config.server_url = origin.into();
            config.team_id = Some(team.into());
            config.username = Some(username.into());
        }
        config.team_id.as_ref()?;
        let laps = match &self.here {
            None => "online".into(),
            Some(Here::Solo(_)) => "solo".into(),
            // Laps waiting for one host never go to another.
            Some(Here::Host(..)) => "equipe".into(),
            Some(Here::Member(m, _)) => format!("equipe-{}", &m.host_id()[..16]),
        };
        Some(EngineParams {
            token,
            username: config.username.clone().unwrap_or_default(),
            config,
            laps_dir: self.dir.join("laps").join(laps),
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
    TeamInfo::export_all_to(dir).expect("export TeamInfo");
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
                    if core.token_refused().await {
                        restart_engine(&app2, &core);
                        open_site(&app2, &core);
                    } else {
                        session_expired(&app2, &core);
                    }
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
    show_space(&app, &core);
    Ok(())
}

/// Tells the page about the race, until it ends.
pub fn follow_race(app: &AppHandle, core: &Core) {
    let Some(mut link) = core.team_link() else { return };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        while link.changed().await.is_ok() {
            let now = link.borrow_and_update().clone();
            let _ = app.emit("team", now);
        }
    });
}

/// Opens a race hosted by this PC.
#[tauri::command]
pub async fn team_open(app: AppHandle, state: State<'_, AppState>, name: String) -> Result<(), String> {
    let mut core = state.core.lock().await;
    check_mode_change(&current_ui(&state))?;
    stop_engine(&app);
    let opened = core.open_race(&name, &site_dir(&app)).await;
    show_space(&app, &core);
    opened
}

/// Joins the race of `code`, or the last one.
#[tauri::command]
pub async fn team_join(app: AppHandle, state: State<'_, AppState>, name: String, code: Option<String>) -> Result<(), String> {
    let config = {
        let core = state.core.lock().await;
        check_mode_change(&current_ui(&state))?;
        core.may_enter_race()?;
        core.member_config(&name, code.as_deref(), &site_dir(&app))?
    };
    let member = Member::start(config).await?;
    let mut core = state.core.lock().await;
    if let Err(e) = check_mode_change(&current_ui(&state)) {
        member.stop().await;
        return Err(e);
    }
    stop_engine(&app);
    let entered = core.install_member(member, &name).await;
    show_space(&app, &core);
    entered
}

/// Ends the race when this PC hosts it, leaves it otherwise.
#[tauri::command]
pub async fn team_leave(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let mut core = state.core.lock().await;
    check_mode_change(&current_ui(&state))?;
    stop_engine(&app);
    let left = core.leave_race(&site_dir(&app)).await;
    show_space(&app, &core);
    left
}

#[tauri::command]
pub async fn team_new_code(state: State<'_, AppState>) -> Result<(), String> {
    state.core.lock().await.new_team_code()
}

#[tauri::command]
pub async fn get_team(state: State<'_, AppState>) -> Result<TeamInfo, String> {
    Ok(state.core.lock().await.team_info())
}

fn show_space(app: &AppHandle, core: &Core) {
    follow_race(app, core);
    restart_engine(app, core);
    open_site(app, core);
}

/// Opens a share, or joins the one of `code`.
#[tauri::command]
pub async fn share_start(app: AppHandle, state: State<'_, AppState>, name: String, code: Option<String>) -> Result<(), String> {
    let invite = code.map(|c| Invite::decode(&c, Kind::Share)).transpose()?;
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
