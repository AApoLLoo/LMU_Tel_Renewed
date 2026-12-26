//! A file that the page makes (a lap, a picture), kept in the downloads of this PC and shown there.

use crate::setups::{new_file, plain};
use axum::Router;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Json, Path as Named, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::put;
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

/// Nothing that Windows would run.
const KINDS: [&str; 3] = ["csv", "ld", "png"];
const SIZE_MAX: usize = 32 * 1024 * 1024;

type Show = Box<dyn Fn(&Path) + Send + Sync>;

#[derive(Default)]
pub struct Downloads {
    pub dir: OnceLock<PathBuf>,
    /// Shows the file, once there is an app to do it.
    pub show: OnceLock<Show>,
}

impl Downloads {
    fn keep(&self, file: &str, bytes: &[u8]) -> Result<String, String> {
        let dir = self.dir.get().ok_or("Dossier Téléchargements introuvable")?;
        let (stem, ext) = file.rsplit_once('.').filter(|(stem, ext)| plain(stem) && KINDS.contains(ext)).ok_or("Nom de fichier refusé")?;
        let name = format!("{}.{ext}", new_file(dir, stem, ext, bytes).map_err(|e| format!("Fichier non enregistré : {e}"))?);
        if let Some(show) = self.show.get() {
            show(&dir.join(&name));
        }
        Ok(name)
    }
}

/// For the page of this PC. A page from elsewhere may not `PUT`.
pub fn router(downloads: Arc<Downloads>) -> Router {
    async fn keep(State(d): State<Arc<Downloads>>, Named(name): Named<String>, bytes: Bytes) -> Response {
        match d.keep(&name, &bytes) {
            Ok(name) => Json(json!({ "name": name })).into_response(),
            Err(why) => (StatusCode::UNPROCESSABLE_ENTITY, Json(json!({ "error": why }))).into_response(),
        }
    }
    Router::new().route("/pc/downloads/{name}", put(keep)).layer(DefaultBodyLimit::max(SIZE_MAX)).with_state(downloads)
}

/// Opens the folder of a file, with the file picked.
pub fn show(file: &Path) {
    use std::os::windows::process::CommandExt;
    // Its own way of quoting: the path goes in as it is.
    let _ = std::process::Command::new("explorer").raw_arg(format!("/select,\"{}\"", file.display())).spawn();
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use std::sync::Mutex;
    use tower::ServiceExt;

    #[tokio::test]
    async fn kept_shown_and_never_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let d = Arc::new(Downloads::default());
        let app = router(d.clone());
        let put = async |name: &str, body: &'static [u8]| app.clone().oneshot(Request::put(format!("/pc/downloads/{name}")).body(Body::from(body)).unwrap()).await.unwrap().status().as_u16();
        assert_eq!(put("a.csv", b"1").await, 422, "no folder yet");
        d.dir.set(dir.path().into()).unwrap();
        let shown = Arc::new(Mutex::new(Vec::new()));
        let seen = shown.clone();
        let _ = d.show.set(Box::new(move |f| seen.lock().unwrap().push(f.file_name().unwrap().to_owned())));
        assert_eq!((put("Tour%2012.csv", b"1").await, put("Tour%2012.csv", b"2").await), (200, 200));
        for name in ["..%2Fa.csv", "a.exe", "a", "a.csv.", "CON.csv", ".csv", "C:a.csv"] {
            assert_eq!(put(name, b"x").await, 422, "{name}");
        }
        let at = |n: &str| std::fs::read(dir.path().join(n)).unwrap();
        assert_eq!((at("Tour 12.csv"), at("Tour 12 2.csv")), (b"1".to_vec(), b"2".to_vec()));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
        assert_eq!(*shown.lock().unwrap(), ["Tour 12.csv", "Tour 12 2.csv"]);
    }
}
