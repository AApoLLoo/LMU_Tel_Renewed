//! What answers on another PC, as if it ran on this one: my own copy of the site, their data through
//! the link.

use super::http;
use axum::extract::Request;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::{Json, Router};
use nmfs_server::guest::ORIGIN;
use iroh::endpoint::Connection;
use serde_json::json;
use std::path::Path;
use tokio::sync::watch;
use tower::ServiceExt;

pub const HOST: &str = "partage";
/// A request of my own page, at `origin`, becomes one for the inside of a link.
pub(crate) fn inside(req: &mut Request, origin: &HeaderValue) {
    let headers = req.headers_mut();
    headers.insert(header::HOST, HeaderValue::from_static(HOST));
    // Another page's origin goes through as it is, and is refused at the other end.
    if headers.get(header::ORIGIN) == Some(origin) {
        headers.insert(header::ORIGIN, HeaderValue::from_static(ORIGIN));
    }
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
