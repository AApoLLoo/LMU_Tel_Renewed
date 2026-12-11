//! User settings in %APPDATA%\FBT Bridge\config.json.

use serde::{Deserialize, Serialize};
use std::path::Path;
use ts_rs::TS;

pub const DEFAULT_SERVER_URL: &str = "https://api.racetelemetrybyfbt.com";
const FILE: &str = "config.json";

#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
#[serde(default)]
pub struct Config {
    pub team_id: Option<String>,
    pub team_label: Option<String>,
    /// Account name from the last login: the bridge compares it with the active driver.
    pub username: Option<String>,
    pub record_laps: bool,
    pub debug: bool,
    pub server_url: String,
}

impl Default for Config {
    fn default() -> Self {
        Self { team_id: None, team_label: None, username: None, record_laps: false, debug: false, server_url: DEFAULT_SERVER_URL.into() }
    }
}

impl Config {
    /// Missing file → defaults. Unreadable file → defaults plus the error, for the logs.
    pub fn load(dir: &Path) -> (Config, Option<String>) {
        match std::fs::read(dir.join(FILE)) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (Config::default(), None),
            Err(e) => (Config::default(), Some(format!("Réglages illisibles : {e}"))),
            Ok(bytes) => match serde_json::from_slice(&bytes) {
                Ok(c) => (c, None),
                Err(e) => (Config::default(), Some(format!("Réglages invalides, valeurs par défaut utilisées : {e}"))),
            },
        }
    }

    pub fn save(&self, dir: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(dir)?;
        std::fs::write(dir.join(FILE), serde_json::to_vec_pretty(self)?)
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_file_gives_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let (c, err) = Config::load(dir.path());
        assert_eq!(c, Config::default());
        assert_eq!(c.server_url, DEFAULT_SERVER_URL);
        assert!(err.is_none());
    }

    #[test]
    fn save_then_load() {
        let dir = tempfile::tempdir().unwrap();
        let c = Config { team_id: Some("fbt".into()), team_label: Some("FBT 24h".into()), record_laps: true, ..Config::default() };
        c.save(dir.path()).unwrap();
        assert_eq!(Config::load(dir.path()).0, c);
    }

    #[test]
    fn corrupt_file_gives_defaults_and_error() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("config.json"), b"{not json").unwrap();
        let (c, err) = Config::load(dir.path());
        assert_eq!(c, Config::default());
        assert!(err.is_some());
    }
}
