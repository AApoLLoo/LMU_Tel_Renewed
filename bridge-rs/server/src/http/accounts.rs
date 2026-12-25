//! Register, login, me.

use crate::AppState;
use crate::auth::{self, AuthUser};
use crate::client_ip::client_ip;
use crate::error::{ApiError, ApiResult};
use crate::store::{Stmt, now_ms};
use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use std::net::SocketAddr;

#[derive(Deserialize)]
struct Credentials {
    username: String,
    password: String,
}

fn session_body(state: &AppState, id: i64, username: &str) -> Value {
    json!({ "token": auth::issue(&state.config, id, username), "user": { "username": username } })
}

async fn hash(password: String) -> ApiResult<String> {
    tokio::task::spawn_blocking(move || auth::hash_password(&password)).await.map_err(|e| ApiError::Internal(e.into()))
}

async fn verify(password: String, hash: String) -> ApiResult<bool> {
    tokio::task::spawn_blocking(move || auth::verify_password(&password, &hash)).await.map_err(|e| ApiError::Internal(e.into()))
}

async fn register(State(s): State<AppState>, Json(c): Json<Credentials>) -> ApiResult<(StatusCode, Json<Value>)> {
    let username = c.username.trim().to_string();
    let len = username.chars().count();
    if !(3..=32).contains(&len) || username.chars().any(char::is_control) {
        return Err(ApiError::BadRequest("Le pseudo doit faire entre 3 et 32 caractères".into()));
    }
    if c.password.chars().count() < 8 {
        return Err(ApiError::BadRequest("Le mot de passe doit faire au moins 8 caractères".into()));
    }
    let password_hash = hash(c.password).await?;
    let account = Stmt::new("INSERT INTO users (username, password_hash, created_at) VALUES ($1, $2, $3) ON CONFLICT (lower(username)) DO NOTHING");
    if s.store.write(vec![account.bind(&username).bind(password_hash).bind(now_ms())]).await? == [0] {
        return Err(ApiError::Conflict("Ce pseudo est déjà pris".into()));
    }
    let id: i64 = sqlx::query_scalar("SELECT id FROM users WHERE lower(username) = lower($1)").bind(&username).fetch_one(&s.db).await?;
    tracing::info!(user = %username, "account created");
    Ok((StatusCode::CREATED, Json(session_body(&s, id, &username))))
}

async fn login(State(s): State<AppState>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, Json(c): Json<Credentials>) -> ApiResult<Json<Value>> {
    let ip = client_ip(s.config.proxy_mode, &s.config.cloudflare_ranges, peer, &headers);
    if !s.limiter.check(ip, std::time::Instant::now()) {
        return Err(ApiError::TooManyRequests);
    }
    let row: Option<(i64, String, String)> = sqlx::query_as("SELECT id, username, password_hash FROM users WHERE lower(username) = lower($1)")
        .bind(c.username.trim())
        .fetch_optional(&s.db)
        .await?;
    let stored = row.as_ref().map_or_else(|| auth::dummy_hash().to_string(), |r| r.2.clone());
    let ok = verify(c.password, stored).await?;
    match row {
        Some((id, username, _)) if ok => Ok(Json(session_body(&s, id, &username))),
        _ => Err(ApiError::BadLogin),
    }
}

async fn me(user: AuthUser) -> Json<Value> {
    Json(json!({ "username": user.username, "is_admin": user.is_admin }))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/auth/register", post(register)).route("/api/auth/login", post(login)).route("/api/me", get(me))
}
