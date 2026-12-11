//! Reads Le Mans Ultimate data: shared memory and REST API.

pub mod bindings;
mod error;
pub mod snapshot;
#[cfg(any(test, feature = "testing"))]
pub mod testing;

pub use error::ReaderError;
pub use snapshot::Snapshot;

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
