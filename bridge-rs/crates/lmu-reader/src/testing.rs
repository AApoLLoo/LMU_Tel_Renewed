//! Test helpers: build shared-memory frames in code (feature `testing`).

use crate::bindings::*;
use crate::snapshot::Snapshot;

/// Builds a `SharedMemoryObjectOut` with scoring and telemetry update events set.
pub struct SnapBuilder {
    obj: Box<SharedMemoryObjectOut>,
    player: usize,
}

impl Default for SnapBuilder {
    fn default() -> Self {
        Self::new()
    }
}

impl SnapBuilder {
    pub fn new() -> Self {
        // SAFETY: every field of the LMU structs is plain data; all-zero is a valid value.
        let mut obj: Box<SharedMemoryObjectOut> = unsafe { Box::new_zeroed().assume_init() };
        obj.generic.events[0] = SharedMemoryEvent_SME_UPDATE_SCORING;
        obj.generic.events[1] = SharedMemoryEvent_SME_UPDATE_TELEMETRY;
        obj.scoring.scoringInfo.mInRealtime = true;
        obj.scoring.scoringInfo.mGamePhase = 5;
        let mut b = Self { obj, player: 0 };
        b.player(0);
        b
    }

    /// Number of vehicles in both telemetry and scoring.
    pub fn vehicles(&mut self, n: usize) -> &mut Self {
        self.obj.telemetry.activeVehicles = n as u8;
        self.obj.scoring.scoringInfo.mNumVehicles = n as i32;
        self
    }

    pub fn player(&mut self, idx: usize) -> &mut Self {
        self.player = idx;
        let n = (idx + 1).max(self.obj.telemetry.activeVehicles as usize);
        self.vehicles(n);
        self.obj.telemetry.playerHasVehicle = true;
        self.obj.telemetry.playerVehicleIdx = idx as u8;
        for (i, v) in self.obj.scoring.vehScoringInfo.iter_mut().enumerate() {
            v.mIsPlayer = i == idx;
            v.mID = i as i32;
            v.mPlace = (i + 1) as u8;
        }
        for (i, t) in self.obj.telemetry.telemInfo.iter_mut().enumerate() {
            t.mID = i as i32;
        }
        self
    }

    pub fn no_player(&mut self) -> &mut Self {
        self.obj.telemetry.playerHasVehicle = false;
        self
    }

    /// `kind_raw` is LMU's `mSession`; paused sets game phase 9 (paused).
    pub fn session(&mut self, kind_raw: i32, paused: bool) -> &mut Self {
        self.obj.scoring.scoringInfo.mSession = kind_raw;
        self.obj.scoring.scoringInfo.mGamePhase = if paused { 9 } else { 5 };
        self
    }

    pub fn lap(&mut self, n: i32) -> &mut Self {
        let p = self.player;
        self.obj.telemetry.telemInfo[p].mLapNumber = n;
        self.obj.scoring.vehScoringInfo[p].mTotalLaps = n.max(0) as i16;
        self
    }

    pub fn fuel(&mut self, l: f64) -> &mut Self {
        self.obj.telemetry.telemInfo[self.player].mFuel = l;
        self
    }

    pub fn in_pits(&mut self, v: bool) -> &mut Self {
        self.obj.scoring.vehScoringInfo[self.player].mInPits = v;
        self
    }

    pub fn speed_ms(&mut self, v: f64) -> &mut Self {
        self.obj.telemetry.telemInfo[self.player].mLocalVel = TelemVect3::from_xyz([0.0, 0.0, -v]);
        self
    }

    pub fn steering(&mut self, v: f64) -> &mut Self {
        self.obj.telemetry.telemInfo[self.player].mFilteredSteering = v;
        self
    }

    pub fn lap_dist(&mut self, m: f64) -> &mut Self {
        self.obj.scoring.vehScoringInfo[self.player].mLapDist = m;
        self
    }

    pub fn set_telem(&mut self, idx: usize, f: impl FnOnce(&mut TelemInfoV01)) -> &mut Self {
        f(&mut self.obj.telemetry.telemInfo[idx]);
        self
    }

    pub fn set_scoring(&mut self, idx: usize, f: impl FnOnce(&mut VehicleScoringInfoV01)) -> &mut Self {
        f(&mut self.obj.scoring.vehScoringInfo[idx]);
        self
    }

    pub fn set_info(&mut self, f: impl FnOnce(&mut ScoringInfoV01)) -> &mut Self {
        f(&mut self.obj.scoring.scoringInfo);
        self
    }

    pub fn raw(&mut self) -> &mut SharedMemoryObjectOut {
        &mut self.obj
    }

    pub fn build(&self) -> Box<SharedMemoryObjectOut> {
        let mut b: Box<SharedMemoryObjectOut> = unsafe { Box::new_zeroed().assume_init() };
        *b = *self.obj;
        b
    }

    pub fn snapshot(&self) -> Snapshot {
        let mut s = Snapshot::new();
        s.apply_frame(&self.obj);
        s
    }
}
