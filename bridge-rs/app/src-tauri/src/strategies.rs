//! The strategies kept on this PC, the same alone and in a team race. The others of the Paddock read
//! those that the driver shares; only the page of this PC changes them.

use crate::config::replace_file;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
use axum::{Json, Router};
use nmfs_server::store::now_ms;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

const FILE: &str = "strategies.json";
/// In characters.
const NAME_LIMIT: usize = 60;

/// Shared at once: what a friend's PC reads must stay small.
const SHARED_MAX: usize = 20;

#[derive(Serialize, Deserialize)]
pub struct Saved {
    name: String,
    track: Option<String>,
    saved_at_ms: i64,
    /// The others of the Paddock see it.
    #[serde(default)]
    shared: bool,
    /// Its shape belongs to the site.
    plan: Map<String, Value>,
}

#[derive(Deserialize)]
struct New {
    name: String,
    track: Option<String>,
    plan: Map<String, Value>,
}

#[derive(Deserialize)]
struct Named {
    name: String,
}

#[derive(Deserialize)]
struct Share {
    name: String,
    shared: bool,
}

/// Held while the file is read then written.
type Shelf = Arc<Mutex<PathBuf>>;

/// `dir` is `%APPDATA%\NMFS`. Every answer is the whole list, the latest first.
pub fn router(dir: &Path) -> Router {
    let shelf: Shelf = Arc::new(Mutex::new(dir.join(FILE)));
    Router::new().route("/pc/strategies", get(list).put(save).delete(remove)).route("/pc/strategies/shared", put(share)).with_state(shelf)
}

/// Those that go out to the Paddock.
pub fn shared(dir: &Path) -> Vec<Saved> {
    read(&dir.join(FILE)).unwrap_or_default().into_iter().filter(|s| s.shared).take(SHARED_MAX).collect()
}

fn refuse(code: StatusCode, why: String) -> Response {
    (code, Json(json!({ "error": why }))).into_response()
}

fn read(file: &Path) -> Result<Vec<Saved>, String> {
    match std::fs::read(file) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e.to_string()),
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
    }
}

/// Never writes over a file it could not read.
fn update(shelf: &Shelf, change: impl FnOnce(&mut Vec<Saved>)) -> Response {
    let file = shelf.lock().unwrap();
    let mut all = match read(&file) {
        Ok(all) => all,
        Err(e) => return refuse(StatusCode::INTERNAL_SERVER_ERROR, format!("Tes stratégies sont illisibles ({FILE}) : {e}")),
    };
    change(&mut all);
    let written = serde_json::to_vec(&all).map_err(std::io::Error::from).and_then(|bytes| replace_file(&file, &bytes));
    match written {
        Ok(()) => Json(all).into_response(),
        Err(e) => refuse(StatusCode::INTERNAL_SERVER_ERROR, format!("Stratégies non enregistrées : {e}")),
    }
}

async fn list(State(shelf): State<Shelf>) -> Response {
    match read(&shelf.lock().unwrap()) {
        Ok(all) => Json(all).into_response(),
        Err(e) => refuse(StatusCode::INTERNAL_SERVER_ERROR, format!("Tes stratégies sont illisibles ({FILE}) : {e}")),
    }
}

/// Takes the place of the one with the same name: the page asks first.
async fn save(State(shelf): State<Shelf>, Json(new): Json<New>) -> Response {
    let name = new.name.trim().to_owned();
    if name.is_empty() || name.chars().count() > NAME_LIMIT {
        return refuse(StatusCode::BAD_REQUEST, format!("Donne un nom de {NAME_LIMIT} caractères au plus"));
    }
    update(&shelf, |all| {
        let shared = all.iter().any(|s| s.name == name && s.shared);
        all.retain(|s| s.name != name);
        all.insert(0, Saved { name, track: new.track, saved_at_ms: now_ms(), shared, plan: new.plan });
    })
}

async fn share(State(shelf): State<Shelf>, Json(s): Json<Share>) -> Response {
    update(&shelf, |all| all.iter_mut().filter(|o| o.name == s.name).for_each(|o| o.shared = s.shared))
}

async fn remove(State(shelf): State<Shelf>, Query(n): Query<Named>) -> Response {
    update(&shelf, |all| all.retain(|s| s.name != n.name))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::{Body, to_bytes};
    use axum::http::Request;
    use tower::ServiceExt;

    async fn ask(app: &Router, method: &str, query: &str, body: Value) -> (u16, Value) {
        let req = Request::builder().method(method).uri(format!("/pc/strategies{query}")).header("content-type", "application/json").body(Body::from(body.to_string())).unwrap();
        let r = app.clone().oneshot(req).await.unwrap();
        (r.status().as_u16(), serde_json::from_slice(&to_bytes(r.into_body(), 100_000).await.unwrap()).unwrap_or(Value::Null))
    }

    fn names(list: &Value) -> Vec<&str> {
        list.as_array().unwrap().iter().map(|s| s["name"].as_str().unwrap()).collect()
    }

    #[tokio::test]
    async fn kept_replaced_and_removed() {
        let dir = tempfile::tempdir().unwrap();
        let app = router(dir.path());
        assert_eq!(ask(&app, "GET", "", Value::Null).await, (200, json!([])));
        ask(&app, "PUT", "", json!({ "name": "Le Mans 24 h", "track": "Le Mans", "plan": { "race": { "duration_h": 24 } } })).await;
        ask(&app, "PUT", "", json!({ "name": " .. ", "track": null, "plan": {} })).await;

        // After a restart.
        let app = router(dir.path());
        let (_, all) = ask(&app, "GET", "", Value::Null).await;
        assert_eq!(names(&all), ["..", "Le Mans 24 h"], "the latest first");
        assert_eq!((&all[1]["track"], &all[1]["plan"]["race"]["duration_h"]), (&json!("Le Mans"), &json!(24)));
        assert!(all[1]["saved_at_ms"].as_i64().unwrap() > 1_700_000_000_000);

        let (code, all) = ask(&app, "PUT", "", json!({ "name": "Le Mans 24 h", "plan": { "race": { "duration_h": 6 } } })).await;
        assert_eq!((code, names(&all)), (200, vec!["Le Mans 24 h", ".."]));
        assert_eq!(all[0]["plan"]["race"]["duration_h"], 6);
        assert_eq!(names(&ask(&app, "DELETE", "?name=..", Value::Null).await.1), ["Le Mans 24 h"]);
        assert_eq!(names(&ask(&app, "DELETE", "?name=Le%20Mans%2024%20h", Value::Null).await.1), [""; 0]);
    }

    #[tokio::test]
    async fn shared_only_when_asked() {
        let dir = tempfile::tempdir().unwrap();
        let app = router(dir.path());
        let out = || super::shared(dir.path()).into_iter().map(|s| s.name).collect::<Vec<_>>();
        for name in ["a", "b"] {
            ask(&app, "PUT", "", json!({ "name": name, "plan": {} })).await;
        }
        assert_eq!(out(), [""; 0]);
        let (code, all) = ask(&app, "PUT", "/shared", json!({ "name": "a", "shared": true })).await;
        assert_eq!((code, names(&all), &all[1]["shared"]), (200, vec!["b", "a"], &json!(true)));
        // The new version of a shared strategy is shared too.
        ask(&app, "PUT", "", json!({ "name": "a", "plan": { "x": 1 } })).await;
        assert_eq!(out(), ["a"]);
        ask(&app, "PUT", "/shared", json!({ "name": "a", "shared": false })).await;
        assert_eq!(out(), [""; 0]);
    }

    #[tokio::test]
    async fn a_name_and_a_plan_are_needed() {
        let dir = tempfile::tempdir().unwrap();
        let app = router(dir.path());
        for body in [json!({ "name": "  ", "plan": {} }), json!({ "name": "é".repeat(61), "plan": {} }), json!({ "name": "a", "plan": 3 }), json!({ "name": "a" })] {
            assert!(ask(&app, "PUT", "", body.clone()).await.0 >= 400, "{body}");
        }
        assert_eq!(ask(&app, "PUT", "", json!({ "name": "é".repeat(60), "plan": {} })).await.0, 200);
    }

    /// What cannot be read is perhaps all the user has: saving must not write over it.
    #[tokio::test]
    async fn an_unreadable_file_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("strategies.json");
        std::fs::write(&file, b"[{\"name\":").unwrap();
        let app = router(dir.path());
        for (method, query) in [("GET", ""), ("PUT", ""), ("DELETE", "?name=a")] {
            let (code, said) = ask(&app, method, query, json!({ "name": "a", "plan": {} })).await;
            assert_eq!(code, 500, "{method}");
            assert!(said["error"].as_str().unwrap().contains("strategies.json"), "{said}");
        }
        assert_eq!(std::fs::read(&file).unwrap(), b"[{\"name\":");
    }
}
