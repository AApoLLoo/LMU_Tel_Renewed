//! Driver state, session changes and lap completion, tracked frame by frame.

use crate::convert::{compound, cstr, finite, scoring_for, session_kind};
use lmu_reader::Snapshot;
use lmu_reader::bindings::VehicleScoringInfoV01;
use protocol::{DriverState, Field, LapCompleted, RunStarted, SessionKind, SessionStarted};
use std::collections::HashMap;

/// Below this, a fuel or energy change is treated as noise.
const EPSILON: f64 = 0.01;

#[derive(Debug, Default, PartialEq)]
pub struct RaceEvents {
    pub presence_state: DriverState,
    pub session_started: Option<SessionStarted>,
    pub lap_completed: Option<LapCompleted>,
    /// Without its setup, which comes from the game's REST API.
    pub run_started: Option<RunStarted>,
}

/// Beyond this lap distance, the first lap seen started before the bridge was watching.
const MID_LAP_M: f64 = 100.0;
/// How long a finished lap waits for scoring to count it, in seconds.
const SCORING_WAIT_S: u64 = 3;
/// Below this speed (m/s) in the pits, the car counts as stopped in its box.
const STOPPED_MS: f64 = 0.5;
/// A longer gap between two frames (pause, game alt-tabbed) is not counted as time stopped.
const MAX_FRAME_GAP_S: f64 = 1.0;

struct LapState {
    number: i32,
    start_fuel: f64,
    start_ve: f64,
    pit: bool,
    invalid: bool,
    /// Started before the bridge saw it: its consumption is unknown.
    partial: bool,
    /// Scoring's lap count seen during the lap: it goes up once scoring has counted the lap.
    scoring_laps: i16,
    /// Seconds stopped in the pits during the lap (session clock).
    stopped_s: f64,
}

/// A finished lap waiting for scoring (updated less often than telemetry) to give its time.
struct PendingLap {
    lap: LapCompleted,
    scoring_laps: i16,
    deadline: u64,
}

pub struct RaceTracker {
    team_id: String,
    /// (raw LMU session type, session id)
    session: Option<(i32, String)>,
    lap: Option<LapState>,
    pending: Option<PendingLap>,
    /// Stopped in the pits since the last run: leaving them starts another one.
    stopped_in_pits: bool,
    /// Session clock (`mCurrentET`) of the previous frame.
    last_et: Option<f64>,
}

/// A lap scoring has counted. LMU deletes the time of a lap over track limits (-1),
/// and telemetry's mLapInvalidated never says so.
fn scored(lap: LapCompleted, scor: Option<&VehicleScoringInfoV01>) -> LapCompleted {
    let lap_time = scor.map(|s| s.mLastLapTime).filter(|t| *t > 0.0);
    let sectors_s = match scor {
        Some(s) if lap_time.is_some() => crate::convert::sectors(s.mLastSector1, s.mLastSector2, s.mLastLapTime),
        _ => [None; 3],
    };
    LapCompleted { invalidated: lap.invalidated || (lap_time.is_none() && !lap.pit_lap), lap_time, sectors_s, ..lap }
}

fn kind_tag(k: SessionKind) -> &'static str {
    match k {
        SessionKind::Test => "TEST",
        SessionKind::Practice => "PRACTICE",
        SessionKind::Qualify => "QUALIFY",
        SessionKind::Warmup => "WARMUP",
        SessionKind::Race => "RACE",
    }
}

impl RaceTracker {
    pub fn new(team_id: String) -> Self {
        Self { team_id, session: None, lap: None, pending: None, stopped_in_pits: false, last_et: None }
    }

    pub fn session_id(&self) -> Option<&str> {
        self.session.as_ref().map(|s| s.1.as_str())
    }

    pub fn update(&mut self, snap: &Snapshot, now_unix: u64) -> RaceEvents {
        let info = snap.scoring_info();
        let telem = snap.player_index().and_then(|i| snap.telemetry(i));
        let scor = telem.and_then(|t| scoring_for(snap, t.mID));

        let own = scor.is_some_and(|s| s.mIsPlayer && s.mControl == 0);
        let stopped = telem.is_some_and(|t| {
            let [vx, vy, vz] = { t.mLocalVel }.xyz();
            (vx * vx + vy * vy + vz * vz).sqrt() < STOPPED_MS
        });
        let presence_state = match (telem, scor) {
            (None, _) => DriverState::Spectate,
            (Some(t), s) => {
                let live = info.mInRealtime || t.mIgnitionStarter > 0;
                match s {
                    Some(s) if own && live && s.mInPits => DriverState::Pit,
                    _ if own && live => DriverState::Driving,
                    _ => DriverState::Idle,
                }
            }
        };

        let et = finite(info.mCurrentET);
        let lap_now = telem.map(|t| t.mLapNumber);
        let went_back = matches!((&self.lap, lap_now), (Some(l), Some(n)) if n < l.number);
        let mut session_started = None;
        if self.session.as_ref().is_none_or(|(raw, _)| *raw != info.mSession) || went_back {
            let kind = session_kind(info.mSession);
            let id = format!("{}_{}_{}", self.team_id, kind_tag(kind), now_unix);
            let driver_name = scor.map(|s| cstr(&{ s.mDriverName })).unwrap_or_else(|| cstr(&{ info.mPlayerName }));
            // A restart seen through the lap number before scoring resets its clock: the clock is the old session's.
            let elapsed_s = et.filter(|e| *e >= 0.0 && !(went_back && self.last_et.is_some_and(|p| *e >= p)));
            session_started = Some(SessionStarted { session_id: id.clone(), kind, track: cstr(&{ info.mTrackName }), driver_name, elapsed_s });
            self.session = Some((info.mSession, id));
            self.lap = None;
        }

        let scoring_laps = scor.map(|s| s.mTotalLaps);
        let mut lap_completed = None;
        if let Some(p) = self.pending.take() {
            if scoring_laps.is_some_and(|n| n > p.scoring_laps) {
                lap_completed = Some(scored(p.lap, scor.as_ref()));
            } else if now_unix >= p.deadline {
                lap_completed = Some(p.lap);
            } else {
                self.pending = Some(p);
            }
        }
        if let Some(t) = telem {
            let (fuel, ve, lap) = (t.mFuel, t.mVirtualEnergy as f64, t.mLapNumber);
            let in_pits = scor.is_some_and(|s| s.mInPits);
            let wear = { t.mWheel }.map(|w| finite(w.mWear));
            let fresh = || LapState {
                number: lap,
                start_fuel: fuel,
                start_ve: ve,
                pit: in_pits,
                invalid: t.mLapInvalidated,
                partial: false,
                scoring_laps: scoring_laps.unwrap_or(-1),
                stopped_s: 0.0,
            };
            match &mut self.lap {
                Some(l) if lap > l.number => {
                    let pit_lap = l.pit || in_pits || fuel > l.start_fuel + EPSILON || ve > l.start_ve + EPSILON;
                    let used = |start: f64, end: f64| (!pit_lap && !l.partial).then_some(start - end).filter(|d| *d > EPSILON);
                    let done = LapCompleted {
                        session_id: self.session.as_ref().map(|s| s.1.clone()).unwrap_or_default(),
                        lap: l.number.max(0) as u32,
                        lap_time: None,
                        fuel_used: used(l.start_fuel, fuel),
                        ve_used: used(l.start_ve, ve),
                        invalidated: l.invalid,
                        pit_lap,
                        sectors_s: [None; 3],
                        tyre_wear: wear,
                        stationary_s: (l.stopped_s > 0.0).then_some(l.stopped_s),
                    };
                    let counted = scoring_laps.is_some_and(|n| n > l.scoring_laps);
                    if counted {
                        lap_completed = Some(scored(done, scor.as_ref()));
                    } else {
                        // At most one lap waits: a lap takes far longer than SCORING_WAIT_S.
                        self.pending = Some(PendingLap { lap: done, scoring_laps: l.scoring_laps, deadline: now_unix + SCORING_WAIT_S });
                    }
                    *l = LapState { invalid: false, ..fresh() };
                }
                Some(l) => {
                    l.pit |= in_pits;
                    l.invalid |= t.mLapInvalidated;
                    let dt = et.zip(self.last_et).map(|(now, prev)| now - prev).filter(|d| *d > 0.0 && *d <= MAX_FRAME_GAP_S);
                    if in_pits && stopped {
                        l.stopped_s += dt.unwrap_or(0.0);
                    }
                    if let Some(n) = scoring_laps {
                        l.scoring_laps = l.scoring_laps.max(n);
                    }
                }
                None => {
                    let partial = scor.is_some_and(|s| s.mLapDist > MID_LAP_M);
                    self.lap = Some(LapState { partial, ..fresh() });
                }
            }
        }

        let mut run_started = None;
        if let Some((t, s)) = telem.zip(scor) {
            if s.mInPits {
                self.stopped_in_pits |= stopped;
            } else if std::mem::take(&mut self.stopped_in_pits) && own {
                run_started = Some(RunStarted {
                    session_id: self.session.as_ref().map(|s| s.1.clone()).unwrap_or_default(),
                    first_lap: t.mLapNumber.max(0) as u32,
                    vehicle: cstr(&{ s.mVehicleName }),
                    class: cstr(&{ s.mVehicleClass }),
                    compound: compound(&t),
                    fuel_l: finite(t.mFuel),
                    wetness: finite(info.mAvgPathWetness),
                    setup: Vec::new(),
                    left_s: et,
                });
            }
        }

        self.last_et = et;
        RaceEvents { presence_state, session_started, lap_completed, run_started }
    }
}

/// Laps since each car last left the pits.
#[derive(Default)]
pub struct StintTracker {
    cars: HashMap<i32, (Option<u32>, bool)>,
}

impl StintTracker {
    pub fn apply(&mut self, field: &mut Field) {
        for v in &mut field.vehicles {
            let laps = v.laps.unwrap_or(0);
            // A car seen for the first time without stops has been out since the start; otherwise unknown.
            let (exit_lap, was_in_pits) = self.cars.entry(v.id).or_insert(((v.pit_stops == 0).then_some(0), v.in_pits));
            if *was_in_pits && !v.in_pits {
                *exit_lap = Some(laps);
            }
            if exit_lap.is_some_and(|e| laps < e) {
                *exit_lap = Some(0);
            }
            *was_in_pits = v.in_pits;
            v.stint_laps = exit_lap.map(|e| laps - e);
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use lmu_reader::testing::SnapBuilder;
    use protocol::{DriverState, Field, FieldVehicle};

    fn tracker() -> RaceTracker {
        RaceTracker::new("nmfs-24h".into())
    }

    #[test]
    fn first_frame_starts_session() {
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(1).set_info(|i| i.mCurrentET = 120.0);
        let ev = tracker().update(&b.snapshot(), 1_765_400_000);
        let s = ev.session_started.unwrap();
        assert_eq!(s.session_id, "nmfs-24h_RACE_1765400000");
        assert_eq!(s.elapsed_s, Some(120.0));
        assert!(ev.lap_completed.is_none());
    }

    #[test]
    fn lap_completed_with_fuel() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(3).fuel(50.0);
        t.update(&b.snapshot(), 1);
        b.lap(4).fuel(47.0);
        let ev = t.update(&b.snapshot(), 2);
        let lap = ev.lap_completed.unwrap();
        assert_eq!(lap.lap, 3);
        assert_eq!(lap.fuel_used, Some(3.0));
        assert!(!lap.pit_lap);
        assert!(ev.session_started.is_none());
    }

    #[test]
    fn refuel_lap_has_no_fuel_used() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(3).fuel(50.0);
        t.update(&b.snapshot(), 1);
        b.lap(4).fuel(80.0);
        let lap = t.update(&b.snapshot(), 2).lap_completed.unwrap();
        assert_eq!(lap.fuel_used, None);
        assert!(lap.pit_lap);
    }

    #[test]
    fn pit_visit_marks_pit_lap() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(3).fuel(50.0);
        t.update(&b.snapshot(), 1);
        b.in_pits(true);
        t.update(&b.snapshot(), 1);
        b.in_pits(false).lap(4).fuel(49.0);
        let lap = t.update(&b.snapshot(), 2).lap_completed.unwrap();
        assert!(lap.pit_lap);
        assert_eq!(lap.fuel_used, None);
    }

    #[test]
    fn lap_time_from_scoring_when_ready() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(3).fuel(50.0);
        t.update(&b.snapshot(), 1);
        b.lap(4).fuel(47.0).set_scoring(0, |v| {
            v.mLastLapTime = 211.442;
            v.mTotalLaps = 4;
        });
        assert_eq!(t.update(&b.snapshot(), 2).lap_completed.unwrap().lap_time, Some(211.442));
    }

    #[test]
    fn lap_time_waits_for_scoring_to_count_the_lap() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(3).fuel(50.0);
        t.update(&b.snapshot(), 1);
        // Telemetry crossed the line, scoring still shows the lap count and time of before.
        b.lap(4).fuel(47.0).set_scoring(0, |v| {
            v.mTotalLaps = 3;
            v.mLastLapTime = 199.0;
        });
        assert!(t.update(&b.snapshot(), 2).lap_completed.is_none(), "scoring not updated yet");
        b.set_scoring(0, |v| {
            v.mTotalLaps = 4;
            v.mLastLapTime = 211.442;
        });
        let lap = t.update(&b.snapshot(), 2).lap_completed.unwrap();
        assert_eq!((lap.lap, lap.lap_time, lap.fuel_used), (3, Some(211.442), Some(3.0)));
    }

    #[test]
    fn lap_counted_without_time_is_invalidated() {
        // LMU deletes the time of a lap over track limits (mLastLapTime -1); telemetry's flag stays false.
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(3).fuel(50.0);
        t.update(&b.snapshot(), 1);
        b.lap(4).fuel(47.0).set_scoring(0, |v| {
            v.mTotalLaps = 4;
            v.mLastLapTime = -1.0;
        });
        let lap = t.update(&b.snapshot(), 2).lap_completed.unwrap();
        assert_eq!((lap.lap_time, lap.invalidated, lap.fuel_used), (None, true, Some(3.0)));
        // Same once a lap waited for scoring.
        b.lap(5).fuel(44.0).set_scoring(0, |v| v.mTotalLaps = 4);
        assert!(t.update(&b.snapshot(), 3).lap_completed.is_none());
        b.set_scoring(0, |v| v.mTotalLaps = 5);
        assert!(t.update(&b.snapshot(), 3).lap_completed.unwrap().invalidated);
    }

    #[test]
    fn lap_carries_tyre_wear_and_time_stopped_in_the_box() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        let et = |b: &mut SnapBuilder, s: f64| {
            b.set_info(|i| i.mCurrentET = s);
        };
        b.session(10, false).lap(3).fuel(50.0).speed_ms(50.0);
        et(&mut b, 100.0);
        t.update(&b.snapshot(), 1);
        // 10 s stopped in the box, then pulling away.
        b.in_pits(true).speed_ms(0.0);
        for s in 101..=110 {
            et(&mut b, s as f64);
            t.update(&b.snapshot(), 2);
        }
        b.speed_ms(20.0);
        et(&mut b, 111.0);
        t.update(&b.snapshot(), 2);
        b.lap(4).fuel(80.0).set_telem(0, |t| t.mWheel.iter_mut().for_each(|w| w.mWear = 0.8));
        et(&mut b, 112.0);
        let lap = t.update(&b.snapshot(), 3).lap_completed.unwrap();
        assert!(lap.pit_lap);
        assert!((lap.stationary_s.unwrap() - 10.0).abs() < 1e-9, "{:?}", lap.stationary_s);
        assert_eq!(lap.tyre_wear, [Some(0.8); 4]);
        // A lap without a stop has no stationary time.
        b.in_pits(false).speed_ms(50.0).lap(5);
        et(&mut b, 300.0);
        assert_eq!(t.update(&b.snapshot(), 4).lap_completed.unwrap().stationary_s, None);
    }

    #[test]
    fn counted_lap_carries_its_sectors() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(3).fuel(50.0);
        t.update(&b.snapshot(), 1);
        b.lap(4).fuel(47.0).set_scoring(0, |v| {
            v.mLastLapTime = 100.0;
            v.mLastSector1 = 30.0;
            v.mLastSector2 = 65.0;
        });
        let lap = t.update(&b.snapshot(), 2).lap_completed.unwrap();
        assert_eq!(lap.sectors_s, [Some(30.0), Some(35.0), Some(35.0)]);
        b.lap(5).fuel(44.0).set_scoring(0, |v| v.mLastLapTime = -1.0);
        assert_eq!(t.update(&b.snapshot(), 3).lap_completed.unwrap().sectors_s, [None; 3]);
    }

    #[test]
    fn pit_lap_without_time_is_not_invalidated() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(3).in_pits(true);
        t.update(&b.snapshot(), 1);
        b.in_pits(false).lap(4).set_scoring(0, |v| {
            v.mTotalLaps = 4;
            v.mLastLapTime = -1.0;
        });
        let lap = t.update(&b.snapshot(), 2).lap_completed.unwrap();
        assert_eq!((lap.pit_lap, lap.invalidated), (true, false));
    }

    #[test]
    fn lap_sent_without_time_when_scoring_never_counts_it() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(3);
        t.update(&b.snapshot(), 10);
        b.lap(4).set_scoring(0, |v| v.mTotalLaps = 3);
        assert!(t.update(&b.snapshot(), 10).lap_completed.is_none());
        assert!(t.update(&b.snapshot(), 12).lap_completed.is_none());
        let lap = t.update(&b.snapshot(), 13).lap_completed.unwrap();
        assert_eq!((lap.lap, lap.lap_time), (3, None));
    }

    #[test]
    fn first_lap_seen_mid_lap_has_no_consumption() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(3).fuel(50.0).lap_dist(4000.0);
        t.update(&b.snapshot(), 1);
        b.lap(4).fuel(47.0).lap_dist(10.0);
        let lap = t.update(&b.snapshot(), 2).lap_completed.unwrap();
        assert_eq!((lap.fuel_used, lap.ve_used, lap.pit_lap), (None, None, false));
        b.lap(5).fuel(44.0);
        assert_eq!(t.update(&b.snapshot(), 3).lap_completed.unwrap().fuel_used, Some(3.0), "next lap is whole");
    }

    #[test]
    fn invalidated_seen_during_lap() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(3);
        t.update(&b.snapshot(), 1);
        b.set_telem(0, |x| x.mLapInvalidated = true);
        t.update(&b.snapshot(), 1);
        b.lap(4).set_telem(0, |x| x.mLapInvalidated = false);
        assert!(t.update(&b.snapshot(), 2).lap_completed.unwrap().invalidated);
    }

    #[test]
    fn lap_going_back_starts_new_session() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(12);
        t.update(&b.snapshot(), 1);
        b.lap(0);
        let ev = t.update(&b.snapshot(), 2);
        assert!(ev.session_started.is_some());
        assert!(ev.lap_completed.is_none());
    }

    #[test]
    fn restart_seen_before_the_session_clock_resets_has_no_elapsed_time() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(12).set_info(|i| i.mCurrentET = 2400.0);
        t.update(&b.snapshot(), 1);
        // Telemetry already shows the restart, scoring still has the old session's clock.
        b.lap(0).set_info(|i| i.mCurrentET = 2400.1);
        assert_eq!(t.update(&b.snapshot(), 2).session_started.unwrap().elapsed_s, None);
        b.lap(3).set_info(|i| i.mCurrentET = 300.0);
        t.update(&b.snapshot(), 3);
        b.lap(0).set_info(|i| i.mCurrentET = 1.0);
        assert_eq!(t.update(&b.snapshot(), 4).session_started.unwrap().elapsed_s, Some(1.0), "clock reset: trusted");
    }

    #[test]
    fn session_type_change_starts_new_session() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(5, false).lap(2);
        t.update(&b.snapshot(), 1);
        b.session(10, false);
        let s = t.update(&b.snapshot(), 2).session_started.unwrap();
        assert!(s.session_id.contains("_RACE_"), "{}", s.session_id);
    }

    /// In the garage the game itself holds the car.
    fn garage(b: &mut SnapBuilder) {
        b.in_pits(true).speed_ms(0.0).set_scoring(0, |v| {
            v.mControl = 1;
            v.mInGarageStall = true;
        });
    }

    /// Out of the garage, along the pit lane: still in the pits.
    fn pit_lane(b: &mut SnapBuilder) {
        b.in_pits(true).speed_ms(16.0).set_scoring(0, |v| {
            v.mControl = 0;
            v.mInGarageStall = false;
        });
    }

    fn name(s: &str) -> impl Iterator<Item = std::os::raw::c_char> {
        s.bytes().map(|b| b as std::os::raw::c_char)
    }

    #[test]
    fn run_starts_when_leaving_pits() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(1, false).lap(0).fuel(86.0).set_info(|i| i.mAvgPathWetness = 0.02);
        b.set_scoring(0, |v| {
            v.mVehicleName.iter_mut().zip(name("NMFS #59")).for_each(|(a, c)| *a = c);
            v.mVehicleClass.iter_mut().zip(name("GT3")).for_each(|(a, c)| *a = c);
        });
        b.set_telem(0, |v| {
            v.mFrontTireCompoundName.iter_mut().zip(name("Medium")).for_each(|(a, c)| *a = c);
            v.mRearTireCompoundName.iter_mut().zip(name("Medium")).for_each(|(a, c)| *a = c);
        });
        garage(&mut b);
        let id = t.update(&b.snapshot(), 1).session_started.unwrap().session_id;
        b.speed_ms(0.0).set_scoring(0, |v| v.mControl = 0);
        assert_eq!(t.update(&b.snapshot(), 2).run_started, None, "still in the garage");
        pit_lane(&mut b);
        assert_eq!(t.update(&b.snapshot(), 3).run_started, None, "still in the pit lane");
        b.in_pits(false).speed_ms(50.0).fuel(85.9).set_info(|i| i.mCurrentET = 4.0);
        assert_eq!(
            t.update(&b.snapshot(), 4).run_started,
            Some(RunStarted {
                session_id: id,
                first_lap: 0,
                vehicle: "NMFS #59".into(),
                class: "GT3".into(),
                compound: Some("Medium".into()),
                fuel_l: Some(85.9),
                wetness: Some(0.02),
                setup: Vec::new(),
                left_s: Some(4.0),
            })
        );
        assert_eq!(t.update(&b.snapshot(), 5).run_started, None, "once");
    }

    #[test]
    fn run_starts_after_a_stop_on_the_lap_that_leaves_the_pits() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(6).fuel(64.0).speed_ms(50.0);
        t.update(&b.snapshot(), 1);
        b.in_pits(true).speed_ms(0.0);
        t.update(&b.snapshot(), 2);
        // The box is before the line, the end of the pit lane after it.
        b.speed_ms(16.0).fuel(80.0).lap(7);
        t.update(&b.snapshot(), 3);
        b.in_pits(false);
        let run = t.update(&b.snapshot(), 4).run_started.unwrap();
        assert_eq!((run.first_lap, run.fuel_l), (7, Some(80.0)));
    }

    #[test]
    fn run_starts_again_after_escape_to_garage() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(1, false).lap(2).fuel(50.0).speed_ms(50.0);
        t.update(&b.snapshot(), 1);
        garage(&mut b);
        t.update(&b.snapshot(), 2);
        pit_lane(&mut b);
        b.fuel(20.0);
        t.update(&b.snapshot(), 3);
        b.in_pits(false).speed_ms(50.0);
        let run = t.update(&b.snapshot(), 4).run_started.unwrap();
        assert_eq!((run.first_lap, run.fuel_l), (2, Some(20.0)));
    }

    #[test]
    fn driving_through_pit_lane_is_one_run() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false).lap(3).speed_ms(50.0);
        t.update(&b.snapshot(), 1);
        pit_lane(&mut b);
        t.update(&b.snapshot(), 2);
        b.in_pits(false).speed_ms(50.0);
        assert_eq!(t.update(&b.snapshot(), 3).run_started, None);
    }

    #[test]
    fn only_the_player_car_counts() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.vehicles(2).session(1, false).lap(1).speed_ms(50.0).set_scoring(1, |v| v.mInPits = true);
        t.update(&b.snapshot(), 1);
        b.set_scoring(1, |v| v.mInPits = false);
        assert_eq!(t.update(&b.snapshot(), 2).run_started, None, "another car");
        garage(&mut b);
        t.update(&b.snapshot(), 3);
        b.in_pits(false).speed_ms(50.0);
        assert_eq!(t.update(&b.snapshot(), 4).run_started, None, "the game drives it out");
        b.set_scoring(0, |v| v.mControl = 0);
        assert_eq!(t.update(&b.snapshot(), 5).run_started, None, "taken over on the track");
    }

    #[test]
    fn driver_states() {
        let mut t = tracker();
        let mut b = SnapBuilder::new();
        b.session(10, false);
        assert_eq!(t.update(&b.snapshot(), 1).presence_state, DriverState::Driving);
        b.in_pits(true);
        assert_eq!(t.update(&b.snapshot(), 1).presence_state, DriverState::Pit);
        b.in_pits(false).set_scoring(0, |v| v.mControl = 1);
        assert_eq!(t.update(&b.snapshot(), 1).presence_state, DriverState::Idle);
        b.no_player();
        assert_eq!(t.update(&b.snapshot(), 1).presence_state, DriverState::Spectate);
    }

    #[test]
    fn stint_laps_reset_after_pit() {
        let mut s = StintTracker::default();
        let mut f = Field { vehicles: vec![FieldVehicle { id: 7, laps: Some(10), ..FieldVehicle::default() }], ..Field::default() };
        s.apply(&mut f);
        assert_eq!(f.vehicles[0].stint_laps, Some(10));
        f.vehicles[0].in_pits = true;
        s.apply(&mut f);
        f.vehicles[0].in_pits = false;
        f.vehicles[0].laps = Some(11);
        s.apply(&mut f);
        f.vehicles[0].laps = Some(14);
        s.apply(&mut f);
        assert_eq!(f.vehicles[0].stint_laps, Some(3));
    }
}
