//! NMFS team server: receives the bridges, owns each team's race state, serves the site.

pub mod client_ip;
pub mod auth;
pub mod cli;
pub mod cloudflare;
pub mod config;
pub mod db;
pub mod embedded;
pub mod error;
pub mod garage;
pub mod guest;
pub mod hub;
pub mod import;
pub mod race;
pub mod replica;
pub mod retention;
pub mod http;
pub mod session_id;
pub mod site_files;
pub mod store;
pub mod teams;
pub mod ws;

use axum::Router;
use axum::http::{HeaderValue, Method, header};
use axum::routing::get;
use axum::{Json, extract::State};
use config::Config;
use sqlx::SqlitePool;
use std::net::SocketAddr;
use std::sync::Arc;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::limit::RequestBodyLimitLayer;

/// Default request body limit (`/api/laps` has its own).
pub const BODY_LIMIT: usize = 256 * 1024;

#[derive(Clone)]
pub struct AppState {
    /// To read. Every write goes through `store`.
    pub db: SqlitePool,
    pub store: store::Store,
    pub config: Arc<Config>,
    pub limiter: Arc<client_ip::LoginLimiter>,
    pub hub: hub::Hub,
    /// Set for the visitors' door only.
    pub guest: Option<guest::Guest>,
}

async fn health(State(s): State<AppState>) -> (axum::http::StatusCode, Json<serde_json::Value>) {
    match sqlx::query("SELECT 1").execute(&s.db).await {
        Ok(_) => (axum::http::StatusCode::OK, Json(serde_json::json!({ "ok": true }))),
        Err(e) => {
            tracing::warn!("health: database unreachable: {e}");
            (axum::http::StatusCode::SERVICE_UNAVAILABLE, Json(serde_json::json!({ "ok": false })))
        }
    }
}

pub fn router(state: AppState) -> Router {
    let origin = HeaderValue::from_str(&state.config.site_origin).expect("SITE_ORIGIN is a valid header value");
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list([origin]))
        .allow_methods([Method::GET, Method::POST, Method::PATCH, Method::DELETE])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);
    let api = Router::new()
        .route("/health", get(health))
        .merge(http::accounts::routes())
        .merge(http::teams::routes())
        .merge(http::laps::routes())
        .merge(http::training::routes())
        .merge(http::data::routes())
        .merge(http::garage::routes())
        .merge(http::seals::routes())
        .route("/ws/bridge", get(ws::bridge::handler))
        .route("/ws/site", get(ws::site::handler))
        .layer(RequestBodyLimitLayer::new(BODY_LIMIT))
        .merge(http::laps::upload_routes());
    let all = match &state.config.site_dir {
        Some(dir) => site_files::with_site(api, dir, &state.config.site_origin),
        None => api,
    };
    all.layer(cors).with_state(state)
}

/// Connects to the database, binds `listen_addr` and serves in a background task.
/// Returns the bound address (useful with port 0) and the task.
pub async fn spawn(config: Config) -> anyhow::Result<(SocketAddr, tokio::task::JoinHandle<()>)> {
    let db = db::connect(&config.db_path).await?;
    let listener = tokio::net::TcpListener::bind(config.listen_addr).await?;
    let addr = listener.local_addr()?;
    tokio::spawn(retention::run(db.clone(), config.retention_days));
    Ok((addr, serve_on(listener, router(state(db, config)))))
}

fn state(db: SqlitePool, config: Config) -> AppState {
    let store = store::Store::local(db.clone());
    AppState { hub: hub::Hub::new(store.clone()), db, store, config: Arc::new(config), limiter: Arc::default(), guest: None }
}

/// Serves in a background task; aborting it closes the port.
fn serve_on(listener: tokio::net::TcpListener, app: Router) -> tokio::task::JoinHandle<()> {
    let app = app.into_make_service_with_connect_info::<SocketAddr>();
    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app).await {
            tracing::error!("server stopped: {e}");
        }
    })
}

/// Runs the server until Ctrl-C / SIGTERM.
pub async fn serve(config: Config) -> anyhow::Result<()> {
    tracing::info!(listen = %config.listen_addr, proxy_mode = ?config.proxy_mode, "starting");
    let (addr, task) = spawn(config).await?;
    tracing::info!(%addr, "listening");
    tokio::select! {
        _ = task => {}
        _ = shutdown_signal() => tracing::info!("shutting down"),
    }
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = tokio::signal::ctrl_c();
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("SIGTERM handler");
        tokio::select! { _ = ctrl_c => {}, _ = term.recv() => {} }
    }
    #[cfg(not(unix))]
    let _ = ctrl_c.await;
}
