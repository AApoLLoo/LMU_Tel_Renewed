//! What is worth telling the driver at once, whatever the screen shows.

use protocol::{Garage, Ghost, Meeting};
use std::collections::{HashMap, HashSet};

/// Back on the track sooner than this, it is the same outing.
const SAME_OUTING_MS: i64 = 10 * 60 * 1000;
/// After a long absence of this PC: the pages show the rest.
const AT_ONCE: usize = 3;
const HOUR_MS: i64 = 3600 * 1000;

#[derive(Default)]
struct Was {
    /// Seen last without anyone driving.
    idle: bool,
    drove_ms: Option<i64>,
    engineer: bool,
}

/// What was already known.
pub struct News {
    garages: HashMap<String, Was>,
    laps: HashSet<String>,
    meetings: HashSet<String>,
}

/// A title, and a line under it.
pub type Line = (String, String);

fn lap_time(s: f64) -> String {
    let ms = (s * 1000.0).round() as i64;
    format!("{}:{:02}.{:03}", ms / 60_000, ms / 1000 % 60, ms % 1000)
}

fn until(ms: i64) -> String {
    let count = |n: i64, unit: &str| format!("dans {n} {unit}{}", if n > 1 { "s" } else { "" });
    match ms / HOUR_MS {
        h if h >= 48 => count(h / 24, "jour"),
        h if h >= 1 => count(h, "heure"),
        _ => "dans moins d'une heure".into(),
    }
}

impl News {
    pub fn new(laps: &[Ghost], meetings: &[Meeting]) -> News {
        News { garages: HashMap::new(), laps: laps.iter().map(|g| g.id.clone()).collect(), meetings: meetings.iter().map(|m| m.id.clone()).collect() }
    }

    /// `me` is this PC.
    pub fn heard(&mut self, me: &str, garages: &[Garage], laps: &[Ghost], meetings: &[Meeting], now_ms: i64) -> Vec<Line> {
        let mut lines: Vec<Line> = garages.iter().flat_map(|g| self.garage(g, now_ms)).collect();
        let (known, new): (Vec<_>, Vec<_>) = laps.iter().filter(|g| !g.gone).partition(|g| self.laps.contains(&g.id));
        lines.extend(new.iter().filter_map(|g| beaten(me, g, &known, &new)));
        self.laps.extend(laps.iter().map(|g| g.id.clone()));
        let new = meetings.iter().filter(|m| self.meetings.insert(m.id.clone()) && !m.gone && m.pc != me && m.start_ms > now_ms);
        lines.extend(new.map(|m| (format!("{} propose une course", m.name), format!("{}, {}", m.track, until(m.start_ms - now_ms)))));
        lines.truncate(AT_ONCE);
        lines
    }

    fn garage(&mut self, g: &Garage, now_ms: i64) -> Vec<Line> {
        let first = !self.garages.contains_key(&g.id);
        let was = self.garages.entry(g.id.clone()).or_default();
        let mut lines = Vec::new();
        let engineer = g.visit.as_ref().is_some_and(|v| v.engineer);
        if engineer && !was.engineer && !first {
            lines.push((format!("{} t'appelle à son muret", g.name), "Sa stratégie et son chat te sont ouverts jusqu'à la fin du relais.".into()));
        }
        was.engineer = engineer;
        if let Some(live) = g.live.as_ref().filter(|_| g.here) {
            if was.idle && was.drove_ms.is_none_or(|at| now_ms - at > SAME_OUTING_MS) {
                let who = if live.driver.is_empty() || live.driver == g.name { g.name.clone() } else { format!("{} ({})", g.name, live.driver) };
                lines.push((format!("{who} prend la piste"), [live.track.as_str(), live.class.as_str()].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", ")));
            }
            was.drove_ms = Some(now_ms);
        }
        was.idle = g.here && g.live.is_none();
        lines
    }
}

/// The lap that takes the first place from me: the best of those that come at once.
fn beaten(me: &str, g: &Ghost, known: &[&Ghost], new: &[&Ghost]) -> Option<Line> {
    let root = g.of.as_ref()?;
    let best = |laps: &[&Ghost]| laps.iter().filter(|o| o.id == *root || o.of.as_ref() == Some(root)).min_by(|a, b| a.lap_time_s.total_cmp(&b.lap_time_s)).map(|o| (*o).clone());
    let (was, now) = (best(known)?, best(new)?);
    let ahead = was.lap_time_s - g.lap_time_s;
    (was.pc == me && now.id == g.id && g.pc != me && ahead > 0.0).then(|| (format!("{} bat ton temps", g.name), format!("{} à {}, {ahead:.3} s devant toi", lap_time(g.lap_time_s), g.track).replace('.', ",")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use protocol::{GarageLevel, GarageLive, GarageVisit};

    const NOW: i64 = 1_800_000_000_000;
    const MIN: i64 = 60_000;

    fn garage(here: bool, live: bool, engineer: bool) -> Garage {
        let live = live.then(|| GarageLive { track: "Spa".into(), class: "LMGT3".into(), driver: "Léa".into(), ..Default::default() });
        let visit = Some(GarageVisit { token: "t".into(), team_id: "seul".into(), engineer });
        Garage { id: "lea".into(), name: "Léa".into(), here, no_direct: false, relayed: false, seen_ms: NOW, level: GarageLevel::Open, live, setup: false, setups: 0, visit, seal: None, engineer: None, pcs: Vec::new() }
    }

    fn ghost(id: &str, of: Option<&str>, pc: &str, time: f64) -> Ghost {
        Ghost { id: id.into(), of: of.map(Into::into), pc: pc.into(), name: pc.into(), track: "Le Mans".into(), class: "LMGT3".into(), vehicle: "Porsche".into(), lap_time_s: time, at_ms: NOW, gone: false }
    }

    fn titles(l: Vec<Line>) -> Vec<String> {
        l.into_iter().map(|(t, _)| t).collect()
    }

    #[test]
    fn a_friend_takes_the_track() {
        let mut n = News::new(&[], &[]);
        let mut at = |g: Garage, now: i64| n.heard("moi", &[g], &[], &[], now);
        assert!(at(garage(true, true, false), NOW).is_empty(), "already driving when I came");
        assert!(at(garage(true, false, false), NOW + MIN).is_empty());
        assert!(at(garage(true, true, false), NOW + 2 * MIN).is_empty(), "back from the pits");
        assert!(at(garage(true, false, false), NOW + 3 * MIN).is_empty());
        assert_eq!(at(garage(true, true, false), NOW + 20 * MIN), [("Léa prend la piste".to_string(), "Spa, LMGT3".to_string())]);
        assert!(at(garage(true, true, false), NOW + 21 * MIN).is_empty(), "told once");
        // The link was lost, not the race.
        assert!(at(garage(false, false, false), NOW + 22 * MIN).is_empty());
        assert!(at(garage(true, true, false), NOW + 50 * MIN).is_empty());
    }

    #[test]
    fn an_invitation_at_the_pit_wall() {
        let mut n = News::new(&[], &[]);
        let mut at = |g: Garage| titles(n.heard("moi", &[g], &[], &[], NOW));
        assert!(at(garage(true, true, false)).is_empty());
        assert_eq!(at(garage(true, true, true)), ["Léa t'appelle à son muret"]);
        assert!(at(garage(true, true, true)).is_empty());
        assert!(at(garage(true, true, false)).is_empty());
        assert_eq!(at(garage(true, true, true)).len(), 1, "invited again");
        let mut n = News::new(&[], &[]);
        assert!(n.heard("moi", &[garage(true, true, true)], &[], &[], NOW).is_empty(), "this app started again");
    }

    #[test]
    fn a_lap_beaten_even_while_i_was_away() {
        let mine = [ghost("a", None, "moi", 208.732)];
        let mut n = News::new(&mine, &[]);
        assert!(n.heard("moi", &[], &mine, &[], NOW).is_empty());
        let mut laps = mine.to_vec();
        laps.push(ghost("b", Some("a"), "Tom", 210.0));
        assert!(n.heard("moi", &[], &laps, &[], NOW).is_empty(), "slower than mine");
        laps.push(ghost("c", Some("a"), "Léa", 208.412));
        assert_eq!(n.heard("moi", &[], &laps, &[], NOW), [("Léa bat ton temps".to_string(), "3:28,412 à Le Mans, 0,320 s devant toi".to_string())]);
        assert!(n.heard("moi", &[], &laps, &[], NOW).is_empty(), "told once");
        laps.push(ghost("d", Some("a"), "Tom", 208.0));
        assert!(n.heard("moi", &[], &laps, &[], NOW).is_empty(), "it was no longer mine");
        laps.push(ghost("e", Some("a"), "moi", 207.0));
        assert!(n.heard("moi", &[], &laps, &[], NOW).is_empty());
        let two = [laps.clone(), vec![ghost("y", Some("a"), "Tom", 206.9), ghost("z", Some("a"), "Léa", 206.8)]].concat();
        assert_eq!(titles(News::new(&laps, &[]).heard("moi", &[], &two, &[], NOW)), ["Léa bat ton temps"], "the best of two that come at once");
        laps.push(Ghost { gone: true, ..ghost("f", Some("a"), "Tom", 206.0) });
        laps.push(ghost("g", Some("x"), "Tom", 206.0));
        laps.push(ghost("h", None, "Tom", 206.0));
        assert!(n.heard("moi", &[], &laps, &[], NOW).is_empty(), "withdrawn, or of another challenge");
    }

    #[test]
    fn a_race_is_proposed() {
        let race = |id: &str, pc: &str, hours: i64| Meeting { id: id.into(), pc: pc.into(), name: "Léa".into(), track: "Spa".into(), start_ms: NOW + hours * HOUR_MS, hours: None, note: String::new(), coming: Vec::new(), gone: false };
        let mut n = News::new(&[], &[race("a", "lea", 72)]);
        let all = [race("a", "lea", 72), race("b", "moi", 72), race("c", "lea", 73), Meeting { gone: true, ..race("d", "lea", 72) }, race("e", "lea", -1), race("f", "lea", 1), race("g", "lea", 0)];
        let told = n.heard("moi", &[], &[], &all, NOW - 1);
        assert_eq!(told, [("Léa propose une course".to_string(), "Spa, dans 3 jours".to_string()), ("Léa propose une course".into(), "Spa, dans 1 heure".into()), ("Léa propose une course".into(), "Spa, dans moins d'une heure".into())]);
        assert!(n.heard("moi", &[], &[], &all, NOW).is_empty());
        let many: Vec<_> = (0..9).map(|i| race(&format!("z{i}"), "lea", 72)).collect();
        assert_eq!(n.heard("moi", &[], &[], &many, NOW).len(), AT_ONCE);
    }
}
