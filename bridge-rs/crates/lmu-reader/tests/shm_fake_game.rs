//! ShmSource against a fake game that creates its own mapping, events and lock.
#![cfg(windows)]

use lmu_reader::bindings::*;
use lmu_reader::{FrameStatus, GameSource, ReaderError, ShmNames, ShmSource, Snapshot};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::System::Memory::{
    CreateFileMappingW, FILE_MAP_ALL_ACCESS, MEMORY_MAPPED_VIEW_ADDRESS, MapViewOfFile, PAGE_READWRITE, UnmapViewOfFile,
};
use windows_sys::Win32::System::Threading::{CreateEventW, SetEvent};

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn unique_names() -> ShmNames {
    static N: AtomicU32 = AtomicU32::new(0);
    let tag = format!("nmfs_test_{}_{}", std::process::id(), N.fetch_add(1, Ordering::SeqCst));
    ShmNames {
        data: format!("{tag}_data"),
        hold_event: format!("{tag}_hold"),
        data_event: format!("{tag}_dataev"),
        lock_data: format!("{tag}_lock"),
        lock_event: format!("{tag}_lockev"),
    }
}

struct Mapping {
    handle: HANDLE,
    view: MEMORY_MAPPED_VIEW_ADDRESS,
}

impl Mapping {
    fn create(name: &str, size: usize) -> Self {
        unsafe {
            let handle = CreateFileMappingW(INVALID_HANDLE_VALUE, std::ptr::null(), PAGE_READWRITE, 0, size as u32, wide(name).as_ptr());
            assert!(!handle.is_null());
            let view = MapViewOfFile(handle, FILE_MAP_ALL_ACCESS, 0, 0, size);
            assert!(!view.Value.is_null());
            Self { handle, view }
        }
    }
    fn ptr<T>(&self) -> *mut T {
        self.view.Value as *mut T
    }
}

impl Drop for Mapping {
    fn drop(&mut self) {
        unsafe {
            UnmapViewOfFile(self.view);
            CloseHandle(self.handle);
        }
    }
}

struct FakeGame {
    data: Mapping,
    lock: Mapping,
    hold: HANDLE,
    data_ev: HANDLE,
}

impl FakeGame {
    fn new(n: &ShmNames) -> Self {
        unsafe {
            Self {
                data: Mapping::create(&n.data, size_of::<SharedMemoryObjectOut>()),
                lock: Mapping::create(&n.lock_data, 8),
                hold: CreateEventW(std::ptr::null(), 1, 0, wide(&n.hold_event).as_ptr()),
                data_ev: CreateEventW(std::ptr::null(), 1, 0, wide(&n.data_event).as_ptr()),
            }
        }
    }
    #[allow(clippy::mut_from_ref)] // shared memory: no Rust reference guards it
    fn obj(&self) -> &mut SharedMemoryObjectOut {
        unsafe { &mut *self.data.ptr::<SharedMemoryObjectOut>() }
    }
    fn set_busy(&self, v: i32) {
        // LockData { waiters, busy }
        unsafe { *self.lock.ptr::<i32>().add(1) = v };
    }
    fn signal(&self) {
        unsafe {
            SetEvent(self.hold);
            SetEvent(self.data_ev);
        }
    }
}

impl Drop for FakeGame {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.hold);
            CloseHandle(self.data_ev);
        }
    }
}

fn write_gear(game: &FakeGame, gear: i32) {
    let o = game.obj();
    o.generic.events[0] = SharedMemoryEvent_SME_UPDATE_TELEMETRY;
    o.telemetry.activeVehicles = 1;
    o.telemetry.telemInfo[0].mGear = gear;
}

#[test]
fn open_without_game_is_game_not_running() {
    assert!(matches!(ShmSource::open(&unique_names()), Err(ReaderError::GameNotRunning)));
}

#[test]
fn new_frame_is_copied() {
    let n = unique_names();
    let game = FakeGame::new(&n);
    let mut src = ShmSource::open(&n).unwrap();
    assert!(!src.uses_fallback());
    write_gear(&game, 3);
    game.signal();
    let mut snap = Snapshot::new();
    assert_eq!(src.next_frame(&mut snap, Duration::from_millis(200)).unwrap(), FrameStatus::NewFrame);
    assert_eq!({ snap.telemetry(0).unwrap().mGear }, 3);
}

#[test]
fn no_signal_is_timeout() {
    let n = unique_names();
    let _game = FakeGame::new(&n);
    let mut src = ShmSource::open(&n).unwrap();
    let start = Instant::now();
    let status = src.next_frame(&mut Snapshot::new(), Duration::from_millis(200)).unwrap();
    assert_eq!(status, FrameStatus::Timeout);
    assert!(start.elapsed() <= Duration::from_millis(250));
}

#[test]
fn busy_lock_skips_frame() {
    let n = unique_names();
    let game = FakeGame::new(&n);
    let mut src = ShmSource::open(&n).unwrap();
    write_gear(&game, 5);
    game.set_busy(1);
    game.signal();
    let mut snap = Snapshot::new();
    assert_eq!(src.next_frame(&mut snap, Duration::from_millis(200)).unwrap(), FrameStatus::LockBusy);
    assert!(snap.telemetry(0).is_none());
}

#[test]
fn lock_released_after_copy() {
    let n = unique_names();
    let game = FakeGame::new(&n);
    let mut src = ShmSource::open(&n).unwrap();
    write_gear(&game, 2);
    game.signal();
    src.next_frame(&mut Snapshot::new(), Duration::from_millis(200)).unwrap();
    assert_eq!(unsafe { *game.lock.ptr::<i32>().add(1) }, 0);
}

#[test]
fn missing_events_use_fallback() {
    let n = unique_names();
    let data = Mapping::create(&n.data, size_of::<SharedMemoryObjectOut>());
    unsafe {
        let o = &mut *data.ptr::<SharedMemoryObjectOut>();
        o.generic.events[0] = SharedMemoryEvent_SME_UPDATE_TELEMETRY;
        o.telemetry.activeVehicles = 1;
        o.telemetry.telemInfo[0].mGear = 6;
    }
    let mut src = ShmSource::open(&n).unwrap();
    assert!(src.uses_fallback());
    let mut snap = Snapshot::new();
    assert_eq!(src.next_frame(&mut snap, Duration::from_millis(200)).unwrap(), FrameStatus::NewFrame);
    assert_eq!({ snap.telemetry(0).unwrap().mGear }, 6);
}

#[test]
fn game_gone_is_detected() {
    let n = unique_names();
    let game = FakeGame::new(&n);
    let mut src = ShmSource::open(&n).unwrap();
    drop(game);
    assert_eq!(src.next_frame(&mut Snapshot::new(), Duration::from_millis(50)).unwrap(), FrameStatus::Timeout);
    drop(src);
    assert!(matches!(ShmSource::open(&n), Err(ReaderError::GameNotRunning)));
}

/// Without update events, a game that quit leaves frozen data: unchanged data must not count as a frame.
#[test]
fn fallback_unchanged_data_is_timeout() {
    let n = unique_names();
    let data = Mapping::create(&n.data, size_of::<SharedMemoryObjectOut>());
    let obj = unsafe { &mut *data.ptr::<SharedMemoryObjectOut>() };
    obj.generic.events[0] = SharedMemoryEvent_SME_UPDATE_TELEMETRY;
    obj.telemetry.activeVehicles = 1;
    obj.telemetry.telemInfo[0].mGear = 1;
    let mut src = ShmSource::open(&n).unwrap();
    assert!(src.uses_fallback());
    let mut snap = Snapshot::new();
    let wait = Duration::from_millis(200);
    assert_eq!(src.next_frame(&mut snap, wait).unwrap(), FrameStatus::NewFrame);
    assert_eq!(src.next_frame(&mut snap, wait).unwrap(), FrameStatus::Timeout);
    obj.telemetry.telemInfo[0].mGear = 2;
    assert_eq!(src.next_frame(&mut snap, wait).unwrap(), FrameStatus::NewFrame);
    assert_eq!({ snap.telemetry(0).unwrap().mGear }, 2);
}
