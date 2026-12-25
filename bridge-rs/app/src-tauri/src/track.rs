//! The circuit's outline from the game's own map, so it shows before anyone drives.

use protocol::TrackPoint;
use std::collections::HashMap;

/// One point per this many metres is enough for the map.
const STEP_M: f64 = 10.0;
/// The map and the lap may differ by this share of the lap (the map follows its own line).
const LENGTH_TOLERANCE: f64 = 0.03;
/// A car further than this from the map is not on this circuit: the map is a previous track's.
const MAX_OFF_M: f64 = 50.0;

/// The game's closed loop with distances counted from the finish line. The loop starts anywhere on the lap,
/// so `cars`, the `(x, z, lap distance)` of the cars in the session, tell where the line is.
/// `None` when the map does not match the circuit or no car is near it.
pub fn outline(map: &[[f64; 2]], lap_m: f64, cars: &[(f64, f64, f64)]) -> Option<Vec<TrackPoint>> {
    let n = map.len();
    if n < 3 || !lap_m.is_finite() || lap_m <= 0.0 {
        return None;
    }
    let mut along = vec![0.0];
    for i in 0..n {
        let (a, b) = (map[i], map[(i + 1) % n]);
        along.push(along[i] + (b[0] - a[0]).hypot(b[1] - a[1]));
    }
    let scale = lap_m / along[n];
    if (1.0 / scale - 1.0).abs() > LENGTH_TOLERANCE {
        return None;
    }
    let (off, nearest, lap_dist) = cars
        .iter()
        .filter(|(x, z, d)| x.is_finite() && z.is_finite() && d.is_finite())
        .flat_map(|&(x, z, d)| map.iter().enumerate().map(move |(i, p)| ((p[0] - x).hypot(p[1] - z), i, d)))
        .min_by(|a, b| a.0.total_cmp(&b.0))?;
    if off > MAX_OFF_M {
        return None;
    }
    let line = along[nearest] * scale - lap_dist;
    // The second modulo: a tiny negative distance would otherwise round up to the whole lap.
    let mut points: Vec<_> =
        map.iter().zip(&along).map(|(p, a)| TrackPoint { x: p[0], z: p[1], d: (a * scale - line).rem_euclid(lap_m) % lap_m }).collect();
    points.sort_by(|a, b| a.d.total_cmp(&b.d));
    points.dedup_by_key(|p| (p.d / STEP_M) as i64);
    Some(points)
}

/// A car crosses a sector line between two frames: further apart than this, it was moved (back to the garage).
const MAX_STEP_M: f64 = 100.0;

/// Where sectors 2 and 3 start, from the sector the game says each car is in: the game gives the lines nowhere.
#[derive(Default)]
pub struct SectorLines {
    /// By car: the last sector (1, 2, 3) and lap distance seen.
    last: HashMap<i32, (u8, f64)>,
    lines: [Option<f64>; 2],
}

impl SectorLines {
    pub fn observe(&mut self, car: i32, sector: u8, lap_dist: f64) {
        let Some((before, from)) = self.last.insert(car, (sector, lap_dist)) else { return };
        let step = lap_dist - from;
        if (2..=3).contains(&sector) && before + 1 == sector && step > 0.0 && step <= MAX_STEP_M {
            self.lines[sector as usize - 2].get_or_insert(from + step / 2.0);
        }
    }

    /// The car is in the pits: its next position does not follow from the last one.
    pub fn forget(&mut self, car: i32) {
        self.last.remove(&car);
    }

    pub fn get(&self) -> Option<[f64; 2]> {
        Some([self.lines[0]?, self.lines[1]?])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sector_lines_from_cars_crossing_them() {
        let mut s = SectorLines::default();
        s.observe(1, 1, 1890.0);
        s.observe(1, 2, 1900.0);
        assert_eq!(s.get(), None, "one line is missing");
        // Another car, and a jump that is no crossing.
        s.observe(2, 2, 3000.0);
        s.observe(2, 3, 5000.0);
        assert_eq!(s.get(), None);
        s.observe(3, 2, 3750.0);
        s.observe(3, 3, 3760.0);
        // The first crossing is kept.
        s.observe(4, 1, 1850.0);
        s.observe(4, 2, 1940.0);
        assert_eq!(s.get(), Some([1895.0, 3755.0]));
    }

    const LAP: f64 = 5000.0;

    /// A circular circuit: where the car is after `d` metres of the lap.
    fn at(d: f64) -> (f64, f64) {
        let a = d / LAP * std::f64::consts::TAU;
        let r = LAP / std::f64::consts::TAU;
        (r * a.cos(), r * a.sin())
    }

    /// The game's loop, a point every 5 m, starting 1475 m before the line.
    fn map() -> Vec<[f64; 2]> {
        (0..1000).map(|i| at(i as f64 * 5.0 - 1475.0)).map(|(x, z)| [x, z]).collect()
    }

    fn car(d: f64, aside: f64) -> (f64, f64, f64) {
        let (x, z) = at(d);
        (x + aside, z, d)
    }

    #[test]
    fn distances_start_at_the_line() {
        for d in [0.0, 1200.0, 4990.0] {
            let points = outline(&map(), LAP, &[car(d, 0.0)]).unwrap();
            assert_eq!(points.len(), 500);
            assert!(points.windows(2).all(|w| w[0].d < w[1].d));
            for p in points {
                let (x, z) = at(p.d);
                assert!((0.0..LAP).contains(&p.d) && (p.x - x).hypot(p.z - z) < 6.0, "{p:?} from a car at {d}");
            }
        }
    }

    #[test]
    fn nearest_car_places_the_line() {
        // A car in its garage, off the circuit, does not decide when another is on it.
        let points = outline(&map(), LAP, &[(0.0, 0.0, 3000.0), car(700.0, 1.0)]).unwrap();
        let (x, z) = at(points[100].d);
        assert!((points[100].x - x).hypot(points[100].z - z) < 6.0);
    }

    #[test]
    fn map_of_another_circuit_is_refused() {
        assert_eq!(outline(&map(), 5400.0, &[car(0.0, 0.0)]), None);
        assert_eq!(outline(&map(), LAP, &[(0.0, 0.0, 0.0)]), None);
        assert_eq!(outline(&map(), LAP, &[]), None);
        assert_eq!(outline(&[], LAP, &[car(0.0, 0.0)]), None);
        assert_eq!(outline(&map(), 0.0, &[car(0.0, 0.0)]), None);
    }
}
