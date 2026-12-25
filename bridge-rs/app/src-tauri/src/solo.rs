//! Alone: this PC runs its own server, with one local account the user never sees.

use axum::Router;
use nmfs_server::embedded::{self, Embedded, EmbeddedConfig};
use std::path::Path;

/// Kept from one launch to the next when free: the site's settings belong to its address.
const PORT: u16 = 47800;
const USERNAME: &str = "pilote";
const TEAM_ID: &str = "seul";
pub const TEAM_LABEL: &str = "Seul";

/// `dir` is `%APPDATA%\NMFS`. `extra` is what the app itself answers.
pub async fn start(dir: &Path, site_dir: &Path, extra: Router) -> Result<Embedded, String> {
    let config = EmbeddedConfig {
        db_path: dir.join("solo").join("nmfs.db"),
        site_dir: site_dir.into(),
        port: PORT,
        username: USERNAME.into(),
        team_id: TEAM_ID.into(),
        extra,
    };
    embedded::start(config).await.map_err(|e| format!("Impossible d'ouvrir tes données sur ce PC : {e:#}"))
}
