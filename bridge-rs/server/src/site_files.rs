//! Serves the built site, so that the app needs no other web server.

use crate::error::ApiError;
use axum::Router;
use axum::http::{HeaderName, HeaderValue, header};
use axum::routing::any;
use std::path::Path;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::set_header::SetResponseHeaderLayer;

/// Added to the API's routes: the site's files, `index.html` for the pages it draws itself.
pub fn with_site<S: Clone + Send + Sync + 'static>(api: Router<S>, dir: &Path, origin: &str) -> Router<S> {
    let not_found = || any(|| async { ApiError::NotFound });
    // An unknown API address stays an error, not a page.
    api.route("/api/{*rest}", not_found()).route("/ws/{*rest}", not_found()).fallback_service(files(dir, origin))
}

/// The site alone, allowed to call `origin` only.
pub fn files(dir: &Path, origin: &str) -> Router {
    // The same as site/public/_headers.
    let csp = format!(
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' {origin} {}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
        origin.replacen("http", "ws", 1)
    );
    let set = |name: HeaderName, value: &str| SetResponseHeaderLayer::overriding(name, HeaderValue::from_str(value).expect("header value"));
    Router::new()
        .fallback_service(ServeDir::new(dir).fallback(ServeFile::new(dir.join("index.html"))))
        .layer(set(header::CONTENT_SECURITY_POLICY, &csp))
        .layer(set(header::X_CONTENT_TYPE_OPTIONS, "nosniff"))
        .layer(set(header::REFERRER_POLICY, "no-referrer"))
        // An updated app must not open yesterday's page, whose scripts are gone.
        .layer(set(header::CACHE_CONTROL, "no-cache"))
}
