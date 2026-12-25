use lmu_reader::testing::SnapBuilder;
use lmu_reader::{FrameStatus, GameSource, ReplaySource, Snapshot};
use std::time::Duration;

fn frames() -> Vec<Snapshot> {
    (1..=3)
        .map(|g| {
            let mut b = SnapBuilder::new();
            b.set_telem(0, |t| t.mGear = g);
            b.snapshot()
        })
        .collect()
}

#[test]
fn replay_returns_frames_in_order() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("cap.nmfscap");
    ReplaySource::write_file(&path, &frames(), Duration::from_millis(1)).unwrap();
    let mut src = ReplaySource::from_file(&path).unwrap();
    let mut snap = Snapshot::new();
    for g in 1..=3 {
        assert_eq!(src.next_frame(&mut snap, Duration::from_millis(100)).unwrap(), FrameStatus::NewFrame);
        assert_eq!({ snap.telemetry(0).unwrap().mGear }, g);
    }
    assert_eq!(src.next_frame(&mut snap, Duration::from_millis(10)).unwrap(), FrameStatus::Timeout);
}

#[test]
fn replay_rejects_bad_header() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("bad.nmfscap");
    std::fs::write(&path, b"NOTACAPTURE").unwrap();
    assert!(ReplaySource::from_file(&path).is_err());
}

#[test]
fn replay_paces_frames() {
    let mut src = ReplaySource::from_snapshots(frames(), Duration::from_millis(30));
    let mut snap = Snapshot::new();
    let start = std::time::Instant::now();
    for _ in 0..3 {
        src.next_frame(&mut snap, Duration::from_millis(100)).unwrap();
    }
    assert!(start.elapsed() >= Duration::from_millis(60));
}
