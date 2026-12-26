//! Practice: the tests the team plans, the runs of a session and what the team says of them.

use super::laps::readable_session;
use crate::AppState;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::guest::who;
use crate::hub::load_laps;
use crate::store::Stmt;
use crate::teams::{can_read, membership};
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, patch};
use axum::{Json, Router};
use protocol::{PracticeTest, Run, RunStarted, TestGoal, TestState, Training};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::sqlite::SqliteRow;
use sqlx::{Row, SqlitePool};

const NAME_MAX: usize = 80;
const NOTE_MAX: usize = 2000;
const LAPS_MAX: u32 = 200;

pub(super) fn run_of(r: SqliteRow) -> Run {
    Run {
        start: RunStarted {
            session_id: r.get("session_id"),
            first_lap: r.get("first_lap"),
            vehicle: r.get("vehicle"),
            class: r.get("class"),
            compound: r.get("compound"),
            fuel_l: r.get("fuel_l"),
            wetness: r.get("wetness"),
            setup: serde_json::from_str(r.get("setup")).unwrap_or_default(),
            left_s: r.get("left_s"),
        },
        name: r.get("name"),
        note: r.get("note"),
        test_id: r.get("test_id"),
    }
}

pub(crate) async fn load_runs(db: &SqlitePool, session: &str) -> sqlx::Result<Vec<Run>> {
    Ok(sqlx::query("SELECT * FROM runs WHERE session_id = $1 ORDER BY first_lap").bind(session).fetch_all(db).await?.into_iter().map(run_of).collect())
}

async fn training(State(s): State<AppState>, user: AuthUser, Path(session): Path<String>, headers: HeaderMap) -> ApiResult<Json<Training>> {
    readable_session(&s, &user, &session).await?;
    let laps = load_laps(&s.db, &session).await?;
    let show_setup = match &s.guest {
        Some(g) => g.shows_setup(&g.sight(&s.db, who(&headers)).await),
        None => true,
    };
    let mut runs = load_runs(&s.db, &session).await?;
    if !show_setup {
        runs.iter_mut().for_each(|r| r.start.setup.clear());
    }
    Ok(Json(Training { laps, runs }))
}

/// What is left out stays as it is: two people may write about the same run.
#[derive(Deserialize)]
struct Said {
    name: Option<String>,
    note: Option<String>,
}

/// Any member may note a run, also one of a session recorded before runs were: any of its laps can start it.
async fn note(State(s): State<AppState>, user: AuthUser, Path((session, first_lap)): Path<(String, u32)>, Json(b): Json<Said>) -> ApiResult<Json<Value>> {
    readable_session(&s, &user, &session).await?;
    let (name, note) = (b.name.as_deref().map(str::trim), b.note.as_deref().map(str::trim));
    let over = |text: Option<&str>, max| text.is_some_and(|t| t.chars().count() > max);
    if over(name, NAME_MAX) || over(note, NOTE_MAX) {
        return Err(ApiError::Unprocessable(format!("{NAME_MAX} caractères au plus pour le nom, {NOTE_MAX} pour la note")));
    }
    let kept = Stmt::new(
        "INSERT INTO runs (session_id, first_lap, name, note) SELECT $1, $2, COALESCE($3, ''), COALESCE($4, '')
         WHERE EXISTS (SELECT 1 FROM runs WHERE session_id = $1 AND first_lap = $2) OR EXISTS (SELECT 1 FROM laps WHERE session_id = $1 AND lap = $2)
         ON CONFLICT (session_id, first_lap) DO UPDATE SET name = COALESCE($3, runs.name), note = COALESCE($4, runs.note)",
    )
    .bind(&session)
    .bind(first_lap)
    .bind(name)
    .bind(note);
    if s.store.write(vec![kept]).await? == [0] {
        return Err(ApiError::NotFound);
    }
    Ok(Json(json!({ "ok": true })))
}

/// The word an enum has on the wire, also kept in the database.
pub(super) fn word<T: serde::Serialize>(v: T) -> String {
    json!(v).as_str().unwrap_or_default().into()
}

async fn load_tests(db: &SqlitePool, team: &str) -> ApiResult<Json<Vec<PracticeTest>>> {
    let rows = sqlx::query("SELECT id, goal, name, laps, state FROM tests WHERE team_id = $1 ORDER BY id").bind(team).fetch_all(db).await?;
    let read = |r: SqliteRow| {
        let value = json!({ "id": r.get::<i64, _>("id"), "goal": r.get::<String, _>("goal"), "name": r.get::<String, _>("name"), "laps": r.get::<u32, _>("laps"), "state": r.get::<String, _>("state") });
        serde_json::from_value(value).map_err(|e| ApiError::Internal(e.into()))
    };
    Ok(Json(rows.into_iter().map(read).collect::<ApiResult<_>>()?))
}

/// What is planned is the team's own: a visitor does not see it.
async fn may_plan(s: &AppState, user: &AuthUser, team: &str) -> ApiResult<()> {
    if s.guest.as_ref().is_some_and(|g| g.visit.is_some()) || !can_read(user, membership(&s.db, team, user.id).await?) {
        return Err(ApiError::Forbidden);
    }
    Ok(())
}

/// The team of a test, after checking `user` may change it.
async fn test_team(s: &AppState, user: &AuthUser, id: i64) -> ApiResult<String> {
    let team: Option<String> = sqlx::query_scalar("SELECT team_id FROM tests WHERE id = $1").bind(id).fetch_optional(&s.db).await?;
    let team = team.ok_or(ApiError::NotFound)?;
    may_plan(s, user, &team).await?;
    Ok(team)
}

async fn tests(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>) -> ApiResult<Json<Vec<PracticeTest>>> {
    may_plan(&s, &user, &team).await?;
    load_tests(&s.db, &team).await
}

#[derive(Deserialize)]
struct NewTest {
    goal: TestGoal,
    name: String,
    laps: u32,
}

async fn add_test(State(s): State<AppState>, user: AuthUser, Path(team): Path<String>, Json(t): Json<NewTest>) -> ApiResult<(StatusCode, Json<Vec<PracticeTest>>)> {
    may_plan(&s, &user, &team).await?;
    let name = t.name.trim();
    if !(1..=NAME_MAX).contains(&name.chars().count()) || !(1..=LAPS_MAX).contains(&t.laps) {
        return Err(ApiError::Unprocessable(format!("Il faut un nom de {NAME_MAX} caractères au plus, et de 1 à {LAPS_MAX} tours")));
    }
    s.store.write(vec![Stmt::new("INSERT INTO tests (team_id, goal, name, laps) VALUES ($1, $2, $3, $4)").bind(&team).bind(word(t.goal)).bind(name).bind(t.laps)]).await?;
    Ok((StatusCode::CREATED, load_tests(&s.db, &team).await?))
}

#[derive(Deserialize)]
struct NewState {
    state: TestState,
}

async fn set_state(State(s): State<AppState>, user: AuthUser, Path(id): Path<i64>, Json(b): Json<NewState>) -> ApiResult<Json<Vec<PracticeTest>>> {
    let team = test_team(&s, &user, id).await?;
    let mut batch = vec![Stmt::new("UPDATE tests SET state = $1 WHERE id = $2").bind(word(b.state)).bind(id)];
    if b.state == TestState::Active {
        batch.insert(0, Stmt::new("UPDATE tests SET state = 'todo' WHERE team_id = $1 AND state = 'active'").bind(&team));
    }
    s.store.write(batch).await?;
    load_tests(&s.db, &team).await
}

async fn remove_test(State(s): State<AppState>, user: AuthUser, Path(id): Path<i64>) -> ApiResult<Json<Vec<PracticeTest>>> {
    let team = test_team(&s, &user, id).await?;
    s.store.write(vec![Stmt::new("DELETE FROM tests WHERE id = $1").bind(id)]).await?;
    load_tests(&s.db, &team).await
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/sessions/{id}/training", get(training))
        .route("/api/sessions/{id}/runs/{first_lap}", patch(note))
        .route("/api/teams/{id}/tests", get(tests).post(add_test))
        .route("/api/tests/{id}", patch(set_state).delete(remove_test))
}
