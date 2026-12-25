//! Another PC's dashboard on this one: my own copy of the site, their data through the link.

use super::http;
use axum::body::{Body, to_bytes};
use axum::extract::{Path as Route, Request, State};
use axum::http::{HeaderValue, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get};
use axum::{Json, Router};
use nmfs_server::guest::ORIGIN;
use iroh::endpoint::Connection;
use serde_json::{Value, json};
use std::path::Path;
use std::sync::{Arc, Mutex};
use tokio::sync::watch;
use tower::ServiceExt;

pub const HOST: &str = "partage";
/// Before the names of my own sessions, listed beside the friend's.
const MINE: &str = "moi~";
const LIST_LIMIT: usize = 4 * 1024 * 1024;

/// My own data, to compare my laps with the friend's.
#[derive(Clone)]
pub struct Mine {
    pub router: Router,
    pub token: HeaderValue,
    pub team_id: String,
}

/// `None` while the link is down.
pub type Link = Arc<Mutex<Option<Connection>>>;

#[derive(Clone)]
struct Ctx {
    link: Link,
    mine: Mine,
    /// What the page sends to sign in.
    page: HeaderValue,
    origin: HeaderValue,
}

fn unreachable() -> Response {
    (StatusCode::BAD_GATEWAY, Json(json!({ "error": "Liaison coupée avec ce pilote" }))).into_response()
}

/// A request of my own page, at `origin`, becomes one for the inside of a link.
pub(crate) fn inside(req: &mut Request, origin: &HeaderValue) {
    let headers = req.headers_mut();
    headers.insert(header::HOST, HeaderValue::from_static(HOST));
    // Another page's origin goes through as it is, and is refused at the other end.
    if headers.get(header::ORIGIN) == Some(origin) {
        headers.insert(header::ORIGIN, HeaderValue::from_static(ORIGIN));
    }
}

/// Sends a request of my own page to the other PC.
async fn forward(link: &Link, origin: &HeaderValue, mut req: Request) -> Response {
    let conn = link.lock().unwrap().clone();
    let Some(conn) = conn else { return unreachable() };
    inside(&mut req, origin);
    http::send(&conn, req).await.map_or_else(|_| unreachable(), as_data)
}

pub(crate) fn as_data(mut res: Response) -> Response {
    if res.status() != StatusCode::SWITCHING_PROTOCOLS {
        // Nothing the other PC sends is ever run as a page.
        res.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    }
    res
}

/// Where the server of a team race is at the moment.
#[derive(Clone, Default)]
pub enum Way {
    Here(Router),
    There(Connection),
    #[default]
    Nowhere,
}

/// The server of a team race, as if it always ran on this PC. `extra` is what this PC answers itself.
pub fn race(way: watch::Receiver<Way>, site_dir: &Path, origin: &str, extra: Router) -> Router {
    let mine = HeaderValue::from_str(origin).expect("local origin");
    let pass = any(move |mut req: Request| async move {
        inside(&mut req, &mine);
        by(way, req).await
    });
    let app = Router::new().route("/api/{*rest}", pass.clone()).route("/ws/{*rest}", pass).merge(extra).fallback_service(nmfs_server::site_files::files(site_dir, origin));
    nmfs_server::site_files::only_at(origin, app)
}

/// What is under way at a host is cut when it is no longer the host: the page asks again.
pub(crate) async fn by(mut way: watch::Receiver<Way>, mut req: Request) -> Response {
    let no_host = || (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": "La course n'a pas d'hôte pour l'instant" }))).into_response();
    let now = way.borrow_and_update().clone();
    match now {
        Way::Nowhere => no_host(),
        Way::Here(server) => {
            // The parts of the address found by my own router would be added to the server's.
            let upgrade = req.extensions_mut().remove::<hyper::upgrade::OnUpgrade>();
            req.extensions_mut().clear();
            upgrade.map(|u| req.extensions_mut().insert(u));
            server.oneshot(req).await.into_response()
        }
        Way::There(conn) => {
            let mut moved = way.clone();
            let cut = async move {
                let _ = moved.changed().await;
            };
            tokio::select! {
                res = http::send_until(&conn, req, cut) => res.map_or_else(|_| no_host(), as_data),
                _ = way.changed() => no_host(),
            }
        }
    }
}

impl Ctx {
    async fn friend(&self, req: Request) -> Response {
        forward(&self.link, &self.origin, req).await
    }

    async fn mine(&self, path: &str) -> Response {
        let Ok(uri) = path.parse::<Uri>() else { return StatusCode::BAD_REQUEST.into_response() };
        let mut req = Request::new(Body::empty());
        *req.uri_mut() = uri;
        req.headers_mut().insert(header::AUTHORIZATION, self.mine.token.clone());
        self.mine.router.clone().oneshot(req).await.into_response()
    }
}

async fn list(r: Response) -> Option<Vec<Value>> {
    serde_json::from_slice(&to_bytes(r.into_body(), LIST_LIMIT).await.ok()?).ok()
}

/// The friend's sessions, then mine.
async fn sessions(State(c): State<Ctx>, req: Request) -> Response {
    let res = c.friend(req).await;
    if res.status() != StatusCode::OK {
        return res;
    }
    let Some(mut all) = list(res).await else { return unreachable() };
    for mut s in list(c.mine(&format!("/api/teams/{}/sessions", c.mine.team_id)).await).await.unwrap_or_default() {
        s["id"] = format!("{MINE}{}", s["id"].as_str().unwrap_or_default()).into();
        s["mine"] = true.into();
        all.push(s);
    }
    Json(all).into_response()
}

/// `rest` is decoded: a session's name holds letters, digits, `-`, `_` and the mark only.
async fn session(State(c): State<Ctx>, Route(rest): Route<String>, req: Request) -> Response {
    match rest.strip_prefix(MINE) {
        // The page signs in with the friend's token: it opens mine too, and nothing else does.
        Some(own) if req.headers().get(header::AUTHORIZATION) == Some(&c.page) => c.mine(&format!("/api/sessions/{own}")).await,
        Some(_) => StatusCode::UNAUTHORIZED.into_response(),
        None => c.friend(req).await,
    }
}

async fn other(State(c): State<Ctx>, req: Request) -> Response {
    c.friend(req).await
}

/// `page` is the friend's token, as the page sends it.
pub fn router(link: Link, mine: Mine, page: HeaderValue, site_dir: &Path, origin: &str) -> Router {
    let ctx = Ctx { link, mine, page, origin: HeaderValue::from_str(origin).expect("local origin") };
    let app = Router::new()
        .route("/api/teams/{id}/sessions", get(sessions))
        .route("/api/sessions/{*rest}", get(session))
        .route("/api/{*rest}", any(other))
        .route("/ws/site", get(other))
        .with_state(ctx)
        .fallback_service(nmfs_server::site_files::files(site_dir, origin));
    nmfs_server::site_files::only_at(origin, app)
}
