use crate::{ReaderError, Snapshot};
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FrameStatus {
    NewFrame,
    Timeout,
    /// The game held its lock: the frame was skipped rather than waited for.
    LockBusy,
}

/// A source of game frames: the real shared memory or a replayed capture.
pub trait GameSource: Send {
    fn next_frame(&mut self, snap: &mut Snapshot, timeout: Duration) -> Result<FrameStatus, ReaderError>;
}
