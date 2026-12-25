use sqlx::SqlitePool;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use std::path::Path;
use std::time::Duration;

static MIGRATIONS: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");

/// Opens the database file, created if missing, and applies the embedded migrations.
pub async fn connect(path: &Path) -> anyhow::Result<SqlitePool> {
    let pool = open(path).await?;
    MIGRATIONS.run(&pool).await?;
    Ok(pool)
}

/// How many there are: which tables this version of the app knows.
pub(crate) fn migrations() -> usize {
    MIGRATIONS.iter().count()
}

/// Opens an SQLite file, created if missing.
pub(crate) async fn open(path: &Path) -> anyhow::Result<SqlitePool> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal)
        // A confirmed lap is on the disk, even if the power goes out.
        .synchronous(SqliteSynchronous::Full)
        .busy_timeout(Duration::from_secs(5));
    Ok(SqlitePoolOptions::new().max_connections(5).connect_with(options).await?)
}
