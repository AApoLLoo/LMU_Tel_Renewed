//! A team race held by several PCs, linked in memory.

use nmfs_server::db;
use nmfs_server::replica::{PcInfo, Peers, Replica, Reply};
use nmfs_server::store::{Stmt, Store, StoreError, now_ms};
use sqlx::{Row, SqlitePool};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tempfile::TempDir;
use tokio::task::JoinHandle;
use tokio::time::{Instant, sleep};

#[derive(Default)]
struct Net {
    pcs: Mutex<HashMap<String, Arc<Replica>>>,
    cut: Mutex<HashSet<String>>,
    /// The last thing said to each PC.
    said: Mutex<HashMap<String, Vec<u8>>>,
}

struct Links(Arc<Net>, String);

impl Peers for Links {
    fn call(&self, to: &PcInfo, body: Vec<u8>) -> Reply {
        let (net, me, to) = (self.0.clone(), self.1.clone(), to.pc.clone());
        Box::pin(async move {
            let off = || std::io::Error::other("off");
            if [&me, &to].iter().any(|pc| net.cut.lock().unwrap().contains(*pc)) {
                return Err(off());
            }
            let pc = net.pcs.lock().unwrap().get(&to).cloned().ok_or_else(off)?;
            net.said.lock().unwrap().insert(to, body.clone());
            Ok(pc.answer(&body).await)
        })
    }
}

struct Pc {
    name: String,
    net: Arc<Net>,
    dir: PathBuf,
    db: SqlitePool,
    replica: Arc<Replica>,
    store: Store,
    tending: JoinHandle<()>,
}

struct Table {
    net: Arc<Net>,
    dir: TempDir,
}

impl Table {
    fn new() -> Table {
        Table { net: Arc::default(), dir: tempfile::tempdir().unwrap() }
    }

    fn info(name: &str) -> PcInfo {
        PcInfo { pc: name.into(), name: name.into(), addr: String::new() }
    }

    fn seat(&self, name: &str, dir: PathBuf, db: SqlitePool, replica: Replica) -> Pc {
        let replica = Arc::new(replica);
        self.net.pcs.lock().unwrap().insert(name.into(), replica.clone());
        let r = replica.clone();
        let tending = tokio::spawn(async move {
            loop {
                r.tend().await;
                sleep(Duration::from_millis(200)).await;
            }
        });
        Pc { name: name.into(), net: self.net.clone(), dir, store: Store::replicated(db.clone(), replica.clone()), db, replica, tending }
    }

    async fn hosts(&self, name: &str) -> Pc {
        let dir = self.dir.path().join(name);
        std::fs::create_dir_all(&dir).unwrap();
        let db = db::connect(&dir.join("nmfs.db")).await.unwrap();
        let links = Arc::new(Links(self.net.clone(), name.into()));
        let replica = Replica::create(db.clone(), &dir.join("journal.db"), Self::info(name), links).await.unwrap();
        let pc = self.seat(name, dir, db, replica);
        pc.store.write(vec![team("t")]).await.unwrap();
        pc
    }

    /// With a whole copy of the leader's database, like a PC never seen, or gone too long.
    async fn copies(&self, name: &str, leader: &Pc) -> Pc {
        let dir = self.dir.path().join(format!("{name}-{}", now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        leader.replica.copy_to(&dir.join("nmfs.db")).await.unwrap();
        let pc = self.sits(name, dir).await;
        leader.replica.join(pc.replica.id(), Self::info(name)).await.unwrap();
        pc
    }

    /// With what its folder holds.
    async fn sits(&self, name: &str, dir: PathBuf) -> Pc {
        let db = db::connect(&dir.join("nmfs.db")).await.unwrap();
        let links = Arc::new(Links(self.net.clone(), name.into()));
        let replica = Replica::open(db.clone(), &dir.join("journal.db"), Self::info(name), links).await.unwrap();
        self.seat(name, dir, db, replica)
    }
}

impl Pc {
    async fn off(self) -> PathBuf {
        self.net.pcs.lock().unwrap().remove(&self.name);
        self.tending.abort();
        self.replica.shutdown().await;
        self.db.close().await;
        self.dir
    }

    async fn says(&self, text: &str) -> Result<Vec<u64>, StoreError> {
        let line = Stmt::new("INSERT INTO chat_messages (team_id, author, text, at) VALUES ('t', $1, $2, $3)");
        self.store.write(vec![line.bind(&self.name).bind(text).bind(now_ms())]).await
    }

    async fn heard(&self) -> Vec<String> {
        sqlx::query_scalar("SELECT text FROM chat_messages ORDER BY id").fetch_all(&self.db).await.unwrap()
    }

    /// Every value of every table.
    async fn dump(&self) -> Vec<String> {
        let mut all = Vec::new();
        let tables: Vec<String> = sqlx::query_scalar("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> '_sqlx_migrations' ORDER BY name").fetch_all(&self.db).await.unwrap();
        for t in tables {
            let columns: Vec<String> = sqlx::query_scalar("SELECT 'quote(' || name || ')' FROM pragma_table_info($1)").bind(&t).fetch_all(&self.db).await.unwrap();
            let sql = format!("SELECT {} AS line FROM {t} ORDER BY 1", columns.join(" || ',' || "));
            let rows = sqlx::query(sqlx::AssertSqlSafe(sql)).fetch_all(&self.db).await.unwrap();
            all.extend(rows.iter().map(|r| format!("{t}: {}", r.get::<String, _>("line"))));
        }
        all
    }
}

fn team(id: &str) -> Stmt {
    Stmt::new("INSERT INTO teams (id, created_at) VALUES ($1, $2)").bind(id).bind(now_ms())
}

async fn until(what: &str, mut ok: impl AsyncFnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(20);
    while !ok().await {
        assert!(Instant::now() < end, "never: {what}");
        sleep(Duration::from_millis(50)).await;
    }
}

/// And the change is confirmed: a host lost in the middle of it is not replaced.
async fn three_vote(pcs: &[&Pc]) {
    until("three PCs vote", async || pcs.iter().any(|p| p.replica.serves() && p.replica.voters().len() == 3 && p.replica.can_be_replaced())).await;
}

/// The one that answers for the race.
async fn host<'a>(pcs: &[&'a Pc]) -> &'a Pc {
    until("one host", async || pcs.iter().filter(|p| p.replica.serves()).count() == 1).await;
    pcs.iter().find(|p| p.replica.serves()).unwrap()
}

async fn same_copies(pcs: &[&Pc]) {
    until("the same copies", async || {
        let first = pcs[0].dump().await;
        for p in &pcs[1..] {
            if p.dump().await != first {
                return false;
            }
        }
        true
    })
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_isolated_host_confirms_nothing() {
    let table = Table::new();
    let a = table.hosts("a").await;
    let b = table.copies("b", &a).await;
    let c = table.copies("c", &a).await;
    three_vote(&[&a]).await;
    a.says("avant").await.unwrap();

    table.net.cut.lock().unwrap().insert("a".into());
    assert!(matches!(a.says("dans le vide").await, Err(StoreError::Unavailable)));
    until("the lone host stops answering", async || !a.replica.serves()).await;
    let new = host(&[&b, &c]).await;
    new.says("après").await.unwrap();

    table.net.cut.lock().unwrap().clear();
    same_copies(&[&a, &b, &c]).await;
    assert_eq!(a.heard().await, ["avant", "après"]);
    assert!(!a.replica.serves(), "the old host follows the new one");
}

#[tokio::test(flavor = "multi_thread")]
async fn copies_are_identical_after_takeovers() {
    let table = Table::new();
    let a = table.hosts("a").await;
    let b = table.copies("b", &a).await;
    let c = table.copies("c", &a).await;
    let mut pcs = vec![a, b, c];
    for round in 0..2 {
        three_vote(&pcs.iter().collect::<Vec<_>>()).await;
        let leads = pcs.iter().position(|p| p.replica.serves()).unwrap();
        pcs[leads].says(&format!("tour {round}")).await.unwrap();
        // Refused the same way everywhere, and nothing of it stays.
        let refused = pcs[leads].store.write(vec![team("u"), team("t")]).await;
        assert!(matches!(refused, Err(StoreError::Db(_))), "{refused:?}");

        let gone = pcs.remove(leads);
        let (name, dir) = (gone.name.clone(), gone.off().await);
        host(&pcs.iter().collect::<Vec<_>>()).await.says(&format!("reprise {round}")).await.unwrap();
        pcs.push(table.sits(&name, dir).await);
    }
    same_copies(&pcs.iter().collect::<Vec<_>>()).await;
    assert_eq!(pcs[0].heard().await, ["tour 0", "reprise 0", "tour 1", "reprise 1"]);
    let teams: i64 = sqlx::query_scalar("SELECT count(*) FROM teams").fetch_one(&pcs[0].db).await.unwrap();
    assert_eq!(teams, 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_late_pc_gets_a_new_copy() {
    let table = Table::new();
    let a = table.hosts("a").await;
    let b = table.copies("b", &a).await;
    let c = table.copies("c", &a).await;
    three_vote(&[&a]).await;
    let (id, last) = (c.replica.id(), c.replica.last_index());
    assert!(a.replica.follows(last), "it only has a few entries to catch up");
    c.off().await;
    let to_old_c = table.net.said.lock().unwrap()["c"].clone();
    for i in 0..5 {
        a.says(&format!("sans c {i}")).await.unwrap();
    }
    let d = table.copies("d", &a).await;
    until("d votes in place of c", async || a.replica.voters().len() == 3 && a.replica.voters().contains(&d.replica.id()) && a.replica.can_be_replaced()).await;
    a.off().await;
    if host(&[&b, &d]).await.name == "b" {
        assert!(b.replica.hand_over().await);
    }
    let new = host(&[&b, &d]).await;
    assert_eq!(new.name, "d");
    assert!(!new.replica.follows(last), "it started from a copy: it does not have the entries that c lacks");
    new.replica.dismiss(id).await;
    assert!(new.replica.pcs().iter().all(|(i, _)| *i != id));
    let c = table.copies("c", new).await;
    let answer = String::from_utf8_lossy(&c.replica.answer(&to_old_c).await).into_owned();
    assert!(answer.contains("old copy"), "what was meant for its old number is not for the new one: {answer}");
    new.says("c est là").await.unwrap();
    same_copies(&[new, &c]).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_host_that_leaves_hands_over_at_once() {
    let table = Table::new();
    let a = table.hosts("a").await;
    assert!(!a.replica.hand_over().await, "nobody else");
    let b = table.copies("b", &a).await;
    let c = table.copies("c", &a).await;
    three_vote(&[&a]).await;
    let start = Instant::now();
    assert!(a.replica.hand_over().await);
    assert!(start.elapsed() < Duration::from_secs(1), "faster than an election: {:?}", start.elapsed());
    a.off().await;
    host(&[&b, &c]).await.says("sans a").await.unwrap();
}

/// Without a pause: a change of voters lasts a few milliseconds here.
async fn at_once(what: &str, mut ok: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(20);
    while !ok() {
        assert!(Instant::now() < end, "never: {what}");
        tokio::task::yield_now().await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_host_said_replaceable_can_be_lost_at_once() {
    let table = Table::new();
    let a = table.hosts("a").await;
    let b = table.copies("b", &a).await;
    let c = table.copies("c", &a).await;
    at_once("a can be replaced", || a.replica.can_be_replaced()).await;
    table.net.cut.lock().unwrap().insert("a".into());
    host(&[&b, &c]).await.says("sans a").await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn an_old_host_that_comes_back_does_not_disturb_the_new_one() {
    // Between two PCs that ask for the same turn, the greater number wins: the old host has it here.
    let (table, a, b, c) = loop {
        let table = Table::new();
        let a = table.hosts("a").await;
        let b = table.copies("b", &a).await;
        let c = table.copies("c", &a).await;
        if a.replica.id() > b.replica.id().max(c.replica.id()) {
            break (table, a, b, c);
        }
    };
    until("a can be replaced", async || a.replica.can_be_replaced()).await;
    let dir = a.off().await;
    let new = host(&[&b, &c]).await;
    new.says("sans a").await.unwrap();
    let a = table.sits("a", dir).await;
    let end = Instant::now() + Duration::from_secs(5);
    while Instant::now() < end {
        assert!(new.replica.serves(), "the race stopped when the old host came back");
        sleep(Duration::from_millis(20)).await;
    }
    same_copies(&[new, &a]).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_host_that_leaves_while_the_voters_change_hands_over() {
    let table = Table::new();
    let a = table.hosts("a").await;
    let b = table.copies("b", &a).await;
    let c = table.copies("c", &a).await;
    at_once("the voters change", || a.replica.voters().len() > 1).await;
    assert!(a.replica.hand_over().await);
    a.off().await;
    host(&[&b, &c]).await.says("sans a").await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_change_of_voters_cut_midway_is_finished() {
    let table = Table::new();
    let a = table.hosts("a").await;
    let _b = table.copies("b", &a).await;
    let _c = table.copies("c", &a).await;
    at_once("the voters change", || a.replica.voters().len() > 1).await;
    a.tending.abort();
    until("the change is finished", async || {
        a.replica.tend().await;
        a.replica.can_be_replaced()
    })
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn two_pcs_do_not_need_each_other() {
    let table = Table::new();
    let a = table.hosts("a").await;
    let b = table.copies("b", &a).await;
    a.says("à deux").await.unwrap();
    same_copies(&[&a, &b]).await;
    b.off().await;
    a.says("seul").await.unwrap();
    let dir = a.off().await;
    let a = table.sits("a", dir).await;
    until("the host is back", async || a.replica.serves()).await;
    a.says("de retour").await.unwrap();
    assert_eq!(a.heard().await, ["à deux", "seul", "de retour"]);
}
