//! Analysis laps waiting to be sent, one JSON file each, written before any network attempt.

use crate::api::{ApiError, ServerApi};
use crate::log::LogSink;
use crate::rates::{RETRY_MIN, next_retry};
use protocol::LapUpload;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};
use tokio::sync::watch;

const IDLE_POLL: Duration = Duration::from_secs(2);

#[derive(Debug, thiserror::Error)]
pub enum QueueError {
    #[error("lap queue disabled: {0}")]
    Disabled(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
}

pub struct LapQueue {
    dir: PathBuf,
    max_bytes: u64,
    error: Option<String>,
}

impl LapQueue {
    /// Never fails: an unusable folder disables the queue and is reported by `last_error`.
    pub fn open(dir: PathBuf, max_bytes: u64) -> Self {
        let error = match fs::create_dir_all(&dir) {
            Ok(()) if dir.is_dir() => None,
            Ok(()) => Some(format!("{} is not a folder", dir.display())),
            Err(e) => Some(format!("cannot create {}: {e}", dir.display())),
        };
        Self { dir, max_bytes, error }
    }

    pub fn last_error(&self) -> Option<String> {
        self.error.clone()
    }

    pub fn push(&mut self, lap: &LapUpload) -> Result<(), QueueError> {
        if let Some(e) = &self.error {
            return Err(QueueError::Disabled(e.clone()));
        }
        let safe: String = lap.session_id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).collect();
        let path = self.dir.join(format!("{safe}_{:05}.json", lap.lap));
        let tmp = path.with_extension("tmp");
        let res = fs::write(&tmp, serde_json::to_vec(lap)?).and_then(|()| fs::rename(&tmp, &path));
        Ok(res?)
    }

    fn entries(&self) -> Vec<(PathBuf, u64, SystemTime)> {
        let Ok(rd) = fs::read_dir(&self.dir) else { return Vec::new() };
        let mut v: Vec<_> = rd
            .filter_map(Result::ok)
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter_map(|e| {
                let m = e.metadata().ok()?;
                Some((e.path(), m.len(), m.modified().ok()?))
            })
            .collect();
        v.sort_by(|a, b| a.2.cmp(&b.2).then_with(|| a.0.cmp(&b.0)));
        v
    }

    /// Oldest first.
    pub fn pending(&self) -> Vec<PathBuf> {
        self.entries().into_iter().map(|e| e.0).collect()
    }

    pub fn remove(&mut self, path: &Path) {
        let _ = fs::remove_file(path);
    }

    /// Drops the oldest files above the size cap. Returns how many were dropped. No age cap: laps wait
    /// as long as the user stays in the other mode.
    pub fn enforce_limits(&mut self) -> usize {
        let entries = self.entries();
        let mut dropped = 0;
        let mut total: u64 = entries.iter().map(|e| e.1).sum();
        for (p, size, _) in entries {
            if total <= self.max_bytes {
                break;
            }
            if fs::remove_file(&p).is_ok() {
                total -= size;
                dropped += 1;
            }
        }
        dropped
    }
}

/// Sends queued laps one by one until the token is refused or the token channel closes.
pub async fn run_uploader(queue: Arc<Mutex<LapQueue>>, api: ServerApi, mut token: watch::Receiver<Option<String>>, log: LogSink) {
    let mut backoff = RETRY_MIN;
    loop {
        let Some(tok) = token.borrow_and_update().clone() else {
            if token.changed().await.is_err() {
                return;
            }
            continue;
        };
        let (pending, dropped) = {
            let mut q = queue.lock().unwrap();
            (q.pending(), q.enforce_limits())
        };
        if dropped > 0 {
            log.warn(format!("File d'attente pleine : {dropped} tour(s) d'analyse supprimé(s)"));
        }
        if pending.is_empty() {
            tokio::time::sleep(IDLE_POLL).await;
            continue;
        }
        for path in pending {
            let Ok(body) = fs::read(&path) else {
                // Held by another program: read again at the next round.
                tokio::time::sleep(IDLE_POLL).await;
                continue;
            };
            match api.upload_lap(&tok, &body).await {
                Ok(()) => {
                    queue.lock().unwrap().remove(&path);
                    backoff = RETRY_MIN;
                }
                Err(ApiError::Unauthorized) => {
                    log.error("Envoi des tours refusé : reconnecte-toi");
                    return;
                }
                // Sending it again would be refused again.
                Err(ApiError::Rejected(reason)) => {
                    log.warn(format!("Tour refusé par le serveur : {reason}, supprimé de la file"));
                    queue.lock().unwrap().remove(&path);
                }
                // Damaged on this PC's disk, by a power cut for example.
                Err(ApiError::Server(400 | 413, _)) => {
                    log.warn("Tour illisible, supprimé de la file");
                    queue.lock().unwrap().remove(&path);
                }
                Err(e) => {
                    log.warn(format!("Envoi d'un tour échoué ({e}), nouvel essai dans {} s", backoff.as_secs()));
                    tokio::time::sleep(backoff).await;
                    backoff = next_retry(backoff);
                    break;
                }
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use protocol::LapUpload;
    use std::time::{Duration, SystemTime};

    fn lap(n: u32) -> LapUpload {
        LapUpload { session_id: "nmfs_RACE_1".into(), lap: n, driver_name: "Max".into(), lap_time: None, invalidated: false, avg_speed_kmh: 0.0, samples: vec![] }
    }

    #[test]
    fn queue_push_then_pending() {
        let dir = tempfile::tempdir().unwrap();
        let mut q = LapQueue::open(dir.path().to_path_buf(), 1 << 30);
        q.push(&lap(1)).unwrap();
        q.push(&lap(2)).unwrap();
        let p = q.pending();
        assert_eq!(p.len(), 2);
        assert!(p[0].to_string_lossy().contains("00001"));
        assert!(p[1].to_string_lossy().contains("00002"));
        q.remove(&p[0]);
        assert_eq!(q.pending().len(), 1);
    }

    #[test]
    fn queue_limits_drop_oldest() {
        let dir = tempfile::tempdir().unwrap();
        let mut q = LapQueue::open(dir.path().to_path_buf(), u64::MAX);
        q.push(&lap(1)).unwrap();
        let size = std::fs::metadata(&q.pending()[0]).unwrap().len();
        q.push(&lap(2)).unwrap();
        q.push(&lap(3)).unwrap();
        let mut q = LapQueue::open(dir.path().to_path_buf(), size * 2);
        assert_eq!(q.enforce_limits(), 1);
        assert!(q.pending()[0].to_string_lossy().contains("00002"));

        let old = &q.pending()[0];
        std::fs::File::options().write(true).open(old).unwrap().set_modified(SystemTime::now() - Duration::from_secs(8 * 86400)).unwrap();
        assert_eq!(q.enforce_limits(), 0, "a lap waits for its mode as long as it takes");
        assert_eq!(q.pending().len(), 2);
    }

    /// A disk that refuses one lap does not end the recording of a long race.
    #[test]
    fn one_failed_write_does_not_stop_the_next() {
        let dir = tempfile::tempdir().unwrap();
        let mut q = LapQueue::open(dir.path().to_path_buf(), 1 << 30);
        std::fs::create_dir(dir.path().join("nmfs_RACE_1_00001.tmp")).unwrap();
        assert!(q.push(&lap(1)).is_err());
        q.push(&lap(2)).unwrap();
        assert_eq!(q.pending().len(), 1);
    }

    #[test]
    fn queue_unwritable_dir_disables_without_panic() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("not_a_dir");
        std::fs::write(&file, b"x").unwrap();
        let mut q = LapQueue::open(file, 1 << 30);
        assert!(q.push(&lap(1)).is_err());
        assert!(q.last_error().is_some());
        assert!(q.pending().is_empty());
    }
}
