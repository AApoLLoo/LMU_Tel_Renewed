//! Capture files and a `GameSource` that replays them.
//!
//! Format: `NMFSCAP1`, u32 LE snapshot size, u32 LE frame interval (ms), then raw snapshots back to back.

use crate::bindings::SharedMemoryObjectOut;
use crate::source::{FrameStatus, GameSource};
use crate::{ReaderError, Snapshot};
use std::collections::VecDeque;
use std::fs::File;
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::Path;
use std::time::{Duration, Instant};

const MAGIC: &[u8; 8] = b"NMFSCAP1";

pub struct CaptureWriter {
    out: BufWriter<File>,
}

impl CaptureWriter {
    pub fn create(path: &Path, interval: Duration) -> io::Result<Self> {
        let mut out = BufWriter::new(File::create(path)?);
        out.write_all(MAGIC)?;
        out.write_all(&(size_of::<SharedMemoryObjectOut>() as u32).to_le_bytes())?;
        out.write_all(&(interval.as_millis() as u32).to_le_bytes())?;
        Ok(Self { out })
    }

    pub fn write(&mut self, snap: &Snapshot) -> io::Result<()> {
        self.out.write_all(snap.as_bytes())
    }

    pub fn finish(mut self) -> io::Result<()> {
        self.out.flush()
    }
}

enum Frames {
    Mem(VecDeque<Snapshot>),
    File(BufReader<File>),
}

pub struct ReplaySource {
    frames: Frames,
    interval: Duration,
    last: Option<Instant>,
}

impl ReplaySource {
    pub fn write_file(path: &Path, frames: &[Snapshot], interval: Duration) -> io::Result<()> {
        let mut w = CaptureWriter::create(path, interval)?;
        frames.iter().try_for_each(|s| w.write(s))?;
        w.finish()
    }

    pub fn from_file(path: &Path) -> Result<Self, ReaderError> {
        let mut r = BufReader::new(File::open(path)?);
        let mut head = [0u8; 16];
        r.read_exact(&mut head).map_err(|_| bad_file("file too short"))?;
        if &head[..8] != MAGIC {
            return Err(bad_file("not an NMFS capture"));
        }
        let size = u32::from_le_bytes(head[8..12].try_into().unwrap()) as usize;
        let expected = size_of::<SharedMemoryObjectOut>();
        if size != expected {
            return Err(ReaderError::BadSnapshotSize { expected, got: size });
        }
        let interval = Duration::from_millis(u32::from_le_bytes(head[12..16].try_into().unwrap()) as u64);
        Ok(Self { frames: Frames::File(r), interval, last: None })
    }

    pub fn from_snapshots(frames: Vec<Snapshot>, interval: Duration) -> Self {
        Self { frames: Frames::Mem(frames.into()), interval, last: None }
    }

    fn next(&mut self) -> Result<Option<Snapshot>, ReaderError> {
        match &mut self.frames {
            Frames::Mem(q) => Ok(q.pop_front()),
            Frames::File(r) => {
                let mut buf = vec![0u8; size_of::<SharedMemoryObjectOut>()];
                match r.read_exact(&mut buf) {
                    Ok(()) => Snapshot::from_bytes(&buf).map(Some),
                    Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => Ok(None),
                    Err(e) => Err(e.into()),
                }
            }
        }
    }
}

fn bad_file(msg: &str) -> ReaderError {
    ReaderError::Io(io::Error::new(io::ErrorKind::InvalidData, msg.to_string()))
}

impl GameSource for ReplaySource {
    fn next_frame(&mut self, snap: &mut Snapshot, timeout: Duration) -> Result<FrameStatus, ReaderError> {
        if let Some(last) = self.last {
            let wait = (last + self.interval).saturating_duration_since(Instant::now());
            if wait > timeout {
                std::thread::sleep(timeout);
                return Ok(FrameStatus::Timeout);
            }
            std::thread::sleep(wait);
        }
        match self.next()? {
            Some(frame) => {
                *snap = frame;
                self.last = Some(Instant::now());
                Ok(FrameStatus::NewFrame)
            }
            None => {
                std::thread::sleep(timeout);
                Ok(FrameStatus::Timeout)
            }
        }
    }
}
