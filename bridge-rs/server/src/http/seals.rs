//! A race's plan put under seal, and judged once the race is over.

use crate::AppState;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::hub::{load_laps, stints};
use crate::store::{Stmt, now_ms};
use crate::teams::{can_read, membership};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use protocol::{Seal, SealedPlan};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::sqlite::SqliteRow;
use sqlx::{Row, SqlitePool};

const STOPS_MAX: usize = 200;

/// The seal of a race.
pub(crate) async fn of(db: &SqlitePool, session: &str) -> ApiResult<Option<Seal>> {
    let row = sqlx::query("SELECT x.*, s.track FROM seals x JOIN sessions s ON s.id = x.session_id WHERE s.id = $1").bind(session).fetch_optional(db).await?;
    read(db, row).await
}

/// The seal of the team's last race that has one, among the sessions begun since `since_ms`.
pub(crate) async fn last(db: &SqlitePool, team: &str, since_ms: i64) -> ApiResult<Option<Seal>> {
    let row = sqlx::query(
        "SELECT x.*, s.track FROM seals x JOIN sessions s ON s.id = x.session_id WHERE s.team_id = $1 AND s.started_at >= $2 ORDER BY s.started_at DESC LIMIT 1",
    )
    .bind(team)
    .bind(since_ms)
    .fetch_optional(db)
    .await?;
    read(db, row).await
}

async fn read(db: &SqlitePool, row: Option<SqliteRow>) -> ApiResult<Option<Seal>> {
    let Some(r) = row else { return Ok(None) };
    let (session_id, lap): (String, u32) = (r.get("session_id"), r.get("lap"));
    let done = load_laps(db, &session_id).await?;
    let ends: Vec<u32> = stints(&done).iter().map(|s| s.last_lap).collect();
    // The last stint is not ended by a stop.
    let stops = ends.iter().rev().skip(1).rev().copied().filter(|l| *l > lap).collect();
    Ok(Some(Seal {
        track: r.get("track"),
        at_ms: r.get("sealed_at"),
        lap,
        opened: r.get::<Option<i64>, _>("opened_at").is_some(),
        over: r.get("over"),
        plan: serde_json::from_str(r.get("plan")).ok(),
        stops,
        laps: done.last().map_or(0, |l| l.lap),
        class_position: r.get("class_position"),
        session_id,
    }))
}

async fn member(s: &AppState, user: &AuthUser, team: &str) -> ApiResult<()> {
    if can_read(user, membership(&s.db, team, user.id).await?) { Ok(()) } else { Err(ApiError::Forbidden) }
}

async fn mine(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>) -> ApiResult<Json<Option<Seal>>> {
    member(&s, &user, &team).await?;
    Ok(Json(last(&s.db, &team, i64::MIN).await?))
}

#[derive(Deserialize)]
struct Sealing {
    session_id: String,
    /// Laps done by now.
    lap: u32,
    plan: SealedPlan,
}

async fn seal(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>, Json(b): Json<Sealing>) -> ApiResult<(StatusCode, Json<Value>)> {
    member(&s, &user, &team).await?;
    let SealedPlan { stops, laps } = &b.plan;
    let in_order = std::iter::once(&b.lap).chain(stops).chain([laps]).is_sorted_by(|a, b| a < b);
    if !in_order || stops.len() > STOPS_MAX {
        return Err(ApiError::Unprocessable("Ce plan ne va pas jusqu'à l'arrivée".into()));
    }
    let w = s.store.lock().await;
    let last: Option<(String, String)> = sqlx::query_as("SELECT id, kind FROM sessions WHERE team_id = $1 AND track <> '' ORDER BY started_at DESC LIMIT 1").bind(&team).fetch_optional(&s.db).await?;
    if last.is_none_or(|(id, kind)| id != b.session_id || kind != "race") {
        return Err(ApiError::Unprocessable("Un plan se met sous scellés pendant une course".into()));
    }
    if sqlx::query("SELECT 1 FROM seals WHERE session_id = $1").bind(&b.session_id).fetch_optional(&s.db).await?.is_some() {
        return Err(ApiError::Conflict("Le plan de cette course est déjà sous scellés".into()));
    }
    let row = Stmt::new("INSERT INTO seals (session_id, sealed_at, lap, plan) VALUES ($1, $2, $3, $4)").bind(&b.session_id).bind(now_ms()).bind(b.lap).bind(&json!(b.plan));
    w.write(vec![row]).await?;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true }))))
}

#[derive(Deserialize)]
struct Opening {
    session_id: String,
}

async fn open(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>, Json(b): Json<Opening>) -> ApiResult<Json<Value>> {
    member(&s, &user, &team).await?;
    let row = Stmt::new("UPDATE seals SET opened_at = $3 WHERE session_id = $1 AND opened_at IS NULL AND session_id IN (SELECT id FROM sessions WHERE team_id = $2)");
    s.store.write(vec![row.bind(&b.session_id).bind(&team).bind(now_ms())]).await?;
    Ok(Json(json!({ "ok": true })))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/teams/{id}/seal", get(mine).post(seal)).route("/api/teams/{id}/seal/open", post(open))
}
