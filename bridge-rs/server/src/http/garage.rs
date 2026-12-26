//! What a team shows of itself in the Paddock.

use super::training::word;
use crate::AppState;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::store::Stmt;
use crate::teams::{can_manage, membership};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{patch, post};
use axum::{Json, Router};
use protocol::GarageLevel;
use serde::Deserialize;
use serde_json::{Value, json};

const NAME_MAX: usize = 32;
const PC_MAX: usize = 128;

/// What is left out stays as it is; an empty name goes back to the default one.
#[derive(Deserialize)]
struct Wanted {
    name: Option<String>,
    level: Option<GarageLevel>,
}

async fn leads(s: &AppState, user: &AuthUser, team: &str) -> ApiResult<()> {
    if can_manage(user, membership(&s.db, team, user.id).await?) { Ok(()) } else { Err(ApiError::Forbidden) }
}

async fn set(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>, Json(b): Json<Wanted>) -> ApiResult<Json<Value>> {
    leads(&s, &user, &team).await?;
    let name = b.name.as_deref().map(str::trim);
    if name.is_some_and(|n| n.chars().count() > NAME_MAX) {
        return Err(ApiError::Unprocessable(format!("{NAME_MAX} caractères au plus pour le nom du garage")));
    }
    let kept = Stmt::new("UPDATE teams SET garage_name = CASE WHEN $2 IS NULL THEN garage_name ELSE NULLIF($2, '') END, garage_level = COALESCE($3, garage_level) WHERE id = $1")
        .bind(&team)
        .bind(name)
        .bind(b.level.map(word));
    s.store.write(vec![kept]).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct Engineer {
    pc: String,
    name: String,
}

/// Someone of another garage on the pit wall, in place of the one before.
async fn invite(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>, Json(who): Json<Engineer>) -> ApiResult<(StatusCode, Json<Value>)> {
    leads(&s, &user, &team).await?;
    let name = who.name.trim();
    if who.pc.is_empty() || who.pc.len() > PC_MAX || name.is_empty() || name.chars().count() > NAME_MAX {
        return Err(ApiError::Unprocessable("Ce PC ne peut pas être invité".into()));
    }
    // In the pits or in no car: they stay for the whole stint to come.
    let on_track = s.hub.team(&team).live().await.is_some_and(|l| !l.in_pits);
    let row = Stmt::new("INSERT INTO engineers (team_id, pc, name, on_track) VALUES ($1, $2, $3, $4) ON CONFLICT (team_id) DO UPDATE SET pc = EXCLUDED.pc, name = EXCLUDED.name, on_track = EXCLUDED.on_track");
    s.store.write(vec![row.bind(&team).bind(&who.pc).bind(name).bind(on_track)]).await?;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true }))))
}

async fn thank(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>) -> ApiResult<Json<Value>> {
    leads(&s, &user, &team).await?;
    s.store.write(vec![Stmt::new("DELETE FROM engineers WHERE team_id = $1").bind(&team)]).await?;
    Ok(Json(json!({ "ok": true })))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/teams/{id}/garage", patch(set)).route("/api/teams/{id}/engineer", post(invite).delete(thank))
}
