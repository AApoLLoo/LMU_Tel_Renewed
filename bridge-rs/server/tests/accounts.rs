mod common;
use common::TestApp;
use serde_json::{Value, json};

async fn post(app: &TestApp, path: &str, body: Value) -> (u16, Value) {
    let r = app.http().post(format!("{}{path}", app.base)).json(&body).send().await.unwrap();
    let status = r.status().as_u16();
    (status, r.json().await.unwrap_or(Value::Null))
}

#[tokio::test(flavor = "multi_thread")]
async fn register_then_login() {
    let app = TestApp::spawn().await;
    let (s, v) = post(&app, "/api/auth/register", json!({"username": "Max", "password": "motdepasse"})).await;
    assert_eq!(s, 201, "{v}");
    assert_eq!(v["user"]["username"], "Max");
    assert!(v["token"].as_str().unwrap().len() > 20);
    let (s, v) = post(&app, "/api/auth/login", json!({"username": "max", "password": "motdepasse"})).await;
    assert_eq!(s, 200, "{v}");
    assert_eq!(v["user"]["username"], "Max", "login is case-insensitive, name keeps its case");
    let me = app.http().get(format!("{}/api/me", app.base)).bearer_auth(v["token"].as_str().unwrap()).send().await.unwrap();
    assert_eq!(me.json::<Value>().await.unwrap(), json!({"username": "Max", "is_admin": false}));
}

#[tokio::test(flavor = "multi_thread")]
async fn duplicate_username_any_case_is_409() {
    let app = TestApp::spawn().await;
    assert_eq!(post(&app, "/api/auth/register", json!({"username": "Max", "password": "motdepasse"})).await.0, 201);
    let (s, v) = post(&app, "/api/auth/register", json!({"username": "MAX", "password": "autrechose"})).await;
    assert_eq!(s, 409);
    assert!(v["error"].as_str().unwrap().contains("pris"), "{v}");
}

#[tokio::test(flavor = "multi_thread")]
async fn bad_input_is_400() {
    let app = TestApp::spawn().await;
    assert_eq!(post(&app, "/api/auth/register", json!({"username": "Max", "password": "court"})).await.0, 400);
    assert_eq!(post(&app, "/api/auth/register", json!({"username": "ab", "password": "motdepasse"})).await.0, 400);
    assert_eq!(post(&app, "/api/auth/register", json!({"username": "x".repeat(33), "password": "motdepasse"})).await.0, 400);
}

#[tokio::test(flavor = "multi_thread")]
async fn wrong_password_and_unknown_user_same_401() {
    let app = TestApp::spawn().await;
    post(&app, "/api/auth/register", json!({"username": "Max", "password": "motdepasse"})).await;
    let wrong = post(&app, "/api/auth/login", json!({"username": "Max", "password": "mauvais!!"})).await;
    let unknown = post(&app, "/api/auth/login", json!({"username": "Personne", "password": "mauvais!!"})).await;
    assert_eq!(wrong.0, 401);
    assert_eq!(wrong, unknown);
    assert_eq!(wrong.1["error"], "Pseudo ou mot de passe incorrect");
}

#[tokio::test(flavor = "multi_thread")]
async fn login_rate_limited_after_10() {
    let app = TestApp::spawn().await;
    for _ in 0..10 {
        assert_eq!(post(&app, "/api/auth/login", json!({"username": "x", "password": "yyyyyyyy"})).await.0, 401);
    }
    assert_eq!(post(&app, "/api/auth/login", json!({"username": "x", "password": "yyyyyyyy"})).await.0, 429);
}

#[tokio::test(flavor = "multi_thread")]
async fn token_of_deleted_user_is_401() {
    let app = TestApp::spawn().await;
    let (_, v) = post(&app, "/api/auth/register", json!({"username": "Max", "password": "motdepasse"})).await;
    sqlx::query("DELETE FROM users").execute(&app.db).await.unwrap();
    let me = app.http().get(format!("{}/api/me", app.base)).bearer_auth(v["token"].as_str().unwrap()).send().await.unwrap();
    assert_eq!(me.status(), 401);
    let bad = app.http().get(format!("{}/api/me", app.base)).bearer_auth("pas-un-jeton").send().await.unwrap();
    assert_eq!(bad.status(), 401);
}

#[tokio::test(flavor = "multi_thread")]
async fn password_never_in_response_or_db_clear() {
    let app = TestApp::spawn().await;
    let (_, v) = post(&app, "/api/auth/register", json!({"username": "Max", "password": "motdepasse"})).await;
    assert!(!v.to_string().contains("motdepasse"));
    let (hash,): (String,) = sqlx::query_as("SELECT password_hash FROM users").fetch_one(&app.db).await.unwrap();
    assert!(hash.starts_with("$argon2id$"), "{hash}");
}
