//! Race state of one team, without I/O or clock: callers pass `now_ms`.

pub use protocol::{Averages, LapRecord, PresenceEntry, SessionSummary, Stint};
use protocol::{DriverState, LapCompleted, Presence, SessionStarted};
use std::collections::{BTreeMap, BTreeSet};

pub const PRESENCE_TTL_MS: u64 = 15_000;
/// Averages use the last N laps out of the pits that have the value (see `averages`).
pub const AVERAGE_LAPS: usize = 5;
/// Game sessions starting this close together (both times on the server clock) are one session
/// seen by two bridges; a restart later than this is a new session.
const SAME_SESSION_MS: u64 = 30_000;
/// After a server restart the reference is the session id's time, from a bridge PC's clock.
const RESTORED_SESSION_MS: u64 = 120_000;

/// What the team task must persist (`Session`, `Lap`) and broadcast.
#[derive(Debug, Clone, PartialEq)]
pub enum Change {
    ActiveDriver(Option<String>),
    Presence,
    Session(SessionSummary),
    Lap(LapRecord),
}

#[derive(Debug, Clone)]
struct Seen {
    state: DriverState,
    in_game_name: String,
    last_seen_ms: u64,
    /// When this driver last got into the car (Driving or Pit); `None` when out of it.
    in_car_since_ms: Option<u64>,
}

fn in_car(s: DriverState) -> bool {
    matches!(s, DriverState::Driving | DriverState::Pit)
}

/// A new stint starts when the driver changes, or on the lap after a pit lap. Consecutive pit
/// laps (in-lap and out-lap of one stop) start a single stint, at the last of them.
pub fn stints(laps: &[LapRecord]) -> Vec<Stint> {
    let mut out: Vec<Stint> = Vec::new();
    let mut prev: Option<&LapRecord> = None;
    for l in laps {
        let split = match (out.last(), prev) {
            (Some(cur), Some(p)) => cur.driver != l.driver || (p.pit_lap && cur.first_lap < p.lap),
            _ => true,
        };
        if split {
            out.push(Stint { driver: l.driver.clone(), first_lap: l.lap, last_lap: l.lap, laps: 1 });
        } else if let Some(cur) = out.last_mut() {
            cur.last_lap = l.lap;
            cur.laps += 1;
        }
        prev = Some(l);
    }
    out
}

pub struct RaceState {
    team_id: String,
    ttl_ms: u64,
    /// By account name.
    presence: BTreeMap<String, Seen>,
    active: Option<String>,
    session: Option<SessionSummary>,
    /// Ordered by lap number.
    laps: Vec<LapRecord>,
    /// Last session each bridge announced: a bridge announces it before its first presence, so
    /// before it can be active; it is applied when that driver becomes active.
    announced: BTreeMap<String, (SessionSummary, Option<u64>)>,
    /// When the current session started in the game; unknown after a restore.
    game_start_ms: Option<u64>,
    /// Other bridges' ids for the current session: their laps belong to it.
    aliases: BTreeSet<String>,
}

impl RaceState {
    pub fn new(team_id: &str) -> Self {
        Self {
            team_id: team_id.into(),
            ttl_ms: PRESENCE_TTL_MS,
            presence: BTreeMap::new(),
            active: None,
            session: None,
            laps: Vec::new(),
            announced: BTreeMap::new(),
            game_start_ms: None,
            aliases: BTreeSet::new(),
        }
    }

    pub fn with_ttl(mut self, ttl_ms: u64) -> Self {
        self.ttl_ms = ttl_ms;
        self
    }

    /// After a restart: the last session and its laps from the database; presence starts empty.
    pub fn restore(team_id: &str, session: Option<SessionSummary>, mut laps: Vec<LapRecord>) -> Self {
        laps.sort_by_key(|l| l.lap);
        Self { session, laps, ..Self::new(team_id) }
    }

    pub fn team_id(&self) -> &str {
        &self.team_id
    }

    pub fn active_driver(&self) -> Option<&str> {
        self.active.as_deref()
    }

    pub fn session(&self) -> Option<&SessionSummary> {
        self.session.as_ref()
    }

    pub fn laps(&self) -> &[LapRecord] {
        &self.laps
    }

    pub fn presence_entries(&self) -> Vec<PresenceEntry> {
        self.presence
            .iter()
            .map(|(user, s)| PresenceEntry { user: user.clone(), state: s.state, in_game_name: s.in_game_name.clone(), last_seen_ms: s.last_seen_ms })
            .collect()
    }

    /// The driver who got into the car most recently. A driver who stays in the car keeps the
    /// seat until someone else gets in or they get out: no flapping when two bridges report driving.
    fn compute_active(&self) -> Option<String> {
        self.presence.iter().filter_map(|(u, s)| s.in_car_since_ms.map(|t| (t, u))).max().map(|(_, u)| u.clone())
    }

    fn refresh_active(&mut self, changes: &mut Vec<Change>) {
        let next = self.compute_active();
        if next != self.active {
            self.active = next.clone();
            changes.push(Change::ActiveDriver(next.clone()));
            if let Some((s, game_start)) = next.and_then(|u| self.announced.get(&u).cloned()) {
                changes.extend(self.start_session(s, game_start));
            }
        }
    }

    pub fn presence(&mut self, user: &str, p: &Presence, now_ms: u64) -> Vec<Change> {
        let prev_since = self.presence.get(user).and_then(|s| s.in_car_since_ms);
        let in_car_since_ms = if in_car(p.state) { Some(prev_since.unwrap_or(now_ms)) } else { None };
        self.presence.insert(user.into(), Seen { state: p.state, in_game_name: p.driver_name.clone(), last_seen_ms: now_ms, in_car_since_ms });
        let mut changes = vec![Change::Presence];
        self.refresh_active(&mut changes);
        changes
    }

    /// Drops presences not refreshed for more than the TTL.
    pub fn expire(&mut self, now_ms: u64) -> Vec<Change> {
        let ttl = self.ttl_ms;
        let before = self.presence.len();
        self.presence.retain(|_, s| now_ms.saturating_sub(s.last_seen_ms) <= ttl);
        let mut changes = Vec::new();
        if self.presence.len() != before {
            changes.push(Change::Presence);
            self.refresh_active(&mut changes);
        }
        changes
    }

    pub fn remove_user(&mut self, user: &str) -> Vec<Change> {
        let mut changes = Vec::new();
        self.announced.remove(user);
        if self.presence.remove(user).is_some() {
            changes.push(Change::Presence);
            self.refresh_active(&mut changes);
        }
        changes
    }

    fn is_active(&self, user: &str) -> bool {
        self.active.as_deref() == Some(user)
    }

    /// Only a readable id of this team: the id names the team that owns the session row.
    pub fn session_started(&mut self, user: &str, s: &SessionStarted, now_ms: u64) -> Vec<Change> {
        let Some((_, _, unix)) = crate::session_id::parse(&s.session_id).filter(|(team, ..)| *team == self.team_id) else {
            return Vec::new();
        };
        let summary = SessionSummary { session_id: s.session_id.clone(), kind: s.kind, track: s.track.clone(), started_at_ms: unix * 1000 };
        let game_start = s.elapsed_s.filter(|e| e.is_finite() && *e >= 0.0).map(|e| now_ms.saturating_sub((e * 1000.0) as u64));
        self.announced.insert(user.into(), (summary.clone(), game_start));
        if !self.is_active(user) {
            return Vec::new();
        }
        self.start_session(summary, game_start).into_iter().collect()
    }

    /// Each bridge names the game session itself: another bridge's name for the current session
    /// (same kind and track, game start within SAME_SESSION_MS) becomes an alias, not a new session.
    fn start_session(&mut self, s: SessionSummary, game_start: Option<u64>) -> Option<Change> {
        if let Some(cur) = &self.session {
            if cur.session_id == s.session_id || self.aliases.contains(&s.session_id) {
                return None;
            }
            let same_start = match (self.game_start_ms, game_start) {
                (Some(a), Some(b)) => a.abs_diff(b) <= SAME_SESSION_MS,
                // Restored after a server restart, game start unknown: the announced session must
                // have started by the time the restored one was first seen, not a later race.
                (None, Some(b)) => b <= cur.started_at_ms + RESTORED_SESSION_MS,
                (_, None) => false,
            };
            if cur.kind == s.kind && cur.track == s.track && same_start {
                self.aliases.insert(s.session_id);
                self.game_start_ms = self.game_start_ms.or(game_start);
                return None;
            }
        }
        self.session = Some(s.clone());
        self.game_start_ms = game_start;
        self.aliases.clear();
        self.laps.clear();
        Some(Change::Session(s))
    }

    /// The current session's id, when `id` is one of its names.
    pub fn current_session(&self, id: &str) -> Option<&str> {
        self.session.as_ref().map(|s| s.session_id.as_str()).filter(|cur| *cur == id || self.aliases.contains(id))
    }

    pub fn lap_completed(&mut self, user: &str, l: &LapCompleted) -> Vec<Change> {
        let Some(session_id) = self.current_session(&l.session_id).map(str::to_owned) else { return Vec::new() };
        if !self.is_active(user) || l.lap == 0 {
            return Vec::new();
        }
        let Err(at) = self.laps.binary_search_by_key(&l.lap, |x| x.lap) else { return Vec::new() };
        let record = LapRecord {
            session_id,
            lap: l.lap,
            driver: user.into(),
            lap_time: l.lap_time,
            fuel_used: l.fuel_used,
            ve_used: l.ve_used,
            invalidated: l.invalidated,
            pit_lap: l.pit_lap,
            sectors_s: l.sectors_s,
            tyre_wear: l.tyre_wear,
            stationary_s: l.stationary_s,
        };
        self.laps.insert(at, record.clone());
        vec![Change::Lap(record)]
    }

    pub fn stints(&self) -> Vec<Stint> {
        stints(&self.laps)
    }

    /// Each value is the mean over the last [`AVERAGE_LAPS`] laps out of the pits that have it,
    /// valid ones only for lap time: a lap the game deleted still burnt fuel and energy;
    /// `laps_used` is the number of laps behind `fuel_per_lap`.
    pub fn averages(&self) -> Averages {
        let out_of_pits: Vec<&LapRecord> = self.laps.iter().filter(|l| !l.pit_lap).collect();
        let mean = |f: &dyn Fn(&LapRecord) -> Option<f64>| -> (Option<f64>, u32) {
            let vals: Vec<f64> = out_of_pits.iter().rev().filter_map(|l| f(l)).take(AVERAGE_LAPS).collect();
            if vals.is_empty() { (None, 0) } else { (Some(vals.iter().sum::<f64>() / vals.len() as f64), vals.len() as u32) }
        };
        let (fuel_per_lap, laps_used) = mean(&|l| l.fuel_used.filter(|v| v.is_finite()));
        Averages {
            fuel_per_lap,
            ve_per_lap: mean(&|l| l.ve_used.filter(|v| v.is_finite())).0,
            lap_time: mean(&|l| l.lap_time.filter(|v| v.is_finite() && *v > 0.0 && !l.invalidated)).0,
            laps_used,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use protocol::{DriverState, LapCompleted, Presence, SessionKind, SessionStarted};

    const SID: &str = "nmfs_RACE_1000";

    fn presence(state: DriverState) -> Presence {
        Presence { state, driver_name: "in game".into(), vehicle_index: Some(0), session_kind: SessionKind::Race }
    }

    fn started(id: &str) -> SessionStarted {
        SessionStarted { session_id: id.into(), kind: SessionKind::Race, track: "Le Mans".into(), driver_name: "x".into(), elapsed_s: None }
    }

    fn lap(n: u32, time: f64, fuel: Option<f64>) -> LapCompleted {
        LapCompleted { session_id: SID.into(), lap: n, lap_time: Some(time), fuel_used: fuel, ve_used: Some(0.1), invalidated: false, pit_lap: false, sectors_s: [None; 3], tyre_wear: [None; 4], stationary_s: None }
    }

    /// `max` driving, session SID started.
    fn racing() -> RaceState {
        let mut s = RaceState::new("nmfs");
        s.presence("max", &presence(DriverState::Driving), 1_000);
        s.session_started("max", &started(SID), 0);
        s
    }

    #[test]
    fn active_driver_is_latest_to_get_in_the_car() {
        let mut s = RaceState::new("nmfs");
        let c = s.presence("max", &presence(DriverState::Driving), 1_000);
        assert!(c.contains(&Change::ActiveDriver(Some("max".into()))), "{c:?}");
        s.presence("lea", &presence(DriverState::Driving), 2_000);
        assert_eq!(s.active_driver(), Some("lea"), "lea got in last");
        // max keeps reporting Driving: no flapping back.
        let c = s.presence("max", &presence(DriverState::Driving), 3_000);
        assert_eq!(s.active_driver(), Some("lea"));
        assert!(!c.iter().any(|c| matches!(c, Change::ActiveDriver(_))), "{c:?}");
        // Pit counts as in the car and does not reset the order.
        s.presence("lea", &presence(DriverState::Pit), 4_000);
        assert_eq!(s.active_driver(), Some("lea"));
        // lea gets out: max is the only one left in the car.
        let c = s.presence("lea", &presence(DriverState::Idle), 5_000);
        assert_eq!(s.active_driver(), Some("max"));
        assert!(c.contains(&Change::ActiveDriver(Some("max".into()))));
    }

    #[test]
    fn spectate_and_idle_never_active() {
        let mut s = RaceState::new("nmfs");
        s.presence("max", &presence(DriverState::Spectate), 1_000);
        s.presence("lea", &presence(DriverState::Idle), 1_000);
        assert_eq!(s.active_driver(), None);
        assert_eq!(s.presence_entries().len(), 2);
    }

    #[test]
    fn presence_expires_after_15s() {
        let mut s = RaceState::new("nmfs");
        s.presence("max", &presence(DriverState::Driving), 1_000);
        assert!(s.expire(16_000).is_empty(), "exactly 15 s is still alive");
        let c = s.expire(16_001);
        assert!(c.contains(&Change::ActiveDriver(None)) && c.contains(&Change::Presence), "{c:?}");
        assert!(s.presence_entries().is_empty());
    }

    #[test]
    fn remove_user_clears_active() {
        let mut s = racing();
        assert!(s.remove_user("max").contains(&Change::ActiveDriver(None)));
    }

    #[test]
    fn lap_record_keeps_sectors() {
        let mut s = racing();
        let sectors = [Some(30.0), Some(35.0), Some(35.0)];
        let wear = [Some(0.9), Some(0.88), Some(0.91), None];
        let c = s.lap_completed("max", &LapCompleted { sectors_s: sectors, tyre_wear: wear, stationary_s: Some(24.5), ..lap(1, 100.0, Some(3.0)) });
        assert!(matches!(&c[..], [Change::Lap(l)] if l.sectors_s == sectors && l.tyre_wear == wear && l.stationary_s == Some(24.5)), "{c:?}");
    }

    #[test]
    fn laps_only_from_active_driver() {
        let mut s = racing();
        s.presence("lea", &presence(DriverState::Spectate), 1_000);
        assert!(s.lap_completed("lea", &lap(1, 210.0, Some(3.0))).is_empty());
        assert!(s.session_started("lea", &started("nmfs_RACE_2000"), 0).is_empty());
        assert_eq!(s.session().unwrap().session_id, SID);
        let c = s.lap_completed("max", &lap(1, 210.0, Some(3.0)));
        assert!(matches!(&c[..], [Change::Lap(l)] if l.driver == "max" && l.lap == 1), "{c:?}");
    }

    #[test]
    fn session_announced_before_first_presence_starts_when_driver_gets_in() {
        let mut s = RaceState::new("nmfs");
        assert!(s.session_started("max", &started(SID), 0).is_empty(), "not active yet");
        let c = s.presence("max", &presence(DriverState::Driving), 1_000);
        assert!(c.iter().any(|c| matches!(c, Change::Session(x) if x.session_id == SID)), "{c:?}");
        assert!(matches!(&s.lap_completed("max", &lap(1, 210.0, Some(3.0)))[..], [Change::Lap(_)]));
        // Reported again while still driving: no restart, laps kept.
        assert!(!s.presence("max", &presence(DriverState::Driving), 2_000).iter().any(|c| matches!(c, Change::Session(_))));
        assert_eq!(s.laps().len(), 1);
    }

    fn started_after(id: &str, elapsed_s: f64) -> SessionStarted {
        SessionStarted { elapsed_s: Some(elapsed_s), ..started(id) }
    }

    fn lap_of(id: &str, n: u32) -> LapCompleted {
        LapCompleted { session_id: id.into(), ..lap(n, 210.0, Some(3.0)) }
    }

    #[test]
    fn driver_swap_keeps_the_session() {
        let mut s = RaceState::new("nmfs");
        // Game session started at 900 000 ms, seen by both bridges with their own ids.
        s.session_started("max", &started_after("nmfs_RACE_1000", 100.0), 1_000_000);
        s.presence("max", &presence(DriverState::Driving), 1_000_000);
        s.lap_completed("max", &lap_of("nmfs_RACE_1000", 1));
        s.session_started("lea", &started_after("nmfs_RACE_1300", 400.0), 1_300_000);
        let c = s.presence("lea", &presence(DriverState::Driving), 1_400_000);
        assert_eq!(s.active_driver(), Some("lea"));
        assert!(!c.iter().any(|c| matches!(c, Change::Session(_))), "{c:?}");
        let c = s.lap_completed("lea", &lap_of("nmfs_RACE_1300", 2));
        assert!(matches!(&c[..], [Change::Lap(l)] if l.session_id == "nmfs_RACE_1000" && l.driver == "lea"), "{c:?}");
        s.presence("lea", &presence(DriverState::Idle), 1_500_000);
        let c = s.presence("max", &presence(DriverState::Driving), 1_500_000);
        assert!(!c.iter().any(|c| matches!(c, Change::Session(_))), "{c:?}");
        assert_eq!(s.session().unwrap().session_id, "nmfs_RACE_1000");
        assert_eq!(s.laps().len(), 2);
    }

    #[test]
    fn restart_on_same_track_is_a_new_session() {
        let mut s = RaceState::new("nmfs");
        s.session_started("max", &started_after("nmfs_RACE_1000", 100.0), 1_000_000);
        s.presence("max", &presence(DriverState::Driving), 1_000_000);
        s.lap_completed("max", &lap_of("nmfs_RACE_1000", 1));
        let c = s.session_started("max", &started_after("nmfs_RACE_2000", 5.0), 2_000_000);
        assert!(c.iter().any(|c| matches!(c, Change::Session(x) if x.session_id == "nmfs_RACE_2000")), "{c:?}");
        assert!(s.laps().is_empty());
    }

    #[test]
    fn restart_a_minute_after_the_start_is_a_new_session() {
        // Game started at 900 000 ms; restarted at 960 000 ms, announced 5 s later.
        let mut s = RaceState::new("nmfs");
        s.session_started("max", &started_after("nmfs_RACE_910", 10.0), 910_000);
        s.presence("max", &presence(DriverState::Driving), 910_000);
        let c = s.session_started("max", &started_after("nmfs_RACE_965", 5.0), 965_000);
        assert!(c.iter().any(|c| matches!(c, Change::Session(x) if x.session_id == "nmfs_RACE_965")), "{c:?}");
    }

    #[test]
    fn restored_session_continues_on_same_kind_and_track() {
        let restored = SessionSummary { session_id: "nmfs_RACE_1000".into(), kind: SessionKind::Race, track: "Le Mans".into(), started_at_ms: 1_000_000 };
        let mut s = RaceState::restore("nmfs", Some(restored), vec![]);
        s.session_started("max", &started_after("nmfs_RACE_5000", 4000.0), 5_000_000);
        let c = s.presence("max", &presence(DriverState::Driving), 5_000_000);
        assert!(!c.iter().any(|c| matches!(c, Change::Session(_))), "{c:?}");
        assert!(matches!(&s.lap_completed("max", &lap_of("nmfs_RACE_5000", 7))[..], [Change::Lap(l)] if l.session_id == "nmfs_RACE_1000"));
    }

    #[test]
    fn restored_old_session_does_not_absorb_a_later_race() {
        let restored = SessionSummary { session_id: "nmfs_RACE_1000".into(), kind: SessionKind::Race, track: "Le Mans".into(), started_at_ms: 1_000_000 };
        let mut s = RaceState::restore("nmfs", Some(restored), vec![]);
        // Same track a week later: its game start is long after the restored session was seen.
        s.session_started("max", &started_after("nmfs_RACE_605000", 10.0), 605_000_000);
        let c = s.presence("max", &presence(DriverState::Driving), 605_000_000);
        assert!(c.iter().any(|c| matches!(c, Change::Session(x) if x.session_id == "nmfs_RACE_605000")), "{c:?}");
    }

    #[test]
    fn duplicate_lap_ignored() {
        let mut s = racing();
        s.lap_completed("max", &lap(1, 210.0, Some(3.0)));
        assert!(s.lap_completed("max", &lap(1, 999.0, Some(9.0))).is_empty());
        assert_eq!(s.laps().len(), 1);
        assert_eq!(s.laps()[0].lap_time, Some(210.0));
    }

    #[test]
    fn lap_of_other_session_is_ignored() {
        let mut s = racing();
        s.session_started("max", &started("nmfs_RACE_2000"), 0);
        let late = lap(7, 210.0, Some(3.0)); // SID: the previous session
        assert!(s.lap_completed("max", &late).is_empty());
        assert!(s.laps().is_empty());
    }

    #[test]
    fn new_session_resets_laps() {
        let mut s = racing();
        s.lap_completed("max", &lap(1, 210.0, Some(3.0)));
        let c = s.session_started("max", &started("nmfs_RACE_2000"), 0);
        assert!(matches!(&c[..], [Change::Session(x)] if x.session_id == "nmfs_RACE_2000" && x.started_at_ms == 2_000_000), "{c:?}");
        assert!(s.laps().is_empty());
        assert!(s.session_started("max", &started("nmfs_RACE_2000"), 0).is_empty(), "same session again: no change");
    }

    #[test]
    fn stint_splits_on_driver_change_and_after_pit_lap() {
        let mut s = racing();
        for n in 1..=3 {
            s.lap_completed("max", &lap(n, 210.0, Some(3.0)));
        }
        // In-lap 4 and out-lap 5 both see the pits: one stop, the new stint starts at the out-lap.
        s.lap_completed("max", &LapCompleted { pit_lap: true, ..lap(4, 240.0, Some(3.0)) });
        s.lap_completed("max", &LapCompleted { pit_lap: true, fuel_used: None, ..lap(5, 250.0, None) });
        s.lap_completed("max", &lap(6, 210.0, Some(3.0)));
        s.presence("lea", &presence(DriverState::Driving), 9_000);
        s.lap_completed("lea", &lap(7, 211.0, Some(3.1)));
        let stints: Vec<_> = s.stints().into_iter().map(|t| (t.driver, t.first_lap, t.last_lap, t.laps)).collect();
        assert_eq!(stints, vec![("max".into(), 1, 4, 4), ("max".into(), 5, 6, 2), ("lea".into(), 7, 7, 1)]);
    }

    #[test]
    fn averages_skip_pit_invalid_and_null_but_fuel_keeps_invalid() {
        let mut s = racing();
        s.lap_completed("max", &lap(1, 200.0, Some(9.0))); // oldest valid: outside the last 5 for lap time
        s.lap_completed("max", &lap(2, 210.0, Some(2.0)));
        s.lap_completed("max", &LapCompleted { pit_lap: true, ..lap(3, 300.0, Some(1.0)) });
        s.lap_completed("max", &LapCompleted { invalidated: true, ..lap(4, 100.0, Some(1.0)) });
        s.lap_completed("max", &lap(5, 212.0, None));
        s.lap_completed("max", &lap(6, 214.0, Some(4.0)));
        s.lap_completed("max", &lap(7, 216.0, Some(3.0)));
        s.lap_completed("max", &lap(8, 218.0, Some(3.0)));
        let a = s.averages();
        // Valid laps: 1, 2, 5, 6, 7, 8. Lap time over the last 5: 2, 5, 6, 7, 8.
        assert_eq!(a.lap_time, Some((210.0 + 212.0 + 214.0 + 216.0 + 218.0) / 5.0));
        // Fuel over the last 5 laps out of the pits that have a value, deleted lap 4 included: 2, 4, 6, 7, 8.
        assert_eq!(a.fuel_per_lap, Some((2.0 + 1.0 + 4.0 + 3.0 + 3.0) / 5.0));
        assert_eq!(a.laps_used, 5);
        assert!((a.ve_per_lap.unwrap() - 0.1).abs() < 1e-9);
    }

    #[test]
    fn consumption_averages_keep_laps_the_game_deleted() {
        // A lap over track limits burnt real fuel and energy; only its time is void.
        let mut s = racing();
        s.lap_completed("max", &lap(1, 200.0, Some(2.0)));
        s.lap_completed("max", &LapCompleted { invalidated: true, lap_time: None, ve_used: Some(0.3), ..lap(2, 0.0, Some(4.0)) });
        let a = s.averages();
        assert_eq!((a.fuel_per_lap, a.laps_used, a.lap_time), (Some(3.0), 2, Some(200.0)));
        assert!((a.ve_per_lap.unwrap() - 0.2).abs() < 1e-9, "{:?}", a.ve_per_lap);
    }

    #[test]
    fn averages_null_without_valid_lap() {
        let mut s = racing();
        assert_eq!(s.averages(), Averages::default());
        s.lap_completed("max", &LapCompleted { pit_lap: true, ..lap(1, 300.0, Some(1.0)) });
        assert_eq!(s.averages().fuel_per_lap, None);
        assert_eq!(s.averages().laps_used, 0);
    }

    #[test]
    fn restore_rebuilds_stints_and_averages() {
        let mut live = racing();
        for n in 1..=3 {
            live.lap_completed("max", &lap(n, 210.0, Some(3.0)));
        }
        let restored = RaceState::restore("nmfs", live.session().cloned(), live.laps().to_vec());
        assert_eq!(restored.stints(), live.stints());
        assert_eq!(restored.averages(), live.averages());
        assert_eq!(restored.active_driver(), None, "presence is live only");
    }

    #[test]
    fn session_of_other_team_is_ignored() {
        let mut s = RaceState::new("nmfs");
        s.presence("max", &presence(DriverState::Driving), 1_000);
        assert!(s.session_started("max", &started("other_RACE_1000"), 0).is_empty());
        assert!(s.session_started("max", &started("unreadable"), 0).is_empty());
        assert!(s.session().is_none());
    }
}
