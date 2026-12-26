//! What this PC remembers of its Paddock, in `paddock.json`. Nothing in it is secret.

use crate::config::replace_file;
use crate::peer::clean_name;
use iroh::EndpointId;
use protocol::SetupFile;
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::path::Path;

const FILE: &str = "paddock.json";
/// PCs in a Paddock, this one included.
pub const MAX_PCS: usize = 24;
/// PCs put out, or let back in, that are remembered.
const OUTS_MAX: usize = 200;
const FORGET_MS: i64 = 30 * 24 * 3600 * 1000;
/// An address without a rendezvous, in tests, is shorter.
const ADDR_MAX: usize = 4096;

/// Another PC of the Paddock.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Known {
    pub id: String,
    /// How to call it when no rendezvous helps; empty otherwise.
    pub addr: String,
    pub name: String,
    pub seen_ms: i64,
    /// It left the Paddock: nobody calls it any more.
    #[serde(default)]
    pub left: bool,
    /// Identity and name of the last garage it was in.
    #[serde(default)]
    pub garage: Option<(String, String)>,
}

/// Whether a PC was put out of the Paddock.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Out {
    pub id: String,
    /// Goes up at each change: the highest is the last one.
    pub rev: u32,
    pub out: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(default)]
pub struct Book {
    pub name: String,
    /// The driver's name in this Paddock.
    pub me: String,
    /// The latest seen first, then those who left.
    pub pcs: Vec<Known>,
    /// The values of the car's setup go to those who visit.
    pub show_setup: bool,
    pub offered: Vec<SetupFile>,
    /// How many times the code changed.
    pub code: u32,
    pub outs: Vec<Out>,
}

impl Book {
    /// `dir` is `%APPDATA%\NMFS`. A file that cannot be read is told, and never written over.
    pub fn read(dir: &Path) -> Result<Book, String> {
        let file = dir.join(FILE);
        let unreadable = |e: &dyn std::fmt::Display| format!("Le Paddock ne peut pas s'ouvrir : le fichier {} est illisible ({e}). Répare-le ou supprime-le.", file.display());
        match std::fs::read(&file) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Book::default()),
            Err(e) => Err(unreadable(&e)),
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| unreadable(&e)),
        }
    }

    pub fn write(&self, dir: &Path) -> Result<(), String> {
        let bytes = serde_json::to_vec(self).map_err(std::io::Error::from);
        bytes.and_then(|b| replace_file(&dir.join(FILE), &b)).map_err(|e| format!("Impossible de garder le Paddock sur ce PC : {e}"))
    }

    pub fn is_out(&self, id: &str) -> bool {
        self.outs.iter().any(|o| o.out && o.id == id)
    }

    /// Let in once, and it did not leave.
    pub fn knows(&self, id: &str) -> bool {
        self.pcs.iter().any(|k| k.id == id && !k.left)
    }

    /// Puts a PC out, or lets it back in.
    pub fn mark(&mut self, id: &str, out: bool) {
        let rev = self.outs.iter().find(|o| o.id == id).map_or(0, |o| o.rev) + 1;
        self.heed(vec![Out { id: id.into(), rev, out }]);
    }

    /// What another PC knows of those put out.
    pub fn heed(&mut self, theirs: Vec<Out>) {
        for o in theirs.into_iter().take(OUTS_MAX).filter(|o| o.id.parse::<EndpointId>().is_ok()) {
            let room = self.outs.len() < OUTS_MAX;
            match self.outs.iter_mut().find(|mine| mine.id == o.id) {
                Some(mine) if (o.rev, o.out) > (mine.rev, mine.out) => *mine = o,
                Some(_) => {}
                None if room => self.outs.push(o),
                None => {}
            }
        }
        let outs = std::mem::take(&mut self.outs);
        self.pcs.retain(|k| !outs.iter().any(|o| o.out && o.id == k.id));
        self.outs = outs;
    }

    /// What another PC knows. `me` is this one.
    pub fn learn(&mut self, theirs: &[Known], me: &str, now_ms: i64) {
        // shortcut: a PC whose clock is far ahead can bring back one that left, for 30 days at most; send the clock along if it happens.
        for k in theirs.iter().take(8 * MAX_PCS).filter(|k| k.id != me && !self.outs.iter().any(|o| o.out && o.id == k.id) && k.id.parse::<EndpointId>().is_ok() && k.addr.len() <= ADDR_MAX) {
            let garage = k.garage.as_ref().map(|(id, name)| (id.chars().take(100).collect(), clean_name(name)));
            let new = Known { name: clean_name(&k.name), seen_ms: k.seen_ms.min(now_ms), garage, ..k.clone() };
            match self.pcs.iter_mut().find(|o| o.id == k.id) {
                Some(old) if new.seen_ms > old.seen_ms => *old = new,
                Some(_) => {}
                None => self.pcs.push(new),
            }
        }
        self.pcs.retain(|k| now_ms - k.seen_ms < FORGET_MS);
        self.sort();
        let mut here = 0;
        self.pcs.retain(|k| {
            here += usize::from(!k.left);
            k.left || here < MAX_PCS
        });
        self.pcs.truncate(2 * MAX_PCS);
    }

    /// A PC as it is now: what the others say of it no longer counts.
    pub fn see(&mut self, k: Known) {
        self.pcs.retain(|o| o.id != k.id);
        self.pcs.push(k);
        self.sort();
    }

    fn sort(&mut self) {
        self.pcs.sort_by_key(|k| (k.left, Reverse(k.seen_ms)));
    }

    /// The same without the times, which change every second.
    pub fn list(&self) -> Book {
        let mut pcs: Vec<_> = self.pcs.iter().map(|k| Known { seen_ms: 0, ..k.clone() }).collect();
        pcs.sort_by(|a, b| a.id.cmp(&b.id));
        Book { pcs, ..self.clone() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000_000;
    const DAY: i64 = 24 * 3600 * 1000;

    fn id(n: u8) -> String {
        iroh::SecretKey::from_bytes(&[n; 32]).public().to_string()
    }

    fn pc(n: u8, seen_ms: i64) -> Known {
        Known { id: id(n), addr: String::new(), name: format!("PC {n}"), seen_ms, left: false, garage: None }
    }

    fn named(n: u8, seen_ms: i64, name: &str) -> Known {
        Known { name: name.into(), ..pc(n, seen_ms) }
    }

    fn book(pcs: Vec<Known>) -> Book {
        Book { name: "Les potes".into(), me: "Max".into(), pcs, ..Book::default() }
    }

    #[test]
    fn the_latest_news_wins() {
        let mut b = book(vec![named(1, NOW - 50, "ancien"), named(2, NOW - 10, "récent")]);
        b.learn(&[named(1, NOW - 20, "nouveau"), named(2, NOW - 40, "périmé"), pc(3, NOW - 5), pc(9, NOW)], &id(9), NOW);
        let names: Vec<_> = b.pcs.iter().map(|k| k.name.as_str()).collect();
        assert_eq!(names, ["PC 3", "récent", "nouveau"], "the latest first, without this PC");
        b.learn(&[Known { id: "n'importe quoi".into(), ..pc(4, NOW) }, named(5, NOW - 1, "  Léa\n")], &id(9), NOW);
        assert_eq!((b.pcs.len(), b.pcs[0].name.as_str()), (4, "Léa"));
    }

    #[test]
    fn a_departure_lasts_until_the_return() {
        let mut b = book(vec![pc(1, NOW - 30)]);
        b.learn(&[Known { left: true, ..pc(1, NOW - 20) }], &id(9), NOW);
        b.learn(&[pc(1, NOW - 25)], &id(9), NOW);
        assert!(b.pcs[0].left, "an older news does not bring it back");
        b.learn(&[pc(1, NOW - 10)], &id(9), NOW);
        assert!(!b.pcs[0].left);
    }

    /// The clock of another PC may be wrong.
    #[test]
    fn a_clock_ahead_changes_nothing() {
        let mut b = book(vec![]);
        b.learn(&[Known { left: true, ..pc(1, NOW + DAY) }, pc(2, NOW + DAY)], &id(9), NOW);
        assert_eq!((b.pcs[0].seen_ms, b.pcs[1].seen_ms), (NOW, NOW));
        b.see(pc(1, NOW));
        assert!(!b.pcs.iter().any(|k| k.left), "the PC in front of me is here");
        b.learn(&[Known { left: true, ..pc(1, NOW - 1) }], &id(9), NOW);
        assert!(!b.pcs.iter().any(|k| k.left));
    }

    #[test]
    fn a_pc_put_out_stays_out_until_it_is_let_in() {
        let mut b = book(vec![pc(1, NOW), pc(2, NOW)]);
        b.mark(&id(1), true);
        b.learn(&[pc(1, NOW + 1), pc(3, NOW)], &id(9), NOW + 1);
        assert_eq!((b.is_out(&id(1)), b.knows(&id(1)), b.knows(&id(2)), b.knows(&id(3))), (true, false, true, true));
        // Another PC, told of it, then of the return.
        let mut other = book(vec![pc(1, NOW)]);
        other.heed(b.outs.clone());
        assert!(other.is_out(&id(1)) && !other.knows(&id(1)));
        other.mark(&id(1), false);
        b.heed(other.outs.clone());
        other.heed(vec![Out { id: id(1), rev: 1, out: true }]);
        assert!(!b.is_out(&id(1)) && !other.is_out(&id(1)), "older news changes nothing");
        b.learn(&[pc(1, NOW + 1)], &id(9), NOW + 1);
        assert!(b.knows(&id(1)));
        b.see(Known { left: true, ..pc(1, NOW + 2) });
        assert!(!b.knows(&id(1)), "who left needs the code");
        b.heed((0..=255).map(|n| Out { id: id(n), rev: 1, out: true }).chain([Out { id: "x".into(), rev: 1, out: true }]).collect());
        assert!(b.outs.len() <= OUTS_MAX && !b.is_out("x"));
    }

    #[test]
    fn a_long_absence_is_forgotten() {
        let mut b = book(vec![pc(1, NOW - 31 * DAY), pc(2, NOW - 29 * DAY)]);
        b.learn(&[pc(3, NOW - 31 * DAY)], &id(9), NOW);
        assert_eq!(b.pcs, [pc(2, NOW - 29 * DAY)]);
    }

    #[test]
    fn never_more_than_the_limit() {
        let mut b = book(vec![]);
        b.learn(&(1..=60).map(|n| pc(n, NOW - i64::from(n))).collect::<Vec<_>>(), &id(99), NOW);
        assert_eq!(b.pcs.len(), MAX_PCS - 1);
        assert_eq!(b.pcs[0], pc(1, NOW - 1), "the latest are kept");
        b.learn(&(1..=200).map(|n| Known { left: true, ..pc(n, NOW) }).collect::<Vec<_>>(), &id(99), NOW);
        assert!(b.pcs.len() <= 2 * MAX_PCS);
    }

    #[test]
    fn an_unreadable_file_is_left_as_it_is() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(Book::read(dir.path()), Ok(Book::default()));
        let b = book(vec![Known { garage: Some(("g".into(), "Vortex".into())), ..pc(1, NOW) }]);
        b.write(dir.path()).unwrap();
        assert_eq!(Book::read(dir.path()), Ok(b));
        let file = dir.path().join("paddock.json");
        std::fs::write(&file, "{oups").unwrap();
        let e = Book::read(dir.path()).unwrap_err();
        assert!(e.contains("paddock.json"), "{e}");
        assert_eq!(std::fs::read_to_string(file).unwrap(), "{oups");
    }
}
