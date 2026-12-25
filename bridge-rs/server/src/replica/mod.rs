//! A team race held by several PCs. Every write is an entry of a journal that a majority of the
//! voting PCs must have before it counts; each PC applies them to its own database. One PC leads,
//! and another takes over when it is lost.

mod journal;
mod machine;
mod wire;

use crate::store::{Stmt, StoreError, now_ms};
use anyhow::{Context, bail};
use journal::Journal;
use machine::Machine;
use openraft::async_runtime::WatchReceiver;
use openraft::impls::ProgressResponder;
use openraft::raft::ReadPolicy;
use openraft::type_config::alias;
use openraft::Instant as _;
use openraft::{ChangeMembers, Config, SnapshotPolicy};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::time::{Instant, sleep, timeout};

/// A PC's number in a race. A new one with each copy: with an emptied journal, a PC must not vote
/// a second time in the name of the first.
pub type NodeId = u64;

/// How to reach a PC, and whose it is.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PcInfo {
    pub pc: String,
    pub name: String,
    /// Only where the PCs cannot be found by `pc` alone.
    pub addr: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Command {
    at_ms: i64,
    batch: Vec<Stmt>,
}

impl std::fmt::Display for Command {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never the values: this goes to the log file.
        write!(f, "{} statements", self.batch.len())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum Applied {
    Nothing,
    /// How many rows each statement changed.
    Done(Vec<u64>),
    Refused(String),
}

openraft::declare_raft_types!(
    pub Types:
        D = Command,
        R = Applied,
        NodeId = NodeId,
        Node = PcInfo,
);

type Raft = openraft::Raft<Types, Machine>;
type Entry = alias::EntryOf<Types>;
type LogId = alias::LogIdOf<Types>;
type Vote = alias::VoteOf<Types>;
type Snapshot = alias::SnapshotOf<Types, ()>;
type SnapshotMeta = alias::SnapshotMetaOf<Types>;
type StoredMembership = alias::StoredMembershipOf<Types>;
pub(crate) type Lead = alias::CommittedLeaderIdOf<Types>;

const NO_SNAPSHOT: &str = "too late for the journal, it must take a whole copy";
/// How long a write waits for the majority.
const WRITE: Duration = Duration::from_secs(5);
/// A leader with no news from the majority for this long stops answering.
const ALONE: Duration = Duration::from_secs(3);
/// A PC silent for this long no longer counts in the vote…
const ABSENT: Duration = Duration::from_secs(5);
/// …and for this long, is no longer waited for.
const GONE: Duration = Duration::from_secs(60);
/// A PC this many entries behind does not start voting.
const CLOSE: u64 = 50;

fn invalid(e: postcard::Error) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidData, e)
}

pub type Reply = Pin<Box<dyn Future<Output = std::io::Result<Vec<u8>>> + Send>>;

/// Carries bytes to `Replica::answer` on another PC, and its answer back.
pub trait Peers: Send + Sync + 'static {
    fn call(&self, to: &PcInfo, body: Vec<u8>) -> Reply;
}

pub struct Replica {
    raft: Raft,
    id: NodeId,
    race: String,
    db: SqlitePool,
    journal: Journal,
    /// The leadership under which this PC has checked that it has everything.
    checked: Mutex<Option<Lead>>,
    /// Since when this PC leads.
    since: Mutex<Option<(Lead, Instant)>>,
}

pub(crate) fn random_id() -> anyhow::Result<u64> {
    getrandom::u64().map_err(|e| anyhow::anyhow!("{e}"))
}

impl Replica {
    /// Opens a new race with what this database holds: this PC leads, alone for now. `journal` is
    /// the file of the race before, replaced.
    pub async fn create(db: SqlitePool, journal: &Path, me: PcInfo, peers: Arc<dyn Peers>) -> anyhow::Result<Replica> {
        remove_journal(journal)?;
        let race = format!("{:016x}{:016x}", random_id()?, random_id()?);
        let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
        sqlx::query("UPDATE races SET last_index = (SELECT applied_index FROM replica) WHERE last_index IS NULL").execute(&mut *tx).await?;
        sqlx::query("INSERT INTO races (id, opened_at, opened_by) VALUES ($1, $2, $3)").bind(&race).bind(now_ms()).bind(&me.name).execute(&mut *tx).await?;
        sqlx::query("UPDATE replica SET applied = NULL, applied_index = -1, applied_at = NULL, membership = NULL").execute(&mut *tx).await?;
        tx.commit().await?;
        let r = Self::open(db, journal, me.clone(), peers).await?;
        r.raft.initialize(BTreeMap::from([(r.id, me)])).await?;
        let end = Instant::now() + WRITE;
        while r.ready().await.is_none() {
            if Instant::now() > end {
                bail!("this PC does not lead its own race");
            }
            sleep(Duration::from_millis(10)).await;
        }
        Ok(r)
    }

    /// Goes on with the race that this database is in, with its journal or, just after a copy, a
    /// new one.
    pub async fn open(db: SqlitePool, journal: &Path, me: PcInfo, peers: Arc<dyn Peers>) -> anyhow::Result<Replica> {
        let race: String = sqlx::query_scalar("SELECT id FROM races ORDER BY n DESC LIMIT 1").fetch_optional(&db).await?.context("no race in this database")?;
        let journal = Journal::open(journal).await?;
        let id = match journal.owner().await? {
            Some((of, id)) if of == race => id,
            Some(_) => {
                journal.close().await;
                bail!("the journal is that of another race");
            }
            None => {
                let id = random_id()?;
                journal.set_owner(&race, id).await?;
                id
            }
        };
        let config = Config {
            // A busy home connection answers late: a shorter wait would change hosts for nothing.
            heartbeat_interval: 500,
            election_timeout_min: 2000,
            election_timeout_max: 4000,
            max_payload_entries: 64,
            snapshot_policy: SnapshotPolicy::Never,
            max_in_snapshot_log_to_keep: u64::MAX,
            enable_pre_vote: Some(true),
            // A host that comes back would ask for the votes at once, and make the new one step down.
            enable_leader_restore: Some(false),
            ..Config::default()
        };
        let config = Arc::new(config.validate()?);
        let links = wire::Links { race: race.clone(), peers };
        tracing::info!(name = %me.name, node = id, "race opened on this PC");
        let raft = Raft::new(id, config, links, journal.clone(), Machine::new(db.clone())).await?;
        Ok(Replica { raft, id, race, db, journal, checked: Mutex::default(), since: Mutex::default() })
    }

    pub fn id(&self) -> NodeId {
        self.id
    }

    pub fn race(&self) -> &str {
        &self.race
    }

    /// Answers what another PC sent with `Peers::call`.
    pub async fn answer(&self, body: &[u8]) -> Vec<u8> {
        wire::answer(&self.raft, &self.race, self.id, body).await
    }

    /// The leadership of this PC, if it leads and the majority still answers it.
    fn lead(&self) -> Option<Lead> {
        let leader = self.raft.as_leader().ok()?;
        let alone = self.voters() == [self.id];
        let heard = leader.last_quorum_acked().is_some_and(|t| t.elapsed() < ALONE);
        (alone || heard).then(|| leader.to_committed_leader_id())
    }

    /// True while this PC is the one that answers for the race.
    pub fn serves(&self) -> bool {
        self.lead().is_some()
    }

    /// Makes sure that this PC leads and has applied everything that was confirmed.
    pub(crate) async fn ready(&self) -> Option<Lead> {
        let lead = self.lead()?;
        if *self.checked.lock().unwrap() == Some(lead) {
            return Some(lead);
        }
        let all = async {
            self.raft.ensure_linearizable(ReadPolicy::ReadIndex).await.ok()?;
            // Also what this PC wrote without knowing whether it was confirmed.
            let last = self.raft.metrics().borrow_watched().last_log_index;
            self.raft.wait(None).applied_index_at_least(last, "all applied").await.ok()
        };
        timeout(WRITE, all).await.ok()??;
        *self.checked.lock().unwrap() = Some(lead);
        Some(lead)
    }

    /// Returns once the majority has the batch and this database holds it. After `Unavailable`,
    /// it may still be confirmed later.
    pub(crate) async fn write(&self, lead: Lead, batch: Vec<Stmt>) -> Result<Vec<u64>, StoreError> {
        let (responder, done) = ProgressResponder::complete_only();
        self.raft.write(Command { at_ms: now_ms(), batch }).with_leader(lead).responder(responder).await.map_err(|_| StoreError::Unavailable)?;
        match timeout(WRITE, done).await {
            Ok(Ok(Ok(w))) => match w.data {
                Applied::Done(changed) => Ok(changed),
                Applied::Refused(why) => Err(StoreError::Db(sqlx::Error::Protocol(why))),
                Applied::Nothing => Err(StoreError::Unavailable),
            },
            _ => {
                *self.checked.lock().unwrap() = None;
                Err(StoreError::Unavailable)
            }
        }
    }

    pub fn voters(&self) -> Vec<NodeId> {
        self.raft.metrics().borrow_watched().membership_config.voter_ids().collect()
    }

    /// Each group whose majority is needed. A change of voters takes two steps: until the second one
    /// is confirmed, the race needs the majority of the old voters and that of the new ones.
    fn groups(&self) -> Vec<BTreeSet<NodeId>> {
        let m = self.raft.metrics().borrow_watched().clone();
        let (now, confirmed) = (m.membership_config.get_joint_config(), m.committed_membership_config.get_joint_config());
        now.iter().chain(confirmed).cloned().collect()
    }

    /// The PCs of the race, this one included.
    pub fn pcs(&self) -> Vec<(NodeId, PcInfo)> {
        let m = self.raft.metrics().borrow_watched().clone();
        m.membership_config.nodes().map(|(id, pc)| (*id, pc.clone())).collect()
    }

    /// The last entry of this PC's journal, or -1.
    pub fn last_index(&self) -> i64 {
        self.raft.metrics().borrow_watched().last_log_index.map_or(-1, |i| i as i64)
    }

    /// Whether a PC whose journal ends at `last` can go on with its copy: this one has what follows.
    pub fn follows(&self, last: i64) -> bool {
        last >= self.raft.metrics().borrow_watched().purged.map_or(-1, |p| p.index as i64)
    }

    /// The other PC that leads, if it gave news lately.
    pub fn following(&self) -> Option<PcInfo> {
        let m = self.raft.metrics().borrow_watched().clone();
        let lately = m.last_leader_contact.is_some_and(|t| t.elapsed() < ALONE);
        let id = m.current_leader.filter(|id| lately && *id != self.id)?;
        m.membership_config.get_node(&id).cloned()
    }

    /// Leader: whether every other PC has all the entries.
    pub fn all_have_all(&self) -> bool {
        let last = self.last_index();
        self.others().iter().all(|(_, silent, has)| *silent > ABSENT || *has >= last)
    }

    /// Leader: a PC with a fresh copy, or one that comes back, receives the entries from now on.
    pub async fn join(&self, id: NodeId, pc: PcInfo) -> Result<(), StoreError> {
        // One change at a time: another one may be under way.
        let end = Instant::now() + WRITE;
        while Instant::now() < end {
            if self.pcs().contains(&(id, pc.clone())) {
                return Ok(());
            }
            if self.lead().is_none() {
                break;
            }
            if let Ok(Ok(_)) = timeout(WRITE, self.raft.add_learner(id, pc.clone(), false)).await {
                return Ok(());
            }
            sleep(Duration::from_millis(50)).await;
        }
        Err(StoreError::Unavailable)
    }

    /// Leader: a PC left, or its copy is replaced.
    pub async fn dismiss(&self, id: NodeId) {
        let end = Instant::now() + WRITE;
        while Instant::now() < end && self.lead().is_some() && self.pcs().iter().any(|(i, _)| *i == id) {
            let voters = self.voters();
            let done = if voters.contains(&id) {
                let present: Vec<_> = self.present().into_iter().filter(|p| *p != id).collect();
                self.raft.change_membership(choose(self.id, &voters, &present), true).await.is_ok()
            } else {
                self.raft.change_membership(ChangeMembers::RemoveNodes(BTreeSet::from([id])), true).await.is_ok()
            };
            if !done {
                sleep(Duration::from_millis(50)).await;
            }
        }
    }

    /// How long ago each other PC answered this leader, and the last entry it has.
    fn others(&self) -> Vec<(NodeId, Duration, i64)> {
        let since = self.since.lock().unwrap().as_ref().map_or(Duration::ZERO, |s| s.1.elapsed());
        let m = self.raft.metrics().borrow_watched().clone();
        let heard = |id: &NodeId| m.heartbeat.as_ref().and_then(|h| h.get(id)).and_then(|t| t.as_ref()).map_or(since, |t| t.elapsed());
        let has = |id: &NodeId| m.replication.as_ref().and_then(|r| r.get(id)).and_then(|l| l.as_ref()).map_or(-1, |l| l.index as i64);
        m.membership_config.nodes().map(|(id, _)| *id).filter(|id| *id != self.id).map(|id| (id, heard(&id), has(&id))).collect()
    }

    /// The PCs that can vote now: they answer, and are up to date or vote already.
    fn present(&self) -> Vec<NodeId> {
        let (voters, last) = (self.voters(), self.last_index());
        let ok = |(id, silent, has): &(NodeId, Duration, i64)| *silent < ABSENT && (voters.contains(id) || has + CLOSE as i64 >= last);
        std::iter::once(self.id).chain(self.others().iter().filter(|o| ok(o)).map(|o| o.0)).collect()
    }

    /// To call each second: the leader chooses who votes, according to who is there.
    pub async fn tend(&self) {
        let Some(lead) = self.lead() else {
            *self.since.lock().unwrap() = None;
            return;
        };
        {
            let mut since = self.since.lock().unwrap();
            if since.is_none_or(|s| s.0 != lead) {
                *since = Some((lead, Instant::now()));
            }
        }
        let voters = self.voters();
        let want = choose(self.id, &voters, &self.present());
        // Also a change that stopped after its first step.
        let change = if self.groups().iter().any(|g| *g != want) {
            tracing::info!(from = voters.len(), to = want.len(), "the voting PCs change");
            self.raft.change_membership(want, true)
        } else {
            return self.forget_the_gone().await;
        };
        // A change under way or refused: seen again at the next call.
        let _ = timeout(WRITE, change).await;
    }

    async fn forget_the_gone(&self) {
        let voters = self.voters();
        let gone: BTreeSet<_> = self.others().iter().filter(|(id, silent, _)| *silent > GONE && !voters.contains(id)).map(|o| o.0).collect();
        if !gone.is_empty() {
            let _ = timeout(WRITE, self.raft.change_membership(ChangeMembers::RemoveNodes(gone), true)).await;
        }
    }

    /// Whether another PC would take over if this leader was lost now.
    pub fn can_be_replaced(&self) -> bool {
        let present = self.present();
        let left = |g: &BTreeSet<NodeId>| g.iter().filter(|v| **v != self.id && present.contains(v)).count();
        self.groups().iter().all(|g| left(g) > g.len() / 2)
    }

    /// Leader: makes the most up to date of the other voting PCs lead. False if none can.
    pub async fn hand_over(&self) -> bool {
        let end = Instant::now() + Duration::from_secs(2);
        let to = loop {
            let (voters, present) = (self.voters(), self.present());
            let to = self.others().into_iter().filter(|o| voters.contains(&o.0) && present.contains(&o.0)).max_by_key(|o| o.2);
            let Some((to, ..)) = to else { return false };
            if self.can_be_replaced() {
                break to;
            }
            // The voters are changing: without this PC, the others would stay without a host.
            if Instant::now() > end {
                return false;
            }
            sleep(Duration::from_millis(20)).await;
        };
        if self.raft.trigger().transfer_leader(to).await.is_err() {
            return false;
        }
        let other = |m: &openraft::RaftMetrics<Types>| m.current_leader.is_some_and(|l| l != self.id);
        self.raft.wait(Some(Duration::from_secs(2))).metrics(other, "another PC leads").await.is_ok()
    }

    /// Writes a whole copy of the database in the new file `to`.
    pub async fn copy_to(&self, to: &Path) -> anyhow::Result<()> {
        let to = to.to_str().context("the path of the copy is not Unicode")?;
        sqlx::query("VACUUM INTO $1").bind(to).execute(&self.db).await?;
        Ok(())
    }

    /// The database stays open.
    pub async fn shutdown(&self) {
        let _ = self.raft.shutdown().await;
        self.journal.close().await;
    }
}

/// Who votes among the PCs present: one, three or five, and those who vote already first. With an
/// even number, losing half of them would stop the race.
fn choose(me: NodeId, voters: &[NodeId], present: &[NodeId]) -> BTreeSet<NodeId> {
    let size = match present.len() {
        0..=2 => 1,
        3 | 4 => 3,
        _ => 5,
    };
    let old = present.iter().filter(|p| voters.contains(p));
    let new = present.iter().filter(|p| !voters.contains(p));
    let mut chosen = BTreeSet::from([me]);
    for p in old.chain(new) {
        if chosen.len() < size {
            chosen.insert(*p);
        }
    }
    chosen
}

pub fn remove_journal(journal: &Path) -> std::io::Result<()> {
    for end in ["", "-wal", "-shm"] {
        let mut file = journal.as_os_str().to_owned();
        file.push(end);
        match std::fs::remove_file(PathBuf::from(file)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    Ok(())
}

/// The races a copy went through, and the last entry it has of each.
pub type History = Vec<(String, i64)>;

pub async fn history(db: &SqlitePool) -> sqlx::Result<History> {
    sqlx::query_as("SELECT id, COALESCE(last_index, (SELECT applied_index FROM replica)) FROM races ORDER BY n").fetch_all(db).await
}

/// What this PC's copy is, next to another one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Standing {
    /// The other one has all of it.
    Contained,
    /// It goes further than the other one.
    Newer,
    /// Each has something that the other has not.
    Apart,
}

pub fn compare(mine: &[(String, i64)], theirs: &[(String, i64)]) -> Standing {
    // A race's number is drawn at random, and its first database holds all the races before.
    let holds = |one: &[(String, i64)], other: &[(String, i64)]| match other.last() {
        None => true,
        Some((race, last)) => one.iter().any(|(r, l)| r == race && l >= last),
    };
    match (holds(theirs, mine), holds(mine, theirs)) {
        (true, _) => Standing::Contained,
        (false, true) => Standing::Newer,
        (false, false) => Standing::Apart,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use openraft::StorageError;
    use openraft::testing::log::{StoreBuilder, Suite};
    use tempfile::TempDir;

    struct Build;

    impl StoreBuilder<Types, Journal, Machine, TempDir> for Build {
        async fn build(&self) -> Result<(TempDir, Journal, Machine), StorageError<Types>> {
            let dir = tempfile::tempdir().unwrap();
            let db = crate::db::connect(&dir.path().join("nmfs.db")).await.unwrap();
            let journal = Journal::open(&dir.path().join("journal.db")).await.unwrap();
            Ok((dir, journal, Machine::new(db)))
        }
    }

    /// Its last test installs a snapshot, which never happens here: everything before it passed.
    #[tokio::test(flavor = "multi_thread")]
    async fn the_storage_does_what_openraft_expects() {
        let e = Suite::test_all(Build).await.unwrap_err();
        assert!(e.to_string().contains(NO_SNAPSHOT), "{e}");
    }

    #[test]
    fn an_odd_number_of_present_pcs_votes() {
        let set = |ids: &[u64]| ids.iter().copied().collect::<BTreeSet<_>>();
        assert_eq!(choose(1, &[1], &[1]), set(&[1]));
        assert_eq!(choose(1, &[1], &[1, 2]), set(&[1]));
        assert_eq!(choose(1, &[1, 2, 3], &[1, 2]), set(&[1]));
        assert_eq!(choose(1, &[1], &[1, 2, 3]), set(&[1, 2, 3]));
        assert_eq!(choose(4, &[2, 3, 4], &[4, 1, 2, 3]), set(&[2, 3, 4]), "who votes keeps voting");
        assert_eq!(choose(4, &[2, 3, 4], &[4, 1, 2]), set(&[1, 2, 4]));
        assert_eq!(choose(1, &[1, 2, 3], &[1, 2, 3, 4, 5]).len(), 5);
        assert_eq!(choose(6, &[1, 2, 3, 4, 5, 6], &[6, 1, 2, 3, 4, 5]).len(), 5);
        assert!(choose(6, &[1, 2, 3, 4, 5], &[6, 1, 2, 3, 4, 5]).contains(&6), "the leader votes");
    }

    #[test]
    fn copies_are_compared_by_their_races() {
        let h = |races: &[(&str, i64)]| races.iter().map(|(r, i)| (r.to_string(), *i)).collect::<History>();
        let team = h(&[("spa", 90), ("fuji", 40)]);
        for old in [h(&[]), h(&[("spa", 90)]), h(&[("spa", 12)]), h(&[("spa", 90), ("fuji", 40)]), h(&[("spa", 90), ("fuji", 3)])] {
            assert_eq!(compare(&old, &team), Standing::Contained, "{old:?}");
        }
        assert_eq!(compare(&h(&[("spa", 90), ("fuji", 41)]), &team), Standing::Newer);
        assert_eq!(compare(&h(&[("spa", 90), ("fuji", 40), ("monza", 5)]), &team), Standing::Newer);
        assert_eq!(compare(&h(&[("spa", 95)]), &team), Standing::Apart, "went on alone after the others left");
        assert_eq!(compare(&h(&[("spa", 90), ("monza", 5)]), &team), Standing::Apart);
        assert_eq!(compare(&h(&[("imola", 1)]), &team), Standing::Apart);
        assert_eq!(compare(&team, &h(&[])), Standing::Newer);
    }
}
