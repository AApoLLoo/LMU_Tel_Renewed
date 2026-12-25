//! How a garage's race goes, for the other teams of the Paddock.

use crate::AppState;
use crate::error::{ApiError, ApiResult};
use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use protocol::{Field, GarageCard, GarageLevel, GarageLive};

/// LMU's phase for a full-course yellow.
const FULL_COURSE_YELLOW: u8 = 6;

/// `driving`: someone of the garage is in the car now. The last field stays in memory after that.
pub(crate) fn live(field: Option<&Field>, driving: bool) -> Option<GarageLive> {
    let f = field.filter(|_| driving)?;
    let me = f.vehicles.iter().find(|v| v.is_player)?;
    Some(GarageLive {
        track: f.session.track.clone(),
        kind: f.session.kind,
        driver: me.driver.clone(),
        class: me.class.clone(),
        class_position: me.class_position,
        class_cars: f.vehicles.iter().filter(|v| v.class == me.class).count() as u32,
        remaining_s: f.session.remaining_s,
        in_pits: me.in_pits || me.in_garage,
        yellow: f.session.game_phase == FULL_COURSE_YELLOW || f.session.sector_flags.iter().any(|s| *s > 0),
        best_lap_s: me.best_lap_s,
        last_lap_s: me.last_lap_s,
    })
}

/// Asked by the app of the garage itself, which hands it to the others: no token.
async fn card(State(s): State<AppState>) -> ApiResult<Json<GarageCard>> {
    let Some((guest, visit)) = s.guest.as_ref().and_then(|g| Some((g, g.visit.as_ref()?))) else { return Err(ApiError::NotFound) };
    let level = guest.level(&s.db).await;
    let chosen: Option<String> = sqlx::query_scalar("SELECT garage_name FROM teams WHERE id = $1").bind(&visit.team_id).fetch_one(&s.db).await?;
    let name = match chosen {
        None if !visit.alone => crate::teams::first_leader(&s.db, &visit.team_id).await?.map(|(_, name)| format!("Équipe de {name}")),
        chosen => chosen,
    };
    let live = if level == GarageLevel::Closed { None } else { s.hub.team(&visit.team_id).live().await };
    Ok(Json(GarageCard { level, name, live }))
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new().route("/carte", get(card))
}

#[cfg(test)]
mod tests {
    use super::*;
    use protocol::{FieldVehicle, SessionInfo, SessionKind};

    fn car(class: &str, position: u32) -> FieldVehicle {
        FieldVehicle { driver: format!("{class}{position}"), class: class.into(), class_position: Some(position), ..FieldVehicle::default() }
    }

    fn field() -> Field {
        let me = FieldVehicle { is_player: true, best_lap_s: Some(230.1), last_lap_s: Some(231.2), ..car("GT3", 2) };
        let session = SessionInfo { kind: SessionKind::Race, track: "Le Mans".into(), remaining_s: Some(600.0), game_phase: 5, ..SessionInfo::default() };
        Field { session, vehicles: vec![car("Hyper", 1), car("GT3", 1), me, car("Hyper", 2), car("GT3", 3)] }
    }

    #[test]
    fn live_needs_a_driver_in_a_car() {
        assert_eq!(live(None, true), None);
        assert_eq!(live(Some(&field()), false), None, "an old field stays in memory");
        let mut spectating = field();
        spectating.vehicles[2].is_player = false;
        assert_eq!(live(Some(&spectating), true), None);
    }

    #[test]
    fn live_counts_the_class() {
        let l = live(Some(&field()), true).unwrap();
        let expected = GarageLive {
            track: "Le Mans".into(),
            kind: SessionKind::Race,
            driver: "GT32".into(),
            class: "GT3".into(),
            class_position: Some(2),
            class_cars: 3,
            remaining_s: Some(600.0),
            in_pits: false,
            yellow: false,
            best_lap_s: Some(230.1),
            last_lap_s: Some(231.2),
        };
        assert_eq!(l, expected);
    }

    #[test]
    fn live_tells_yellow_and_pits() {
        let with = |change: fn(&mut Field)| {
            let mut f = field();
            change(&mut f);
            let l = live(Some(&f), true).unwrap();
            (l.yellow, l.in_pits)
        };
        assert_eq!(with(|f| f.session.game_phase = 6), (true, false));
        assert_eq!(with(|f| f.session.sector_flags[1] = 1), (true, false));
        assert_eq!(with(|f| f.vehicles[2].in_pits = true), (false, true));
        assert_eq!(with(|f| f.vehicles[2].in_garage = true), (false, true));
        assert_eq!(with(|f| f.vehicles[0].in_pits = true), (false, false));
    }
}
