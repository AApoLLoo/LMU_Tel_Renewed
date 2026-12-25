//! Applies the voted entries to this PC's database: the same ones, in the same order, on every PC.

use super::{Applied, Command, LogId, Snapshot, SnapshotMeta, StoredMembership, Types, invalid};
use crate::store;
use futures_util::{Stream, TryStreamExt};
use openraft::entry::EntryPayload;
use openraft::storage::{EntryResponder, RaftStateMachine};
use openraft::{OptionalSend, RaftSnapshotBuilder};
use sqlx::{Connection, SqliteConnection, SqlitePool};
use std::io;
use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub(super) struct Machine {
    db: SqlitePool,
    marked: Arc<Mutex<Option<SnapshotMeta>>>,
}

impl Machine {
    pub fn new(db: SqlitePool) -> Machine {
        Machine { db, marked: Arc::default() }
    }

    async fn state(&self) -> io::Result<(Option<LogId>, StoredMembership)> {
        let (applied, membership): (Option<Vec<u8>>, Option<Vec<u8>>) = sqlx::query_as("SELECT applied, membership FROM replica").fetch_one(&self.db).await.map_err(io::Error::other)?;
        Ok((
            applied.map(|b| postcard::from_bytes(&b).map_err(invalid)).transpose()?,
            membership.map(|b| postcard::from_bytes(&b).map_err(invalid)).transpose()?.unwrap_or_default(),
        ))
    }
}

/// The batch, or the reason why every PC refuses it. Any other error is this PC's own trouble
/// (disk full, file locked): it must stop there, not go on without the entry.
async fn command(tx: &mut SqliteConnection, c: &Command) -> sqlx::Result<Applied> {
    let mut part = tx.begin().await?;
    match store::run(&mut part, &c.batch).await {
        Ok(changed) => part.commit().await.map(|()| Applied::Done(changed)),
        Err(sqlx::Error::Database(e)) if same_everywhere(e.code().as_deref()) => {
            part.rollback().await?;
            Ok(Applied::Refused(e.message().into()))
        }
        Err(e) => Err(e),
    }
}

/// SQLite's ERROR, TOOBIG, CONSTRAINT, MISMATCH and RANGE come from the batch and the data alone.
fn same_everywhere(code: Option<&str>) -> bool {
    code.and_then(|c| c.parse::<i32>().ok()).is_some_and(|c| matches!(c & 0xff, 1 | 18 | 19 | 20 | 25))
}

impl RaftStateMachine<Types> for Machine {
    type SnapshotData = ();
    type SnapshotBuilder = Self;

    async fn applied_state(&mut self) -> io::Result<(Option<LogId>, StoredMembership)> {
        self.state().await
    }

    async fn apply<S>(&mut self, mut entries: S) -> io::Result<()>
    where
        S: Stream<Item = io::Result<EntryResponder<Types>>> + Unpin + OptionalSend,
    {
        while let Some((entry, responder)) = entries.try_next().await? {
            let id = entry.log_id;
            let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await.map_err(io::Error::other)?;
            let applied = match entry.payload {
                EntryPayload::Blank => Applied::Nothing,
                EntryPayload::Normal(c) => {
                    let applied = command(&mut tx, &c).await.map_err(io::Error::other)?;
                    sqlx::query("UPDATE replica SET applied_at = $1, applied_index = $2").bind(c.at_ms).bind(id.index as i64).execute(&mut *tx).await.map_err(io::Error::other)?;
                    applied
                }
                EntryPayload::Membership(m) => {
                    let m = postcard::to_stdvec(&StoredMembership::new(Some(id), m)).map_err(invalid)?;
                    sqlx::query("UPDATE replica SET membership = $1").bind(m).execute(&mut *tx).await.map_err(io::Error::other)?;
                    Applied::Nothing
                }
            };
            let at = postcard::to_stdvec(&id).map_err(invalid)?;
            sqlx::query("UPDATE replica SET applied = $1").bind(at).execute(&mut *tx).await.map_err(io::Error::other)?;
            tx.commit().await.map_err(io::Error::other)?;
            if let Some(r) = responder {
                r.send(applied);
            }
        }
        Ok(())
    }

    async fn get_snapshot_builder(&mut self) -> Self {
        self.clone()
    }

    /// Never asked: a PC too late for the journal gets a whole copy of the database (`copy_to`).
    async fn install_snapshot(&mut self, _: &SnapshotMeta, _: ()) -> io::Result<()> {
        Err(io::Error::other(super::NO_SNAPSHOT))
    }

    async fn get_current_snapshot(&mut self) -> io::Result<Option<Snapshot>> {
        Ok(self.marked.lock().unwrap().clone().map(|meta| Snapshot { meta, snapshot: () }))
    }
}

/// openraft wants one to start after a copy; it only says how far the copy goes.
impl RaftSnapshotBuilder<Types> for Machine {
    type SnapshotData = ();

    async fn build_snapshot(&mut self) -> io::Result<Snapshot> {
        let (last_log_id, last_membership) = self.state().await?;
        let meta = SnapshotMeta { last_log_id, last_membership };
        *self.marked.lock().unwrap() = Some(meta.clone());
        Ok(Snapshot { meta, snapshot: () })
    }
}
