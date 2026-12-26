//! Links from PC to PC, encrypted, and direct unless both drivers accept a relay: what a team race
//! and the Paddock have in common.

pub(crate) mod code;
pub(crate) mod http;
pub(crate) mod mesh;
pub(crate) mod proxy;

pub use code::{Invite, Kind};

use iroh::endpoint::Connection;
use serde::Serialize;
use std::time::{Duration, Instant};
use ts_rs::TS;

pub(crate) const CONNECT_WAIT: Duration = Duration::from_secs(20);
/// Time the two PCs have to find a direct way: nothing is sent before.
pub(crate) const DIRECT_WAIT: Duration = Duration::from_secs(20);
/// A link that stays indirect longer than this is cut.
pub(crate) const INDIRECT_MAX: Duration = Duration::from_secs(5);
pub(crate) const RETRY: Duration = Duration::from_secs(3);
pub(crate) const TICK: Duration = Duration::from_secs(1);
pub(crate) const HELLO_LIMIT: usize = 64 * 1024;

pub(crate) const NOT_DIRECT: &str = "Pas de liaison directe possible entre vos deux connexions Internet : allumez « Relais de secours » sur les deux PC, dans Réglages";

#[derive(Serialize, TS, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LinkState {
    Connecting,
    Direct,
    /// Through a public relay, which cannot read what goes through it.
    Relayed,
    /// The two connections do not let each other through; tried again now and then.
    NotDirect,
}

/// A name as shown: another driver chose it, so its length and characters are checked.
pub fn clean_name(raw: &str) -> String {
    raw.chars().filter(|c| !c.is_control()).collect::<String>().trim().chars().take(32).collect()
}

pub(crate) fn is_direct(conn: &Connection) -> Option<Duration> {
    conn.paths().iter().find(|p| p.is_selected() && p.is_ip()).map(|p| p.rtt())
}

/// By whatever way the link takes.
pub(crate) fn rtt(conn: &Connection) -> Option<Duration> {
    conn.paths().iter().find(|p| p.is_selected()).map(|p| p.rtt())
}

/// False once `end` is past, or the link closed.
pub(crate) async fn wait_direct(conn: &Connection, end: Instant) -> bool {
    let direct = async {
        while is_direct(conn).is_none() {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    tokio::select! {
        r = tokio::time::timeout_at(end.into(), direct) => r.is_ok(),
        _ = conn.closed() => false,
    }
}

/// What the other end said when it closed.
pub(crate) fn closed_with(conn: &Connection) -> Option<u32> {
    match conn.close_reason()? {
        iroh::endpoint::ConnectionError::ApplicationClosed(c) => u32::try_from(c.error_code.into_inner()).ok(),
        _ => None,
    }
}
