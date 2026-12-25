//! HTTP client for the team server.

use protocol::TrackUpload;
use serde::{Deserialize, Serialize};
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("identifiants refusés")]
    Unauthorized,
    #[error("serveur injoignable : {0}")]
    Network(String),
    /// 422: the server will never take this request (not a member, unreadable session…).
    #[error("refusé par le serveur : {0}")]
    Rejected(String),
    #[error("erreur serveur {0} : {1}")]
    Server(u16, String),
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Session {
    pub token: String,
    pub username: String,
}

#[derive(Serialize, Deserialize, ts_rs::TS, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Lineup {
    pub id: String,
    #[serde(default)]
    pub my_role: String,
}

#[derive(Clone)]
pub struct ServerApi {
    client: reqwest::Client,
    base: String,
}

impl ServerApi {
    pub fn new(base_url: &str) -> Self {
        let client = reqwest::Client::builder().timeout(TIMEOUT).build().expect("reqwest client");
        Self { client, base: base_url.trim_end_matches('/').to_string() }
    }

    async fn check(resp: Result<reqwest::Response, reqwest::Error>) -> Result<reqwest::Response, ApiError> {
        let resp = resp.map_err(|e| ApiError::Network(e.to_string()))?;
        match resp.status().as_u16() {
            200..=299 => Ok(resp),
            401 => Err(ApiError::Unauthorized),
            422 => {
                let text = resp.text().await.unwrap_or_default();
                let reason = serde_json::from_str::<serde_json::Value>(&text).ok().and_then(|v| v["error"].as_str().map(str::to_owned));
                Err(ApiError::Rejected(reason.unwrap_or(text)))
            }
            code => Err(ApiError::Server(code, resp.text().await.unwrap_or_default())),
        }
    }

    pub async fn login(&self, user: &str, password: &str) -> Result<Session, ApiError> {
        #[derive(Deserialize)]
        struct User {
            username: String,
        }
        #[derive(Deserialize)]
        struct Resp {
            token: String,
            user: User,
        }
        let req = self.client.post(format!("{}/api/auth/login", self.base)).json(&serde_json::json!({"username": user, "password": password}));
        let r: Resp = Self::check(req.send().await).await?.json().await.map_err(|e| ApiError::Network(e.to_string()))?;
        Ok(Session { token: r.token, username: r.user.username })
    }

    pub async fn my_lineups(&self, token: &str) -> Result<Vec<Lineup>, ApiError> {
        let req = self.client.get(format!("{}/api/my-lineups", self.base)).bearer_auth(token);
        Self::check(req.send().await).await?.json().await.map_err(|e| ApiError::Network(e.to_string()))
    }

    pub async fn upload_track(&self, token: &str, team: &str, track: &TrackUpload) -> Result<(), ApiError> {
        let req = self.client.post(format!("{}/api/teams/{team}/track", self.base)).bearer_auth(token).json(track);
        Self::check(req.send().await).await.map(|_| ())
    }

    pub async fn upload_lap(&self, token: &str, body: &[u8]) -> Result<(), ApiError> {
        let req = self
            .client
            .post(format!("{}/api/laps", self.base))
            .bearer_auth(token)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body.to_vec());
        Self::check(req.send().await).await.map(|_| ())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use wiremock::matchers::{header, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    #[tokio::test]
    async fn login_ok_and_unauthorized() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/api/auth/login"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({"token": "jwt", "user": {"id": 1, "username": "Max", "role": "DRIVER"}})))
            .up_to_n_times(1)
            .mount(&server)
            .await;
        Mock::given(method("POST")).and(path("/api/auth/login")).respond_with(ResponseTemplate::new(401)).mount(&server).await;
        let api = ServerApi::new(&server.uri());
        assert_eq!(api.login("Max", "pw").await.unwrap(), Session { token: "jwt".into(), username: "Max".into() });
        assert!(matches!(api.login("Max", "bad").await, Err(ApiError::Unauthorized)));
    }

    #[tokio::test]
    async fn my_lineups_sends_bearer() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/api/my-lineups"))
            .and(header("authorization", "Bearer jwt"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!([{"id": "nmfs-24h", "myRole": "LEADER"}])))
            .mount(&server)
            .await;
        let teams = ServerApi::new(&server.uri()).my_lineups("jwt").await.unwrap();
        assert_eq!(teams, vec![Lineup { id: "nmfs-24h".into(), my_role: "LEADER".into() }]);
    }

    #[tokio::test]
    async fn server_error_is_reported() {
        let server = MockServer::start().await;
        Mock::given(method("POST")).and(path("/api/laps")).respond_with(ResponseTemplate::new(500).set_body_string("db down")).mount(&server).await;
        let err = ServerApi::new(&server.uri()).upload_lap("jwt", b"{}").await.unwrap_err();
        assert!(matches!(err, ApiError::Server(500, ref m) if m == "db down"));
    }

    #[tokio::test]
    async fn unreachable_server_is_network_error() {
        let err = ServerApi::new("http://127.0.0.1:9").my_lineups("jwt").await.unwrap_err();
        assert!(matches!(err, ApiError::Network(_)));
    }

    #[tokio::test]
    async fn status_mapping() {
        let server = MockServer::start().await;
        for (code, p) in [(401, "/a"), (403, "/b"), (404, "/c")] {
            Mock::given(method("GET")).and(path(p)).respond_with(ResponseTemplate::new(code)).mount(&server).await;
        }
        Mock::given(method("POST"))
            .and(path("/api/laps"))
            .respond_with(ResponseTemplate::new(422).set_body_json(serde_json::json!({"error": "Tour sans échantillons"})))
            .mount(&server)
            .await;
        let api = ServerApi::new(&server.uri());
        let get = |p: &str| {
            let req = api.client.get(format!("{}{p}", api.base));
            async move { ServerApi::check(req.send().await).await.map(|_| ()) }
        };
        assert!(matches!(get("/a").await, Err(ApiError::Unauthorized)));
        assert!(matches!(get("/b").await, Err(ApiError::Server(403, _))));
        assert!(matches!(get("/c").await, Err(ApiError::Server(404, _))));
        assert!(matches!(api.upload_lap("jwt", b"{}").await, Err(ApiError::Rejected(ref m)) if m == "Tour sans échantillons"));
    }
}
