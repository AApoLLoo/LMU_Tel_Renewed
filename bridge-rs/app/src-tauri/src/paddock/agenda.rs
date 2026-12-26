//! The races that those of the Paddock plan to run together. Every PC keeps all of them, like the
//! challenges.

use super::ghosts::{TEXT_MAX, digest_of, is_id, new_id};
use crate::config::replace_file;
use crate::peer::clean_name;
use iroh::EndpointId;
use protocol::{Agenda, Coming, Meeting};
use serde::Deserialize;
use std::io::ErrorKind;
use std::ops::RangeInclusive;
use std::path::{Path, PathBuf};

const FILE: &str = "calendrier.json";
const MEETINGS_MAX: usize = 20;
/// Two PCs may each propose one at the same moment.
const MEETINGS_KEPT: usize = 2 * MEETINGS_MAX;
/// Those withdrawn too.
const ALL_MAX: usize = 100;
const COMING_MAX: usize = 48;
/// A list of `ALL_MAX` races, as JSON.
pub const LIST_LIMIT: usize = 1024 * 1024;
const HOURS: RangeInclusive<f64> = 0.1..=48.0;
const HOUR_MS: i64 = 3600 * 1000;
/// Once over, a race stays for this long.
const STAYS_MS: i64 = 6 * HOUR_MS;
const AHEAD_MS: i64 = 400 * 24 * HOUR_MS;

/// A race to propose.
#[derive(Deserialize)]
pub struct New {
    track: String,
    start_ms: i64,
    hours: Option<f64>,
    #[serde(default)]
    note: String,
}

pub struct Diary {
    file: PathBuf,
    /// Those withdrawn too, until they would be over: a PC that was away must not bring them back.
    all: Vec<Meeting>,
    problem: Option<String>,
}

fn over(m: &Meeting, now_ms: i64) -> bool {
    m.start_ms + (m.hours.unwrap_or(0.0) * HOUR_MS as f64) as i64 + STAYS_MS < now_ms
}

fn line(text: &str) -> String {
    text.chars().filter(|c| !c.is_control()).collect::<String>().trim().chars().take(TEXT_MAX).collect()
}

fn answer(m: &mut Meeting, c: Coming) {
    let room = m.coming.len() < COMING_MAX;
    match m.coming.iter_mut().find(|o| o.pc == c.pc) {
        Some(o) if c.rev > o.rev => *o = c,
        Some(_) => {}
        None if room => m.coming.push(c),
        None => {}
    }
}

/// A race as told by another PC, or nothing if it cannot be one.
fn checked(m: Meeting, now_ms: i64) -> Option<Meeting> {
    let is_pc = |pc: &str| pc.parse::<EndpointId>().is_ok();
    let ok = is_id(&m.id) && is_pc(&m.pc) && m.hours.is_none_or(|h| HOURS.contains(&h)) && (0..=now_ms + AHEAD_MS).contains(&m.start_ms) && !over(&m, now_ms);
    let mut new = Meeting { name: clean_name(&m.name), track: line(&m.track), note: line(&m.note), coming: Vec::new(), ..m };
    for c in m.coming.into_iter().filter(|c| is_pc(&c.pc)) {
        answer(&mut new, Coming { name: clean_name(&c.name), ..c });
    }
    (ok && !new.name.is_empty() && !new.track.is_empty()).then_some(new)
}

impl Diary {
    /// `dir` is `%APPDATA%\NMFS`. A file that cannot be read is told, and never written over.
    pub fn read(dir: &Path) -> Diary {
        let file = dir.join(FILE);
        let read = match std::fs::read(&file) {
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(Vec::new()),
            Err(e) => Err(e.to_string()),
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
        };
        let problem = read.as_ref().err().map(|e| format!("Le calendrier ne peut pas s'ouvrir : le fichier {} est illisible ({e}). Répare-le ou supprime-le.", file.display()));
        Diary { file, all: read.unwrap_or_default(), problem }
    }

    fn writable(&self) -> Result<(), String> {
        self.problem.clone().map_or(Ok(()), Err)
    }

    /// Changes when the list does; 0 says nothing.
    pub fn digest(&self) -> u64 {
        if self.problem.is_some() {
            return 0;
        }
        let mut known: Vec<String> = self.all.iter().map(|m| {
            let mut coming: Vec<_> = m.coming.iter().map(|c| format!("{}{} ", c.pc, c.rev)).collect();
            coming.sort_unstable();
            format!("{}{}{}", m.id, u8::from(m.gone), coming.concat())
        }).collect();
        known.sort_unstable();
        digest_of(known.concat().into_bytes().into_iter())
    }

    pub fn all(&self) -> Vec<Meeting> {
        self.all.clone()
    }

    /// For my page.
    pub fn list(&self, me: &str) -> Agenda {
        Agenda { me: me.into(), meetings: self.all.iter().filter(|m| !m.gone).cloned().collect(), problem: self.problem.clone() }
    }

    /// The list of another PC. Nothing in it once: forgets the races that are over.
    pub fn learn(&mut self, theirs: Vec<Meeting>, now_ms: i64) -> Result<(), String> {
        self.writable()?;
        let mut all = self.all.clone();
        for m in theirs.into_iter().take(ALL_MAX).filter_map(|m| checked(m, now_ms)) {
            if let Some(mine) = all.iter_mut().find(|o| o.id == m.id) {
                mine.gone |= m.gone;
                m.coming.into_iter().for_each(|c| answer(mine, c));
            } else if m.gone || all.iter().filter(|o| !o.gone).count() < MEETINGS_KEPT {
                all.push(m);
            }
        }
        self.settle(all, now_ms)
    }

    /// Its author comes, of course.
    pub fn propose(&mut self, me: &str, name: &str, n: New, now_ms: i64) -> Result<(), String> {
        self.writable()?;
        if self.all.iter().filter(|m| !m.gone).count() >= MEETINGS_MAX {
            return Err(format!("{MEETINGS_MAX} courses au plus : il faut d'abord en retirer une"));
        }
        if n.start_ms < now_ms {
            return Err("Cette date est déjà passée".into());
        }
        let author = Coming { pc: me.into(), name: name.into(), coming: true, rev: 1 };
        let m = Meeting { id: new_id()?, pc: me.into(), name: name.into(), track: n.track, start_ms: n.start_ms, hours: n.hours, note: n.note, coming: vec![author], gone: false };
        let m = checked(m, now_ms).ok_or("Il faut un circuit, une date dans l'année et une durée de 48 h au plus")?;
        let mut all = self.all.clone();
        all.push(m);
        self.settle(all, now_ms)
    }

    pub fn come(&mut self, me: &str, name: &str, id: &str, coming: bool, now_ms: i64) -> Result<(), String> {
        self.writable()?;
        let mut all = self.all.clone();
        let m = all.iter_mut().find(|m| m.id == id && !m.gone).ok_or("Cette course a été retirée")?;
        let rev = m.coming.iter().find(|c| c.pc == me).map_or(0, |c| c.rev) + 1;
        answer(m, Coming { pc: me.into(), name: name.into(), coming, rev });
        self.settle(all, now_ms)
    }

    pub fn withdraw(&mut self, me: &str, id: &str, now_ms: i64) -> Result<(), String> {
        self.writable()?;
        let mut all = self.all.clone();
        let m = all.iter_mut().find(|m| m.id == id && !m.gone).ok_or("Cette course a déjà été retirée")?;
        if m.pc != me {
            return Err("Seul son auteur peut retirer une course".into());
        }
        m.gone = true;
        self.settle(all, now_ms)
    }

    /// Nothing stays of this Paddock.
    pub fn forget(&mut self) {
        if self.problem.is_none() {
            self.all.clear();
            let _ = std::fs::remove_file(&self.file);
        }
    }

    fn settle(&mut self, mut all: Vec<Meeting>, now_ms: i64) -> Result<(), String> {
        all.retain(|m| !over(m, now_ms));
        all.iter_mut().filter(|m| m.gone).for_each(|m| m.coming.clear());
        all.sort_by(|a, b| (a.gone, a.start_ms, &a.id).cmp(&(b.gone, b.start_ms, &b.id)));
        all.truncate(ALL_MAX);
        if all == self.all {
            return Ok(());
        }
        let kept = serde_json::to_vec(&all).map_err(std::io::Error::from).and_then(|b| replace_file(&self.file, &b));
        kept.map_err(|e| format!("Impossible de garder le calendrier sur ce PC : {e}"))?;
        self.all = all;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000_000;

    fn pc(n: u8) -> String {
        iroh::SecretKey::from_bytes(&[n; 32]).public().to_string()
    }

    fn new(in_hours: i64) -> New {
        New { track: "Spa".into(), start_ms: NOW + in_hours * HOUR_MS, hours: Some(6.0), note: "GT3".into() }
    }

    fn empty() -> (tempfile::TempDir, Diary) {
        let dir = tempfile::tempdir().unwrap();
        let d = Diary::read(dir.path());
        (dir, d)
    }

    fn coming(d: &Diary) -> Vec<(String, bool)> {
        let mut all: Vec<_> = d.list("").meetings[0].coming.iter().map(|c| (c.name.clone(), c.coming)).collect();
        all.sort();
        all
    }

    #[test]
    fn two_pcs_end_with_the_same_answers() {
        let ((dir, mut a), (_b, mut b)) = (empty(), empty());
        a.propose(&pc(1), "Max", new(48), NOW).unwrap();
        let id = a.all()[0].id.clone();
        b.learn(a.all(), NOW).unwrap();
        assert_eq!(a.digest(), b.digest());
        b.come(&pc(2), "Léa", &id, true, NOW).unwrap();
        b.come(&pc(2), "Léa", &id, false, NOW).unwrap();
        a.come(&pc(1), "Max", &id, false, NOW).unwrap();
        assert_ne!(a.digest(), b.digest());
        let old = b.all();
        a.learn(old, NOW).unwrap();
        b.learn(a.all(), NOW).unwrap();
        assert_eq!((a.digest(), coming(&a)), (b.digest(), coming(&b)));
        assert_eq!(coming(&a), [("Léa".into(), false), ("Max".into(), false)]);
        // Kept on the PC.
        assert_eq!(Diary::read(dir.path()).all(), a.all());
        a.come(&pc(1), "Max", &id, true, NOW).unwrap();
        a.learn(b.all(), NOW).unwrap();
        assert_eq!(coming(&a)[1], ("Max".into(), true), "an older answer changes nothing");
    }

    #[test]
    fn a_race_withdrawn_or_over_does_not_come_back() {
        let (_dir, mut d) = empty();
        d.propose(&pc(1), "Max", new(1), NOW).unwrap();
        let theirs = d.all();
        let id = theirs[0].id.clone();
        assert!(d.withdraw(&pc(2), &id, NOW).unwrap_err().contains("auteur"));
        d.withdraw(&pc(1), &id, NOW).unwrap();
        d.learn(theirs.clone(), NOW).unwrap();
        assert_eq!(d.list("").meetings, []);
        assert!(d.come(&pc(2), "Léa", &id, true, NOW).is_err());
        let (_dir, mut late) = empty();
        // Starts in an hour, lasts 6 h, stays 6 h more.
        late.learn(theirs.clone(), NOW + 12 * HOUR_MS).unwrap();
        assert_eq!(late.all().len(), 1);
        late.learn(Vec::new(), NOW + 14 * HOUR_MS).unwrap();
        assert_eq!(late.all(), []);
        late.learn(theirs, NOW + 14 * HOUR_MS).unwrap();
        assert_eq!(late.all(), []);
    }

    #[test]
    fn a_race_that_cannot_be_is_refused() {
        let (_dir, mut d) = empty();
        let tries = [New { track: " \n".into(), ..new(1) }, new(-1), new(401 * 24), New { hours: Some(49.0), ..new(1) }, New { hours: Some(f64::NAN), ..new(1) }];
        for n in tries {
            assert!(d.propose(&pc(1), "Max", n, NOW).is_err());
        }
        d.propose(&pc(1), "Max", New { note: "x".repeat(500), hours: None, ..new(1) }, NOW).unwrap();
        let good = d.all()[0].clone();
        assert_eq!(good.note.len(), TEXT_MAX);
        let c = |n: u8| Coming { pc: pc(n), name: "Léa\n".into(), coming: true, rev: 1 };
        let forged = vec![
            Meeting { id: "../../config".into(), ..good.clone() },
            Meeting { id: "a".repeat(16), pc: "moi".into(), ..good.clone() },
            Meeting { id: "b".repeat(16), start_ms: i64::MAX, ..good.clone() },
            Meeting { id: "c".repeat(16), coming: (1..=60).map(c).chain([Coming { pc: "x".into(), ..c(1) }, c(1)]).collect(), ..good },
        ];
        d.learn(forged, NOW).unwrap();
        let all = d.all();
        assert_eq!(all.len(), 2);
        let m = all.iter().find(|m| m.id.starts_with('c')).unwrap();
        assert_eq!((m.coming.len(), m.coming[0].name.as_str()), (COMING_MAX, "Léa"));
    }

    #[test]
    fn twenty_races_at_most() {
        let (_dir, mut d) = empty();
        for n in 0..20 {
            d.propose(&pc(1), "Max", new(20 - n), NOW).unwrap();
        }
        assert!(d.propose(&pc(1), "Max", new(1), NOW).unwrap_err().contains("20"));
        assert_eq!(d.list("").meetings[0].start_ms, NOW + HOUR_MS, "the next one first");
        let more = (0..99).map(|n| Meeting { id: format!("{n:016x}"), ..d.all()[0].clone() }).collect();
        d.learn(more, NOW).unwrap();
        assert_eq!(d.list("").meetings.len(), MEETINGS_KEPT);
    }

    #[test]
    fn an_unreadable_file_is_left_as_it_is() {
        let (dir, _) = empty();
        let file = dir.path().join(FILE);
        std::fs::write(&file, "{oups").unwrap();
        let mut d = Diary::read(dir.path());
        assert!(d.list("").problem.unwrap().contains(FILE));
        assert_eq!(d.digest(), 0);
        assert!(d.propose(&pc(1), "Max", new(1), NOW).is_err() && d.learn(Vec::new(), NOW).is_err());
        d.forget();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{oups");
        std::fs::remove_file(&file).unwrap();
        let mut d = Diary::read(dir.path());
        d.propose(&pc(1), "Max", new(1), NOW).unwrap();
        d.forget();
        assert!(!file.exists() && d.all().is_empty());
    }
}
