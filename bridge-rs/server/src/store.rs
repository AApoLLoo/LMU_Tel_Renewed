//! The only way to write in the database while serving: a batch of statements, all applied or none.
//! In a team race, the same batch is applied on every PC: nothing in it may depend on the PC.

use crate::replica::Replica;
use serde::{Deserialize, Serialize};
use sqlx::{SqliteConnection, SqlitePool};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::{Mutex, MutexGuard};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum Arg {
    Null,
    Int(i64),
    Real(f64),
    Text(String),
    Blob(Vec<u8>),
}

macro_rules! arg_from {
    ($($t:ty => |$v:ident| $e:expr),* $(,)?) => { $(impl From<$t> for Arg { fn from($v: $t) -> Arg { $e } })* };
}
arg_from! {
    i64 => |v| Arg::Int(v),
    i32 => |v| Arg::Int(v.into()),
    u32 => |v| Arg::Int(v.into()),
    bool => |v| Arg::Int(v.into()),
    f64 => |v| Arg::Real(v),
    &str => |v| Arg::Text(v.into()),
    &String => |v| Arg::Text(v.clone()),
    String => |v| Arg::Text(v),
    Vec<u8> => |v| Arg::Blob(v),
    &serde_json::Value => |v| Arg::Text(v.to_string()),
}

impl<T: Into<Arg>> From<Option<T>> for Arg {
    fn from(v: Option<T>) -> Arg {
        v.map_or(Arg::Null, Into::into)
    }
}

/// One statement, with its values for `$1`, `$2`…
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Stmt {
    pub sql: String,
    pub args: Vec<Arg>,
}

impl Stmt {
    pub fn new(sql: &str) -> Stmt {
        debug_assert!(gives_its_time(sql), "this statement would write each PC's own time: {sql}");
        Stmt { sql: sql.into(), args: Vec::new() }
    }

    pub fn bind(mut self, v: impl Into<Arg>) -> Stmt {
        self.args.push(v.into());
        self
    }
}

/// The columns with the time of the write as default: an INSERT must name them.
const TIMES: [(&str, &str); 7] = [
    ("users", "created_at"),
    ("teams", "created_at"),
    ("laps", "recorded_at"),
    ("lap_traces", "received_at"),
    ("strategies", "updated_at"),
    ("chat_messages", " at"),
    ("track_outlines", "updated_at"),
];

fn gives_its_time(sql: &str) -> bool {
    let named = |(table, column): &(&str, &str)| {
        let Some((_, rest)) = sql.split_once(&format!("INTO {table} (")) else { return true };
        rest.split_once(')').is_some_and(|(columns, _)| columns.contains(column))
    };
    !sql.contains("unixepoch") && !sql.contains("random") && TIMES.iter().all(named)
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    /// Not written as far as this PC knows: no majority of the race's PCs has answered.
    #[error("La course cherche son hôte, réessaie dans un instant")]
    Unavailable,
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

/// Runs a batch; returns how many rows each statement changed.
pub(crate) async fn run(conn: &mut SqliteConnection, batch: &[Stmt]) -> sqlx::Result<Vec<u64>> {
    let mut changed = Vec::with_capacity(batch.len());
    for s in batch {
        // Never text from a user: that is in the values.
        let mut q = sqlx::query(sqlx::AssertSqlSafe(s.sql.as_str()));
        for a in &s.args {
            q = match a {
                Arg::Null => q.bind(None::<i64>),
                Arg::Int(v) => q.bind(*v),
                Arg::Real(v) => q.bind(*v),
                Arg::Text(v) => q.bind(v.as_str()),
                Arg::Blob(v) => q.bind(v.as_slice()),
            };
        }
        changed.push(q.execute(&mut *conn).await?.rows_affected());
    }
    Ok(changed)
}

#[derive(Clone)]
pub struct Store {
    db: SqlitePool,
    writing: Arc<Mutex<()>>,
    replica: Option<Arc<Replica>>,
}

impl Store {
    /// Writes in this database only.
    pub fn local(db: SqlitePool) -> Store {
        Store { db, writing: Arc::default(), replica: None }
    }

    /// Writes in the databases of all the race's PCs, this one included.
    pub fn replicated(db: SqlitePool, replica: Arc<Replica>) -> Store {
        Store { db, writing: Arc::default(), replica: Some(replica) }
    }

    /// To read.
    pub fn db(&self) -> &SqlitePool {
        &self.db
    }

    pub fn is_replicated(&self) -> bool {
        self.replica.is_some()
    }

    /// Gives the disk back the room of what was deleted.
    pub async fn compact(&self) -> sqlx::Result<()> {
        let _held = self.writing.lock().await;
        sqlx::query("VACUUM").execute(&self.db).await?;
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)").execute(&self.db).await?;
        Ok(())
    }

    pub async fn write(&self, batch: Vec<Stmt>) -> Result<Vec<u64>, StoreError> {
        self.lock().await.write(batch).await
    }

    /// To read, then write what was decided: nothing else is written meanwhile.
    pub async fn lock(&self) -> Writing<'_> {
        let held = self.writing.lock().await;
        let lead = match &self.replica {
            Some(r) => Some((r.clone(), r.ready().await)),
            None => None,
        };
        Writing { store: self, lead, _held: held }
    }
}

pub struct Writing<'a> {
    store: &'a Store,
    /// Under which leadership the reads are made: under another one, they may be out of date.
    lead: Option<(Arc<Replica>, Option<crate::replica::Lead>)>,
    _held: MutexGuard<'a, ()>,
}

impl Writing<'_> {
    pub async fn write(self, batch: Vec<Stmt>) -> Result<Vec<u64>, StoreError> {
        if let Some((replica, lead)) = self.lead {
            return replica.write(lead.ok_or(StoreError::Unavailable)?, batch).await;
        }
        let mut tx = self.store.db.begin_with("BEGIN IMMEDIATE").await?;
        let changed = run(&mut tx, &batch).await?;
        tx.commit().await?;
        Ok(changed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_write_gives_its_own_time() {
        assert!(gives_its_time("INSERT INTO chat_messages (team_id, author, text, at) VALUES ($1, $2, $3, $4)"));
        assert!(gives_its_time("DELETE FROM teams WHERE id = $1"));
        assert!(!gives_its_time("INSERT INTO chat_messages (team_id, author, text) VALUES ($1, $2, $3)"));
        assert!(!gives_its_time("INSERT INTO laps (session_id, lap) VALUES ($1, $2)"));
        assert!(!gives_its_time("UPDATE strategies SET updated_at = unixepoch()"));
    }

    #[tokio::test]
    async fn a_batch_is_written_whole_or_not_at_all() {
        let dir = tempfile::tempdir().unwrap();
        let db = crate::db::connect(&dir.path().join("nmfs.db")).await.unwrap();
        let store = Store::local(db.clone());
        let team = |id: &str| Stmt::new("INSERT INTO teams (id, created_at) VALUES ($1, $2)").bind(id).bind(5i64);
        assert_eq!(store.write(vec![team("a"), team("b")]).await.unwrap(), [1, 1]);
        assert!(matches!(store.write(vec![team("c"), team("a")]).await, Err(StoreError::Db(_))));
        let ids: Vec<String> = sqlx::query_scalar("SELECT id FROM teams ORDER BY id").fetch_all(&db).await.unwrap();
        assert_eq!(ids, ["a", "b"]);
        db.close().await;
    }
}
