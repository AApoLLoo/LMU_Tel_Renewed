//! Owned, consistent copy of LMU's shared memory.

use crate::bindings::*;
use crate::{MAX_VEHICLES, ReaderError};
use std::mem::size_of;
use std::ptr::{addr_of, addr_of_mut, copy_nonoverlapping};

const STREAM_CAP: usize = 65536;

/// Owned copy of the shared memory. Fields are read by value only (the structs are packed).
pub struct Snapshot {
    obj: Box<SharedMemoryObjectOut>,
}

// SAFETY: the raw pointers inside (mVehicle, mResultsStream) are never copied from the game nor dereferenced.
unsafe impl Send for Snapshot {}

impl Default for Snapshot {
    fn default() -> Self {
        Self::new()
    }
}

impl Snapshot {
    pub fn new() -> Self {
        // SAFETY: plain C data; all-zero is valid (null pointers, false bools, zero numbers).
        Self { obj: unsafe { Box::new_zeroed().assume_init() } }
    }

    /// Same logic as `CopySharedMemoryObj` in LMU's header: copy only what the frame's events say changed.
    pub fn apply_frame(&mut self, src: &SharedMemoryObjectOut) {
        let dst = &mut *self.obj;
        // SAFETY: all copies are between non-overlapping buffers of the same type, bounded by their capacity.
        unsafe {
            copy_nonoverlapping(addr_of!(src.generic), addr_of_mut!(dst.generic), 1);
            let events = { src.generic.events };
            let has = |e: SharedMemoryEvent| events.contains(&e);
            if has(SharedMemoryEvent_SME_UPDATE_SCORING) {
                copy_nonoverlapping(addr_of!(src.scoring.scoringInfo), addr_of_mut!(dst.scoring.scoringInfo), 1);
                let n = clamp_count(dst.scoring.scoringInfo.mNumVehicles as i64);
                dst.scoring.scoringInfo.mNumVehicles = n as i32;
                copy_nonoverlapping(
                    addr_of!(src.scoring.vehScoringInfo) as *const VehicleScoringInfoV01,
                    addr_of_mut!(dst.scoring.vehScoringInfo) as *mut VehicleScoringInfoV01,
                    n,
                );
                let len = { src.scoring.scoringStreamSize }.min(STREAM_CAP - 1);
                copy_nonoverlapping(
                    addr_of!(src.scoring.scoringStream) as *const u8,
                    addr_of_mut!(dst.scoring.scoringStream) as *mut u8,
                    len,
                );
                dst.scoring.scoringStream[len] = 0;
                dst.scoring.scoringStreamSize = len;
                dst.scoring.scoringInfo.mVehicle = std::ptr::null_mut();
                dst.scoring.scoringInfo.mResultsStream = std::ptr::null_mut();
            }
            if has(SharedMemoryEvent_SME_UPDATE_TELEMETRY) {
                let n = clamp_count(src.telemetry.activeVehicles as i64);
                dst.telemetry.activeVehicles = n as u8;
                dst.telemetry.playerHasVehicle = src.telemetry.playerHasVehicle;
                dst.telemetry.playerVehicleIdx = src.telemetry.playerVehicleIdx;
                copy_nonoverlapping(
                    addr_of!(src.telemetry.telemInfo) as *const TelemInfoV01,
                    addr_of_mut!(dst.telemetry.telemInfo) as *mut TelemInfoV01,
                    n,
                );
            }
            if has(SharedMemoryEvent_SME_ENTER) || has(SharedMemoryEvent_SME_EXIT) || has(SharedMemoryEvent_SME_SET_ENVIRONMENT) {
                copy_nonoverlapping(addr_of!(src.paths), addr_of_mut!(dst.paths), 1);
            }
        }
    }

    pub fn player_index(&self) -> Option<usize> {
        let t = &self.obj.telemetry;
        t.playerHasVehicle.then_some(t.playerVehicleIdx as usize)
    }

    pub fn telemetry(&self, idx: usize) -> Option<TelemInfoV01> {
        (idx < self.obj.telemetry.activeVehicles as usize).then(|| self.obj.telemetry.telemInfo[idx])
    }

    pub fn scoring_info(&self) -> ScoringInfoV01 {
        self.obj.scoring.scoringInfo
    }

    pub fn vehicle_scoring(&self, idx: usize) -> Option<VehicleScoringInfoV01> {
        (idx < self.vehicle_count()).then(|| self.obj.scoring.vehScoringInfo[idx])
    }

    pub fn vehicle_count(&self) -> usize {
        clamp_count(self.obj.scoring.scoringInfo.mNumVehicles as i64)
    }

    pub fn as_bytes(&self) -> &[u8] {
        // SAFETY: the struct is plain data with no padding-sensitive invariants; reading its bytes is fine.
        unsafe { std::slice::from_raw_parts(&*self.obj as *const _ as *const u8, size_of::<SharedMemoryObjectOut>()) }
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, ReaderError> {
        let expected = size_of::<SharedMemoryObjectOut>();
        if bytes.len() != expected {
            return Err(ReaderError::BadSnapshotSize { expected, got: bytes.len() });
        }
        let mut s = Self::new();
        // SAFETY: exact size checked above; destination is a valid owned buffer of that size.
        unsafe { copy_nonoverlapping(bytes.as_ptr(), &mut *s.obj as *mut _ as *mut u8, expected) };
        s.obj.scoring.scoringInfo.mVehicle = std::ptr::null_mut();
        s.obj.scoring.scoringInfo.mResultsStream = std::ptr::null_mut();
        Ok(s)
    }
}

fn clamp_count(n: i64) -> usize {
    n.clamp(0, MAX_VEHICLES as i64) as usize
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::SnapBuilder;

    fn zeroed() -> Box<SharedMemoryObjectOut> {
        unsafe { Box::new_zeroed().assume_init() }
    }

    #[test]
    fn scoring_not_copied_without_event() {
        let mut src = zeroed();
        src.scoring.scoringInfo.mNumVehicles = 3;
        let mut s = Snapshot::new();
        s.apply_frame(&src);
        assert_eq!(s.vehicle_count(), 0);
    }

    #[test]
    fn scoring_copied_with_event() {
        let mut src = zeroed();
        src.generic.events[0] = SharedMemoryEvent_SME_UPDATE_SCORING;
        src.scoring.scoringInfo.mNumVehicles = 3;
        for i in 0..3 {
            src.scoring.vehScoringInfo[i].mPlace = (i + 1) as u8;
        }
        let mut s = Snapshot::new();
        s.apply_frame(&src);
        assert_eq!(s.vehicle_scoring(2).unwrap().mPlace, 3);
        assert!(s.vehicle_scoring(3).is_none());
    }

    #[test]
    fn telemetry_copied_only_for_active() {
        let mut src = zeroed();
        src.generic.events[0] = SharedMemoryEvent_SME_UPDATE_TELEMETRY;
        src.telemetry.activeVehicles = 2;
        src.telemetry.telemInfo[1].mGear = 4;
        let mut s = Snapshot::new();
        s.apply_frame(&src);
        assert_eq!({ s.telemetry(1).unwrap().mGear }, 4);
        assert!(s.telemetry(2).is_none());
    }

    #[test]
    fn vehicle_count_is_clamped() {
        let mut src = zeroed();
        src.generic.events[0] = SharedMemoryEvent_SME_UPDATE_SCORING;
        src.scoring.scoringInfo.mNumVehicles = 500;
        src.scoring.scoringStreamSize = 1_000_000;
        let mut s = Snapshot::new();
        s.apply_frame(&src);
        assert_eq!(s.vehicle_count(), 104);
    }

    #[test]
    fn previous_scoring_kept_on_telemetry_only_frame() {
        let mut b = SnapBuilder::new();
        b.vehicles(2);
        let mut s = b.snapshot();
        let mut tele_only = b.build();
        tele_only.generic.events = [0; 16];
        tele_only.generic.events[0] = SharedMemoryEvent_SME_UPDATE_TELEMETRY;
        tele_only.scoring.scoringInfo.mNumVehicles = 0;
        s.apply_frame(&tele_only);
        assert_eq!(s.vehicle_count(), 2);
    }

    #[test]
    fn player_index_none_without_vehicle() {
        let mut b = SnapBuilder::new();
        b.player(3);
        assert_eq!(b.snapshot().player_index(), Some(3));
        b.no_player();
        assert_eq!(b.snapshot().player_index(), None);
    }

    #[test]
    fn bytes_roundtrip() {
        let mut b = SnapBuilder::new();
        b.player(1).fuel(42.0);
        let s = b.snapshot();
        let back = Snapshot::from_bytes(s.as_bytes()).unwrap();
        assert_eq!(back.as_bytes(), s.as_bytes());
        assert!(matches!(
            Snapshot::from_bytes(&[0; 10]),
            Err(ReaderError::BadSnapshotSize { got: 10, .. })
        ));
    }
}
