//! WebSocket link to the team server: hello first, reconnect with backoff, presence-only when another driver is active.

use crate::log::LogSink;
use crate::rates::{RETRY_MIN, next_retry};
use futures_util::{SinkExt, StreamExt};
use protocol::{BridgeMessage, Hello, RejectReason, ServerMessage, SessionStarted};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, watch};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

/// Live messages are never queued for long: a full channel drops them (callers use `try_send`).
const CHANNEL: usize = 64;

#[derive(Debug, Clone, PartialEq)]
pub enum LinkStatus {
    Connecting,
    Connected { active_driver: Option<String>, last_sent: Option<Instant> },
    Backoff { retry_in: Duration },
    PresenceOnly { active_driver: Option<String> },
    Unauthorized,
    /// The server refused this bridge for good (not a member, protocol version).
    Refused { message: String },
    Stopped,
}

pub struct LinkHandle {
    pub tx: mpsc::Sender<BridgeMessage>,
    pub status: watch::Receiver<LinkStatus>,
}

/// `https://host` → `wss://host/ws/bridge`.
pub fn ws_url(server: &str) -> String {
    let base = server.trim_end_matches('/');
    let base = base.strip_prefix("https://").map(|r| format!("wss://{r}")).or_else(|| base.strip_prefix("http://").map(|r| format!("ws://{r}")));
    format!("{}/ws/bridge", base.unwrap_or_else(|| server.trim_end_matches('/').to_string()))
}

/// `me` is this bridge's account name, to recognise `active_driver_changed` about us.
pub fn spawn_link(ws_url: String, hello: Hello, me: String, log: LogSink) -> LinkHandle {
    let (tx, rx) = mpsc::channel(CHANNEL);
    let (status_tx, status) = watch::channel(LinkStatus::Connecting);
    tokio::spawn(run(ws_url, hello, me, log, rx, status_tx));
    LinkHandle { tx, status }
}

enum End {
    /// Connection lost: retry.
    Retry,
    /// Do not reconnect; final status already set.
    Stop,
}

fn may_send_when_not_active(m: &BridgeMessage) -> bool {
    matches!(m, BridgeMessage::Presence(_) | BridgeMessage::SessionStarted(_) | BridgeMessage::LapCompleted(_))
}

/// The last session start and when it was emitted: resent on every connection.
type LastSession = Option<(SessionStarted, Instant)>;

fn remember_session(last: &mut LastSession, m: &BridgeMessage) {
    if let BridgeMessage::SessionStarted(s) = m {
        *last = Some((s.clone(), Instant::now()));
    }
}

/// The game session kept running since it was announced: the server dates the session from this.
fn refreshed((s, at): &(SessionStarted, Instant)) -> BridgeMessage {
    BridgeMessage::SessionStarted(SessionStarted { elapsed_s: s.elapsed_s.map(|e| e + at.elapsed().as_secs_f64()), ..s.clone() })
}

/// Runs `fut` (a wait while not connected) and keeps reading the queue meanwhile: other messages are
/// stale and dropped, a session start is remembered with the time it was emitted. `None` when the
/// engine has closed the queue.
async fn offline<T>(fut: impl std::future::Future<Output = T>, rx: &mut mpsc::Receiver<BridgeMessage>, last: &mut LastSession) -> Option<T> {
    tokio::pin!(fut);
    loop {
        tokio::select! {
            out = &mut fut => return Some(out),
            m = rx.recv() => match m {
                Some(m) => remember_session(last, &m),
                None => return None,
            },
        }
    }
}

async fn run(url: String, hello: Hello, me: String, log: LogSink, mut rx: mpsc::Receiver<BridgeMessage>, status: watch::Sender<LinkStatus>) {
    let mut backoff = RETRY_MIN;
    let mut last_session = None;
    loop {
        status.send_replace(LinkStatus::Connecting);
        match session(&url, &hello, &me, &log, &mut rx, &status, &mut backoff, &mut last_session).await {
            End::Stop => return,
            End::Retry => {}
        }
        status.send_replace(LinkStatus::Backoff { retry_in: backoff });
        let _ = offline(tokio::time::sleep(backoff), &mut rx, &mut last_session).await;
        backoff = next_retry(backoff);
        if rx.is_closed() {
            status.send_replace(LinkStatus::Stopped);
            return;
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn session(
    url: &str,
    hello: &Hello,
    me: &str,
    log: &LogSink,
    rx: &mut mpsc::Receiver<BridgeMessage>,
    status: &watch::Sender<LinkStatus>,
    backoff: &mut Duration,
    last_session: &mut LastSession,
) -> End {
    let Some(conn) = offline(connect_async(url), rx, last_session).await else {
        status.send_replace(LinkStatus::Stopped);
        return End::Stop;
    };
    let ws = match conn {
        Ok((ws, _)) => ws,
        Err(e) => {
            log.warn(format!("Serveur injoignable : {e}"));
            return End::Retry;
        }
    };
    let (mut write, mut read) = ws.split();
    // Same as while offline: what is still queued is stale, except the session start.
    while let Ok(m) = rx.try_recv() {
        remember_session(last_session, &m);
    }
    let hello = serde_json::to_string(&BridgeMessage::Hello(hello.clone())).expect("hello serializes");
    if write.send(Message::text(hello)).await.is_err() {
        return End::Retry;
    }
    // Sent again on every connection: the server may have missed it or restarted.
    if let Some(last) = last_session
        && write.send(Message::text(serde_json::to_string(&refreshed(last)).expect("message serializes"))).await.is_err()
    {
        return End::Retry;
    }
    let (mut active, mut presence_only) = (None::<String>, false);
    loop {
        tokio::select! {
            out = rx.recv() => {
                let Some(m) = out else {
                    let _ = write.close().await;
                    status.send_replace(LinkStatus::Stopped);
                    return End::Stop;
                };
                remember_session(last_session, &m);
                if presence_only && !may_send_when_not_active(&m) {
                    continue;
                }
                let text = serde_json::to_string(&m).expect("message serializes");
                if write.send(Message::text(text)).await.is_err() {
                    return End::Retry;
                }
                status.send_if_modified(|s| match s {
                    LinkStatus::Connected { last_sent, .. } => {
                        *last_sent = Some(Instant::now());
                        true
                    }
                    _ => false,
                });
            }
            incoming = read.next() => {
                let text = match incoming {
                    Some(Ok(Message::Text(t))) => t,
                    Some(Ok(Message::Close(frame))) => {
                        if frame.is_some_and(|f| f.reason.as_str() == "bad_token") {
                            log.error("Session expirée : reconnecte-toi");
                            status.send_replace(LinkStatus::Unauthorized);
                            return End::Stop;
                        }
                        return End::Retry;
                    }
                    Some(Ok(_)) => continue,
                    Some(Err(_)) | None => return End::Retry,
                };
                let Ok(msg) = serde_json::from_str::<ServerMessage>(&text) else {
                    log.debug(format!("Message serveur inconnu : {text}"));
                    continue;
                };
                match msg {
                    ServerMessage::Welcome { active_driver } => {
                        *backoff = RETRY_MIN;
                        active = active_driver;
                        log.info("Connecté au serveur");
                    }
                    ServerMessage::ActiveDriverChanged { active_driver } => {
                        if active_driver.as_deref() == Some(me) {
                            presence_only = false;
                        }
                        active = active_driver;
                    }
                    ServerMessage::Rejected { reason: RejectReason::NotActiveDriver, message } => {
                        presence_only = true;
                        log.info(format!("Un autre pilote roule : {message}"));
                    }
                    ServerMessage::Rejected { reason: RejectReason::BadToken, .. } => {
                        log.error("Session expirée : reconnecte-toi");
                        status.send_replace(LinkStatus::Unauthorized);
                        return End::Stop;
                    }
                    ServerMessage::Rejected { message, .. } => {
                        log.error(format!("Refusé par le serveur : {message}"));
                        status.send_replace(LinkStatus::Refused { message });
                        return End::Stop;
                    }
                    ServerMessage::Error { message } => log.warn(format!("Erreur serveur : {message}")),
                }
                status.send_replace(if presence_only {
                    LinkStatus::PresenceOnly { active_driver: active.clone() }
                } else {
                    LinkStatus::Connected { active_driver: active.clone(), last_sent: None }
                });
            }
        }
    }
}
