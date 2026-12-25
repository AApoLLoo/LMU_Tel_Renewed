//! What a team shows of itself in the Paddock.

use super::training::word;
use crate::AppState;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::store::Stmt;
use crate::teams::{can_manage, membership};
use axum::extract::{Path, State};
use axum::routing::patch;
use axum::{Json, Router};
use protocol::GarageLevel;
use serde::Deserialize;
use serde_json::{Value, json};

const NAME_MAX: usize = 32;

/// What is left out stays as it is; an empty name goes back to the default one.
#[derive(Deserialize)]
struct Wanted {
    name: Option<String>,
    level: Option<GarageLevel>,
}

async fn set(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>, Json(b): Json<Wanted>) -> ApiResult<Json<Value>> {
    if !can_manage(&user, membership(&s.db, &team, user.id).await?) {
        return Err(ApiError::Forbidden);
    }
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

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/teams/{id}/garage", patch(set))
}
