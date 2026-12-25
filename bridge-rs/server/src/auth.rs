//! Passwords (argon2id), tokens (JWT HS256, 30 days) and the logged-in user extractor.

use crate::AppState;
use crate::config::Config;
use crate::error::ApiError;
use argon2::Argon2;
use argon2::password_hash::phc::PasswordHash;
use argon2::password_hash::{PasswordHasher, PasswordVerifier};
use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};

pub const TOKEN_DAYS: u64 = 30;

pub fn hash_password(password: &str) -> String {
    Argon2::default().hash_password(password.as_bytes()).expect("argon2 hash").to_string()
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    PasswordHash::new(hash).is_ok_and(|h| Argon2::default().verify_password(password.as_bytes(), &h).is_ok())
}

/// Hash of a random string: verifying against it makes "unknown user" cost as much as "wrong password".
pub fn dummy_hash() -> &'static str {
    static H: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    H.get_or_init(|| hash_password("unused-dummy-password-for-timing"))
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Claims {
    /// User id.
    pub sub: String,
    pub name: String,
    pub exp: u64,
}

pub fn issue(config: &Config, user_id: i64, username: &str) -> String {
    let exp = jsonwebtoken::get_current_timestamp() + TOKEN_DAYS * 24 * 3600;
    let claims = Claims { sub: user_id.to_string(), name: username.into(), exp };
    jsonwebtoken::encode(&Header::new(Algorithm::HS256), &claims, &EncodingKey::from_secret(&config.jwt_secret).expect("jwt key")).expect("jwt encode")
}

pub fn decode(config: &Config, token: &str) -> Option<Claims> {
    let validation = Validation::new(Algorithm::HS256);
    jsonwebtoken::decode::<Claims>(token, &DecodingKey::from_secret(&config.jwt_secret).ok()?, &validation).ok().map(|d| d.claims)
}

#[derive(Debug, Clone, PartialEq)]
pub struct AuthUser {
    pub id: i64,
    pub username: String,
    pub is_admin: bool,
}

/// Valid token of a user that still exists. A database error is not a bad token: it signs nobody out.
pub async fn user_from_token(state: &AppState, token: &str) -> sqlx::Result<Option<AuthUser>> {
    let Some(id) = decode(&state.config, token).and_then(|c| c.sub.parse::<i64>().ok()) else { return Ok(None) };
    let row: Option<(String, bool)> = sqlx::query_as("SELECT username, is_admin FROM users WHERE id = $1").bind(id).fetch_optional(&state.db).await?;
    Ok(row.map(|(username, is_admin)| AuthUser { id, username, is_admin }))
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let token = parts
            .headers
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .ok_or(ApiError::Unauthorized)?;
        user_from_token(state, token.trim()).await?.ok_or(ApiError::Unauthorized)
    }
}
