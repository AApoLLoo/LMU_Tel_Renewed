mod common;
use common::*;
use std::path::Path;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn site(dir: &Path) {
    std::fs::create_dir_all(dir.join("assets")).unwrap();
    std::fs::write(dir.join("index.html"), "<!doctype html><title>NMFS</title>").unwrap();
    std::fs::write(dir.join("assets/app-1a2b.js"), "console.log(1)").unwrap();
}

async fn app_with_site() -> (TestApp, tempfile::TempDir) {
    let dir = temp_dir();
    site(&dir.path().join("site"));
    std::fs::write(dir.path().join("secret.txt"), "TOP SECRET").unwrap();
    let path = dir.path().join("site").display().to_string();
    let app = TestApp::spawn_with(|v| {
        v.insert("NMFS_SITE_DIR", path);
    })
    .await;
    (app, dir)
}

async fn get(app: &TestApp, path: &str) -> reqwest::Response {
    app.http().get(format!("{}{path}", app.base)).send().await.unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn serves_index_and_assets() {
    let (app, _dir) = app_with_site().await;
    assert!(get(&app, "/").await.text().await.unwrap().contains("<title>NMFS"));
    let js = get(&app, "/assets/app-1a2b.js").await;
    assert_eq!(js.headers()["content-type"], "text/javascript");
    assert_eq!(js.text().await.unwrap(), "console.log(1)");
}

#[tokio::test(flavor = "multi_thread")]
async fn unknown_page_returns_index() {
    let (app, _dir) = app_with_site().await;
    let r = get(&app, "/equipe/nmfs").await;
    assert_eq!(r.status(), 200);
    assert!(r.text().await.unwrap().contains("<title>NMFS"));
}

#[tokio::test(flavor = "multi_thread")]
async fn unknown_api_path_is_404_json() {
    let (app, _dir) = app_with_site().await;
    for path in ["/api/nope", "/api/teams/nmfs/nope", "/ws/nope"] {
        let r = get(&app, path).await;
        assert_eq!(r.status(), 404, "{path}");
        assert_eq!(r.json::<serde_json::Value>().await.unwrap()["error"], "Introuvable", "{path}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn no_escape_from_site_dir() {
    let (app, _dir) = app_with_site().await;
    let addr = app.base.trim_start_matches("http://");
    // Raw requests: an HTTP client would tidy the path first.
    for path in ["/../secret.txt", "/..%2fsecret.txt", "/..%5csecret.txt", "/assets/..%2f..%2fsecret.txt", "/%2e%2e/secret.txt"] {
        let mut s = tokio::net::TcpStream::connect(addr).await.unwrap();
        s.write_all(format!("GET {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n").as_bytes()).await.unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).await.unwrap();
        assert!(out.starts_with("HTTP/1.1 "), "{path}");
        assert!(!out.contains("TOP SECRET"), "{path} leaked the file");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn site_pages_have_security_headers() {
    let (app, _dir) = app_with_site().await;
    // The same as the hosted site's, filled as site/scripts/postbuild.ts does.
    let template = include_str!("../../../site/public/_headers").replace("__SERVER_ORIGINS__", &format!("{SITE_ORIGIN} ws://site.test"));
    let mut checked = 0;
    let r = get(&app, "/equipe/nmfs").await;
    for line in template.lines().filter(|l| l.starts_with(' ')) {
        let (name, value) = line.trim().split_once(": ").unwrap();
        assert_eq!(r.headers()[name], value, "{name}");
        checked += 1;
    }
    assert_eq!(checked, 3);
    // After an update of the app, an old page would ask for scripts that are gone.
    assert_eq!(r.headers()["cache-control"], "no-cache");
}

#[tokio::test(flavor = "multi_thread")]
async fn without_a_site_folder_no_page_is_served() {
    let app = TestApp::spawn().await;
    assert_eq!(get(&app, "/").await.status(), 404);
}
