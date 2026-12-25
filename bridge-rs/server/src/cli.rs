//! Administration commands run on the server host (`nmfs-server admin …`).

use sqlx::SqlitePool;

#[derive(Debug, thiserror::Error)]
pub enum CliError {
    #[error("compte inconnu : {0}")]
    UnknownUser(String),
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

async fn set_admin(db: &SqlitePool, username: &str, admin: bool) -> Result<(), CliError> {
    let r = sqlx::query("UPDATE users SET is_admin = $2 WHERE lower(username) = lower($1)").bind(username).bind(admin).execute(db).await?;
    if r.rows_affected() == 0 {
        return Err(CliError::UnknownUser(username.into()));
    }
    Ok(())
}

pub async fn grant(db: &SqlitePool, username: &str) -> Result<(), CliError> {
    set_admin(db, username, true).await
}

pub async fn revoke(db: &SqlitePool, username: &str) -> Result<(), CliError> {
    set_admin(db, username, false).await
}

/// Sets a random 16-character password and returns it.
pub async fn reset_password(db: &SqlitePool, username: &str) -> Result<String, CliError> {
    const ALPHABET: &[u8] = b"abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).expect("system random generator");
    let password: String = bytes.iter().map(|b| ALPHABET[*b as usize % ALPHABET.len()] as char).collect();
    let hash = crate::auth::hash_password(&password);
    let r = sqlx::query("UPDATE users SET password_hash = $2 WHERE lower(username) = lower($1)").bind(username).bind(hash).execute(db).await?;
    if r.rows_affected() == 0 {
        return Err(CliError::UnknownUser(username.into()));
    }
    Ok(password)
}
