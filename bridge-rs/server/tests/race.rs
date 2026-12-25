//! A PC's seat in a team race: its copy, its account, what it answers.

mod common;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::Request;
use common::temp_dir;
use nmfs_server::race::{self, Enter, Entered, Reading, Seat, SeatConfig};
use nmfs_server::replica::{PcInfo, Peers, Reply, Standing};
use serde_json::{Value, json};
use std::path::Path;
use std::sync::Arc;
use tower::ServiceExt;

struct Nobody;

impl Peers for Nobody {
    fn call(&self, _: &PcInfo, _: Vec<u8>) -> Reply {
        Box::pin(async { Err(std::io::Error::other("nobody")) })
    }
}

fn info(name: &str) -> PcInfo {
    PcInfo { pc: format!("pc-{name}"), name: name.into(), addr: String::new() }
}

fn config(dir: &Path, name: &str) -> SeatConfig {
    SeatConfig { dir: dir.into(), me: info(name), peers: Arc::new(Nobody) }
}

async fn hosting(dir: &Path) -> Seat {
    Seat::open(config(dir, "Max")).await.unwrap()
}

fn enter(pc: &str, name: &str) -> Enter {
    Enter { me: PcInfo { pc: pc.into(), name: name.into(), addr: String::new() }, schema: race::schema(), copy: None, history: Vec::new() }
}

async fn ask(router: Router, method: &str, token: &str, path: &str, body: Value) -> (u16, Value) {
    let req = Request::builder().method(method).uri(path).header("authorization", format!("Bearer {token}")).header("content-type", "application/json").body(Body::from(body.to_string())).unwrap();
    let r = router.oneshot(req).await.unwrap();
    let status = r.status().as_u16();
    (status, serde_json::from_slice(&to_bytes(r.into_body(), 100_000).await.unwrap()).unwrap_or(Value::Null))
}

async fn get(router: Router, token: &str, path: &str) -> (u16, Value) {
    ask(router, "GET", token, path, Value::Null).await
}

/// The copy that a PC let in receives, as its own seat.
async fn copied(host: &Seat, dir: &Path, name: &str) -> Seat {
    assert_eq!(host.enter(enter(&format!("pc-{name}"), name)).await, Entered::Copy(Standing::Contained));
    std::fs::create_dir_all(dir).unwrap();
    let new = dir.join("nouvelle.db");
    std::fs::write(&new, host.copy().await.unwrap()).unwrap();
    race::replace(dir, &new, false).await.unwrap();
    Seat::resume(config(dir, name)).await.unwrap()
}

fn back(seat: &Seat, name: &str, history: Vec<(String, i64)>) -> Enter {
    Enter { copy: Some(seat.copy_state()), history, ..enter(&format!("pc-{name}"), name) }
}

#[tokio::test(flavor = "multi_thread")]
async fn each_pc_has_its_account() {
    let dir = temp_dir();
    let host = hosting(dir.path()).await;
    let max = host.pass().await.unwrap();
    assert_eq!((max.username.as_str(), max.team_id.as_str()), ("Max", "equipe"));
    assert_eq!(get(host.router(), &max.token, "/api/my-lineups").await, (200, json!([{ "id": "equipe", "myRole": "leader" }])));

    let lea = copied(&host, &dir.path().join("lea"), "Lea").await;
    let token = lea.pass().await.unwrap().token;
    assert_eq!(get(host.router(), &token, "/api/me").await.0, 200, "signed on one PC, good on all");
    // Renamed, then on another PC: still the same driver.
    host.enter(enter("pc-Lea", "Léa B")).await;
    let members = json!([{ "username": "Léa B", "role": "member" }, { "username": "Max", "role": "leader" }]);
    assert_eq!(get(host.router(), &token, "/api/teams/equipe/members").await, (200, members));
    host.enter(enter("pc-neuf", "Léa B")).await;
    assert_eq!(get(host.router(), &token, "/api/teams/equipe/members").await.1.as_array().unwrap().len(), 2);
    lea.close().await;
    host.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn who_may_enter_and_how() {
    let dir = temp_dir();
    let host = hosting(dir.path()).await;
    let Entered::No(why) = host.enter(enter("pc-x", "max")).await else { panic!("the host's name") };
    assert!(why.contains("déjà pris"), "{why}");
    let Entered::No(why) = host.enter(Enter { schema: 1, ..enter("pc-x", "Tom") }).await else { panic!("another version") };
    assert!(why.contains("version"), "{why}");

    let lea = copied(&host, &dir.path().join("lea"), "Lea").await;
    let history = lea.history().await.unwrap();
    assert_eq!(host.enter(back(&lea, "Lea", history.clone())).await, Entered::Follow);
    assert!(host.pcs().iter().any(|p| p.name == "Lea"));

    // Lea's copy went on by itself: a new race, that this host has never seen.
    lea.close().await;
    let lea = Seat::open(config(&dir.path().join("lea"), "Lea")).await.unwrap();
    let apart = host.enter(back(&lea, "Lea", lea.history().await.unwrap())).await;
    assert_eq!(apart, Entered::Copy(Standing::Newer));
    assert_eq!(lea.enter(back(&host, "Max", host.history().await.unwrap())).await, Entered::Copy(Standing::Contained));
    lea.close().await;
    host.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_pc_that_does_not_host_answers_nothing() {
    let dir = temp_dir();
    let host = hosting(dir.path()).await;
    let token = host.pass().await.unwrap().token;
    host.unhost().await;
    assert_eq!(get(host.router(), &token, "/api/me").await.0, 503, "neither signed out nor out of date");
    host.host().await.unwrap();
    assert_eq!(get(host.router(), &token, "/api/me").await.0, 200);
    host.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_ended_race_stays_readable() {
    let dir = temp_dir();
    let host = hosting(dir.path()).await;
    let token = host.pass().await.unwrap().token;
    assert!(!host.ended().await);
    host.end().await.unwrap();
    assert!(host.ended().await);
    host.close().await;

    let host = Seat::resume(config(dir.path(), "Max")).await.unwrap();
    assert!(host.ended().await);
    assert_eq!(get(host.read_only(), &token, "/api/teams/equipe/sessions").await, (200, json!([])));
    assert_eq!(ask(host.read_only(), "DELETE", &token, "/api/teams/equipe", Value::Null).await.0, 403);
    host.close().await;
}

/// Outside of any race, a copy opens to be read, and says where it stops.
#[tokio::test(flavor = "multi_thread")]
async fn a_copy_is_read_alone() {
    let dir = temp_dir();
    let file = dir.path().join("nmfs.db");
    assert!(Reading::open(&file, "pc-Max").await.is_err());
    assert!(!file.exists(), "nothing is made");
    let host = hosting(dir.path()).await;
    host.enter(enter("pc-Lea", "Lea")).await;
    host.close().await;

    let r = Reading::open(&file, "pc-Lea").await.unwrap();
    assert_eq!((r.pass.username.as_str(), r.stopped_at.is_some()), ("Lea", true));
    assert_eq!(get(r.router.clone(), &r.pass.token, "/api/teams/equipe/sessions").await.0, 200);
    assert_eq!(ask(r.router.clone(), "DELETE", &r.pass.token, "/api/teams/equipe", Value::Null).await.0, 403);
    r.close().await;

    let host = Seat::resume(config(dir.path(), "Max")).await.unwrap();
    while host.host().await.is_err() {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    host.end().await.unwrap();
    host.close().await;
    let r = Reading::open(&file, "pc-unknown").await.unwrap();
    assert_eq!((r.pass.username.as_str(), r.stopped_at), ("Max", None), "whole, and read by whoever is here");
    r.close().await;
}

/// A copy with something of its own is put aside, never lost.
#[tokio::test(flavor = "multi_thread")]
async fn a_replaced_copy_is_kept_when_asked() {
    let (dir, far) = (temp_dir(), temp_dir());
    let mine = hosting(dir.path()).await;
    let races = mine.history().await.unwrap();
    mine.close().await;
    let host = hosting(far.path()).await;
    let new = dir.path().join("nouvelle.db");
    for keep in [true, false] {
        std::fs::write(&new, host.copy().await.unwrap()).unwrap();
        race::replace(dir.path(), &new, keep).await.unwrap();
        assert!(!new.exists());
    }
    assert_eq!(race::peek(dir.path()).await.unwrap().history, host.history().await.unwrap());
    let kept: Vec<_> = std::fs::read_dir(dir.path().join("copies")).unwrap().map(|f| f.unwrap().path()).collect();
    assert_eq!(kept.len(), 1, "{kept:?}");
    let old = nmfs_server::db::connect(&kept[0]).await.unwrap();
    assert_eq!(nmfs_server::replica::history(&old).await.unwrap(), races);
    old.close().await;
    host.close().await;
}
