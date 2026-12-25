//! The door of the friends: the driver's last session, read only. It opens no port: the app serves
//! it inside its encrypted links.

use crate::config::{Config, ProxyMode};
use crate::{AppState, auth, http, ws};
use axum::Router;
use axum::extract::Request;
use axum::http::{Method, StatusCode};
use axum::middleware::Next;
use axum::response::IntoResponse;
use axum::routing::get;
use protocol::{Env, SiteEvent, StrategyDoc};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

/// The origin the friend's app announces: no page has it.
pub const ORIGIN: &str = "http://partage";
const FRIEND: &str = "Lecture seule : c'est la session d'un ami";
const OVER: &str = "Lecture seule : la course est terminée";

/// How far back the sessions show.
pub enum Since {
    /// The last one and those that follow.
    LastSession,
    Always,
}

/// What this door lets through.
#[derive(Clone)]
pub struct Guest {
    pub since_ms: i64,
    pub show_setup: Arc<AtomicBool>,
    /// The strategy, the chat and the tests planned too.
    pub(crate) whole: bool,
    /// Why nothing can be changed.
    pub why: &'static str,
}

pub struct Door {
    pub router: Router,
    pub token: String,
    pub team_id: String,
}

impl Guest {
    /// For the drivers of a race that is over.
    pub(crate) fn team() -> Guest {
        Guest { since_ms: i64::MIN, show_setup: Arc::new(true.into()), whole: true, why: OVER }
    }

    /// What a friend may see of an event. A new kind of event stays hidden until it is listed here.
    pub fn filter(&self, event: SiteEvent) -> Option<SiteEvent> {
        if self.whole {
            return Some(event);
        }
        let env = |e: Env| if self.show_setup.load(Ordering::Relaxed) { e } else { Env { setup: Vec::new(), ..e } };
        match event {
            SiteEvent::Snapshot(mut s) => {
                s.strategy = StrategyDoc::default();
                s.chat = Vec::new();
                s.env = s.env.map(env);
                Some(SiteEvent::Snapshot(s))
            }
            SiteEvent::Env(e) => Some(SiteEvent::Env(env(e))),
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
}

/// What can be read of the server that `state` describes; its guest is set.
pub(crate) fn routes(state: AppState) -> Router {
    let why = state.guest.as_ref().map_or(FRIEND, |g| g.why);
    let read_only = move |req: Request, next: Next| async move { if req.method() == Method::GET { next.run(req).await } else { (StatusCode::FORBIDDEN, why).into_response() } };
    Router::new()
        .merge(http::accounts::routes())
        .merge(http::teams::routes())
        .merge(http::laps::routes())
        .merge(http::training::routes())
        .route("/ws/site", get(ws::site::handler))
        .layer(axum::middleware::from_fn(read_only))
        .with_state(state)
}

/// `main` is the driver's own server: same data, another key, so that no token opens both.
pub(crate) async fn door(main: &AppState, user_id: i64, username: &str, team_id: &str, since: Since, show_setup: Arc<AtomicBool>) -> anyhow::Result<Door> {
    let since_ms = match since {
        Since::Always => i64::MIN,
        Since::LastSession => sqlx::query_scalar("SELECT COALESCE(max(started_at), CAST(unixepoch('subsec') * 1000 AS INTEGER)) FROM sessions WHERE team_id = $1 AND track <> ''").bind(team_id).fetch_one(&main.db).await?,
    };
    let config = Config {
        db_path: main.config.db_path.clone(),
        jwt_secret: crate::embedded::new_secret()?,
        site_origin: ORIGIN.into(),
        site_dir: None,
        listen_addr: main.config.listen_addr,
        proxy_mode: ProxyMode::Direct,
        cloudflare_ranges: Vec::new(),
        retention_days: main.config.retention_days,
        hello_timeout: main.config.hello_timeout,
    };
    let token = auth::issue(&config, user_id, username);
    let state = AppState { config: Arc::new(config), guest: Some(Guest { since_ms, show_setup, whole: false, why: FRIEND }), ..main.clone() };
    Ok(Door { router: routes(state), token, team_id: team_id.into() })
}
