mod common;
use common::*;
use serde_json::json;

#[tokio::test(flavor = "multi_thread")]
async fn create_team_makes_leader_and_strategy() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    create_team(&app, &max, "nmfs-24h", None).await;
    let (s, v) = call(&app, "GET", "/api/my-lineups", Some(&max), None).await;
    assert_eq!(s, 200);
    assert_eq!(v, json!([{"id": "nmfs-24h", "myRole": "leader"}]), "bridge expects these exact keys");
    let (version,): (i64,) = sqlx::query_as("SELECT version FROM strategies WHERE team_id = 'nmfs-24h'").fetch_one(&app.db).await.unwrap();
    assert_eq!(version, 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn bad_team_id_is_400() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    for id in ["a", "avec espace", "x".repeat(41).as_str(), "é"] {
        let (s, _) = call(&app, "POST", "/api/teams", Some(&max), Some(json!({"id": id}))).await;
        assert_eq!(s, 400, "{id}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn recreate_existing_team_is_409_and_keeps_owner() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    let eve = register(&app, "eve").await;
    create_team(&app, &max, "nmfs", None).await;
    let (s, v) = call(&app, "POST", "/api/teams", Some(&eve), Some(json!({"id": "nmfs"}))).await;
    assert_eq!(s, 409);
    assert_eq!(v["error"], "Ce nom d'équipe est déjà pris");
    let (_, mine) = call(&app, "GET", "/api/my-lineups", Some(&eve), None).await;
    assert_eq!(mine, json!([]));
    let (_, members) = call(&app, "GET", "/api/teams/nmfs/members", Some(&max), None).await;
    assert_eq!(members, json!([{"username": "max", "role": "leader"}]));
}

#[tokio::test(flavor = "multi_thread")]
async fn join_with_and_without_password() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    let lea = register(&app, "lea").await;
    create_team(&app, &max, "open", None).await;
    create_team(&app, &max, "locked", Some("secret-equipe")).await;
    join(&app, &lea, "open").await;
    join(&app, &lea, "open").await; // already member: still 200
    let (s, v) = call(&app, "POST", "/api/teams/locked/join", Some(&lea), Some(json!({}))).await;
    assert_eq!((s, v["require_password"].clone()), (401, json!(true)), "{v}");
    let (s, _) = call(&app, "POST", "/api/teams/locked/join", Some(&lea), Some(json!({"password": "faux"}))).await;
    assert_eq!(s, 403);
    let (s, _) = call(&app, "POST", "/api/teams/locked/join", Some(&lea), Some(json!({"password": "secret-equipe"}))).await;
    assert_eq!(s, 200);
    let (s, _) = call(&app, "POST", "/api/teams/nope/join", Some(&lea), Some(json!({}))).await;
    assert_eq!(s, 404);
    let (_, mine) = call(&app, "GET", "/api/my-lineups", Some(&lea), None).await;
    assert_eq!(mine.as_array().unwrap().len(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn member_cannot_manage() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    let lea = register(&app, "lea").await;
    register(&app, "bob").await;
    create_team(&app, &max, "nmfs", None).await;
    join(&app, &lea, "nmfs").await;
    assert_eq!(call(&app, "PATCH", "/api/teams/nmfs/members/max", Some(&lea), Some(json!({"role": "member"}))).await.0, 403);
    assert_eq!(call(&app, "DELETE", "/api/teams/nmfs/members/max", Some(&lea), None).await.0, 403);
    assert_eq!(call(&app, "DELETE", "/api/teams/nmfs", Some(&lea), None).await.0, 403);
    // The leader can promote and remove.
    assert_eq!(call(&app, "PATCH", "/api/teams/nmfs/members/lea", Some(&max), Some(json!({"role": "leader"}))).await.0, 200);
    assert_eq!(call(&app, "PATCH", "/api/teams/nmfs/members/lea", Some(&max), Some(json!({"role": "chef"}))).await.0, 400);
    assert_eq!(call(&app, "DELETE", "/api/teams/nmfs/members/bob", Some(&max), None).await.0, 404, "bob is not a member");
}

#[tokio::test(flavor = "multi_thread")]
async fn last_leader_cannot_leave_or_be_demoted() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    let lea = register(&app, "lea").await;
    create_team(&app, &max, "nmfs", None).await;
    join(&app, &lea, "nmfs").await;
    let (s, v) = call(&app, "PATCH", "/api/teams/nmfs/members/max", Some(&max), Some(json!({"role": "member"}))).await;
    assert_eq!(s, 409);
    assert_eq!(v["error"], "Une équipe garde toujours au moins un chef");
    assert_eq!(call(&app, "DELETE", "/api/teams/nmfs/members/max", Some(&max), None).await.0, 409);
    // A member may leave by themselves.
    assert_eq!(call(&app, "DELETE", "/api/teams/nmfs/members/lea", Some(&lea), None).await.0, 200);
}

#[tokio::test(flavor = "multi_thread")]
async fn non_member_cannot_list_members() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    let eve = register(&app, "eve").await;
    create_team(&app, &max, "nmfs", None).await;
    assert_eq!(call(&app, "GET", "/api/teams/nmfs/members", Some(&eve), None).await.0, 403);
    assert_eq!(call(&app, "GET", "/api/teams/nmfs/members", None, None).await.0, 401);
    let (_, teams) = call(&app, "GET", "/api/teams", Some(&eve), None).await;
    assert_eq!(teams, json!([]));
}

#[tokio::test(flavor = "multi_thread")]
async fn admin_can_delete_any_team() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    let root = register(&app, "root").await;
    create_team(&app, &max, "nmfs", None).await;
    assert_eq!(call(&app, "DELETE", "/api/teams/nmfs", Some(&root), None).await.0, 403);
    nmfs_server::cli::grant(&app.db, "root").await.unwrap();
    let (_, all) = call(&app, "GET", "/api/teams", Some(&root), None).await;
    assert_eq!(all.as_array().unwrap().len(), 1);
    assert_eq!(call(&app, "DELETE", "/api/teams/nmfs", Some(&root), None).await.0, 200);
    let (_, mine) = call(&app, "GET", "/api/my-lineups", Some(&max), None).await;
    assert_eq!(mine, json!([]));
}

#[tokio::test(flavor = "multi_thread")]
async fn team_password_attempts_are_limited() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    let bob = register(&app, "bob").await;
    create_team(&app, &max, "nmfs", Some("secret12")).await;
    let path = "/api/teams/nmfs/join";
    for _ in 0..10 {
        assert_eq!(call(&app, "POST", path, Some(&bob), Some(json!({"password": "guess"}))).await.0, 403);
    }
    assert_eq!(call(&app, "POST", path, Some(&bob), Some(json!({"password": "secret12"}))).await.0, 429);
}

#[tokio::test(flavor = "multi_thread")]
async fn create_team_ignores_car_category() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    let (s, _) = call(&app, "POST", "/api/teams", Some(&max), Some(json!({"id": "nmfs", "car_category": "GT3"}))).await;
    assert_eq!(s, 201);
}

#[tokio::test(flavor = "multi_thread")]
async fn two_leaders_cannot_both_leave() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    let lea = register(&app, "lea").await;
    for i in 0..10 {
        let id = format!("team-{i}");
        create_team(&app, &max, &id, None).await;
        join(&app, &lea, &id).await;
        let (s, _) = call(&app, "PATCH", &format!("/api/teams/{id}/members/lea"), Some(&max), Some(json!({"role": "leader"}))).await;
        assert_eq!(s, 200);
        let (a, b) = (format!("/api/teams/{id}/members/max"), format!("/api/teams/{id}/members/lea"));
        let (a, b) = tokio::join!(call(&app, "DELETE", &a, Some(&max), None), call(&app, "DELETE", &b, Some(&lea), None));
        let mut got = [a.0, b.0];
        got.sort();
        assert_eq!(got, [200, 409], "team {i}");
    }
}
