//! Teams, members and roles.

use crate::AppState;
use crate::auth::{self, AuthUser};
use crate::error::{ApiError, ApiResult};
use crate::teams::{can_manage, can_read, membership, parse_role, role_str, valid_team_id};
use crate::client_ip::client_ip;
use axum::extract::{ConnectInfo, Path, State};
use axum::http::{HeaderMap, StatusCode};
use std::net::SocketAddr;
use axum::routing::{delete, get, patch, post};
use axum::{Json, Router};
use protocol::TeamRole;
use serde::Deserialize;
use serde_json::{Value, json};

const LAST_LEADER: &str = "Une équipe garde toujours au moins un chef";

#[derive(Deserialize)]
struct NewTeam {
    id: String,
    password: Option<String>,
}

async fn create(State(s): State<AppState>, user: AuthUser, Json(t): Json<NewTeam>) -> ApiResult<(StatusCode, Json<Value>)> {
    if !valid_team_id(&t.id) {
        return Err(ApiError::BadRequest("Nom d'équipe invalide : 2 à 40 caractères, lettres, chiffres, - et _".into()));
    }
    let password_hash = match t.password.filter(|p| !p.is_empty()) {
        Some(p) => Some(tokio::task::spawn_blocking(move || auth::hash_password(&p)).await.map_err(|e| ApiError::Internal(e.into()))?),
        None => None,
    };
    let mut tx = s.db.begin().await?;
    let created: Option<(String,)> = sqlx::query_as("INSERT INTO teams (id, password_hash) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING RETURNING id")
        .bind(&t.id)
        .bind(password_hash)
        .fetch_optional(&mut *tx)
        .await?;
    if created.is_none() {
        return Err(ApiError::Conflict("Ce nom d'équipe est déjà pris".into()));
    }
    sqlx::query("INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'leader')").bind(&t.id).bind(user.id).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO strategies (team_id, version, plan) VALUES ($1, 0, '{}')").bind(&t.id).execute(&mut *tx).await?;
    tx.commit().await?;
    tracing::info!(team = %t.id, leader = %user.username, "team created");
    Ok((StatusCode::CREATED, Json(json!({ "id": t.id }))))
}

#[derive(Deserialize)]
struct JoinBody {
    password: Option<String>,
}

async fn join(
    State(s): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    user: AuthUser,
    Path(id): Path<String>,
    Json(b): Json<JoinBody>,
) -> ApiResult<Response> {
    let team: Option<(Option<String>,)> = sqlx::query_as("SELECT password_hash FROM teams WHERE id = $1").bind(&id).fetch_optional(&s.db).await?;
    let (hash,) = team.ok_or(ApiError::NotFound)?;
    if membership(&s.db, &id, user.id).await?.is_some() {
        return Ok(ok_json());
    }
    if let Some(hash) = hash {
        let Some(password) = b.password.filter(|p| !p.is_empty()) else {
            return Ok((StatusCode::UNAUTHORIZED, Json(json!({ "error": "Mot de passe d'équipe requis", "require_password": true }))).into_response());
        };
        // Same budget as logins: a team password must not be guessable by brute force.
        if !s.limiter.check(client_ip(s.config.proxy_mode, &s.config.cloudflare_ranges, peer, &headers), std::time::Instant::now()) {
            return Err(ApiError::TooManyRequests);
        }
        let ok = tokio::task::spawn_blocking(move || auth::verify_password(&password, &hash)).await.map_err(|e| ApiError::Internal(e.into()))?;
        if !ok {
            return Err(ApiError::Forbidden);
        }
    }
    sqlx::query("INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING").bind(&id).bind(user.id).execute(&s.db).await?;
    Ok(ok_json())
}

use axum::response::{IntoResponse, Response};

fn ok_json() -> Response {
    Json(json!({ "ok": true })).into_response()
}

fn lineups(rows: Vec<(String, Option<String>)>) -> Json<Value> {
    Json(Value::Array(rows.into_iter().map(|(id, role)| json!({ "id": id, "myRole": role })).collect()))
}

/// The bridge's team list.
async fn my_lineups(State(s): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    let rows = sqlx::query_as("SELECT t.id, m.role FROM teams t JOIN team_members m ON m.team_id = t.id WHERE m.user_id = $1 ORDER BY t.id")
        .bind(user.id)
        .fetch_all(&s.db)
        .await?;
    Ok(lineups(rows))
}

/// Admin: every team (with the admin's role if any); others: their own teams.
async fn list(State(s): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    if !user.is_admin {
        return my_lineups(State(s), user).await;
    }
    let rows = sqlx::query_as("SELECT t.id, m.role FROM teams t LEFT JOIN team_members m ON m.team_id = t.id AND m.user_id = $1 ORDER BY t.id")
        .bind(user.id)
        .fetch_all(&s.db)
        .await?;
    Ok(lineups(rows))
}

async fn members(State(s): State<AppState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    if !can_read(&user, membership(&s.db, &id, user.id).await?) {
        return Err(ApiError::Forbidden);
    }
    let rows: Vec<(String, String)> = sqlx::query_as("SELECT u.username, m.role FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = $1 ORDER BY lower(u.username)")
        .bind(&id)
        .fetch_all(&s.db)
        .await?;
    Ok(Json(Value::Array(rows.into_iter().map(|(u, r)| json!({ "username": u, "role": r })).collect())))
}

/// Starts a transaction that reads before it writes.
const WRITE: &str = "BEGIN IMMEDIATE";

#[derive(Deserialize)]
struct RoleBody {
    role: String,
}

/// Returns (target user id, target role, number of leaders). `tx` must hold the write lock
/// (`WRITE`): two leaders leaving at once would each count the other.
async fn target(tx: &mut sqlx::SqliteConnection, team: &str, username: &str) -> ApiResult<(i64, TeamRole, i64)> {
    sqlx::query("SELECT 1 FROM teams WHERE id = $1").bind(team).fetch_optional(&mut *tx).await?.ok_or(ApiError::NotFound)?;
    let row: Option<(i64, String)> = sqlx::query_as("SELECT u.id, m.role FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = $1 AND lower(u.username) = lower($2)")
        .bind(team)
        .bind(username)
        .fetch_optional(&mut *tx)
        .await?;
    let (uid, role) = row.ok_or(ApiError::NotFound)?;
    let (leaders,): (i64,) = sqlx::query_as("SELECT count(*) FROM team_members WHERE team_id = $1 AND role = 'leader'").bind(team).fetch_one(&mut *tx).await?;
    Ok((uid, parse_role(&role).unwrap_or(TeamRole::Member), leaders))
}

async fn set_role(State(s): State<AppState>, user: AuthUser, Path((id, username)): Path<(String, String)>, Json(b): Json<RoleBody>) -> ApiResult<Response> {
    let new_role = parse_role(&b.role).ok_or_else(|| ApiError::BadRequest("Rôle inconnu (leader ou member)".into()))?;
    if !can_manage(&user, membership(&s.db, &id, user.id).await?) {
        return Err(ApiError::Forbidden);
    }
    let mut tx = s.db.begin_with(WRITE).await?;
    let (uid, role, leaders) = target(&mut tx, &id, &username).await?;
    if role == TeamRole::Leader && new_role == TeamRole::Member && leaders <= 1 {
        return Err(ApiError::Conflict(LAST_LEADER.into()));
    }
    sqlx::query("UPDATE team_members SET role = $3 WHERE team_id = $1 AND user_id = $2").bind(&id).bind(uid).bind(role_str(new_role)).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(ok_json())
}

async fn remove_member(State(s): State<AppState>, user: AuthUser, Path((id, username)): Path<(String, String)>) -> ApiResult<Response> {
    let is_self = username.eq_ignore_ascii_case(&user.username);
    if !is_self && !can_manage(&user, membership(&s.db, &id, user.id).await?) {
        return Err(ApiError::Forbidden);
    }
    let mut tx = s.db.begin_with(WRITE).await?;
    let (uid, role, leaders) = target(&mut tx, &id, &username).await?;
    if role == TeamRole::Leader && leaders <= 1 {
        return Err(ApiError::Conflict(LAST_LEADER.into()));
    }
    sqlx::query("DELETE FROM team_members WHERE team_id = $1 AND user_id = $2").bind(&id).bind(uid).execute(&mut *tx).await?;
    tx.commit().await?;
    s.hub.kick(&id, &username).await;
    Ok(ok_json())
}

async fn delete_team(State(s): State<AppState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    if !can_manage(&user, membership(&s.db, &id, user.id).await?) {
        return Err(ApiError::Forbidden);
    }
    let done = sqlx::query("DELETE FROM teams WHERE id = $1").bind(&id).execute(&s.db).await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    s.hub.stop_team(&id).await;
    tracing::info!(team = %id, by = %user.username, "team deleted");
    Ok(ok_json())
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/teams", post(create).get(list))
        .route("/api/teams/{id}", delete(delete_team))
        .route("/api/teams/{id}/join", post(join))
        .route("/api/teams/{id}/members", get(members))
        .route("/api/teams/{id}/members/{username}", patch(set_role).delete(remove_member))
        .route("/api/my-lineups", get(my_lineups))
}
