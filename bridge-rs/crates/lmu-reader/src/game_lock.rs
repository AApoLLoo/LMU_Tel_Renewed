//! Port of `SharedMemoryLock` from LMU's header: try-lock only, never `Reset`.

use crate::ReaderError;
use crate::win::{Handle, View, last_error, wide};
use std::sync::atomic::{AtomicI32, Ordering};
use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
use windows_sys::Win32::System::Memory::{CreateFileMappingW, FILE_MAP_ALL_ACCESS, PAGE_READWRITE};
use windows_sys::Win32::System::Threading::{CreateEventW, SetEvent};

#[repr(C)]
struct LockData {
    waiters: AtomicI32,
    busy: AtomicI32,
}

pub struct GameLock {
    view: View,
    event: Handle,
}

impl GameLock {
    pub fn open(data_name: &str, event_name: &str) -> Result<Self, ReaderError> {
        let size = size_of::<LockData>();
        // Same creation calls as the header, so we share the game's lock whichever side starts first.
        let map = unsafe {
            CreateFileMappingW(INVALID_HANDLE_VALUE, std::ptr::null(), PAGE_READWRITE, 0, size as u32, wide(data_name).as_ptr())
        };
        if map.is_null() {
            return Err(last_error("CreateFileMappingW(lock)"));
        }
        let view = View::map(Handle(map), FILE_MAP_ALL_ACCESS, size)?;
        let event = unsafe { CreateEventW(std::ptr::null(), 0, 0, wide(event_name).as_ptr()) };
        if event.is_null() {
            return Err(last_error("CreateEventW(lock)"));
        }
        Ok(Self { view, event: Handle(event) })
    }

    fn data(&self) -> &LockData {
        // SAFETY: the view is at least size_of::<LockData>() bytes, page-aligned, and lives as long as self.
        unsafe { &*(self.view.addr.Value as *const LockData) }
    }

    pub fn try_lock_spin(&self, max_spins: u32) -> bool {
        let busy = &self.data().busy;
        for _ in 0..max_spins {
            if busy.compare_exchange(0, 1, Ordering::AcqRel, Ordering::Acquire).is_ok() {
                return true;
            }
            std::hint::spin_loop();
        }
        false
    }

    pub fn unlock(&self) {
        let d = self.data();
        d.busy.store(0, Ordering::Release);
        if d.waiters.load(Ordering::Acquire) > 0 {
            unsafe { SetEvent(self.event.0) };
        }
    }
}
