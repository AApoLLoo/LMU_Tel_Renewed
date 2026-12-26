//! The laps left as challenges in the Paddock. Every PC keeps all of them: a lap can be beaten
//! while its author's PC is off.

use crate::config::replace_file;
use crate::peer::clean_name;
use crate::team::new_secret;
use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use iroh::EndpointId;
use protocol::{Ghost, GhostList, LapUpload};
use serde::Deserialize;
use std::cmp::Reverse;
use std::io::{ErrorKind, Read};
use std::ops::RangeInclusive;
use std::path::{Path, PathBuf};

const DIR: &str = "fantomes";
const LIST: &str = "liste.json";
const CHALLENGES_MAX: usize = 10;
/// Two PCs may each open one at the same moment.
const CHALLENGES_KEPT: usize = 2 * CHALLENGES_MAX;
const LIVE_MAX: usize = 400;
const ALL_MAX: usize = 500;
/// A list of `ALL_MAX` laps, as JSON.
pub const LIST_LIMIT: usize = 512 * 1024;
/// Compressed: a real lap is 0.2 to 0.35 MB.
pub const LAP_LIMIT: usize = 2 * 1024 * 1024;
const JSON_LIMIT: u64 = 32 * 1024 * 1024;
pub const TEXT_MAX: usize = 100;
const LAP_S: RangeInclusive<f64> = 10.0..=1800.0;
const FORGET_MS: i64 = 30 * 24 * 3600 * 1000;

/// A lap of mine to leave, as a new challenge or as an answer to one.
#[derive(Deserialize)]
pub struct Post {
    of: Option<String>,
    track: String,
    class: String,
    vehicle: String,
    lap: LapUpload,
}

pub struct Ghosts {
    dir: PathBuf,
    /// Those withdrawn too, for a while: a PC that was away must not bring them back.
    all: Vec<Ghost>,
    problem: Option<String>,
}

pub fn is_id(id: &str) -> bool {
    id.len() == 16 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn new_id() -> Result<String, String> {
    Ok(new_secret::<8>()?.iter().map(|b| format!("{b:02x}")).collect())
}

/// Says that two lists differ, never 0.
pub fn digest_of(bytes: impl Iterator<Item = u8>) -> u64 {
    bytes.fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3)).max(1)
}

/// A lap as told by another PC, or nothing if it cannot be one.
fn checked(g: Ghost, now_ms: i64) -> Option<Ghost> {
    let said = |s: &str| !s.is_empty() && s.len() <= TEXT_MAX && !s.contains(char::is_control);
    let ok = is_id(&g.id)
        && g.of.as_ref().is_none_or(|of| is_id(of) && *of != g.id)
        && g.pc.parse::<EndpointId>().is_ok()
        && [&g.track, &g.class, &g.vehicle].into_iter().all(|s| said(s))
        && LAP_S.contains(&g.lap_time_s);
    let g = Ghost { name: clean_name(&g.name), at_ms: g.at_ms.min(now_ms), ..g };
    (ok && !g.name.is_empty()).then_some(g)
}

fn pack(lap: &LapUpload) -> std::io::Result<Vec<u8>> {
    let mut gz = GzEncoder::new(Vec::new(), Compression::default());
    serde_json::to_writer(&mut gz, lap)?;
    gz.finish()
}

fn unpack(bytes: &[u8]) -> Option<LapUpload> {
    let mut json = Vec::new();
    GzDecoder::new(bytes).take(JSON_LIMIT).read_to_end(&mut json).ok()?;
    serde_json::from_slice(&json).ok()
}

/// The laps that count, from everything heard.
fn tidy(all: &mut Vec<Ghost>, now_ms: i64) {
    let live: Vec<Ghost> = all.iter().filter(|g| !g.gone).cloned().collect();
    for g in all.iter_mut().filter(|g| !g.gone) {
        let Some(of) = &g.of else { continue };
        let challenge = live.iter().any(|c| c.id == *of);
        // One lap for each PC in a challenge: its best one.
        let beaten = live.iter().any(|o| o.of == g.of && o.pc == g.pc && (o.lap_time_s, &o.id) < (g.lap_time_s, &g.id));
        if !challenge || beaten {
            (g.gone, g.at_ms) = (true, now_ms);
        }
    }
    all.retain(|g| !g.gone || now_ms - g.at_ms < FORGET_MS);
    all.sort_by_key(|g| (g.gone, Reverse(g.at_ms)));
    all.truncate(ALL_MAX);
}

impl Ghosts {
    /// `dir` is `%APPDATA%\NMFS`. A list that cannot be read is told, and never written over.
    pub fn read(dir: &Path) -> Ghosts {
        let dir = dir.join(DIR);
        let file = dir.join(LIST);
        let read = match std::fs::read(&file) {
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(Vec::new()),
            Err(e) => Err(e.to_string()),
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
        };
        let problem = read.as_ref().err().map(|e| format!("Les défis ne peuvent pas s'ouvrir : le fichier {} est illisible ({e}). Répare-le ou supprime-le.", file.display()));
        Ghosts { dir, all: read.unwrap_or_default(), problem }
    }

    fn file(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.gz"))
    }

    fn live(&self, id: &str) -> Option<&Ghost> {
        self.all.iter().find(|g| g.id == id && !g.gone)
    }

    fn writable(&self) -> Result<(), String> {
        self.problem.clone().map_or(Ok(()), Err)
    }

    /// Changes when the list does; 0 says nothing.
    pub fn digest(&self) -> u64 {
        if self.problem.is_some() {
            return 0;
        }
        let mut known: Vec<_> = self.all.iter().map(|g| (&g.id, g.gone)).collect();
        known.sort_unstable();
        digest_of(known.iter().flat_map(|(id, gone)| id.bytes().chain([u8::from(*gone)])))
    }

    pub fn all(&self) -> Vec<Ghost> {
        self.all.clone()
    }

    /// For my page.
    pub fn list(&self, me: &str) -> GhostList {
        let ghosts = self.all.iter().filter(|g| !g.gone).cloned().collect();
        GhostList { me: me.into(), ghosts, coming: self.missing(), problem: self.problem.clone() }
    }

    /// Those whose lap is not on this PC yet.
    pub fn missing(&self) -> Vec<String> {
        self.all.iter().filter(|g| !g.gone && !self.file(&g.id).exists()).map(|g| g.id.clone()).collect()
    }

    /// As kept, for another PC.
    pub fn packed(&self, id: &str) -> Option<Vec<u8>> {
        std::fs::read(self.file(&self.live(id)?.id)).ok()
    }

    pub fn lap(&self, id: &str) -> Option<LapUpload> {
        let name = self.live(id)?.name.clone();
        Some(LapUpload { session_id: String::new(), driver_name: name, ..unpack(&self.packed(id)?)? })
    }

    /// The list of another PC.
    pub fn learn(&mut self, theirs: Vec<Ghost>, now_ms: i64) -> Result<(), String> {
        self.writable()?;
        let mut all = self.all.clone();
        let mut theirs: Vec<_> = theirs.into_iter().take(ALL_MAX).filter_map(|g| checked(g, now_ms)).collect();
        // An answer needs its challenge.
        theirs.sort_by_key(|g| g.of.is_some());
        for g in theirs {
            if let Some(mine) = all.iter_mut().find(|o| o.id == g.id) {
                if g.gone && !mine.gone {
                    (mine.gone, mine.at_ms) = (true, g.at_ms);
                }
                continue;
            }
            let live = all.iter().filter(|o| !o.gone);
            let fits = match &g.of {
                None => live.clone().filter(|o| o.of.is_none()).count() < CHALLENGES_KEPT,
                Some(of) => live.clone().any(|c| c.id == *of && c.of.is_none() && c.track == g.track && c.class == g.class),
            };
            if g.gone || fits && live.count() < LIVE_MAX {
                all.push(g);
            }
        }
        self.settle(all, now_ms)
    }

    /// The lap of `id`, as another PC gave it.
    pub fn keep(&mut self, id: &str, bytes: &[u8]) -> Result<(), String> {
        self.writable()?;
        let g = self.live(id).ok_or("Ce tour a été retiré")?;
        let lap = unpack(bytes).filter(|l| !l.samples.is_empty() && l.lap_time.is_some_and(|t| (t - g.lap_time_s).abs() < 0.001));
        lap.ok_or("Tour illisible")?;
        self.save(id, bytes)
    }

    pub fn post(&mut self, me: &str, name: &str, p: Post, now_ms: i64) -> Result<(), String> {
        self.writable()?;
        let time = p.lap.lap_time.filter(|_| !p.lap.invalidated && !p.lap.samples.is_empty());
        let lap_time_s = time.ok_or("Il faut un tour valide, chronométré et enregistré")?;
        let g = Ghost { id: new_id()?, of: p.of, pc: me.into(), name: name.into(), track: p.track, class: p.class, vehicle: p.vehicle, lap_time_s, at_ms: now_ms, gone: false };
        let g = checked(g, now_ms).ok_or("Il manque le circuit, la classe ou la voiture de ce tour")?;
        match &g.of {
            None if self.all.iter().filter(|o| !o.gone && o.of.is_none()).count() >= CHALLENGES_MAX => {
                return Err(format!("{CHALLENGES_MAX} défis au plus : il faut d'abord en retirer un"));
            }
            None => {}
            Some(of) => {
                let challenge = self.live(of).ok_or("Ce défi a été retiré")?;
                if (&challenge.track, &challenge.class) != (&g.track, &g.class) {
                    return Err("Ce défi est sur un autre circuit ou dans une autre classe".into());
                }
                let mut mine = self.all.iter().filter(|o| !o.gone && o.pc == me && (o.id == *of || o.of == g.of));
                if mine.any(|o| o.lap_time_s <= lap_time_s) {
                    return Err("Ton tour déjà envoyé est plus rapide".into());
                }
            }
        }
        // Nothing of the session it comes from, nor of the game's account.
        let lap = LapUpload { session_id: String::new(), lap: 0, driver_name: g.name.clone(), ..p.lap };
        let bytes = pack(&lap).map_err(|e| e.to_string())?;
        if bytes.len() > LAP_LIMIT {
            return Err("Ce tour est trop lourd pour être envoyé".into());
        }
        self.save(&g.id, &bytes)?;
        let mut all = self.all.clone();
        all.push(g);
        self.settle(all, now_ms)
    }

    pub fn withdraw(&mut self, me: &str, id: &str, now_ms: i64) -> Result<(), String> {
        self.writable()?;
        let mut all = self.all.clone();
        let g = all.iter_mut().find(|g| g.id == id && !g.gone).ok_or("Ce tour a déjà été retiré")?;
        if g.pc != me {
            return Err("Seul son auteur peut retirer un tour".into());
        }
        (g.gone, g.at_ms) = (true, now_ms);
        self.settle(all, now_ms)
    }

    /// Nothing stays of this Paddock.
    pub fn forget(&mut self) {
        if self.problem.is_none() {
            let files = self.all.drain(..).map(|g| g.id + ".gz").chain([LIST.into()]).collect::<Vec<_>>();
            for f in files {
                let _ = std::fs::remove_file(self.dir.join(f));
            }
            // Only if nothing else is in it.
            let _ = std::fs::remove_dir(&self.dir);
        }
    }

    fn save(&self, id: &str, bytes: &[u8]) -> Result<(), String> {
        let to = self.file(id);
        std::fs::create_dir_all(&self.dir).and_then(|()| replace_file(&to, bytes)).map_err(|e| format!("Impossible de garder ce tour sur ce PC : {e}"))
    }

    fn settle(&mut self, mut all: Vec<Ghost>, now_ms: i64) -> Result<(), String> {
        tidy(&mut all, now_ms);
        if all == self.all {
            return Ok(());
        }
        let bytes = serde_json::to_vec(&all).map_err(std::io::Error::from);
        let kept = std::fs::create_dir_all(&self.dir).and(bytes).and_then(|b| replace_file(&self.dir.join(LIST), &b));
        kept.map_err(|e| format!("Impossible de garder les défis sur ce PC : {e}"))?;
        let before = std::mem::replace(&mut self.all, all);
        for g in before.iter().filter(|g| self.live(&g.id).is_none()) {
            let _ = std::fs::remove_file(self.file(&g.id));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use protocol::LapSample;

    const NOW: i64 = 1_800_000_000_000;
    const DAY: i64 = 24 * 3600 * 1000;

    fn pc(n: u8) -> String {
        iroh::SecretKey::from_bytes(&[n; 32]).public().to_string()
    }

    fn lap(time: f64) -> LapUpload {
        LapUpload { session_id: "seul_RACE_1".into(), lap: 12, driver_name: "Compte Steam".into(), lap_time: Some(time), invalidated: false, avg_speed_kmh: 200.0, samples: vec![LapSample::default(); 3] }
    }

    fn post(of: Option<&str>, time: f64) -> Post {
        Post { of: of.map(Into::into), track: "Le Mans".into(), class: "LMGT3".into(), vehicle: "Porsche".into(), lap: lap(time) }
    }

    fn ghost(id: &str, of: Option<&str>, by: u8, time: f64) -> Ghost {
        Ghost { id: id.repeat(16), of: of.map(|o| o.repeat(16)), pc: pc(by), name: "Léa".into(), track: "Le Mans".into(), class: "LMGT3".into(), vehicle: "Porsche".into(), lap_time_s: time, at_ms: NOW - 10, gone: false }
    }

    fn empty() -> (tempfile::TempDir, Ghosts) {
        let dir = tempfile::tempdir().unwrap();
        let g = Ghosts::read(dir.path());
        (dir, g)
    }

    fn live(g: &Ghosts) -> Vec<(String, f64)> {
        let mut all: Vec<_> = g.list("").ghosts.into_iter().map(|g| (g.id[..1].to_string(), g.lap_time_s)).collect();
        all.sort_by(|a, b| a.0.cmp(&b.0));
        all
    }

    #[test]
    fn an_older_or_forged_list_changes_nothing() {
        let (_dir, mut g) = empty();
        g.learn(vec![ghost("a", None, 1, 230.0)], NOW).unwrap();
        g.withdraw(&pc(1), &"a".repeat(16), NOW).unwrap();
        let bad = |f: fn(&mut Ghost)| {
            let mut g = ghost("b", None, 1, 230.0);
            f(&mut g);
            g
        };
        let forged = vec![
            ghost("a", None, 1, 230.0),
            bad(|g| g.id = "../../config".into()),
            bad(|g| g.id = "B".repeat(16)),
            bad(|g| g.pc = "moi".into()),
            bad(|g| g.lap_time_s = 0.0),
            bad(|g| g.lap_time_s = f64::NAN),
            bad(|g| g.track = "x".repeat(101)),
            bad(|g| g.track = String::new()),
            bad(|g| g.class = "a\nb".into()),
            bad(|g| g.name = " \n".into()),
            // Of a challenge that nobody has.
            ghost("c", Some("d"), 1, 230.0),
        ];
        g.learn(forged, NOW).unwrap();
        assert_eq!(live(&g), []);
        let late = Ghost { at_ms: NOW + DAY, ..ghost("e", None, 1, 230.0) };
        g.learn(vec![late], NOW).unwrap();
        assert_eq!(g.list("").ghosts[0].at_ms, NOW, "the clock of another PC may be wrong");
    }

    #[test]
    fn the_best_lap_replaces_mine() {
        let (dir, mut g) = empty();
        g.learn(vec![ghost("a", None, 1, 230.0)], NOW).unwrap();
        let of = "a".repeat(16);
        g.post(&pc(2), "Max", post(Some(&of), 231.0), NOW).unwrap();
        g.post(&pc(2), "Max", post(Some(&of), 229.5), NOW).unwrap();
        g.post(&pc(3), "Tom", post(Some(&of), 232.0), NOW).unwrap();
        let mut times: Vec<_> = live(&g).into_iter().map(|(_, t)| t).collect();
        times.sort_by(f64::total_cmp);
        assert_eq!(times, [229.5, 230.0, 232.0]);
        let files = std::fs::read_dir(dir.path().join(DIR)).unwrap().filter(|f| f.as_ref().unwrap().path().extension().is_some_and(|e| e == "gz")).count();
        assert_eq!(files, 2, "the lap replaced is erased, and Léa's is still on its way");
        // Two laps of one PC, heard from two others.
        g.learn(vec![ghost("a", None, 1, 230.0), ghost("b", Some("a"), 4, 235.0), ghost("c", Some("a"), 4, 234.0)], NOW).unwrap();
        assert!(live(&g).contains(&("c".into(), 234.0)) && !live(&g).contains(&("b".into(), 235.0)));
    }

    #[test]
    fn a_slower_lap_is_refused() {
        let (_dir, mut g) = empty();
        g.post(&pc(2), "Max", post(None, 230.0), NOW).unwrap();
        let of = g.all()[0].id.clone();
        for slower in [230.0, 231.0] {
            assert!(g.post(&pc(2), "Max", post(Some(&of), slower), NOW).unwrap_err().contains("plus rapide"));
        }
        g.post(&pc(2), "Max", post(Some(&of), 229.0), NOW).unwrap();
        assert_eq!(g.list("").ghosts.len(), 2, "the challenge stays, with its own lap");
    }

    #[test]
    fn only_a_valid_lap_of_this_challenge_goes() {
        let (_dir, mut g) = empty();
        g.learn(vec![ghost("a", None, 1, 230.0)], NOW).unwrap();
        let of = "a".repeat(16);
        let mut tries = [post(Some(&of), 229.0), post(Some(&of), 229.0), post(Some(&of), 229.0), post(Some(&of), 229.0), post(Some(&of), 229.0), post(None, 229.0)];
        tries[0].class = "Hyper".into();
        tries[1].track = "Spa".into();
        tries[2].lap.invalidated = true;
        tries[3].lap.lap_time = None;
        tries[4].lap.samples.clear();
        tries[5].class = String::new();
        for p in tries {
            assert!(g.post(&pc(2), "Max", p, NOW).is_err());
        }
        assert!(g.post(&pc(2), "Max", post(Some(&"f".repeat(16)), 229.0), NOW).unwrap_err().contains("retiré"));
        assert_eq!(live(&g).len(), 1);
    }

    #[test]
    fn ten_challenges_at_most() {
        let (_dir, mut g) = empty();
        for _ in 0..10 {
            g.post(&pc(1), "Max", post(None, 230.0), NOW).unwrap();
        }
        assert!(g.post(&pc(2), "Léa", post(None, 230.0), NOW).unwrap_err().contains("10 défis"));
        let of = g.all()[0].id.clone();
        g.post(&pc(2), "Léa", post(Some(&of), 230.0), NOW).unwrap();
        let more = (0..200).map(|i| Ghost { id: format!("{i:016x}"), ..ghost("a", None, 3, 230.0) }).collect();
        g.learn(more, NOW).unwrap();
        assert_eq!(live(&g).len(), CHALLENGES_KEPT + 1);
    }

    #[test]
    fn a_withdrawn_challenge_takes_its_laps() {
        let (_dir, mut g) = empty();
        let theirs = vec![ghost("b", Some("a"), 2, 229.0), ghost("a", None, 1, 230.0), ghost("c", None, 2, 240.0)];
        g.learn(theirs.clone(), NOW).unwrap();
        assert_eq!(live(&g).len(), 3, "an answer may come before its challenge in the list");
        assert!(g.withdraw(&pc(2), &"a".repeat(16), NOW).unwrap_err().contains("auteur"));
        g.withdraw(&pc(1), &"a".repeat(16), NOW).unwrap();
        assert_eq!(live(&g), [("c".into(), 240.0)]);
        g.learn(theirs, NOW).unwrap();
        assert_eq!(live(&g), [("c".into(), 240.0)]);
    }

    #[test]
    fn gone_is_forgotten_after_30_days() {
        let (_dir, mut g) = empty();
        g.learn(vec![ghost("a", None, 1, 230.0), Ghost { gone: true, at_ms: NOW - 31 * DAY, ..ghost("b", None, 1, 230.0) }], NOW).unwrap();
        g.withdraw(&pc(1), &"a".repeat(16), NOW).unwrap();
        assert_eq!(g.all().len(), 1);
        g.learn(vec![], NOW + 29 * DAY).unwrap();
        assert_eq!(g.all().len(), 1);
        g.learn(vec![], NOW + 30 * DAY).unwrap();
        assert_eq!(g.all().len(), 0);
    }

    #[test]
    fn the_digest_follows_the_list() {
        let (_dir, mut a) = empty();
        let (_dir2, mut b) = empty();
        let theirs = vec![ghost("a", None, 1, 230.0), ghost("b", Some("a"), 2, 229.0)];
        assert_eq!(a.digest(), b.digest());
        a.learn(theirs.clone(), NOW).unwrap();
        assert_ne!(a.digest(), b.digest());
        b.learn(theirs.into_iter().rev().collect(), NOW + 5).unwrap();
        assert_eq!(a.digest(), b.digest());
        a.withdraw(&pc(2), &"b".repeat(16), NOW).unwrap();
        assert_ne!(a.digest(), b.digest());
        b.learn(a.all(), NOW + 9).unwrap();
        assert_eq!(a.digest(), b.digest(), "not the time, which each PC has its own way");
    }

    #[test]
    fn a_lap_from_another_pc_is_the_one_told() {
        let (_dir, mut g) = empty();
        g.learn(vec![ghost("a", None, 1, 230.0)], NOW).unwrap();
        let id = "a".repeat(16);
        assert_eq!(g.missing(), [id.clone()]);
        assert_eq!(g.list("").coming, [id.clone()]);
        for bad in [pack(&lap(220.0)).unwrap(), pack(&LapUpload { samples: vec![], ..lap(230.0) }).unwrap(), b"rien".to_vec(), Vec::new()] {
            assert!(g.keep(&id, &bad).is_err());
        }
        assert!(g.lap(&id).is_none());
        g.keep(&id, &pack(&lap(230.0)).unwrap()).unwrap();
        assert_eq!(g.missing(), Vec::<String>::new());
        let l = g.lap(&id).unwrap();
        assert_eq!((l.driver_name.as_str(), l.session_id.as_str(), l.samples.len()), ("Léa", "", 3), "under the name of the Paddock");
        assert!(g.keep(&"b".repeat(16), &pack(&lap(230.0)).unwrap()).is_err(), "nobody told of it");
    }

    #[test]
    fn a_lap_says_nothing_of_its_session() {
        let (_dir, mut g) = empty();
        g.post(&pc(2), "Max", post(None, 230.0), NOW).unwrap();
        let sent = unpack(&g.packed(&g.all()[0].id).unwrap()).unwrap();
        assert_eq!((sent.session_id.as_str(), sent.lap, sent.driver_name.as_str()), ("", 0, "Max"));
        let list = serde_json::to_string(&g.all()).unwrap();
        assert!(!list.contains("Steam") && !list.contains("RACE"), "{list}");
    }

    #[test]
    fn an_unreadable_list_is_left_as_it_is() {
        let (dir, mut g) = empty();
        g.post(&pc(2), "Max", post(None, 230.0), NOW).unwrap();
        assert_eq!(Ghosts::read(dir.path()).all(), g.all());
        let file = dir.path().join(DIR).join(LIST);
        std::fs::write(&file, "{oups").unwrap();
        let mut g = Ghosts::read(dir.path());
        assert!(g.list("").problem.unwrap().contains(LIST));
        assert_eq!(g.digest(), 0);
        assert!(g.post(&pc(2), "Max", post(None, 230.0), NOW).is_err());
        assert!(g.learn(vec![ghost("a", None, 1, 230.0)], NOW).is_err());
        g.forget();
        assert_eq!(std::fs::read_to_string(file).unwrap(), "{oups");
    }

    #[test]
    fn nothing_stays_once_forgotten() {
        let (dir, mut g) = empty();
        g.post(&pc(2), "Max", post(None, 230.0), NOW).unwrap();
        g.forget();
        assert_eq!(g.all(), []);
        assert!(!dir.path().join(DIR).exists());
    }
}
