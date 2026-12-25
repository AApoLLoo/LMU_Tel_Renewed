//! Practice: the runs of a session and what the team says of them.

use super::laps::readable_session;
use crate::AppState;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::hub::load_laps;
use crate::store::Stmt;
use axum::extract::{Path, State};
use axum::routing::{get, patch};
use axum::{Json, Router};
use protocol::{Run, RunStarted, Training};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use std::sync::atomic::Ordering;

const NAME_MAX: usize = 80;
const NOTE_MAX: usize = 2000;

async fn training(State(s): State<AppState>, user: AuthUser, Path(session): Path<String>) -> ApiResult<Json<Training>> {
    readable_session(&s, &user, &session).await?;
    let laps = load_laps(&s.db, &session).await?;
    let show_setup = s.guest.as_ref().is_none_or(|g| g.show_setup.load(Ordering::Relaxed));
    let runs = sqlx::query("SELECT first_lap, vehicle, class, compound, fuel_l, wetness, setup, name, note, test_id FROM runs WHERE session_id = $1 ORDER BY first_lap")
        .bind(&session)
        .fetch_all(&s.db)
        .await?
        .into_iter()
        .map(|r| Run {
            start: RunStarted {
                session_id: session.clone(),
                first_lap: r.get("first_lap"),
                vehicle: r.get("vehicle"),
                class: r.get("class"),
                compound: r.get("compound"),
                fuel_l: r.get("fuel_l"),
                wetness: r.get("wetness"),
                setup: if show_setup { serde_json::from_str(r.get("setup")).unwrap_or_default() } else { Vec::new() },
            },
            name: r.get("name"),
            note: r.get("note"),
            test_id: r.get("test_id"),
        })
        .collect();
    Ok(Json(Training { laps, runs }))
}

#[derive(Deserialize)]
struct Said {
    name: String,
    note: String,
}

/// Any member may note a run, also one of a session recorded before runs were: any of its laps can start it.
async fn note(State(s): State<AppState>, user: AuthUser, Path((session, first_lap)): Path<(String, u32)>, Json(b): Json<Said>) -> ApiResult<Json<Value>> {
    readable_session(&s, &user, &session).await?;
    let (name, note) = (b.name.trim(), b.note.trim());
    if name.chars().count() > NAME_MAX || note.chars().count() > NOTE_MAX {
        return Err(ApiError::Unprocessable(format!("{NAME_MAX} caractères au plus pour le nom, {NOTE_MAX} pour la note")));
    }
    let kept = Stmt::new(
        "INSERT INTO runs (session_id, first_lap, name, note) SELECT $1, $2, $3, $4
         WHERE EXISTS (SELECT 1 FROM runs WHERE session_id = $1 AND first_lap = $2) OR EXISTS (SELECT 1 FROM laps WHERE session_id = $1 AND lap = $2)
         ON CONFLICT (session_id, first_lap) DO UPDATE SET name = EXCLUDED.name, note = EXCLUDED.note",
    )
    .bind(&session)
    .bind(first_lap)
    .bind(name)
    .bind(note);
    if s.store.write(vec![kept]).await? == [0] {
        return Err(ApiError::NotFound);
    }
    Ok(Json(json!({ "ok": true })))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/sessions/{id}/training", get(training)).route("/api/sessions/{id}/runs/{first_lap}", patch(note))
}
