#[derive(Debug, thiserror::Error)]
pub enum ReaderError {
    #[error("Le Mans Ultimate is not running")]
    GameNotRunning,
    #[error("bad snapshot size: expected {expected} bytes, got {got}")]
    BadSnapshotSize { expected: usize, got: usize },
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error("Windows error: {0}")]
    Windows(String),
}
