//! Log lines shown in the UI.

use serde::Serialize;
use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tracing_subscriber::filter::{LevelFilter, Targets};
use tracing_subscriber::layer::SubscriberExt;

#[derive(Serialize, ts_rs::TS, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Level {
    Info,
    Warn,
    Error,
    Debug,
}

#[derive(Serialize, ts_rs::TS, Debug, Clone, PartialEq)]
pub struct LogLine {
    /// Unix time in milliseconds.
    #[ts(type = "number")]
    pub at_ms: u64,
    pub level: Level,
    pub text: String,
}

/// Cheap to clone; forwards lines to the UI (or nowhere in tests).
#[derive(Clone)]
pub struct LogSink(Arc<dyn Fn(LogLine) + Send + Sync>);

impl LogSink {
    pub fn new(f: impl Fn(LogLine) + Send + Sync + 'static) -> Self {
        Self(Arc::new(f))
    }

    pub fn discard() -> Self {
        Self::new(|_| {})
    }

    /// Test helper: a sink and the lines it received.
    pub fn collect() -> (Self, Arc<Mutex<Vec<LogLine>>>) {
        let lines = Arc::new(Mutex::new(Vec::new()));
        let l = lines.clone();
        (Self::new(move |line| l.lock().unwrap().push(line)), lines)
    }

    pub fn log(&self, level: Level, text: impl Into<String>) {
        let at_ms = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
        (self.0)(LogLine { at_ms, level, text: text.into() });
    }

    pub fn info(&self, text: impl Into<String>) {
        self.log(Level::Info, text)
    }

    pub fn warn(&self, text: impl Into<String>) {
        self.log(Level::Warn, text)
    }

    pub fn error(&self, text: impl Into<String>) {
        self.log(Level::Error, text)
    }

    pub fn debug(&self, text: impl Into<String>) {
        self.log(Level::Debug, text)
    }
}

struct ServerLine(LogSink);

impl Write for ServerLine {
    /// The formatter writes one whole line at a time.
    fn write(&mut self, line: &[u8]) -> std::io::Result<usize> {
        self.0.error(format!("Serveur local : {}", String::from_utf8_lossy(line).trim()));
        Ok(line.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Shows what goes wrong in the server the app runs itself, such as a lap that could not be saved.
pub fn server_errors(log: LogSink) -> impl tracing::Subscriber + Send + Sync {
    let lines = tracing_subscriber::fmt::layer().without_time().with_ansi(false).with_level(false).with_target(false).with_writer(move || ServerLine(log.clone()));
    tracing_subscriber::registry().with(lines).with(Targets::new().with_target("nmfs_server", LevelFilter::ERROR))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_journal_shows_the_errors_of_the_local_server() {
        let (log, lines) = LogSink::collect();
        tracing::subscriber::with_default(server_errors(log), || {
            tracing::error!(target: "nmfs_server::hub::team", lap = 4, "saving lap failed: disk full");
            tracing::warn!(target: "nmfs_server::hub::team", "too slow");
            tracing::error!(target: "iroh::net", "elsewhere");
        });
        let lines: Vec<_> = lines.lock().unwrap().iter().map(|l| (l.level, l.text.clone())).collect();
        assert_eq!(lines, [(Level::Error, "Serveur local : saving lap failed: disk full lap=4".to_string())]);
    }
}
