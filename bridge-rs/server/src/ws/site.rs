//! `/ws/site`: an engineer's screen. Checks the origin, then `hello`; sends `welcome`, the
//! snapshot, then the team's events in order and the live car / field at a capped rate.

use super::{WS_MAX, close_with, first_message, send_json};
use crate::guest::{self, Sight};
use crate::hub::{EditError, SiteOut};
use crate::{AppState, auth, teams};
use axum::extract::State;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::http::{HeaderMap, header};
use axum::response::Response;
use protocol::{FieldHistory, GarageLevel, SITE_PROTOCOL_VERSION, SiteEvent, SiteRejectReason, SiteRequest, Snapshot, TeamRole};
use std::time::Duration;
use tokio::sync::{mpsc, watch};
use tokio::time::MissedTickBehavior;

pub const CAR_INTERVAL: Duration = Duration::from_millis(100);
pub const FIELD_INTERVAL: Duration = Duration::from_millis(500);
/// A visitor costs the team half as much.
const VISIT_CAR_INTERVAL: Duration = Duration::from_millis(200);
const VISIT_FIELD_INTERVAL: Duration = Duration::from_secs(1);
/// A screen among others, which shows the car's fuel and tyres only.
const LIGHT_CAR_INTERVAL: Duration = Duration::from_millis(500);

pub async fn handler(ws: WebSocketUpgrade, State(s): State<AppState>, headers: HeaderMap) -> Response {
    let origin_ok = headers.get(header::ORIGIN).is_some_and(|o| o.as_bytes() == s.config.site_origin.as_bytes());
    let pc = guest::who(&headers).map(str::to_owned);
    ws.max_message_size(WS_MAX).max_frame_size(WS_MAX).on_upgrade(move |socket| run(socket, s, origin_ok, pc))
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

/// Without the laps and the history: in a long race they weigh more than all the rest.
fn lighter(event: SiteEvent) -> Option<SiteEvent> {
    match event {
        SiteEvent::Snapshot(s) => Some(SiteEvent::Snapshot(Snapshot { laps: Vec::new(), field_history: FieldHistory::default(), ..s })),
        SiteEvent::Lap(_) | SiteEvent::FieldLap(_) | SiteEvent::FieldStop(_) | SiteEvent::FieldHistory(_) | SiteEvent::RunStarted { .. } => None,
        e => Some(e),
    }
}

/// Sends what there is to show; `false` once the connection is lost.
async fn show(socket: &mut WebSocket, event: Option<SiteEvent>) -> bool {
    match event {
        Some(e) => send_json(socket, &e).await,
        None => true,
    }
}

async fn run(mut socket: WebSocket, s: AppState, origin_ok: bool, pc: Option<String>) {
    // Read before any answer: closing with the hello unread resets the connection, and the answer is lost.
    let hello = first_message(&mut socket, s.config.hello_timeout).await;
    if !origin_ok {
        return reject(socket, SiteRejectReason::BadOrigin, "Origine non autorisée", "bad_origin").await;
    }
    let Some(SiteRequest::Hello { protocol_version, token, team_id, light }) = hello else {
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

    let visit = s.guest.as_ref().and_then(|g| g.visit.as_ref().map(|v| (g, v)));
    let mut sight = Sight { level: GarageLevel::Open, engineer: None, open: true };
    let mut _seat = None;
    if let Some((guest, visit)) = visit {
        sight = guest.sight(&s.db, pc.as_deref()).await;
        if sight.level == GarageLevel::Closed {
            return reject(socket, SiteRejectReason::Closed, "Ce garage est fermé", "garage_closed").await;
        }
        // The engineer was asked to come.
        if sight.engineer.is_none() {
            match visit.seats.clone().try_acquire_owned() {
                Ok(seat) => _seat = Some(seat),
                Err(_) => return reject(socket, SiteRejectReason::Closed, &format!("Garage plein : {} visiteurs au plus", guest::VISITORS), "garage_full").await,
            }
        }
    }

    let team = s.hub.team(&team_id);
    let (events, mut events_rx) = mpsc::channel(crate::hub::team::SITE_EVENTS_CAPACITY);
    let (car, mut car_rx) = watch::channel(None);
    let (field, mut field_rx) = watch::channel(None);
    let (conn, snapshot) = team.site_join(user.username.clone(), SiteOut { events, car, field }).await;
    // The snapshot already carries the current car and field.
    car_rx.mark_unchanged();
    field_rx.mark_unchanged();
    let (car_every, field_every) = if visit.is_some() { (VISIT_CAR_INTERVAL, VISIT_FIELD_INTERVAL) } else { (CAR_INTERVAL, FIELD_INTERVAL) };
    let (mut car_tick, mut field_tick) = (interval(if light { LIGHT_CAR_INTERVAL } else { car_every }), interval(field_every));
    // What a visitor may see; everything for the team.
    let visible = |e: SiteEvent| {
        let shown = match &s.guest {
            Some(g) => g.filter(&sight, e),
            None => Some(e),
        };
        if light { shown.and_then(lighter) } else { shown }
    };
    let snapshot = visible(SiteEvent::Snapshot(snapshot)).expect("the snapshot always goes out");
    if send_json(&mut socket, &SiteEvent::Welcome { role }).await && send_json(&mut socket, &snapshot).await {
        loop {
            let ok = tokio::select! {
                e = events_rx.recv() => match e {
                    Some(e) => show(&mut socket, visible(e)).await,
                    None => false, // too slow, or team deleted
                },
                _ = car_tick.tick() => {
                    let same = match visit {
                        Some((guest, _)) => guest.sight(&s.db, pc.as_deref()).await == sight,
                        None => true,
                    };
                    // The visitor comes back with what the garage now shows.
                    same && show(&mut socket, changed(&mut car_rx).and_then(|c| visible(SiteEvent::Car(c)))).await
                },
                _ = field_tick.tick() => show(&mut socket, changed(&mut field_rx).and_then(|f| visible(SiteEvent::Field(f)))).await,
                incoming = socket.recv() => match incoming {
                    Some(Ok(Message::Text(t))) => {
                        // Read again: the engineer's stint may just have ended.
                        let author = match &s.guest {
                            None => Ok(user.username.clone()),
                            Some(g) => g.sight(&s.db, pc.as_deref()).await.engineer.map(|name| format!("{name} (invité)")).ok_or(g.why),
                        };
                        match (serde_json::from_str::<SiteRequest>(&t), author) {
                            (Ok(SiteRequest::Hello { .. }), _) => true,
                            (Ok(_), Err(why)) => send_json(&mut socket, &SiteEvent::Error { message: why.into() }).await,
                            (Ok(SiteRequest::StrategyEdit { base_version, plan }), Ok(author)) => match team.strategy_edit(author, base_version, plan).await {
                                Ok(_) => true, // the broadcast reaches the author too
                                Err(EditError::Conflict(current)) => send_json(&mut socket, &SiteEvent::StrategyConflict { current }).await,
                                Err(EditError::TooLarge) => send_json(&mut socket, &SiteEvent::Error { message: "Stratégie trop volumineuse (256 Ko maximum)".into() }).await,
                            },
                            (Ok(SiteRequest::ChatSend { text }), Ok(author)) => match team.chat(author, text).await {
                                Ok(()) => true,
                                Err(message) => send_json(&mut socket, &SiteEvent::Error { message }).await,
                            },
                            (Err(_), _) => send_json(&mut socket, &SiteEvent::Error { message: "Message illisible".into() }).await,
                        }
                    }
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
