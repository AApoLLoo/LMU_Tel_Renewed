//! Analysis laps: uploaded by the bridges after each lap (`POST /api/laps`), read by the site.

use crate::AppState;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::session_id;
use crate::store::{Stmt, now_ms};
use crate::teams::{can_manage, can_read, membership};
use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use protocol::{BestLap, LapSample, LapUpload, TrackUpload};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use sqlx::sqlite::SqliteRow;
use std::io::Read;
use tower_http::limit::RequestBodyLimitLayer;

/// A lap trace is a few MB of JSON at most.
pub const UPLOAD_LIMIT: usize = 8 * 1024 * 1024;

fn gzip(samples: &[LapSample]) -> std::io::Result<Vec<u8>> {
    let mut gz = GzEncoder::new(Vec::new(), Compression::default());
    serde_json::to_writer(&mut gz, samples)?;
    gz.finish()
}

fn gunzip(bytes: &[u8]) -> anyhow::Result<Vec<LapSample>> {
    let mut json = Vec::new();
    GzDecoder::new(bytes).read_to_end(&mut json)?;
    Ok(serde_json::from_slice(&json)?)
}

/// One position per `OUTLINE_STEP_M` of the lap, with its distance: what the map needs of a lap.
const OUTLINE_STEP_M: f64 = 10.0;

fn outline(samples: &[LapSample]) -> Value {
    let mut last = None;
    let points = samples
        .iter()
        .filter(|p| {
            let slice = (p.distance_m / OUTLINE_STEP_M).floor() as i64;
            p.distance_m >= 0.0 && last.replace(slice) != Some(slice)
        })
        .map(|p| json!({ "x": p.x, "z": p.z, "d": p.distance_m }))
        .collect();
    Value::Array(points)
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> anyhow::Result<T> + Send + 'static) -> ApiResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| ApiError::Internal(e.into()))?.map_err(ApiError::Internal)
}

async fn upload(State(s): State<AppState>, user: AuthUser, Json(up): Json<LapUpload>) -> ApiResult<StatusCode> {
    let Some((team, kind, unix)) = session_id::parse(&up.session_id) else {
        return Err(ApiError::Unprocessable("session_id illisible".into()));
    };
    let Ok(lap) = i32::try_from(up.lap) else {
        return Err(ApiError::Unprocessable("Numéro de tour invalide".into()));
    };
    if up.samples.is_empty() {
        return Err(ApiError::Unprocessable("Tour sans échantillons".into()));
    }
    if membership(&s.db, team, user.id).await?.is_none() {
        return Err(ApiError::Unprocessable("Tu ne fais pas partie de cette équipe".into()));
    }
    let team = team.to_owned();
    let sample_count = up.samples.len() as i32;
    let up = std::sync::Arc::new(up);
    let samples_gz = {
        let up = up.clone();
        blocking(move || Ok(gzip(&up.samples)?)).await?
    };
    let w = s.store.lock().await;
    if sqlx::query("SELECT 1 FROM lap_traces WHERE session_id = $1 AND lap = $2").bind(&up.session_id).bind(lap).fetch_optional(&s.db).await?.is_some() {
        return Ok(StatusCode::OK);
    }
    let now = now_ms();
    // The bridge may have been offline for the whole session: the live task never created it.
    let session = Stmt::new("INSERT INTO sessions (id, team_id, kind, started_at) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING")
        .bind(&up.session_id)
        .bind(&team)
        .bind(session_id::kind_str(kind))
        .bind(i64::try_from(unix.saturating_mul(1000)).unwrap_or(i64::MAX));
    let trace = Stmt::new(
        "INSERT INTO lap_traces (session_id, lap, uploaded_by, driver_name, lap_time, invalidated, avg_speed_kmh, sample_count, samples_gz, received_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(&up.session_id)
    .bind(lap)
    .bind(user.id)
    .bind(&up.driver_name)
    .bind(up.lap_time)
    .bind(up.invalidated)
    .bind(up.avg_speed_kmh)
    .bind(sample_count)
    .bind(samples_gz)
    .bind(now);
    let mut batch = vec![session, trace];
    // The fastest valid lap draws the circuit: a lap through the pit lane is never the fastest.
    if let (false, Some(lap_time)) = (up.invalidated, up.lap_time.filter(|t| *t > 0.0)) {
        let drawn = Stmt::new(
            "INSERT INTO track_outlines (team_id, track, lap_time, points, updated_at)
             SELECT team_id, track, $2, $3, $4 FROM sessions WHERE id = $1 AND track <> ''
             ON CONFLICT (team_id, track) DO UPDATE SET lap_time = EXCLUDED.lap_time, points = EXCLUDED.points, updated_at = EXCLUDED.updated_at
             WHERE EXCLUDED.lap_time < track_outlines.lap_time",
        )
        .bind(&up.session_id)
        .bind(lap_time)
        .bind(&outline(&up.samples))
        .bind(now);
        batch.push(drawn);
    }
    w.write(batch).await?;
    Ok(StatusCode::CREATED)
}

/// A visitor sees no session older than this.
fn since(s: &AppState) -> i64 {
    s.guest.as_ref().map_or(i64::MIN, |g| g.since_ms)
}

/// The team of a session, after checking `user` may read it.
pub(super) async fn readable_session(s: &AppState, user: &AuthUser, session: &str) -> ApiResult<String> {
    let team: Option<String> = sqlx::query_scalar("SELECT team_id FROM sessions WHERE id = $1 AND started_at >= $2").bind(session).bind(since(s)).fetch_optional(&s.db).await?;
    let team = team.ok_or(ApiError::NotFound)?;
    if !can_read(user, membership(&s.db, &team, user.id).await?) {
        return Err(ApiError::Forbidden);
    }
    Ok(team)
}

async fn sessions(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>) -> ApiResult<Json<Value>> {
    if !can_read(&user, membership(&s.db, &team, user.id).await?) {
        return Err(ApiError::Forbidden);
    }
    let rows = sqlx::query(
        "SELECT s.id, s.kind, s.track, s.started_at AS ms,
                (SELECT count(*) FROM lap_traces t WHERE t.session_id = s.id) AS laps
         FROM sessions s WHERE s.team_id = $1 AND s.started_at >= $2 ORDER BY s.started_at DESC",
    )
    .bind(&team)
    .bind(since(&s))
    .fetch_all(&s.db)
    .await?;
    let list = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<String, _>("id"),
                "kind": r.get::<String, _>("kind"),
                "track": r.get::<String, _>("track"),
                "started_at_ms": r.get::<i64, _>("ms"),
                "laps": r.get::<i64, _>("laps"),
            })
        })
        .collect();
    Ok(Json(Value::Array(list)))
}

/// My fastest valid lap on each circuit and in each class, among those still recorded whole.
async fn bests(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>) -> ApiResult<Json<Vec<BestLap>>> {
    if !can_read(&user, membership(&s.db, &team, user.id).await?) {
        return Err(ApiError::Forbidden);
    }
    // The other columns are those of the row that has the minimum.
    let rows = sqlx::query(
        "SELECT t.session_id, t.lap, min(t.lap_time) AS lap_time, t.received_at, s.track, r.class, r.vehicle
         FROM lap_traces t JOIN sessions s ON s.id = t.session_id
         JOIN runs r ON r.session_id = t.session_id AND r.first_lap = (SELECT max(first_lap) FROM runs WHERE session_id = t.session_id AND first_lap <= t.lap)
         WHERE s.team_id = $1 AND t.uploaded_by = $2 AND s.track <> '' AND r.class <> '' AND r.vehicle <> '' AND NOT t.invalidated AND t.lap_time > 0 AND t.samples_gz IS NOT NULL
         GROUP BY s.track, r.class ORDER BY t.received_at DESC",
    )
    .bind(&team)
    .bind(user.id)
    .fetch_all(&s.db)
    .await?;
    let best = |r: &SqliteRow| BestLap {
        session_id: r.get("session_id"),
        lap: r.get("lap"),
        lap_time_s: r.get("lap_time"),
        track: r.get("track"),
        class: r.get("class"),
        vehicle: r.get("vehicle"),
        at_ms: r.get("received_at"),
    };
    Ok(Json(rows.iter().map(best).collect()))
}

async fn session_laps(State(s): State<AppState>, user: AuthUser, Path(session): Path<String>) -> ApiResult<Json<Value>> {
    readable_session(&s, &user, &session).await?;
    let rows = sqlx::query(
        "SELECT lap, driver_name, lap_time, invalidated, avg_speed_kmh, sample_count, samples_gz IS NOT NULL AS has_samples
         FROM lap_traces WHERE session_id = $1 ORDER BY lap",
    )
    .bind(&session)
    .fetch_all(&s.db)
    .await?;
    let list = rows
        .iter()
        .map(|r| {
            json!({
                "lap": r.get::<i32, _>("lap"),
                "driver_name": r.get::<String, _>("driver_name"),
                "lap_time": r.get::<Option<f64>, _>("lap_time"),
                "invalidated": r.get::<bool, _>("invalidated"),
                "avg_speed_kmh": r.get::<f64, _>("avg_speed_kmh"),
                "sample_count": r.get::<i32, _>("sample_count"),
                "has_samples": r.get::<bool, _>("has_samples"),
            })
        })
        .collect();
    Ok(Json(Value::Array(list)))
}

async fn lap(State(s): State<AppState>, user: AuthUser, Path((session, lap)): Path<(String, i32)>) -> ApiResult<Json<LapUpload>> {
    readable_session(&s, &user, &session).await?;
    let row = sqlx::query("SELECT driver_name, lap_time, invalidated, avg_speed_kmh, samples_gz FROM lap_traces WHERE session_id = $1 AND lap = $2")
        .bind(&session)
        .bind(lap)
        .fetch_optional(&s.db)
        .await?
        .ok_or(ApiError::NotFound)?;
    let Some(gz) = row.get::<Option<Vec<u8>>, _>("samples_gz") else {
        return Err(ApiError::Gone(format!("Échantillons supprimés (conservation {} jours)", s.config.retention_days)));
    };
    let samples = blocking(move || gunzip(&gz)).await?;
    Ok(Json(LapUpload {
        session_id: session,
        lap: lap as u32,
        driver_name: row.get("driver_name"),
        lap_time: row.get("lap_time"),
        invalidated: row.get("invalidated"),
        avg_speed_kmh: row.get("avg_speed_kmh"),
        samples,
    }))
}

/// Without points when the circuit is not known yet.
fn circuit(row: Option<SqliteRow>) -> Json<Value> {
    Json(match row {
        Some(r) => {
            let sectors = r.get::<Option<f64>, _>("sector2_m").zip(r.get::<Option<f64>, _>("sector3_m"));
            json!({ "points": r.get::<Value, _>("points"), "pit": r.get::<Value, _>("pit"), "sectors_m": sectors })
        }
        None => json!({ "points": [], "pit": [], "sectors_m": null }),
    })
}

/// The outline of the session's circuit, from any of the team's sessions there.
async fn session_track(State(s): State<AppState>, user: AuthUser, Path(session): Path<String>) -> ApiResult<Json<Value>> {
    readable_session(&s, &user, &session).await?;
    let row = sqlx::query(
        "SELECT o.points, o.pit, o.sector2_m, o.sector3_m FROM track_outlines o JOIN sessions s ON s.team_id = o.team_id AND s.track = o.track WHERE s.id = $1",
    )
    .bind(&session)
    .fetch_optional(&s.db)
    .await?;
    Ok(circuit(row))
}

#[derive(Deserialize)]
struct Named {
    name: String,
}

/// A circuit where the team has driven, by its name: to draw the race of a garage that keeps its own.
async fn named_track(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>, Query(q): Query<Named>) -> ApiResult<Json<Value>> {
    if membership(&s.db, &team, user.id).await?.is_none() {
        return Err(ApiError::Forbidden);
    }
    let row = sqlx::query("SELECT points, pit, sector2_m, sector3_m FROM track_outlines WHERE team_id = $1 AND track = $2").bind(&team).bind(&q.name).fetch_optional(&s.db).await?;
    Ok(circuit(row))
}

/// The circuit as the game gives it. Kept with a lap time of 0, so no lap replaces it.
async fn game_track(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>, Json(up): Json<TrackUpload>) -> ApiResult<StatusCode> {
    if membership(&s.db, &team, user.id).await?.is_none() {
        return Err(ApiError::Forbidden);
    }
    if up.track.is_empty() || up.track.len() > 200 || !(3..=5000).contains(&up.points.len()) || up.pit.len() > 5000 {
        return Err(ApiError::Unprocessable("Circuit illisible".into()));
    }
    let circuit = Stmt::new(
        "INSERT INTO track_outlines (team_id, track, lap_time, points, pit, sector2_m, sector3_m, updated_at) VALUES ($1, $2, 0, $3, $4, $5, $6, $7)
         ON CONFLICT (team_id, track) DO UPDATE SET lap_time = 0, points = EXCLUDED.points, pit = EXCLUDED.pit,
         sector2_m = COALESCE(EXCLUDED.sector2_m, sector2_m), sector3_m = COALESCE(EXCLUDED.sector3_m, sector3_m), updated_at = EXCLUDED.updated_at",
    )
    .bind(&team)
    .bind(&up.track)
    .bind(&json!(up.points))
    .bind(&json!(up.pit))
    .bind(up.sectors_m.map(|s| s[0]))
    .bind(up.sectors_m.map(|s| s[1]))
    .bind(now_ms());
    s.store.write(vec![circuit]).await?;
    Ok(StatusCode::OK)
}

async fn delete_session(State(s): State<AppState>, user: AuthUser, Path(session): Path<String>) -> ApiResult<Response> {
    let team = readable_session(&s, &user, &session).await?;
    if !can_manage(&user, membership(&s.db, &team, user.id).await?) {
        return Err(ApiError::Forbidden);
    }
    s.store.write(vec![Stmt::new("DELETE FROM sessions WHERE id = $1").bind(&session)]).await?;
    tracing::info!(%session, by = %user.username, "session deleted");
    Ok(Json(json!({ "ok": true })).into_response())
}

/// Reading routes (default body limit).
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/teams/{id}/sessions", get(sessions))
        .route("/api/teams/{id}/bests", get(bests))
        .route("/api/teams/{id}/track", get(named_track).post(game_track))
        .route("/api/sessions/{id}", delete(delete_session))
        .route("/api/sessions/{id}/laps", get(session_laps))
        .route("/api/sessions/{id}/laps/{lap}", get(lap))
        .route("/api/sessions/{id}/track", get(session_track))
}

/// `POST /api/laps`, with its own body limit; merge it after the default limit layer.
pub fn upload_routes() -> Router<AppState> {
    Router::new()
        .route("/api/laps", post(upload))
        .layer(DefaultBodyLimit::disable())
        .layer(RequestBodyLimitLayer::new(UPLOAD_LIMIT))
}
