//! Analysis lap samples are the bulk of the database: they are cleared after a retention period,
//! the lap summaries stay.

use sqlx::SqlitePool;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// Clears the samples of laps received more than `days` before `now`; `0` keeps everything.
/// Returns the number of laps cleared.
pub async fn sweep(db: &SqlitePool, days: u32, now: SystemTime) -> sqlx::Result<u64> {
    if days == 0 {
        return Ok(0);
    }
    let cutoff = now.duration_since(UNIX_EPOCH).unwrap_or_default().saturating_sub(Duration::from_secs(u64::from(days) * 86_400));
    let done = sqlx::query("UPDATE lap_traces SET samples_gz = NULL WHERE samples_gz IS NOT NULL AND received_at < $1")
        .bind(cutoff.as_millis() as i64)
        .execute(db)
        .await?;
    Ok(done.rows_affected())
}

/// Sweeps at start, then every hour.
pub async fn run(db: SqlitePool, days: u32) {
    let mut every_hour = tokio::time::interval(Duration::from_secs(3600));
    loop {
        every_hour.tick().await;
        match sweep(&db, days, SystemTime::now()).await {
            Ok(0) => {}
            Ok(n) => tracing::info!(laps = n, days, "lap samples past retention cleared"),
            Err(e) => tracing::error!("retention sweep failed: {e}"),
        }
    }
}
