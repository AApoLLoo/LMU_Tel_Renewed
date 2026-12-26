//! How a garage's race goes, for the other teams of the Paddock.

use crate::{AppState, guest};
use crate::error::{ApiError, ApiResult};
use axum::extract::State;
use axum::http::HeaderMap;
use axum::routing::get;
use axum::{Json, Router};
use protocol::{Field, FieldVehicle, GarageCard, GarageLevel, GarageLive, GarageNear, GaragePc, Seal};

/// LMU's phase for a full-course yellow.
const FULL_COURSE_YELLOW: u8 = 6;
/// LMU's finish status once past the chequered flag.
const FINISHED: i8 = 1;

/// The car `step` places away in the class, when both are on the track and on the same lap.
fn near(f: &Field, me: &FieldVehicle, step: i64) -> Option<GarageNear> {
    let racing = |v: &&FieldVehicle| !v.in_pits && !v.in_garage;
    let place = i64::from(Some(me).filter(racing)?.class_position?) + step;
    let v = f.vehicles.iter().filter(racing).find(|v| v.class == me.class && v.class_position.map(i64::from) == Some(place))?;
    if v.laps_behind_leader? != me.laps_behind_leader? {
        return None;
    }
    Some(GarageNear { driver: v.driver.clone(), gap_s: (v.gap_leader_s? - me.gap_leader_s?).abs() })
}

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
        ahead: near(f, me, -1),
        behind: near(f, me, 1),
        finished: me.finish_status == FINISHED,
    })
}

/// Asked by the app of the garage itself, which hands it to the others: no token.
async fn card(State(s): State<AppState>, headers: HeaderMap) -> ApiResult<Json<GarageCard>> {
    let Some((guest, visit)) = s.guest.as_ref().and_then(|g| Some((g, g.visit.as_ref()?))) else { return Err(ApiError::NotFound) };
    let level = guest.level(&s.db).await;
    let chosen: Option<String> = sqlx::query_scalar("SELECT garage_name FROM teams WHERE id = $1").bind(&visit.team_id).fetch_one(&s.db).await?;
    let name = match chosen {
        None if !visit.alone => crate::teams::first_leader(&s.db, &visit.team_id).await?.map(|(_, name)| format!("Équipe de {name}")),
        chosen => chosen,
    };
    let engineer: Option<(String, String)> = sqlx::query_as("SELECT pc, name FROM engineers WHERE team_id = $1").bind(&visit.team_id).fetch_optional(&s.db).await?;
    // A closed garage tells nobody else.
    let engineer = engineer.map(|(id, name)| GaragePc { id, name }).filter(|e| level != GarageLevel::Closed || guest::who(&headers).is_none_or(|w| w == e.id));
    let (live, seal) = if level == GarageLevel::Closed {
        (None, None)
    } else {
        let seal = crate::http::seals::last(&s.db, &visit.team_id, guest.since_ms).await?;
        (s.hub.team(&visit.team_id).live().await, seal.map(|x| Seal { plan: x.plan.filter(|_| x.opened), ..x }))
    };
    Ok(Json(GarageCard { level, name, live, seal, engineer }))
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new().route("/carte", get(card))
}

#[cfg(test)]
mod tests {
    use super::*;
    use protocol::{SessionInfo, SessionKind};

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
            ..GarageLive::default()
        };
        assert_eq!(l, expected);
    }

    #[test]
    fn live_names_the_class_neighbours() {
        let at = |v: FieldVehicle, gap: f64| FieldVehicle { gap_leader_s: Some(gap), laps_behind_leader: Some(0), ..v };
        let me = FieldVehicle { is_player: true, ..at(car("GT3", 2), 80.0) };
        let race = || Field { vehicles: vec![at(car("Hyper", 1), 0.0), at(car("GT3", 1), 76.8), me.clone(), at(car("Hyper", 3), 81.0), at(car("GT3", 3), 88.1)], ..field() };
        let near = |change: &dyn Fn(&mut Field)| {
            let mut f = race();
            change(&mut f);
            let l = live(Some(&f), true).unwrap();
            let show = |n: Option<GarageNear>| n.map(|n| format!("{} {:.1}", n.driver, n.gap_s));
            (show(l.ahead), show(l.behind))
        };
        let (ahead, behind) = (Some("GT31 3.2".to_string()), Some("GT33 8.1".to_string()));
        assert_eq!(near(&|_| ()), (ahead.clone(), behind.clone()));
        assert_eq!(near(&|f| f.vehicles[1].in_pits = true), (None, behind.clone()), "in the pits");
        assert_eq!(near(&|f| f.vehicles[4].in_garage = true), (ahead.clone(), None), "in its garage");
        assert_eq!(near(&|f| f.vehicles[4].laps_behind_leader = Some(1)), (ahead.clone(), None), "a lap apart");
        assert_eq!(near(&|f| f.vehicles[1].gap_leader_s = None), (None, behind.clone()), "no gap known");
        assert_eq!(near(&|f| f.vehicles[2].class_position = None), (None, None), "no place known");
        assert_eq!(near(&|f| f.vehicles[2].in_pits = true), (None, None), "nobody races a car in the pits");
    }

    #[test]
    fn live_tells_the_finish() {
        let finished = |status: i8| {
            let mut f = field();
            f.vehicles[2].finish_status = status;
            live(Some(&f), true).unwrap().finished
        };
        // LMU: 0 on its way, 1 finished, 2 did not finish, 3 disqualified.
        assert_eq!([0, 1, 2, 3].map(finished), [false, true, false, false]);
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
