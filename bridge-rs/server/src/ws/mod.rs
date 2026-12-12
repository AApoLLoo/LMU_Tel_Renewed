//! WebSocket endpoints: `/ws/bridge` (drivers' bridges) and `/ws/site` (engineers' screens).

pub mod bridge;
pub mod site;

use axum::extract::ws::{CloseFrame, Message, WebSocket, close_code};
use serde::{Serialize, de::DeserializeOwned};
use std::time::Duration;

/// Largest frame or message accepted from a client.
pub const WS_MAX: usize = 256 * 1024;

async fn send_json(socket: &mut WebSocket, m: &impl Serialize) -> bool {
    socket.send(Message::text(serde_json::to_string(m).expect("message serializes"))).await.is_ok()
}

/// Closes with a policy-violation code and a machine-readable reason.
async fn close_with(socket: &mut WebSocket, reason: &'static str) {
    let _ = socket.send(Message::Close(Some(CloseFrame { code: close_code::POLICY, reason: reason.into() }))).await;
}

/// The first message, if it is text that parses as `T` within `timeout`.
async fn first_message<T: DeserializeOwned>(socket: &mut WebSocket, timeout: Duration) -> Option<T> {
    match tokio::time::timeout(timeout, socket.recv()).await {
        Ok(Some(Ok(Message::Text(t)))) => serde_json::from_str(&t).ok(),
        _ => None,
    }
}
