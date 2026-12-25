//! The race's journal on this PC, in its own file: every entry, voted or not yet, and this PC's vote.

use super::{Entry, LogId, NodeId, Types, Vote, invalid};
use openraft::entry::RaftEntry;
use openraft::storage::{IOFlushed, LogState, RaftLogStorage};
use openraft::{OptionalSend, RaftLogReader};
use serde::{Serialize, de::DeserializeOwned};
use sqlx::{SqliteConnection, SqlitePool};
use std::fmt::Debug;
use std::io;
use std::ops::{Bound, RangeBounds};
use std::path::Path;

#[derive(Clone)]
pub(super) struct Journal {
    db: SqlitePool,
}

async fn set(conn: &mut SqliteConnection, key: &str, value: &impl Serialize) -> io::Result<()> {
    let value = postcard::to_stdvec(value).map_err(invalid)?;
    sqlx::query("INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(key).bind(value).execute(conn).await.map_err(io::Error::other)?;
    Ok(())
}

impl Journal {
    /// Creates the file if it is missing.
    pub async fn open(path: &Path) -> anyhow::Result<Journal> {
        let db = crate::db::open(path).await?;
        sqlx::raw_sql(
            "CREATE TABLE IF NOT EXISTS log (idx INTEGER PRIMARY KEY, entry BLOB NOT NULL);
             CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value BLOB NOT NULL) WITHOUT ROWID;",
        )
        .execute(&db)
        .await?;
        Ok(Journal { db })
    }

    async fn get<T: DeserializeOwned>(&self, key: &str) -> io::Result<Option<T>> {
        let v: Option<Vec<u8>> = sqlx::query_scalar("SELECT value FROM meta WHERE key = $1").bind(key).fetch_optional(&self.db).await.map_err(io::Error::other)?;
        v.map(|v| postcard::from_bytes(&v).map_err(invalid)).transpose()
    }

    async fn put(&self, key: &str, value: &impl Serialize) -> io::Result<()> {
        set(&mut *self.db.acquire().await.map_err(io::Error::other)?, key, value).await
    }

    /// The race it belongs to, and the number this PC votes with. None: it is new.
    pub async fn owner(&self) -> io::Result<Option<(String, NodeId)>> {
        self.get("owner").await
    }

    pub async fn set_owner(&self, race: &str, id: NodeId) -> io::Result<()> {
        self.put("owner", &(race, id)).await
    }

    pub async fn close(&self) {
        self.db.close().await;
    }
}

impl RaftLogReader<Types> for Journal {
    async fn try_get_log_entries<R: RangeBounds<u64> + Clone + Debug + OptionalSend>(&mut self, range: R) -> io::Result<Vec<Entry>> {
        let from = match range.start_bound() {
            Bound::Included(i) => *i as i64,
            Bound::Excluded(i) => *i as i64 + 1,
            Bound::Unbounded => 0,
        };
        let to = match range.end_bound() {
            Bound::Included(i) => (*i).min(i64::MAX as u64) as i64,
            Bound::Excluded(i) => (*i).min(i64::MAX as u64) as i64 - 1,
            Bound::Unbounded => i64::MAX,
        };
        let rows: Vec<Vec<u8>> = sqlx::query_scalar("SELECT entry FROM log WHERE idx BETWEEN $1 AND $2 ORDER BY idx").bind(from).bind(to).fetch_all(&self.db).await.map_err(io::Error::other)?;
        rows.iter().map(|e| postcard::from_bytes(e).map_err(invalid)).collect()
    }

    async fn read_vote(&mut self) -> io::Result<Option<Vote>> {
        self.get("vote").await
    }

    /// What goes in one message to another PC: a lap is about 100 KB, and a home connection sends
    /// a few hundred KB a second.
    async fn limited_get_log_entries(&mut self, start: u64, end: u64) -> io::Result<Vec<Entry>> {
        const FIRST: &str = "SELECT entry FROM (SELECT idx, entry, sum(length(entry)) OVER (ORDER BY idx) AS size FROM log WHERE idx >= $1 AND idx < $2) WHERE size <= $3 OR idx = $1 ORDER BY idx";
        let rows: Vec<Vec<u8>> = sqlx::query_scalar(FIRST).bind(start as i64).bind(end as i64).bind(256 * 1024).fetch_all(&self.db).await.map_err(io::Error::other)?;
        rows.iter().map(|e| postcard::from_bytes(e).map_err(invalid)).collect()
    }
}

impl RaftLogStorage<Types> for Journal {
    type LogReader = Self;

    async fn get_log_state(&mut self) -> io::Result<LogState<Types>> {
        let last_purged_log_id: Option<LogId> = self.get("purged").await?;
        let last: Option<Vec<u8>> = sqlx::query_scalar("SELECT entry FROM log ORDER BY idx DESC LIMIT 1").fetch_optional(&self.db).await.map_err(io::Error::other)?;
        let last = last.map(|e| postcard::from_bytes::<Entry>(&e).map_err(invalid)).transpose()?;
        Ok(LogState { last_purged_log_id, last_log_id: last.map(|e| e.log_id()).or(last_purged_log_id) })
    }

    async fn get_log_reader(&mut self) -> Self {
        self.clone()
    }

    async fn save_vote(&mut self, vote: &Vote) -> io::Result<()> {
        self.put("vote", vote).await
    }

    async fn save_committed(&mut self, committed: Option<LogId>) -> io::Result<()> {
        self.put("committed", &committed).await
    }

    async fn read_committed(&mut self) -> io::Result<Option<LogId>> {
        Ok(self.get("committed").await?.flatten())
    }

    async fn append<I>(&mut self, entries: I, callback: IOFlushed<Types>) -> io::Result<()>
    where
        I: IntoIterator<Item = Entry> + OptionalSend,
        I::IntoIter: OptionalSend,
    {
        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await.map_err(io::Error::other)?;
        for e in entries {
            let bytes = postcard::to_stdvec(&e).map_err(invalid)?;
            sqlx::query("INSERT OR REPLACE INTO log (idx, entry) VALUES ($1, $2)").bind(e.index() as i64).bind(bytes).execute(&mut *tx).await.map_err(io::Error::other)?;
        }
        tx.commit().await.map_err(io::Error::other)?;
        callback.io_completed(Ok(()));
        Ok(())
    }

    async fn truncate_after(&mut self, last: Option<LogId>) -> io::Result<()> {
        sqlx::query("DELETE FROM log WHERE idx > $1").bind(last.map_or(-1, |l| l.index as i64)).execute(&self.db).await.map_err(io::Error::other)?;
        Ok(())
    }

    /// Only when this PC starts from a copy: a race's journal stays whole.
    async fn purge(&mut self, upto: LogId) -> io::Result<()> {
        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await.map_err(io::Error::other)?;
        set(&mut tx, "purged", &upto).await?;
        sqlx::query("DELETE FROM log WHERE idx <= $1").bind(upto.index as i64).execute(&mut *tx).await.map_err(io::Error::other)?;
        tx.commit().await.map_err(io::Error::other)
    }
}
