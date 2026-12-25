mod common;
use common::*;
use serde_json::json;

#[tokio::test(flavor = "multi_thread")]
async fn grant_then_revoke() {
    let app = TestApp::spawn().await;
    let root = register(&app, "root").await;
    nmfs_server::cli::grant(&app.db, "ROOT").await.unwrap();
    assert_eq!(call(&app, "GET", "/api/me", Some(&root), None).await.1["is_admin"], true);
    nmfs_server::cli::revoke(&app.db, "root").await.unwrap();
    assert_eq!(call(&app, "GET", "/api/me", Some(&root), None).await.1["is_admin"], false);
}

#[tokio::test(flavor = "multi_thread")]
async fn reset_password_allows_login_with_new_one() {
    let app = TestApp::spawn().await;
    register(&app, "max").await;
    let pw = nmfs_server::cli::reset_password(&app.db, "max").await.unwrap();
    assert_eq!(pw.len(), 16);
    let (s, _) = call(&app, "POST", "/api/auth/login", None, Some(json!({"username": "max", "password": pw}))).await;
    assert_eq!(s, 200);
    let (s, _) = call(&app, "POST", "/api/auth/login", None, Some(json!({"username": "max", "password": "motdepasse"}))).await;
    assert_eq!(s, 401);
}

#[tokio::test(flavor = "multi_thread")]
async fn unknown_user_is_error() {
    let app = TestApp::spawn().await;
    let e = nmfs_server::cli::grant(&app.db, "personne").await.unwrap_err();
    assert!(e.to_string().contains("personne"), "{e}");
    assert!(nmfs_server::cli::reset_password(&app.db, "personne").await.is_err());
}
