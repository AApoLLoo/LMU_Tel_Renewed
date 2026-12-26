//! User settings in %APPDATA%\NMFS\config.json.

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::Path;
use ts_rs::TS;

// shortcut: everything runs on this PC, replace both with the public addresses before handing the app to the team.
pub const DEFAULT_SERVER_URL: &str = "http://127.0.0.1:8080";
pub const DEFAULT_SITE_URL: &str = "http://127.0.0.1:4173";
const FILE: &str = "config.json";

#[derive(Serialize, Deserialize, TS, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    /// This PC runs its own server.
    Solo,
    /// A race hosted by one PC of the team.
    Team,
    Online,
}

/// The team, the account and the two addresses are those of the online mode.
#[derive(Serialize, Deserialize, TS, Debug, Clone, PartialEq)]
#[serde(default)]
pub struct Config {
    pub mode: Mode,
    pub team_id: Option<String>,
    pub team_label: Option<String>,
    /// Account name from the last login: the bridge compares it with the active driver.
    pub username: Option<String>,
    pub record_laps: bool,
    pub debug: bool,
    /// Without a direct link, one through a public relay is accepted.
    pub relay: bool,
    /// Windows shows what happens while nobody looks at the app.
    pub notify: bool,
    pub server_url: String,
    /// The team site, shown beside the bridge.
    pub site_url: String,
    /// The driver's name in a team race, offered as the one to take in the Paddock.
    pub share_name: String,
    /// In a team race: this PC hosts it.
    pub hosting: bool,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            mode: Mode::Solo,
            team_id: None,
            team_label: None,
            username: None,
            record_laps: true,
            debug: false,
            relay: false,
            notify: true,
            server_url: DEFAULT_SERVER_URL.into(),
            site_url: DEFAULT_SITE_URL.into(),
            share_name: String::new(),
            hosting: false,
        }
    }
}

impl Config {
    /// Missing file → defaults. Unreadable file → defaults plus the error, for the logs.
    pub fn load(dir: &Path) -> (Config, Option<String>) {
        match std::fs::read(dir.join(FILE)) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (Config::default(), None),
            Err(e) => (Config::default(), Some(format!("Réglages illisibles : {e}"))),
            Ok(bytes) => match serde_json::from_slice(&bytes).and_then(Self::from_json) {
                Ok(c) => (c, None),
                Err(e) => (Config::default(), Some(format!("Réglages invalides, valeurs par défaut utilisées : {e}"))),
            },
        }
    }

    /// Settings older than the modes: a server on this PC becomes the solo mode, which records laps.
    fn from_json(v: serde_json::Value) -> serde_json::Result<Config> {
        let old = v.get("mode").is_none();
        let had_record_laps = v.get("record_laps").is_some();
        let mut c: Config = serde_json::from_value(v)?;
        if old {
            let local = tauri::Url::parse(&c.server_url).is_ok_and(|u| matches!(u.host_str(), Some("127.0.0.1" | "localhost")));
            c.mode = if local { Mode::Solo } else { Mode::Online };
            c.record_laps = local || (had_record_laps && c.record_laps);
        }
        Ok(c)
    }

    pub fn save(&self, dir: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(dir)?;
        replace_file(&dir.join(FILE), &serde_json::to_vec_pretty(self)?)
    }
}

/// Written beside the old one, then put in its place: a power cut leaves one of them whole.
pub fn replace_file(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let new = file.with_extension("tmp");
    let mut f = std::fs::File::create(&new)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    drop(f);
    std::fs::rename(new, file)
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
        assert_eq!(c.site_url, DEFAULT_SITE_URL);
        assert!(err.is_none());
    }

    #[test]
    fn save_then_load() {
        let dir = tempfile::tempdir().unwrap();
        let c = Config { team_id: Some("nmfs".into()), team_label: Some("NMFS 24h".into()), record_laps: false, ..Config::default() };
        c.save(dir.path()).unwrap();
        assert_eq!(Config::load(dir.path()).0, c);
    }

    /// A power cut in the middle of a save must leave one of the two versions whole.
    #[test]
    fn save_never_touches_the_old_file() {
        use std::io::Read;
        let dir = tempfile::tempdir().unwrap();
        Config { share_name: "avant".into(), ..Config::default() }.save(dir.path()).unwrap();
        let mut old = std::fs::File::open(dir.path().join(FILE)).unwrap();
        Config { share_name: "après".into(), ..Config::default() }.save(dir.path()).unwrap();
        let mut text = String::new();
        old.read_to_string(&mut text).unwrap();
        assert!(text.contains("avant"), "{text}");
        assert_eq!(Config::load(dir.path()).0.share_name, "après");
    }

    /// Bridges installed before the site setting keep their server.
    #[test]
    fn old_config_keeps_its_server() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("config.json"), br#"{"server_url":"https://a"}"#).unwrap();
        let (c, err) = Config::load(dir.path());
        assert!(err.is_none());
        assert_eq!((c.server_url.as_str(), c.site_url.as_str()), ("https://a", DEFAULT_SITE_URL));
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
