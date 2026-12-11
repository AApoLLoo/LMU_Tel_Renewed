//! `/ws/bridge`: `hello` first (within `hello_timeout`), then the bridge's messages go to its team task.

use super::WS_MAX;
use crate::{AppState, auth, teams};
use axum::extract::State;
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade, close_code};
use axum::response::Response;
use protocol::{BridgeMessage, Hello, PROTOCOL_VERSION, RejectReason, ServerMessage};
use tokio::sync::mpsc;

pub async fn handler(ws: WebSocketUpgrade, State(s): State<AppState>) -> Response {
    ws.max_message_size(WS_MAX).max_frame_size(WS_MAX).on_upgrade(move |socket| run(socket, s))
}

async fn send(socket: &mut WebSocket, m: &ServerMessage) -> bool {
    socket.send(Message::text(serde_json::to_string(m).expect("server message serializes"))).await.is_ok()
}

/// `rejected` then close, the reason repeated in the close frame (the bridge relies on `bad_token`).
async fn reject(mut socket: WebSocket, reason: RejectReason, message: &str, close_reason: &'static str) {
    send(&mut socket, &ServerMessage::Rejected { reason, message: message.into() }).await;
    let _ = socket.send(Message::Close(Some(CloseFrame { code: close_code::POLICY, reason: close_reason.into() }))).await;
}

async fn hello(socket: &mut WebSocket, s: &AppState) -> Option<Hello> {
    match tokio::time::timeout(s.config.hello_timeout, socket.recv()).await {
        Ok(Some(Ok(Message::Text(t)))) => match serde_json::from_str(&t) {
            Ok(BridgeMessage::Hello(h)) => Some(h),
            _ => None,
        },
        _ => None,
    }
}

async fn run(mut socket: WebSocket, s: AppState) {
    let Some(hello) = hello(&mut socket, &s).await else {
        let _ = socket.send(Message::Close(Some(CloseFrame { code: close_code::POLICY, reason: "hello_expected".into() }))).await;
        return;
    };
    let Some(user) = auth::user_from_token(&s, &hello.token).await else {
        return reject(socket, RejectReason::BadToken, "Session expirée : reconnecte-toi", "bad_token").await;
    };
    match teams::membership(&s.db, &hello.team_id, user.id).await {
        Ok(Some(_)) => {}
        Ok(None) => return reject(socket, RejectReason::NotMember, "Tu ne fais pas partie de cette équipe", "not_member").await,
        Err(e) => {
            tracing::error!("bridge membership check failed: {e}");
            return;
        }
    }
    if hello.protocol_version != PROTOCOL_VERSION {
        return reject(socket, RejectReason::BadVersion, "Version du bridge incompatible : mets-le à jour", "bad_version").await;
    }

    let team = s.hub.team(&hello.team_id);
    let (out, mut from_team) = mpsc::channel(64);
    let (conn, active_driver) = team.bridge_join(user.username.clone(), out).await;
    tracing::info!(team = %hello.team_id, user = %user.username, bridge = %hello.bridge_version, "bridge connected");
    if send(&mut socket, &ServerMessage::Welcome { active_driver }).await {
        loop {
            tokio::select! {
                m = from_team.recv() => match m {
                    Some(m) => if !send(&mut socket, &m).await { break },
                    None => break, // team deleted
                },
                incoming = socket.recv() => match incoming {
                    Some(Ok(Message::Text(t))) => match serde_json::from_str::<BridgeMessage>(&t) {
                        Ok(BridgeMessage::Hello(_)) => {}
                        Ok(m) => team.bridge_message(conn, m).await,
                        Err(_) => if !send(&mut socket, &ServerMessage::Error { message: "Message illisible".into() }).await { break },
                    },
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                    Some(Ok(_)) => {}
                },
            }
        }
    }
    team.bridge_leave(conn).await;
    tracing::info!(team = %hello.team_id, user = %user.username, "bridge disconnected");
}
