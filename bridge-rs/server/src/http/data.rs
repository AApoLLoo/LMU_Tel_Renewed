//! All that was driven in a space, and the room it takes on the disk.

use super::training::run_of;
use crate::AppState;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::store::Stmt;
use crate::teams::{can_manage, can_read, membership};
use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use protocol::{DrivenRun, SessionKind, Storage, StoredSession};
use serde::Deserialize;
use serde_json::json;
use sqlx::Row;
use sqlx::sqlite::SqliteRow;
use std::collections::HashMap;

/// The latest ones, a few KB each.
const RUNS_MAX: i64 = 1000;

fn kind(r: &SqliteRow) -> ApiResult<SessionKind> {
    serde_json::from_value(json!(r.get::<String, _>("kind"))).map_err(|e| ApiError::Internal(e.into()))
}

async fn runs(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>) -> ApiResult<Json<Vec<DrivenRun>>> {
    if !can_read(&user, membership(&s.db, &team, user.id).await?) {
        return Err(ApiError::Forbidden);
    }
    let rows = sqlx::query(
        "SELECT r.*, s.track, s.kind, s.started_at FROM runs r JOIN sessions s ON s.id = r.session_id
         WHERE s.team_id = $1 AND s.track <> '' AND r.vehicle <> '' ORDER BY s.started_at DESC, r.first_lap DESC LIMIT $2",
    )
    .bind(&team)
    .bind(RUNS_MAX)
    .fetch_all(&s.db)
    .await?;
    // Its first lap leaves the pits, or starts from a standstill: it says nothing of the pace.
    let timed = sqlx::query(
        "SELECT l.session_id, l.driver, l.lap_time, (SELECT max(first_lap) FROM runs r WHERE r.session_id = l.session_id AND r.vehicle <> '' AND r.first_lap <= l.lap) AS run, l.lap
         FROM laps l JOIN sessions s ON s.id = l.session_id
         WHERE s.team_id = $1 AND NOT l.invalidated AND NOT l.pit_lap AND l.lap_time > 0 ORDER BY l.lap",
    )
    .bind(&team)
    .fetch_all(&s.db)
    .await?;
    let mut laps: HashMap<(String, u32), (String, Vec<f64>)> = HashMap::new();
    for l in timed {
        let Some(run) = l.get::<Option<u32>, _>("run").filter(|run| *run != l.get::<u32, _>("lap")) else { continue };
        let of_run = laps.entry((l.get("session_id"), run)).or_insert_with(|| (l.get("driver"), Vec::new()));
        of_run.1.push(l.get("lap_time"));
    }
    let read = |r: SqliteRow| {
        let (track, kind, at_ms) = (r.get("track"), kind(&r)?, r.get("started_at"));
        let run = run_of(r);
        let (driver, laps_s) = laps.remove(&(run.start.session_id.clone(), run.start.first_lap)).unwrap_or_default();
        Ok(DrivenRun { run, track, kind, at_ms, driver, laps_s })
    };
    Ok(Json(rows.into_iter().map(read).collect::<ApiResult<_>>()?))
}

/// The leader's own disk: a team race keeps the same data on several PCs.
async fn may_clear(s: &AppState, user: &AuthUser, team: &str) -> ApiResult<()> {
    if s.store.is_replicated() || !can_manage(user, membership(&s.db, team, user.id).await?) {
        return Err(ApiError::Forbidden);
    }
    Ok(())
}

async fn weigh(s: &AppState, team: &str) -> ApiResult<Json<Storage>> {
    let rows = sqlx::query(
        "SELECT s.id, s.kind, s.track, s.started_at, count(t.samples_gz) AS laps, COALESCE(sum(length(t.samples_gz)), 0) AS bytes
         FROM sessions s LEFT JOIN lap_traces t ON t.session_id = s.id WHERE s.team_id = $1 GROUP BY s.id ORDER BY s.started_at DESC",
    )
    .bind(team)
    .fetch_all(&s.db)
    .await?;
    let read = |r: SqliteRow| Ok(StoredSession { kind: kind(&r)?, id: r.get("id"), track: r.get("track"), started_at_ms: r.get("started_at"), laps: r.get("laps"), bytes: r.get("bytes") });
    let file_bytes = sqlx::query_scalar("SELECT page_count * page_size FROM pragma_page_count(), pragma_page_size()").fetch_one(&s.db).await?;
    Ok(Json(Storage { file_bytes, sessions: rows.into_iter().map(read).collect::<ApiResult<_>>()? }))
}

async fn storage(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>) -> ApiResult<Json<Storage>> {
    may_clear(&s, &user, &team).await?;
    weigh(&s, &team).await
}

#[derive(Deserialize)]
struct Trim {
    before_ms: i64,
}

/// Clears the traces of the sessions begun before then, except each one's best valid lap, and gives the room back.
async fn trim(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>, Json(b): Json<Trim>) -> ApiResult<Json<Storage>> {
    may_clear(&s, &user, &team).await?;
    let cleared = Stmt::new(
        "UPDATE lap_traces SET samples_gz = NULL WHERE samples_gz IS NOT NULL
         AND session_id IN (SELECT id FROM sessions WHERE team_id = $1 AND started_at < $2)
         AND lap IS NOT (SELECT b.lap FROM lap_traces b WHERE b.session_id = lap_traces.session_id AND NOT b.invalidated AND b.lap_time > 0 AND b.samples_gz IS NOT NULL ORDER BY b.lap_time, b.lap LIMIT 1)",
    )
    .bind(&team)
    .bind(b.before_ms);
    let laps = s.store.write(vec![cleared]).await?;
    s.store.compact().await?;
    tracing::info!(laps = laps[0], "old lap samples cleared");
    weigh(&s, &team).await
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/teams/{id}/runs", get(runs))
        .route("/api/teams/{id}/storage", get(storage))
        .route("/api/teams/{id}/storage/trim", post(trim))
}
