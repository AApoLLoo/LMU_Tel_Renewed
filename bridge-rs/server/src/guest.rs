//! The door of the visitors: what a garage shows, read only. It opens no port: the app serves it
//! inside its encrypted links.

use crate::config::{Config, ProxyMode};
use crate::{AppState, auth, garage, http, ws};
use crate::error::ApiError;
use axum::Router;
use axum::extract::{MatchedPath, Request};
use axum::http::{HeaderMap, Method, StatusCode};
use axum::middleware::Next;
use axum::response::IntoResponse;
use axum::routing::get;
use protocol::{Averages, Env, Field, FieldVehicle, GarageLevel, LapRecord, SessionInfo, SiteEvent, Snapshot, StrategyDoc};
use sqlx::SqlitePool;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::sync::Semaphore;

/// The origin the visitor's app announces: no page has it.
pub const ORIGIN: &str = "http://partage";
/// Where the server of a race answers its visitors.
pub const VISITS: &str = "/visite";
/// Who asks: the PC's identity, which the app of the garage writes itself from the link.
pub const WHO: &str = "x-nmfs-pc";
/// Screens at once in a garage.
pub const VISITORS: usize = 4;
const VISITING: &str = "Lecture seule : c'est le garage d'un autre";
const OVER: &str = "Lecture seule : la course est terminée";

/// What this door lets through.
#[derive(Clone)]
pub struct Guest {
    pub since_ms: i64,
    pub show_setup: Arc<AtomicBool>,
    /// `None`: the reader sees everything, it is theirs.
    pub(crate) visit: Option<Visit>,
    /// Why nothing can be changed.
    pub why: &'static str,
}

/// The garage a door leads to.
#[derive(Clone)]
pub(crate) struct Visit {
    pub team_id: String,
    /// The garage of a driver alone, or of a team race.
    pub alone: bool,
    pub seats: Arc<Semaphore>,
}

impl Visit {
    pub fn new(team_id: &str, alone: bool) -> Visit {
        Visit { team_id: team_id.into(), alone, seats: Arc::new(Semaphore::new(VISITORS)) }
    }

    /// Until the leader chooses: who drives alone decides for nobody else.
    fn by_default(&self) -> GarageLevel {
        if self.alone { GarageLevel::Open } else { GarageLevel::Closed }
    }
}

/// What whoever asks may see, and do.
#[derive(Clone, PartialEq)]
pub struct Sight {
    pub level: GarageLevel,
    /// The name of the engineer: the strategy and the chat too, to read and to write.
    pub engineer: Option<String>,
    /// The garage is open to everyone. The setup its driver chose to show is for that only: an engineer invited in a closed one does not get it.
    pub open: bool,
}

pub struct Door {
    pub router: Router,
    pub token: String,
    pub team_id: String,
}

impl Guest {
    /// For the drivers of a race that is over.
    pub(crate) fn team() -> Guest {
        Guest { since_ms: i64::MIN, show_setup: Arc::new(true.into()), visit: None, why: OVER }
    }

    /// What the garage shows everyone.
    pub(crate) async fn level(&self, db: &SqlitePool) -> GarageLevel {
        self.sight(db, None).await.level
    }

    /// Read each time: the leader may close the garage at any moment, and the engineer's stint may end.
    pub(crate) async fn sight(&self, db: &SqlitePool, pc: Option<&str>) -> Sight {
        let Some(visit) = &self.visit else { return Sight { level: GarageLevel::Open, engineer: None, open: true } };
        let row = sqlx::query_as::<_, (Option<String>, Option<String>)>("SELECT garage_level, (SELECT name FROM engineers WHERE team_id = teams.id AND pc = $2) FROM teams WHERE id = $1");
        match row.bind(&visit.team_id).bind(pc).fetch_one(db).await {
            Ok((chosen, engineer)) => {
                let chosen = chosen.map_or_else(|| visit.by_default(), |l| serde_json::from_value(l.into()).unwrap_or_default());
                Sight { level: if engineer.is_some() { GarageLevel::Open } else { chosen }, engineer, open: chosen == GarageLevel::Open }
            }
            Err(_) => Sight { level: GarageLevel::Closed, engineer: None, open: false },
        }
    }

    /// Whether the setup of the car, now or in a run, goes out.
    pub(crate) fn shows_setup(&self, sight: &Sight) -> bool {
        sight.open && self.show_setup.load(Ordering::Relaxed)
    }

    /// What goes out of an event. A new kind of event does not compile until it is listed here.
    pub fn filter(&self, sight: &Sight, event: SiteEvent) -> Option<SiteEvent> {
        match sight.level {
            _ if self.visit.is_none() => Some(event),
            GarageLevel::Closed => None,
            GarageLevel::Timing => timing(event),
            GarageLevel::Open => open(event, self.shows_setup(sight), sight.engineer.is_some()),
        }
    }
}

/// The PC that asks, as the garage's app wrote it.
pub(crate) fn who(headers: &HeaderMap) -> Option<&str> {
    headers.get(WHO)?.to_str().ok()
}

fn open(event: SiteEvent, show_setup: bool, engineer: bool) -> Option<SiteEvent> {
    let env = |e: Env| if show_setup { e } else { Env { setup: Vec::new(), ..e } };
    match event {
        SiteEvent::Snapshot(s) => {
            let (strategy, chat) = if engineer { (s.strategy, s.chat) } else { Default::default() };
            Some(SiteEvent::Snapshot(Snapshot { strategy, chat, env: s.env.map(env), ..s }))
        }
        SiteEvent::Env(e) => Some(SiteEvent::Env(env(e))),
        SiteEvent::Strategy(_) | SiteEvent::StrategyConflict { .. } | SiteEvent::Chat(_) if engineer => Some(event),
        SiteEvent::Strategy(_) | SiteEvent::StrategyConflict { .. } | SiteEvent::Chat(_) => None,
        e @ (SiteEvent::Welcome { .. }
        | SiteEvent::Rejected { .. }
        | SiteEvent::Car(_)
        | SiteEvent::Field(_)
        | SiteEvent::Lap(_)
        | SiteEvent::Stints { .. }
        | SiteEvent::Averages(_)
        | SiteEvent::Presence { .. }
        | SiteEvent::ActiveDriver { .. }
        | SiteEvent::Session(_)
        | SiteEvent::FieldLap(_)
        | SiteEvent::FieldStop(_)
        | SiteEvent::FieldHistory(_)
        | SiteEvent::RunStarted { .. }
        | SiteEvent::Error { .. }) => Some(e),
    }
}

/// What the game's standings show everyone: a rival learns nothing more. Written field by field, so
/// that a new one does not compile until someone decides.
fn timing(event: SiteEvent) -> Option<SiteEvent> {
    Some(match event {
        SiteEvent::Snapshot(s) => SiteEvent::Snapshot(Snapshot {
            session: s.session,
            laps: s.laps.into_iter().map(timing_lap).collect(),
            stints: s.stints,
            averages: timing_averages(s.averages),
            presence: Vec::new(),
            active_driver: s.active_driver,
            strategy: StrategyDoc::default(),
            chat: Vec::new(),
            car: None,
            field: s.field.map(timing_field),
            env: s.env.map(timing_env),
            field_history: s.field_history,
            cautions: s.cautions,
        }),
        SiteEvent::Field(f) => SiteEvent::Field(timing_field(f)),
        SiteEvent::Env(e) => SiteEvent::Env(timing_env(e)),
        SiteEvent::Lap(l) => SiteEvent::Lap(timing_lap(l)),
        SiteEvent::Averages(a) => SiteEvent::Averages(timing_averages(a)),
        SiteEvent::Car(_) | SiteEvent::Presence { .. } | SiteEvent::RunStarted { .. } | SiteEvent::Strategy(_) | SiteEvent::StrategyConflict { .. } | SiteEvent::Chat(_) => return None,
        e @ (SiteEvent::Welcome { .. }
        | SiteEvent::Rejected { .. }
        | SiteEvent::Stints { .. }
        | SiteEvent::ActiveDriver { .. }
        | SiteEvent::Session(_)
        | SiteEvent::FieldLap(_)
        | SiteEvent::FieldStop(_)
        | SiteEvent::FieldHistory(_)
        | SiteEvent::Error { .. }) => e,
    })
}

fn timing_lap(l: LapRecord) -> LapRecord {
    let LapRecord { session_id, lap, driver, lap_time, fuel_used: _, ve_used: _, invalidated, pit_lap, sectors_s, tyre_wear: _, stationary_s: _ } = l;
    LapRecord { session_id, lap, driver, lap_time, fuel_used: None, ve_used: None, invalidated, pit_lap, sectors_s, tyre_wear: [None; 4], stationary_s: None }
}

fn timing_averages(a: Averages) -> Averages {
    let Averages { fuel_per_lap: _, ve_per_lap: _, lap_time, laps_used } = a;
    Averages { fuel_per_lap: None, ve_per_lap: None, lap_time, laps_used }
}

fn timing_env(e: Env) -> Env {
    Env { forecast: e.forecast, contacts: e.contacts, ..Env::default() }
}

fn timing_field(f: Field) -> Field {
    Field { session: timing_session(f.session), vehicles: f.vehicles.into_iter().map(timing_vehicle).collect() }
}

fn timing_session(s: SessionInfo) -> SessionInfo {
    SessionInfo {
        kind: s.kind,
        track: s.track,
        track_length_m: s.track_length_m,
        elapsed_s: s.elapsed_s,
        end_s: s.end_s,
        remaining_s: s.remaining_s,
        max_laps: s.max_laps,
        game_phase: s.game_phase,
        yellow_flag_state: s.yellow_flag_state,
        sector_flags: s.sector_flags,
        time_of_day_s: s.time_of_day_s,
        ambient_c: s.ambient_c,
        track_c: s.track_c,
        raining: s.raining,
        cloud_coverage: s.cloud_coverage,
        wetness_avg: s.wetness_avg,
        wetness_min: s.wetness_min,
        wetness_max: s.wetness_max,
        wind: s.wind,
        track_limits_steps_per_point: s.track_limits_steps_per_point,
        track_limits_steps_per_penalty: s.track_limits_steps_per_penalty,
        grip_level: s.grip_level,
    }
}

fn timing_vehicle(v: FieldVehicle) -> FieldVehicle {
    FieldVehicle {
        id: v.id,
        is_player: v.is_player,
        driver: v.driver,
        vehicle: v.vehicle,
        class: v.class,
        position: v.position,
        class_position: v.class_position,
        laps: v.laps,
        best_lap_s: v.best_lap_s,
        last_lap_s: v.last_lap_s,
        estimated_lap_s: v.estimated_lap_s,
        gap_leader_s: v.gap_leader_s,
        gap_next_s: v.gap_next_s,
        laps_behind_leader: v.laps_behind_leader,
        laps_behind_next: v.laps_behind_next,
        lap_distance_m: v.lap_distance_m,
        sector: v.sector,
        in_pits: v.in_pits,
        in_garage: v.in_garage,
        pit_state: v.pit_state,
        pit_stops: v.pit_stops,
        penalties: v.penalties,
        stint_laps: v.stint_laps,
        finish_status: v.finish_status,
        fuel_fraction: None,
        x: v.x,
        z: v.z,
        last_sectors_s: v.last_sectors_s,
        blue_flag: v.blue_flag,
        lap_start_s: v.lap_start_s,
    }
}

/// The addresses a visitor may ask for. Any other one is closed, those added later too.
fn opens(level: GarageLevel, route: &str) -> bool {
    match route {
        "/carte" => true,
        "/ws/site" => level != GarageLevel::Closed,
        "/api/teams/{id}/members"
        | "/api/teams/{id}/sessions"
        | "/api/sessions/{id}/laps"
        | "/api/sessions/{id}/laps/{lap}"
        | "/api/sessions/{id}/track"
        | "/api/sessions/{id}/training" => level == GarageLevel::Open,
        _ => false,
    }
}

/// What can be read of the server that `state` describes; its guest is set.
pub(crate) fn routes(state: AppState) -> Router {
    let (guest, db) = (state.guest.clone().expect("a guest"), state.db.clone());
    let read_only = move |req: Request, next: Next| {
        let (guest, db) = (guest.clone(), db.clone());
        async move {
            if req.method() != Method::GET {
                return (StatusCode::FORBIDDEN, guest.why).into_response();
            }
            let route = req.extensions().get::<MatchedPath>().map(|m| m.as_str().trim_start_matches(VISITS).to_string()).unwrap_or_default();
            // The screens learn why from the socket itself.
            if guest.visit.is_some() && route != "/ws/site" && !opens(guest.sight(&db, who(req.headers())).await.level, &route) {
                return ApiError::Forbidden.into_response();
            }
            next.run(req).await
        }
    };
    Router::new()
        .merge(http::accounts::routes())
        .merge(http::teams::routes())
        .merge(http::laps::routes())
        .merge(http::training::routes())
        .merge(garage::routes())
        .route("/ws/site", get(ws::site::handler))
        .layer(axum::middleware::from_fn(read_only))
        .with_state(state)
}

/// Shows the last session and those that follow. `main` is the driver's own server: same data,
/// another key, so that no token opens both.
pub(crate) async fn door(main: &AppState, user_id: i64, username: &str, team_id: &str, show_setup: Arc<AtomicBool>) -> anyhow::Result<Door> {
    // Whole seconds, like the names of the sessions.
    let since_ms = sqlx::query_scalar("SELECT COALESCE(max(started_at), unixepoch() * 1000) FROM sessions WHERE team_id = $1 AND track <> ''").bind(team_id).fetch_one(&main.db).await?;
    let state = visited(main, crate::embedded::new_secret()?, since_ms, show_setup, Visit::new(team_id, true));
    let token = auth::issue(&state.config, user_id, username);
    Ok(Door { router: routes(state), token, team_id: team_id.into() })
}

/// The server that `main` describes, as its visitors reach it: same data and same live race.
pub(crate) fn visited(main: &AppState, jwt_secret: Vec<u8>, since_ms: i64, show_setup: Arc<AtomicBool>, visit: Visit) -> AppState {
    let config = Config {
        db_path: main.config.db_path.clone(),
        jwt_secret,
        site_origin: ORIGIN.into(),
        site_dir: None,
        listen_addr: main.config.listen_addr,
        proxy_mode: ProxyMode::Direct,
        cloudflare_ranges: Vec::new(),
        retention_days: main.config.retention_days,
        hello_timeout: main.config.hello_timeout,
    };
    AppState { config: Arc::new(config), guest: Some(Guest { since_ms, show_setup, visit: Some(visit), why: VISITING }), ..main.clone() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use protocol::*;
    use serde::Serialize;
    use serde::de::DeserializeOwned;
    use serde_json::{Value, json};
    use std::collections::{BTreeMap, BTreeSet};

    /// Gives a value to everything that has none: what a level hides must not be missing from the start.
    fn full<T: Serialize + DeserializeOwned>(seed: T) -> T {
        fn nulls(v: &Value, at: String, to: &mut Vec<String>) {
            match v {
                Value::Null => to.push(at),
                Value::Array(a) => a.iter().enumerate().for_each(|(i, v)| nulls(v, format!("{at}/{i}"), to)),
                Value::Object(o) => o.iter().for_each(|(k, v)| nulls(v, format!("{at}/{k}"), to)),
                _ => {}
            }
        }
        let mut v = json!(seed);
        let mut missing = Vec::new();
        nulls(&v, String::new(), &mut missing);
        for at in missing {
            let fits = [json!(1), json!("x")].into_iter().find(|c| {
                let mut tried = v.clone();
                *tried.pointer_mut(&at).unwrap() = c.clone();
                serde_json::from_value::<T>(tried).is_ok()
            });
            *v.pointer_mut(&at).unwrap() = fits.unwrap_or_else(|| panic!("{at}: give it a value in the seed"));
        }
        serde_json::from_value(v).unwrap()
    }

    fn lap() -> LapRecord {
        full(LapRecord { session_id: "s".into(), lap: 3, driver: "max".into(), lap_time: None, fuel_used: None, ve_used: None, invalidated: false, pit_lap: false, sectors_s: [None; 3], tyre_wear: [None; 4], stationary_s: None })
    }

    fn field() -> Field {
        full(Field { session: SessionInfo { wind: Some(Vec3::default()), ..Default::default() }, vehicles: vec![FieldVehicle::default()] })
    }

    fn env() -> Env {
        let forecast = Forecast { practice: vec![ForecastNode::default()], qualify: vec![ForecastNode::default()], race: vec![ForecastNode::default()] };
        full(Env { forecast: Some(forecast), pit_stop_times: Some(PitStopTimes::default()), compounds: vec![Compound::default()], setup: vec![SetupValue::default()], contacts: vec![Contact::default()], ..Default::default() })
    }

    fn car() -> Car {
        full(Car { local_velocity: Some(Vec3::default()), local_acceleration: Some(Vec3::default()), ..Default::default() })
    }

    fn history() -> FieldHistory {
        FieldHistory { laps: vec![field_lap()], stops: vec![field_stop()] }
    }

    fn field_lap() -> FieldLap {
        full(FieldLap { vehicle_id: 1, vehicle: "A".into(), driver: "a".into(), class: "GT3".into(), lap: 1, lap_time: None, pit: false, sectors_s: [None; 3], end_s: None })
    }

    fn field_stop() -> FieldStop {
        full(FieldStop { vehicle_id: 1, vehicle: "A".into(), lap: 1, pit_in_s: None, pit_out_s: None })
    }

    fn events() -> Vec<SiteEvent> {
        let session = SessionSummary { session_id: "s".into(), kind: SessionKind::Race, track: "Spa".into(), started_at_ms: 1 };
        let stints = vec![Stint { driver: "max".into(), first_lap: 1, last_lap: 4, laps: 4 }];
        let averages = full(Averages::default());
        let presence = vec![PresenceEntry { user: "max".into(), state: DriverState::Driving, in_game_name: "Max".into(), last_seen_ms: 9 }];
        let strategy = StrategyDoc { version: 2, plan: json!(1), edited_by: Some("léa".into()) };
        let chat = ChatLine { from: "léa".into(), text: "ok".into(), at_ms: 5 };
        let snapshot = Snapshot {
            session: Some(session.clone()),
            laps: vec![lap()],
            stints: stints.clone(),
            averages: averages.clone(),
            presence: presence.clone(),
            active_driver: Some("max".into()),
            strategy: strategy.clone(),
            chat: vec![chat.clone()],
            car: Some(car()),
            field: Some(field()),
            env: Some(env()),
            field_history: history(),
            cautions: vec![Caution { from_s: 60.0, to_s: Some(90.0) }],
        };
        vec![
            SiteEvent::Snapshot(snapshot),
            SiteEvent::Welcome { role: TeamRole::Member },
            SiteEvent::Rejected { reason: SiteRejectReason::Closed, message: "x".into() },
            SiteEvent::Car(car()),
            SiteEvent::Field(field()),
            SiteEvent::Env(env()),
            SiteEvent::Lap(lap()),
            SiteEvent::Stints { stints },
            SiteEvent::Averages(averages),
            SiteEvent::Presence { drivers: presence },
            SiteEvent::ActiveDriver { name: Some("max".into()) },
            SiteEvent::Session(session),
            SiteEvent::Strategy(strategy.clone()),
            SiteEvent::StrategyConflict { current: strategy },
            SiteEvent::Chat(chat),
            SiteEvent::FieldLap(field_lap()),
            SiteEvent::FieldStop(field_stop()),
            SiteEvent::FieldHistory(history()),
            SiteEvent::RunStarted { session_id: "s".into(), first_lap: 1 },
            SiteEvent::Error { message: "x".into() },
        ]
    }

    fn guest(show_setup: bool) -> Guest {
        let visit = Visit::new("seul", true);
        Guest { since_ms: 0, show_setup: Arc::new(show_setup.into()), visit: Some(visit), why: VISITING }
    }

    type Listed = BTreeMap<String, BTreeSet<String>>;

    fn anyone(level: GarageLevel) -> Sight {
        Sight { level, engineer: None, open: level == GarageLevel::Open }
    }

    fn engineer() -> Sight {
        Sight { level: GarageLevel::Open, engineer: Some("léa".into()), open: true }
    }

    /// The names of the values that go out, for each kind of event. The parts of the snapshot are checked apart.
    fn shown(sight: Sight, show_setup: bool) -> Listed {
        fn names(v: &Value, at: &str, to: &mut BTreeSet<String>) {
            match v {
                Value::Null => {}
                Value::Array(a) => a.iter().for_each(|v| names(v, at, to)),
                Value::Object(o) => o.iter().filter(|(k, _)| *k != "t").for_each(|(k, v)| names(v, &if at.is_empty() { k.clone() } else { format!("{at}.{k}") }, to)),
                _ => {
                    to.insert(at.into());
                }
            }
        }
        let g = guest(show_setup);
        let mut out = Listed::new();
        for v in events().into_iter().filter_map(|e| g.filter(&sight, e)).map(|e| json!(e)) {
            let kind = v["t"].as_str().unwrap();
            let mut found = BTreeSet::new();
            names(&v, "", &mut found);
            if kind == "snapshot" {
                found = found.iter().map(|n| n.split('.').next().unwrap().to_string()).collect();
            }
            out.insert(kind.into(), found);
        }
        out
    }

    /// One line for each kind of event, then what the lines without a kind add to it.
    fn listed(text: &str) -> Listed {
        let mut out = Listed::new();
        let mut kind = "";
        for word in text.split_whitespace() {
            match word.strip_suffix(':') {
                Some(k) => {
                    kind = k;
                    out.entry(k.into()).or_default();
                }
                None => {
                    out.get_mut(kind).unwrap().insert(word.into());
                }
            }
        }
        out
    }

    #[test]
    fn what_goes_out_is_listed() {
        assert_eq!(shown(anyone(GarageLevel::Closed), true), Listed::new());
        assert_eq!(shown(anyone(GarageLevel::Timing), true), listed(TIMING));
        let mut all = listed(TIMING);
        for (kind, names) in listed(OPEN) {
            all.entry(kind).or_default().extend(names);
        }
        assert_eq!(shown(anyone(GarageLevel::Open), false), all);
        for (kind, names) in listed(ENGINEER) {
            all.entry(kind).or_default().extend(names);
        }
        assert_eq!(shown(engineer(), false), all);
        for word in ["fuel", " ve_", "wear", "setup", "presence", "tyre", "stationary"] {
            assert!(!TIMING.contains(word), "{word}");
        }
    }

    /// The setup goes out only from an open garage whose driver shows it.
    #[test]
    fn the_setup_goes_out_if_shown() {
        for sight in [anyone(GarageLevel::Open), engineer()] {
            assert!(!shown(sight.clone(), false)["env"].contains("setup.value"));
            assert!(shown(sight, true)["env"].contains("setup.value"));
        }
        assert!(!shown(Sight { open: false, ..engineer() }, true)["env"].contains("setup.value"));
    }

    /// The snapshot says no more than the events do.
    #[test]
    fn the_snapshot_hides_the_same() {
        for sight in [anyone(GarageLevel::Timing), anyone(GarageLevel::Open), engineer()] {
            let g = guest(false);
            let mut out = events().into_iter().filter_map(|e| g.filter(&sight, e)).collect::<Vec<_>>().into_iter();
            let Some(SiteEvent::Snapshot(s)) = out.next() else { panic!("the snapshot always goes out") };
            let (mut car, mut strategy, mut chat, mut seen) = (None, StrategyDoc::default(), vec![], 0);
            for e in out {
                seen += 1;
                match e {
                    SiteEvent::Car(c) => car = Some(c),
                    SiteEvent::Field(f) => assert_eq!(s.field, Some(f)),
                    SiteEvent::Env(e) => assert_eq!(s.env, Some(e)),
                    SiteEvent::Lap(l) => assert_eq!(s.laps, [l]),
                    SiteEvent::Averages(a) => assert_eq!(s.averages, a),
                    SiteEvent::Strategy(d) => strategy = d,
                    SiteEvent::Chat(l) => chat.push(l),
                    _ => seen -= 1,
                }
            }
            assert_eq!(s.car, car);
            assert!(seen >= 4);
            assert_eq!(chat.is_empty(), sight.engineer.is_none());
            assert_eq!((s.strategy, s.chat), (strategy, chat));
            assert_eq!(s.presence.is_empty(), sight.level == GarageLevel::Timing);
        }
    }

    /// Every address of the server, read from its source.
    #[test]
    fn routes_are_listed() {
        let sources = [include_str!("lib.rs"), include_str!("http/accounts.rs"), include_str!("http/teams.rs"), include_str!("http/laps.rs"), include_str!("http/training.rs"), include_str!("http/garage.rs"), include_str!("http/seals.rs"), include_str!("http/data.rs"), include_str!("garage.rs"), include_str!("guest.rs")];
        let all: BTreeSet<&str> = sources.iter().flat_map(|s| s.split(".route(\"").skip(1)).filter_map(|s| s.split('"').next()).filter(|r| r.starts_with('/')).collect();
        assert!(all.len() > 20, "{all:?}");
        let open = |level| all.iter().copied().filter(|r| opens(level, r)).collect::<Vec<_>>();
        assert_eq!(open(GarageLevel::Closed), ["/carte"]);
        assert_eq!(open(GarageLevel::Timing), ["/carte", "/ws/site"]);
        assert_eq!(
            open(GarageLevel::Open),
            ["/api/sessions/{id}/laps", "/api/sessions/{id}/laps/{lap}", "/api/sessions/{id}/track", "/api/sessions/{id}/training", "/api/teams/{id}/members", "/api/teams/{id}/sessions", "/carte", "/ws/site"]
        );
    }

    /// What a rival sees: nothing more than the game's own standings show.
    const TIMING: &str = "
        snapshot: active_driver averages cautions env field field_history laps session stints strategy
        welcome: role
        rejected: message reason
        field: session.ambient_c session.cloud_coverage session.elapsed_s session.end_s session.game_phase session.grip_level session.kind session.max_laps
            session.raining session.remaining_s session.sector_flags session.time_of_day_s session.track session.track_c session.track_length_m
            session.track_limits_steps_per_penalty session.track_limits_steps_per_point session.wetness_avg session.wetness_max session.wetness_min
            session.wind.x session.wind.y session.wind.z session.yellow_flag_state
            vehicles.best_lap_s vehicles.blue_flag vehicles.class vehicles.class_position vehicles.driver vehicles.estimated_lap_s vehicles.finish_status
            vehicles.gap_leader_s vehicles.gap_next_s vehicles.id vehicles.in_garage vehicles.in_pits vehicles.is_player vehicles.lap_distance_m vehicles.laps
            vehicles.lap_start_s vehicles.laps_behind_leader vehicles.laps_behind_next vehicles.last_lap_s vehicles.last_sectors_s vehicles.penalties vehicles.pit_state
            vehicles.pit_stops vehicles.position vehicles.sector vehicles.stint_laps vehicles.vehicle vehicles.x vehicles.z
        env: contacts.at_s contacts.driver contacts.with
            forecast.practice.humidity forecast.practice.rain_chance forecast.practice.sky forecast.practice.start_fraction forecast.practice.temp_c
            forecast.practice.wind_direction forecast.practice.wind_kmh
            forecast.qualify.humidity forecast.qualify.rain_chance forecast.qualify.sky forecast.qualify.start_fraction forecast.qualify.temp_c
            forecast.qualify.wind_direction forecast.qualify.wind_kmh
            forecast.race.humidity forecast.race.rain_chance forecast.race.sky forecast.race.start_fraction forecast.race.temp_c
            forecast.race.wind_direction forecast.race.wind_kmh
        lap: driver invalidated lap lap_time pit_lap sectors_s session_id
        stints: stints.driver stints.first_lap stints.laps stints.last_lap
        averages: lap_time laps_used
        active_driver: name
        session: kind session_id started_at_ms track
        field_lap: class driver end_s lap lap_time pit sectors_s vehicle vehicle_id
        field_stop: lap pit_in_s pit_out_s vehicle vehicle_id
        field_history: laps.class laps.driver laps.end_s laps.lap laps.lap_time laps.pit laps.sectors_s laps.vehicle laps.vehicle_id
            stops.lap stops.pit_in_s stops.pit_out_s stops.vehicle stops.vehicle_id
        error: message
    ";

    /// What an open garage adds.
    const OPEN: &str = "
        snapshot: car presence
        car: brakes.rear_bias brakes.temp_c brakes.wear damage.aero damage.dents damage.overheating damage.suspension delta_best_s
            electronics.abs electronics.abs_active electronics.abs_max electronics.anti_sway_front electronics.anti_sway_rear electronics.brake_migration
            electronics.headlights electronics.motor_map electronics.speed_limiter_active electronics.tc electronics.tc_active electronics.tc_cut
            electronics.tc_max electronics.tc_slip electronics.wiper_state engine_torque_nm fuel_capacity_l fuel_l gap_car_ahead_s gap_car_behind_s gear
            hybrid.battery_fraction hybrid.lift_and_coast hybrid.motor_rpm hybrid.motor_state hybrid.motor_temp_c hybrid.motor_torque_nm hybrid.regen_kw hybrid.soc
            inputs.brake inputs.clutch inputs.steering inputs.throttle lap lap_distance_m lap_invalidated
            local_acceleration.x local_acceleration.y local_acceleration.z local_velocity.x local_velocity.y local_velocity.z
            max_rpm oil_temp_c rpm speed_kmh steering_torque_nm track_limits_steps turbo_kpa
            tyres.carcass_c tyres.compound tyres.detached tyres.flat tyres.inner_layer_c tyres.optimal_c tyres.pressure_kpa tyres.surface_c tyres.wear
            ve_fraction water_temp_c
        field: vehicles.fuel_fraction
        env: compounds.name compounds.optimal_c expected_fuel_per_lap expected_ve_per_lap penalty_time_s pit_estimate
            pit_stop_times.driver_change_s pit_stop_times.driver_concurrent pit_stop_times.four_tyres_s pit_stop_times.fuel_concurrent
            pit_stop_times.fuel_fill_lps pit_stop_times.fuel_insert_s pit_stop_times.fuel_remove_s pit_stop_times.two_tyres_s pit_stop_times.tyres_concurrent
            pit_stop_times.ve_concurrent pit_stop_times.ve_fill_pct_s pit_stop_times.ve_insert_s pit_stop_times.ve_remove_s
            private_qualifying steering_wheel_range_deg stint_usage time_scale track_clock_s tyres_available tyres_new ve_current ve_max
        lap: fuel_used stationary_s tyre_wear ve_used
        averages: fuel_per_lap ve_per_lap
        presence: drivers.in_game_name drivers.last_seen_ms drivers.state drivers.user
        run_started: first_lap session_id
    ";

    /// What the engineer has more than a visitor of an open garage.
    const ENGINEER: &str = "
        snapshot: chat
        strategy: edited_by plan version
        strategy_conflict: current.edited_by current.plan current.version
        chat: at_ms from text
    ";
}
