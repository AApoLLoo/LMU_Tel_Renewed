//! Every car's laps and stops, read from the field the active bridge sends (2 Hz).

use protocol::{Field, FieldLap, FieldStop};
use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq)]
pub enum FieldEvent {
    Lap(FieldLap),
    Stop(FieldStop),
}

/// What one car looked like at the last field.
struct Seen {
    at: Option<f64>,
    laps: Option<u32>,
    in_pits: bool,
    pit_in_s: Option<f64>,
    /// Seen in the pits since the lap began.
    pit_this_lap: bool,
    /// Stops already reported (seen or counted).
    stops: u32,
}

/// Tracks one session; start a new one for a new session.
#[derive(Default)]
pub struct FieldTracker {
    /// By game id and car name: an id reused by another car is another car.
    cars: HashMap<(i32, String), Seen>,
}

impl FieldTracker {
    pub fn observe(&mut self, f: &Field) -> Vec<FieldEvent> {
        let at = f.session.elapsed_s;
        let mut out = Vec::new();
        for v in &f.vehicles {
            let key = (v.id, v.vehicle.clone());
            let Some(seen) = self.cars.get_mut(&key) else {
                // Another car under this id replaces the old one.
                self.cars.retain(|(id, _), _| *id != v.id);
                let pit_in_s = if v.in_pits { at } else { None };
                self.cars.insert(key, Seen { at, laps: v.laps, in_pits: v.in_pits, pit_in_s, pit_this_lap: v.in_pits, stops: v.pit_stops });
                continue;
            };
            if v.in_pits && !seen.in_pits {
                seen.pit_in_s = at;
            }
            if !v.in_pits && seen.in_pits {
                out.push(FieldEvent::Stop(FieldStop {
                    vehicle_id: v.id,
                    vehicle: v.vehicle.clone(),
                    lap: v.laps.unwrap_or(0),
                    pit_in_s: seen.pit_in_s.take(),
                    pit_out_s: at,
                }));
                seen.stops += 1;
            }
            seen.in_pits = v.in_pits;
            seen.pit_this_lap |= v.in_pits;
            // The game's counter catches stops made while no field came (our own driver change).
            if !v.in_pits && v.pit_stops > seen.stops {
                for _ in seen.stops..v.pit_stops {
                    out.push(FieldEvent::Stop(FieldStop { vehicle_id: v.id, vehicle: v.vehicle.clone(), lap: v.laps.unwrap_or(0), pit_in_s: None, pit_out_s: None }));
                }
                seen.stops = v.pit_stops;
                seen.pit_this_lap = true;
            }
            if let (Some(now), Some(before)) = (v.laps, seen.laps)
                && now > before
            {
                out.push(FieldEvent::Lap(FieldLap {
                    vehicle_id: v.id,
                    vehicle: v.vehicle.clone(),
                    driver: v.driver.clone(),
                    class: v.class.clone(),
                    lap: now,
                    lap_time: v.last_lap_s.filter(|t| *t > 0.0),
                    pit: seen.pit_this_lap,
                    sectors_s: v.last_sectors_s,
                    // Between two fields: anything else was not brought up to date.
                    end_s: at.and_then(|at| v.lap_start_s.filter(|s| seen.at.is_some_and(|before| (before - 1.0..=at).contains(s))).or(Some(at))),
                }));
                seen.pit_this_lap = v.in_pits;
            }
            if v.laps.is_some() {
                seen.laps = v.laps;
            }
            seen.at = at;
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use protocol::{FieldVehicle, SessionInfo};

    fn car(id: i32, vehicle: &str, laps: u32, in_pits: bool, pit_stops: u32, last: f64) -> FieldVehicle {
        FieldVehicle {
            id,
            vehicle: vehicle.into(),
            driver: format!("Driver {id}"),
            class: "Hypercar".into(),
            laps: Some(laps),
            in_pits,
            pit_stops,
            last_lap_s: Some(last),
            ..FieldVehicle::default()
        }
    }

    fn field(at: f64, vehicles: Vec<FieldVehicle>) -> Field {
        Field { session: SessionInfo { elapsed_s: Some(at), ..SessionInfo::default() }, vehicles }
    }

    #[test]
    fn first_field_emits_nothing() {
        let mut t = FieldTracker::default();
        assert!(t.observe(&field(100.0, vec![car(1, "A", 3, false, 1, 99.0)])).is_empty());
    }

    #[test]
    fn lap_emitted_when_counter_increases() {
        let mut t = FieldTracker::default();
        t.observe(&field(100.0, vec![car(1, "A", 3, false, 0, 99.0)]));
        assert!(t.observe(&field(150.0, vec![car(1, "A", 3, false, 0, 99.0)])).is_empty());
        let ev = t.observe(&field(200.0, vec![car(1, "A", 4, false, 0, 101.5)]));
        assert_eq!(
            ev,
            vec![FieldEvent::Lap(FieldLap { vehicle_id: 1, vehicle: "A".into(), driver: "Driver 1".into(), class: "Hypercar".into(), lap: 4, lap_time: Some(101.5), pit: false, sectors_s: [None; 3], end_s: Some(200.0) })]
        );
    }

    #[test]
    fn a_lap_ends_when_the_next_one_starts() {
        let ends = |before: f64, start: Option<f64>, at: f64| {
            let mut t = FieldTracker::default();
            t.observe(&field(before, vec![car(1, "A", 3, false, 0, 99.0)]));
            let ev = t.observe(&field(at, vec![FieldVehicle { lap_start_s: start, ..car(1, "A", 4, false, 0, 101.5) }]));
            let [FieldEvent::Lap(l)] = &ev[..] else { panic!("{ev:?}") };
            l.end_s
        };
        assert_eq!(ends(199.5, Some(199.7), 200.0), Some(199.7));
        // Nobody sent the field for a while: the game still knows.
        assert_eq!(ends(120.0, Some(150.0), 200.0), Some(150.0));
        // A start that was not brought up to date, or that is yet to come.
        assert_eq!(ends(199.5, Some(98.0), 200.0), Some(200.0));
        assert_eq!(ends(199.5, Some(201.0), 200.0), Some(200.0));
        assert_eq!(ends(199.5, None, 200.0), Some(200.0));
    }

    #[test]
    fn stop_emitted_on_pit_exit_with_times() {
        let mut t = FieldTracker::default();
        t.observe(&field(100.0, vec![car(1, "A", 3, false, 0, 99.0)]));
        assert!(t.observe(&field(110.0, vec![car(1, "A", 3, true, 1, 99.0)])).is_empty());
        let ev = t.observe(&field(140.0, vec![car(1, "A", 3, false, 1, 99.0)]));
        assert_eq!(ev, vec![FieldEvent::Stop(FieldStop { vehicle_id: 1, vehicle: "A".into(), lap: 3, pit_in_s: Some(110.0), pit_out_s: Some(140.0) })]);
        let ev = t.observe(&field(200.0, vec![car(1, "A", 4, false, 1, 130.0)]));
        assert!(matches!(&ev[..], [FieldEvent::Lap(l)] if l.pit && l.lap == 4));
        let ev = t.observe(&field(300.0, vec![car(1, "A", 5, false, 1, 100.0)]));
        assert!(matches!(&ev[..], [FieldEvent::Lap(l)] if !l.pit));
    }

    #[test]
    fn missed_stop_recorded_from_counter() {
        let mut t = FieldTracker::default();
        t.observe(&field(100.0, vec![car(1, "A", 3, false, 0, 99.0)]));
        // No field while our drivers swapped: the rival stopped unseen.
        let ev = t.observe(&field(400.0, vec![car(1, "A", 6, false, 1, 100.0)]));
        assert!(ev.contains(&FieldEvent::Stop(FieldStop { vehicle_id: 1, vehicle: "A".into(), lap: 6, pit_in_s: None, pit_out_s: None })));
        assert!(ev.iter().any(|e| matches!(e, FieldEvent::Lap(l) if l.lap == 6)));
    }

    #[test]
    fn id_reused_by_other_vehicle_starts_new_car() {
        let mut t = FieldTracker::default();
        t.observe(&field(100.0, vec![car(1, "A", 3, false, 0, 99.0)]));
        assert!(t.observe(&field(200.0, vec![car(1, "B", 7, false, 2, 99.0)])).is_empty());
        let ev = t.observe(&field(300.0, vec![car(1, "B", 8, false, 2, 98.0)]));
        assert!(matches!(&ev[..], [FieldEvent::Lap(l)] if l.vehicle == "B" && l.lap == 8));
    }
}
