//! `/ws/site`: an engineer's screen. Checks the origin, then `hello`; sends `welcome`, the
//! snapshot, then the team's events in order and the live car / field at a capped rate.

use super::{WS_MAX, close_with, first_message, send_json};
use crate::guest::READ_ONLY;
use crate::hub::{EditError, SiteOut};
use crate::{AppState, auth, teams};
use axum::extract::State;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::http::{HeaderMap, header};
use axum::response::Response;
use protocol::{SITE_PROTOCOL_VERSION, SiteEvent, SiteRejectReason, SiteRequest, TeamRole};
use std::time::Duration;
use tokio::sync::{mpsc, watch};
use tokio::time::MissedTickBehavior;

pub const CAR_INTERVAL: Duration = Duration::from_millis(100);
pub const FIELD_INTERVAL: Duration = Duration::from_millis(500);

pub async fn handler(ws: WebSocketUpgrade, State(s): State<AppState>, headers: HeaderMap) -> Response {
    let origin_ok = headers.get(header::ORIGIN).is_some_and(|o| o.as_bytes() == s.config.site_origin.as_bytes());
    ws.max_message_size(WS_MAX).max_frame_size(WS_MAX).on_upgrade(move |socket| run(socket, s, origin_ok))
}

async fn reject(mut socket: WebSocket, reason: SiteRejectReason, message: &str, close_reason: &'static str) {
    send_json(&mut socket, &SiteEvent::Rejected { reason, message: message.into() }).await;
    close_with(&mut socket, close_reason).await;
}

fn interval(period: Duration) -> tokio::time::Interval {
    let mut i = tokio::time::interval(period);
    i.set_missed_tick_behavior(MissedTickBehavior::Delay);
    i
}

/// The latest value if it changed since last sent.
fn changed<T: Clone>(rx: &mut watch::Receiver<Option<T>>) -> Option<T> {
    if rx.has_changed().unwrap_or(false) { rx.borrow_and_update().clone() } else { None }
}

async fn run(mut socket: WebSocket, s: AppState, origin_ok: bool) {
    // Read before any answer: closing with the hello unread resets the connection, and the answer is lost.
    let hello = first_message(&mut socket, s.config.hello_timeout).await;
    if !origin_ok {
        return reject(socket, SiteRejectReason::BadOrigin, "Origine non autorisée", "bad_origin").await;
    }
    let Some(SiteRequest::Hello { protocol_version, token, team_id }) = hello else {
        return close_with(&mut socket, "hello_expected").await;
    };
    let user = match auth::user_from_token(&s, &token).await {
        Ok(Some(user)) => user,
        Ok(None) => return reject(socket, SiteRejectReason::BadToken, "Session expirée : reconnecte-toi", "bad_token").await,
        Err(e) => {
            tracing::error!("token check failed: {e}");
            return;
        }
    };
    let role = match teams::membership(&s.db, &team_id, user.id).await {
        Ok(Some(_)) if s.guest.is_some() => TeamRole::Member,
        Ok(Some(role)) => role,
        // An admin may watch any team, with a leader's rights.
        Ok(None) if user.is_admin => TeamRole::Leader,
        Ok(None) => return reject(socket, SiteRejectReason::NotMember, "Tu ne fais pas partie de cette équipe", "not_member").await,
        Err(e) => {
            tracing::error!("site membership check failed: {e}");
            return;
        }
    };
    if protocol_version != SITE_PROTOCOL_VERSION {
        return reject(socket, SiteRejectReason::BadVersion, "Version du site incompatible : recharge la page", "bad_version").await;
    }

    let team = s.hub.team(&team_id);
    let (events, mut events_rx) = mpsc::channel(crate::hub::team::SITE_EVENTS_CAPACITY);
    let (car, mut car_rx) = watch::channel(None);
    let (field, mut field_rx) = watch::channel(None);
    let (conn, snapshot) = team.site_join(user.username.clone(), SiteOut { events, car, field }).await;
    // The snapshot already carries the current car and field.
    car_rx.mark_unchanged();
    field_rx.mark_unchanged();
    let (mut car_tick, mut field_tick) = (interval(CAR_INTERVAL), interval(FIELD_INTERVAL));
    // What a friend may see; everything for the team.
    let visible = |e: SiteEvent| match &s.guest {
        Some(g) => g.filter(e),
        None => Some(e),
    };
    let snapshot = visible(SiteEvent::Snapshot(snapshot)).expect("the snapshot always goes out");
    if send_json(&mut socket, &SiteEvent::Welcome { role }).await && send_json(&mut socket, &snapshot).await {
        loop {
            let ok = tokio::select! {
                e = events_rx.recv() => match e {
                    Some(e) => match visible(e) {
                        Some(e) => send_json(&mut socket, &e).await,
                        None => true,
                    },
                    None => false, // too slow, or team deleted
                },
                _ = car_tick.tick() => match changed(&mut car_rx) {
                    Some(c) => send_json(&mut socket, &SiteEvent::Car(c)).await,
                    None => true,
                },
                _ = field_tick.tick() => match changed(&mut field_rx) {
                    Some(f) => send_json(&mut socket, &SiteEvent::Field(f)).await,
                    None => true,
                },
                incoming = socket.recv() => match incoming {
                    Some(Ok(Message::Text(t))) => match serde_json::from_str::<SiteRequest>(&t) {
                        Ok(SiteRequest::Hello { .. }) => true,
                        Ok(_) if s.guest.is_some() => send_json(&mut socket, &SiteEvent::Error { message: READ_ONLY.into() }).await,
                        Ok(SiteRequest::StrategyEdit { base_version, plan }) => match team.strategy_edit(user.username.clone(), base_version, plan).await {
                            Ok(_) => true, // the broadcast reaches the author too
                            Err(EditError::Conflict(current)) => send_json(&mut socket, &SiteEvent::StrategyConflict { current }).await,
                            Err(EditError::TooLarge) => send_json(&mut socket, &SiteEvent::Error { message: "Stratégie trop volumineuse (256 Ko maximum)".into() }).await,
                        },
                        Ok(SiteRequest::ChatSend { text }) => match team.chat(user.username.clone(), text).await {
                            Ok(()) => true,
                            Err(message) => send_json(&mut socket, &SiteEvent::Error { message }).await,
                        },
                        Err(_) => send_json(&mut socket, &SiteEvent::Error { message: "Message illisible".into() }).await,
                    },
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => false,
                    Some(Ok(_)) => true,
                },
            };
            if !ok {
                break;
            }
        }
    }
    team.site_leave(conn).await;
}
