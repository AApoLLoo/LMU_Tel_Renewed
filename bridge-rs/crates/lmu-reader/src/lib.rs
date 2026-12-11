//! Reads Le Mans Ultimate data: shared memory and REST API.

pub mod bindings;
mod error;
#[cfg(windows)]
mod game_lock;
#[cfg(windows)]
mod shm;
pub mod snapshot;
pub mod replay;
pub mod rest;
mod source;
#[cfg(any(test, feature = "testing"))]
pub mod testing;
#[cfg(windows)]
mod win;

pub use error::ReaderError;
#[cfg(windows)]
pub use shm::{ShmNames, ShmSource};
pub use replay::ReplaySource;
pub use snapshot::Snapshot;
pub use source::{FrameStatus, GameSource};

pub const MAX_VEHICLES: usize = 104;

#[cfg(test)]
mod tests {
    use super::bindings::*;
    use std::mem::{align_of, size_of};

    #[test]
    fn bindings_sizes_are_sane() {
        assert!(size_of::<TelemInfoV01>() > 1000);
        assert!(size_of::<SharedMemoryObjectOut>() > 300_000);
        assert!(align_of::<TelemInfoV01>() <= 4);
    }
}
