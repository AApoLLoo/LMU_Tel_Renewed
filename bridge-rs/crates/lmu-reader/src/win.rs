//! Small RAII wrappers over Win32 handles and views.

use crate::ReaderError;
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, HANDLE};
use windows_sys::Win32::System::Memory::{MEMORY_MAPPED_VIEW_ADDRESS, MapViewOfFile, UnmapViewOfFile};

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

pub fn last_error(what: &str) -> ReaderError {
    ReaderError::Windows(format!("{what} failed: {}", unsafe { GetLastError() }))
}

pub struct Handle(pub HANDLE);

// SAFETY: Win32 kernel object handles may be used from any thread.
unsafe impl Send for Handle {}

impl Drop for Handle {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

pub struct View {
    pub addr: MEMORY_MAPPED_VIEW_ADDRESS,
    _map: Handle,
}

// SAFETY: the view is only read/written through raw pointers by its single owner.
unsafe impl Send for View {}

impl View {
    pub fn map(map: Handle, access: u32, size: usize) -> Result<Self, ReaderError> {
        let addr = unsafe { MapViewOfFile(map.0, access, 0, 0, size) };
        if addr.Value.is_null() {
            return Err(last_error("MapViewOfFile"));
        }
        Ok(Self { addr, _map: map })
    }
}

impl Drop for View {
    fn drop(&mut self) {
        unsafe { UnmapViewOfFile(self.addr) };
    }
}
