//! Reads LMU's shared memory following the header's usage example.

use crate::bindings::SharedMemoryObjectOut;
use crate::game_lock::GameLock;
use crate::source::{FrameStatus, GameSource};
use crate::win::{Handle, View, wide};
use crate::{ReaderError, Snapshot};
use std::time::Duration;
use windows_sys::Win32::Foundation::WAIT_OBJECT_0;
use windows_sys::Win32::System::Memory::{FILE_MAP_READ, OpenFileMappingW};
use windows_sys::Win32::System::Threading::{OpenEventW, SYNCHRONIZATION_SYNCHRONIZE, WaitForSingleObject};

const LOCK_SPINS: u32 = 1000;
const FALLBACK_POLL: Duration = Duration::from_millis(50);

pub struct ShmNames {
    pub data: String,
    pub hold_event: String,
    pub data_event: String,
    pub lock_data: String,
    pub lock_event: String,
}

impl ShmNames {
    pub fn lmu() -> Self {
        Self {
            data: "LMU_Data".into(),
            hold_event: "LMU_Data_HoldEvent".into(),
            data_event: "LMU_Data_DataEvent".into(),
            lock_data: "LMU_SharedMemoryLockData".into(),
            lock_event: "LMU_SharedMemoryLockEvent".into(),
        }
    }
}

pub struct ShmSource {
    view: View,
    lock: GameLock,
    /// (hold, data); `None` on LMU builds that predate the update events.
    events: Option<(Handle, Handle)>,
    /// Fallback only: bytes of the last frame, so frozen data (game gone) is not taken as a new frame.
    last: Option<Box<[u8]>>,
}

impl ShmSource {
    pub fn open(names: &ShmNames) -> Result<Self, ReaderError> {
        let map = unsafe { OpenFileMappingW(FILE_MAP_READ, 0, wide(&names.data).as_ptr()) };
        if map.is_null() {
            return Err(ReaderError::GameNotRunning);
        }
        let view = View::map(Handle(map), FILE_MAP_READ, size_of::<SharedMemoryObjectOut>())?;
        let lock = GameLock::open(&names.lock_data, &names.lock_event)?;
        let open_event = |name: &str| {
            let h = unsafe { OpenEventW(SYNCHRONIZATION_SYNCHRONIZE, 0, wide(name).as_ptr()) };
            (!h.is_null()).then_some(Handle(h))
        };
        let events = match (open_event(&names.hold_event), open_event(&names.data_event)) {
            (Some(h), Some(d)) => Some((h, d)),
            _ => None,
        };
        Ok(Self { view, lock, events, last: None })
    }

    pub fn uses_fallback(&self) -> bool {
        self.events.is_none()
    }

    fn wait(&self, timeout: Duration) -> bool {
        let ms = timeout.as_millis().min(u32::MAX as u128) as u32;
        match &self.events {
            Some((hold, data)) => unsafe {
                WaitForSingleObject(hold.0, ms) == WAIT_OBJECT_0 && WaitForSingleObject(data.0, ms) == WAIT_OBJECT_0
            },
            None => {
                std::thread::sleep(FALLBACK_POLL.min(timeout));
                true
            }
        }
    }
}

impl GameSource for ShmSource {
    fn next_frame(&mut self, snap: &mut Snapshot, timeout: Duration) -> Result<FrameStatus, ReaderError> {
        if !self.wait(timeout) {
            return Ok(FrameStatus::Timeout);
        }
        if !self.lock.try_lock_spin(LOCK_SPINS) {
            return Ok(FrameStatus::LockBusy);
        }
        // SAFETY: the view spans a whole SharedMemoryObjectOut and the game does not write while we hold its lock.
        let obj = unsafe { &*(self.view.addr.Value as *const SharedMemoryObjectOut) };
        if self.events.is_none() {
            // SAFETY: same region, read as bytes.
            let bytes = unsafe { std::slice::from_raw_parts(obj as *const _ as *const u8, size_of::<SharedMemoryObjectOut>()) };
            if self.last.as_deref() == Some(bytes) {
                self.lock.unlock();
                return Ok(FrameStatus::Timeout);
            }
            self.last = Some(bytes.into());
        }
        snap.apply_frame(obj);
        self.lock.unlock();
        Ok(FrameStatus::NewFrame)
    }
}
