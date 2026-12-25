//! What the site of this PC asks of the Paddock, at the address the app opened it on.

use super::{House, Paddock, Room};
use crate::peer::proxy::{as_data, inside};
use crate::peer::{Invite, Kind, http};
use axum::extract::{Path, Request, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::middleware::{Next, from_fn_with_state};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use iroh::endpoint::Connection;
use nmfs_server::guest::VISITS;
use protocol::PaddockState;
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;

type Home = State<Arc<Paddock>>;

/// A Paddock to open, or the code of one to join.
#[derive(Deserialize)]
struct Enter {
    me: String,
    name: Option<String>,
    code: Option<String>,
}

fn refuse(code: StatusCode, why: &str) -> Response {
    (code, Json(json!({ "error": why }))).into_response()
}

impl Paddock {
    /// What this PC shows from now on, and the token its own page signs in with.
    pub fn settle(&self, house: Option<House>, page: Option<String>) {
        *self.page.lock().unwrap() = page;
        self.house(house);
    }

    pub fn router(self: &Arc<Self>) -> Router {
        Router::new()
            .route("/pc/paddock", get(state).put(enter).delete(leave))
            .route_layer(from_fn_with_state(self.clone(), only_my_page))
            .route("/pc/garages/{garage}/api/{*rest}", get(visit))
            .route("/pc/garages/{garage}/ws/{*rest}", get(visit))
            .with_state(self.clone())
    }
}

impl Room {
    /// The PC of a garage that answers best.
    fn way_to(&self, garage: &str) -> Option<Connection> {
        let there = self.mesh.seen().into_iter().filter_map(|p| Some((p.id, p.rtt_ms, p.says?.garage))).filter(|(_, _, g)| g.id == garage);
        let (id, ..) = there.min_by_key(|(_, rtt, g)| (g.lost, rtt.unwrap_or(u32::MAX)))?;
        self.mesh.conn(id)
    }
}

/// The answers hold the code, which lets anyone in.
async fn only_my_page(State(p): Home, req: Request, next: Next) -> Response {
    let sent = req.headers().get(header::AUTHORIZATION).and_then(|h| h.to_str().ok()?.strip_prefix("Bearer "));
    let mine = sent.is_some() && sent == p.page.lock().unwrap().as_deref();
    if mine { next.run(req).await } else { StatusCode::UNAUTHORIZED.into_response() }
}

async fn state(State(p): Home) -> Json<PaddockState> {
    Json(p.state())
}

async fn enter(State(p): Home, Json(e): Json<Enter>) -> Response {
    done(p, async move |p| match (e.code, e.name) {
        (Some(code), _) => p.join(&e.me, Invite::decode(&code, Kind::Paddock)?).await,
        (None, name) => p.create(&e.me, &name.unwrap_or_default()).await,
    })
    .await
}

async fn leave(State(p): Home) -> Response {
    done(p, async |p| p.leave().await).await
}

/// Goes on to its end even if the page is closed meanwhile: half done, it would keep its links.
async fn done<F: Future<Output = Result<(), String>> + Send + 'static>(p: Arc<Paddock>, action: impl FnOnce(Arc<Paddock>) -> F) -> Response {
    match tokio::spawn(action(p.clone())).await {
        Ok(Ok(())) => state(State(p)).await.into_response(),
        Ok(Err(why)) => refuse(StatusCode::UNPROCESSABLE_ENTITY, &why),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// Another garage. Its own server checks the token, and what may be seen.
async fn visit(State(p): Home, Path((garage, _)): Path<(String, String)>, mut req: Request) -> Response {
    let Some(conn) = p.current().and_then(|r| r.way_to(&garage)) else { return refuse(StatusCode::NOT_FOUND, "Ce garage n'est plus là") };
    // After "/pc/garages/<garage>/".
    let asked = req.uri().path_and_query().and_then(|u| u.as_str().splitn(5, '/').nth(4));
    let Some(uri) = asked.and_then(|rest| format!("{VISITS}/{rest}").parse().ok()) else { return StatusCode::BAD_REQUEST.into_response() };
    *req.uri_mut() = uri;
    // This address was checked: a page from elsewhere has another origin.
    let own = req.headers().get(header::HOST).and_then(|h| HeaderValue::from_bytes(&[b"http://", h.as_bytes()].concat()).ok());
    inside(&mut req, &own.unwrap_or(HeaderValue::from_static("null")));
    http::send(&conn, req).await.map_or_else(|_| refuse(StatusCode::BAD_GATEWAY, "Liaison coupée avec ce garage"), as_data)
}
