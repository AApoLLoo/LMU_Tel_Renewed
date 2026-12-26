//! What the site of this PC asks of the Paddock, at the address the app opened it on.

use super::agenda::{Diary, New};
use super::ghosts::Post;
use super::{House, Paddock, Room};
use crate::peer::proxy::{as_data, inside};
use crate::peer::{CONNECT_WAIT, Invite, Kind, http};
use crate::setups;
use axum::extract::{DefaultBodyLimit, Path, Request, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::middleware::{Next, from_fn_with_state};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use futures_util::future::join_all;
use iroh::endpoint::Connection;
use nmfs_server::guest::VISITS;
use nmfs_server::http::laps::UPLOAD_LIMIT;
use nmfs_server::store::now_ms;
use protocol::{GhostList, PaddockState, SetupFile};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::sync::Arc;
use tokio::time::timeout;

type Home = State<Arc<Paddock>>;

const GONE: &str = "Ce garage n'est plus là";
const CUT: &str = "Liaison coupée avec ce garage";
const LIST_LIMIT: usize = 256 * 1024;
/// The strategies that one PC shares.
const PLANS_LIMIT: usize = 4 * 1024 * 1024;

/// A Paddock to open, or the code of one to join.
#[derive(Deserialize)]
struct Enter {
    me: String,
    name: Option<String>,
    code: Option<String>,
}

#[derive(Deserialize)]
struct Offer {
    show_setup: bool,
    offered: Vec<String>,
}

#[derive(Deserialize)]
struct NewCode {
    /// The PC to put out, if any.
    out: Option<String>,
}

#[derive(Deserialize)]
struct Answer {
    coming: bool,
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
            .route("/pc/paddock/code", post(new_code))
            .route("/pc/paddock/agenda", get(agenda).post(propose))
            .route("/pc/paddock/agenda/{id}", put(come).delete(call_off))
            .route("/pc/paddock/setups", get(my_setups).put(offer))
            .route("/pc/paddock/ghosts", get(challenges).put(leave_lap).layer(DefaultBodyLimit::max(UPLOAD_LIMIT)))
            .route("/pc/paddock/ghosts/{id}", get(ghost).delete(withdraw))
            .route("/pc/paddock/strategies", get(their_plans))
            .route("/pc/garages/{garage}/setups", get(their_setups))
            .route("/pc/garages/{garage}/setup", put(save_setup))
            .route_layer(from_fn_with_state(self.clone(), only_my_page))
            .route("/pc/garages/{garage}/api/{*rest}", get(visit))
            .route("/pc/garages/{garage}/ws/{*rest}", get(visit))
            .with_state(self.clone())
    }

    fn way_to(&self, garage: &str) -> Option<(Connection, String)> {
        self.current()?.way_to(garage)
    }
}

impl Room {
    /// The PC of a garage that answers best, and the garage's name.
    pub(super) fn way_to(&self, garage: &str) -> Option<(Connection, String)> {
        let there = self.seen().into_iter().filter_map(|p| Some((p.id, p.rtt_ms, p.says?.garage))).filter(|(_, _, g)| g.id == garage);
        let (id, _, g) = there.min_by_key(|(_, rtt, g)| (g.lost, rtt.unwrap_or(u32::MAX)))?;
        Some((self.mesh.conn(id)?, g.name))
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

async fn new_code(State(p): Home, Json(n): Json<NewCode>) -> Response {
    done(p, async move |p| p.change_code(n.out.as_deref())).await
}

/// Goes on to its end even if the page is closed meanwhile: half done, it would keep its links.
async fn done<F: Future<Output = Result<(), String>> + Send + 'static>(p: Arc<Paddock>, action: impl FnOnce(Arc<Paddock>) -> F) -> Response {
    match tokio::spawn(action(p.clone())).await {
        Ok(Ok(())) => state(State(p)).await.into_response(),
        Ok(Err(why)) => refuse(StatusCode::UNPROCESSABLE_ENTITY, &why),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// `null` when the game is not found on this PC.
async fn my_setups(State(p): Home) -> Json<Option<Vec<SetupFile>>> {
    Json(p.game.get().map(|dir| setups::list(dir)))
}

async fn offer(State(p): Home, Json(o): Json<Offer>) -> Response {
    done(p, async move |p| p.offer(o.show_setup, &o.offered)).await
}

const OUT: &str = "Tu n'es dans aucun Paddock";

impl Room {
    fn challenges(&self) -> GhostList {
        self.ghosts.lock().unwrap().list(&self.id())
    }

    fn leave_lap(&self, p: Post) -> Result<(), String> {
        let name = self.book.lock().unwrap().me.clone();
        self.ghosts.lock().unwrap().post(&self.id(), &name, p, now_ms())
    }
}

/// Every answer is the whole calendar.
fn planned(p: &Paddock, change: impl FnOnce(&mut Diary, &str, &str, i64) -> Result<(), String>) -> Response {
    let Some(room) = p.current() else { return refuse(StatusCode::NOT_FOUND, OUT) };
    let (me, name) = (room.id(), room.book.lock().unwrap().me.clone());
    let mut diary = room.agenda.lock().unwrap();
    match change(&mut diary, &me, &name, now_ms()) {
        Ok(()) => Json(diary.list(&me)).into_response(),
        Err(why) => refuse(StatusCode::UNPROCESSABLE_ENTITY, &why),
    }
}

async fn agenda(State(p): Home) -> Response {
    planned(&p, |_, _, _, _| Ok(()))
}

async fn propose(State(p): Home, Json(n): Json<New>) -> Response {
    planned(&p, |d, me, name, now| d.propose(me, name, n, now))
}

async fn come(State(p): Home, Path(id): Path<String>, Json(a): Json<Answer>) -> Response {
    planned(&p, |d, me, name, now| d.come(me, name, &id, a.coming, now))
}

async fn call_off(State(p): Home, Path(id): Path<String>) -> Response {
    planned(&p, |d, me, _, now| d.withdraw(me, &id, now))
}

async fn challenges(State(p): Home) -> Response {
    p.current().map_or_else(|| refuse(StatusCode::NOT_FOUND, OUT), |r| Json(r.challenges()).into_response())
}

/// Every answer is the whole list.
fn changed(p: &Paddock, change: impl FnOnce(&Room) -> Result<(), String>) -> Response {
    let Some(room) = p.current() else { return refuse(StatusCode::NOT_FOUND, OUT) };
    match change(&room) {
        Ok(()) => Json(room.challenges()).into_response(),
        Err(why) => refuse(StatusCode::UNPROCESSABLE_ENTITY, &why),
    }
}

async fn leave_lap(State(p): Home, Json(post): Json<Post>) -> Response {
    changed(&p, |r| r.leave_lap(post))
}

async fn withdraw(State(p): Home, Path(id): Path<String>) -> Response {
    changed(&p, |r| r.ghosts.lock().unwrap().withdraw(&r.id(), &id, now_ms()))
}

async fn ghost(State(p): Home, Path(id): Path<String>) -> Response {
    let lap = p.current().and_then(|r| r.ghosts.lock().unwrap().lap(&id));
    lap.map_or_else(|| refuse(StatusCode::NOT_FOUND, "Ce tour n'est pas sur ce PC"), |l| Json(l).into_response())
}

/// The strategies shared by everyone here, each with the name of who shares it.
async fn their_plans(State(p): Home) -> Response {
    let Some(room) = p.current() else { return refuse(StatusCode::NOT_FOUND, OUT) };
    let asked = room.mesh.seen().into_iter().filter_map(|pc| Some((pc.name, room.mesh.conn(pc.id)?))).map(async |(from, conn)| {
        // An older app has no such list.
        let list = timeout(CONNECT_WAIT, http::get(&conn, "/paddock/strategies", PLANS_LIMIT)).await.ok()?.ok()?;
        let mut plans: Vec<Map<String, Value>> = serde_json::from_slice(&list).ok()?;
        plans.iter_mut().for_each(|s| drop(s.insert("from".into(), from.clone().into())));
        Some(plans)
    });
    let all: Vec<_> = join_all(asked).await.into_iter().flatten().flatten().collect();
    Json(all).into_response()
}

async fn their_setups(State(p): Home, Path(garage): Path<String>) -> Response {
    let Some((conn, _)) = p.way_to(&garage) else { return refuse(StatusCode::NOT_FOUND, GONE) };
    match timeout(CONNECT_WAIT, http::get(&conn, "/paddock/setups", LIST_LIMIT)).await {
        Ok(Ok(list)) => as_data(list.into_response()),
        _ => refuse(StatusCode::BAD_GATEWAY, CUT),
    }
}

/// Saves a file of another garage in the game, always as a new one; answers its name there.
async fn save_setup(State(p): Home, Path(garage): Path<String>, Json(file): Json<SetupFile>) -> Response {
    let Some(dir) = p.game.get() else { return refuse(StatusCode::UNPROCESSABLE_ENTITY, "Le Mans Ultimate est introuvable sur ce PC") };
    let Some((conn, from)) = p.way_to(&garage) else { return refuse(StatusCode::NOT_FOUND, GONE) };
    let bytes = match timeout(CONNECT_WAIT, http::post(&conn, "/paddock/setup", file.id.clone().into(), setups::SIZE_MAX)).await {
        Ok(Ok(bytes)) => bytes,
        Ok(Err(_)) => return refuse(StatusCode::NOT_FOUND, "Ce setup n'est plus proposé"),
        Err(_) => return refuse(StatusCode::BAD_GATEWAY, CUT),
    };
    match setups::save_new(dir, &from, &file, &bytes) {
        Ok(name) => Json(json!({ "name": name })).into_response(),
        Err(why) => refuse(StatusCode::UNPROCESSABLE_ENTITY, &why),
    }
}

/// Another garage. Its own server checks the token, and what may be seen.
async fn visit(State(p): Home, Path((garage, _)): Path<(String, String)>, mut req: Request) -> Response {
    let Some((conn, _)) = p.way_to(&garage) else { return refuse(StatusCode::NOT_FOUND, GONE) };
    // After "/pc/garages/<garage>/".
    let asked = req.uri().path_and_query().and_then(|u| u.as_str().splitn(5, '/').nth(4));
    let Some(uri) = asked.and_then(|rest| format!("{VISITS}/{rest}").parse().ok()) else { return StatusCode::BAD_REQUEST.into_response() };
    *req.uri_mut() = uri;
    // This address was checked: a page from elsewhere has another origin.
    let own = req.headers().get(header::HOST).and_then(|h| HeaderValue::from_bytes(&[b"http://", h.as_bytes()].concat()).ok());
    inside(&mut req, &own.unwrap_or(HeaderValue::from_static("null")));
    http::send(&conn, req).await.map_or_else(|_| refuse(StatusCode::BAD_GATEWAY, CUT), as_data)
}
