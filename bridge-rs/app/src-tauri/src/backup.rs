//! Copies of the data folder: one is made before a new version opens it, and any can be put back.

use serde::Serialize;
use std::ffi::OsString;
use std::io::Result;
use std::path::{Path, PathBuf};
use ts_rs::TS;

const FOLDER: &str = "sauvegardes";
/// The version that opened the data last.
const VERSION: &str = "version.txt";
/// What is being copied; whole once renamed.
const UNDER_WAY: &str = "en cours";
/// In the name of what a return put aside: only the driver removes those.
const ASIDE: &str = "avant un retour";
const KEPT: usize = 3;

#[derive(Serialize, TS, Debug, Clone, PartialEq)]
pub struct Backup {
    /// Its date and what made it.
    pub name: String,
    #[ts(type = "number")]
    pub bytes: u64,
}

fn entries(dir: &Path) -> Result<Vec<OsString>> {
    std::fs::read_dir(dir)?.map(|e| Ok(e?.file_name())).collect()
}

/// What the app keeps in its folder, beside the copies.
fn data(dir: &Path) -> Result<Vec<OsString>> {
    Ok(entries(dir)?.into_iter().filter(|n| n != FOLDER && n != VERSION).collect())
}

pub fn size(path: &Path) -> u64 {
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() => entries(path).unwrap_or_default().iter().map(|n| size(&path.join(n))).sum(),
        Ok(m) => m.len(),
        Err(_) => 0,
    }
}

fn copy(from: &Path, to: &Path) -> Result<()> {
    if !from.is_dir() {
        return std::fs::copy(from, to).map(drop);
    }
    std::fs::create_dir_all(to)?;
    entries(from)?.iter().try_for_each(|n| copy(&from.join(n), &to.join(n)))
}

/// All of `names`, or none.
fn move_all(names: &[OsString], from: &Path, to: &Path) -> Result<()> {
    for (i, n) in names.iter().enumerate() {
        if let Err(e) = std::fs::rename(from.join(n), to.join(n)) {
            for n in &names[..i] {
                let _ = std::fs::rename(to.join(n), from.join(n));
            }
            return Err(e);
        }
    }
    Ok(())
}

/// An empty folder for a copy under way; one that was cut short is of no use.
fn under_way(dir: &Path) -> Result<PathBuf> {
    let tmp = dir.join(FOLDER).join(UNDER_WAY);
    if tmp.exists() {
        std::fs::remove_dir_all(&tmp)?;
    }
    std::fs::create_dir_all(&tmp)?;
    Ok(tmp)
}

/// The latest first: their names start with the date.
pub fn list(dir: &Path) -> Vec<Backup> {
    let folder = dir.join(FOLDER);
    let mut names: Vec<String> = entries(&folder).unwrap_or_default().into_iter().filter_map(|n| n.into_string().ok()).filter(|n| n != UNDER_WAY).collect();
    names.sort_unstable_by(|a, b| b.cmp(a));
    names.into_iter().map(|name| Backup { bytes: size(&folder.join(&name)), name }).collect()
}

/// To call before anything opens the data. The name of the copy, when `version` is not the one that opened them last.
pub fn before_update(dir: &Path, version: &str, date: &str) -> Result<Option<String>> {
    let last = std::fs::read_to_string(dir.join(VERSION)).ok();
    if last.as_deref() == Some(version) {
        return Ok(None);
    }
    std::fs::create_dir_all(dir)?;
    let names = data(dir)?;
    let made = if names.is_empty() {
        None
    } else {
        let tmp = under_way(dir)?;
        names.iter().try_for_each(|n| copy(&dir.join(n), &tmp.join(n)))?;
        let name = format!("{date}, version {}", last.as_deref().unwrap_or("d'avant"));
        std::fs::rename(tmp, dir.join(FOLDER).join(&name))?;
        Some(name)
    };
    std::fs::write(dir.join(VERSION), version)?;
    for old in list(dir).iter().filter(|b| !b.name.contains(ASIDE)).skip(KEPT) {
        let _ = std::fs::remove_dir_all(dir.join(FOLDER).join(&old.name));
    }
    Ok(made)
}

/// Puts a copy in the place of the data, which become a copy too. Nothing may have the data open.
pub fn restore(dir: &Path, name: &str, date: &str) -> std::result::Result<(), String> {
    if !list(dir).iter().any(|b| b.name == name) {
        return Err("Cette sauvegarde n'existe plus".into());
    }
    let swap = || {
        let tmp = under_way(dir)?;
        copy(&dir.join(FOLDER).join(name), &tmp)?;
        let aside = dir.join(FOLDER).join(format!("{date}, {ASIDE}"));
        std::fs::create_dir(&aside)?;
        let mine = data(dir)?;
        let back = move_all(&mine, dir, &aside).and_then(|()| move_all(&entries(&tmp)?, &tmp, dir).inspect_err(|_| drop(move_all(&mine, &aside, dir))));
        // Empty when the data are back in their place, and only then removed.
        let _ = std::fs::remove_dir(&aside);
        let _ = std::fs::remove_dir_all(&tmp);
        back
    };
    swap().map_err(|e: std::io::Error| format!("Retour impossible, tes données n'ont pas bougé : {e}"))
}

/// Frees the place a copy takes.
pub fn remove(dir: &Path, name: &str) -> std::result::Result<(), String> {
    if !list(dir).iter().any(|b| b.name == name) {
        return Err("Cette sauvegarde n'existe plus".into());
    }
    std::fs::remove_dir_all(dir.join(FOLDER).join(name)).map_err(|e| format!("Sauvegarde non effacée : {e}"))
}

/// Year, month, day, hour, minute, second, here.
pub fn local_time() -> [u16; 6] {
    #[repr(C)]
    #[derive(Default)]
    struct SystemTime {
        year: u16,
        month: u16,
        day_of_week: u16,
        day: u16,
        hour: u16,
        minute: u16,
        second: u16,
        ms: u16,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetLocalTime(time: *mut SystemTime);
    }
    let mut t = SystemTime::default();
    // SAFETY: `t` has the layout of SYSTEMTIME and outlives the call.
    unsafe { GetLocalTime(&mut t) };
    [t.year, t.month, t.day, t.hour, t.minute, t.second]
}

/// Fit for a file's name, and in order when sorted.
pub fn date_name() -> String {
    let [y, mo, d, h, mi, s] = local_time();
    format!("{y}-{mo:02}-{d:02} {h:02}h{mi:02}m{s:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("solo")).unwrap();
        std::fs::write(dir.path().join("config.json"), "réglages").unwrap();
        std::fs::write(dir.path().join("solo/nmfs.db"), "tours").unwrap();
        std::fs::write(dir.path().join("solo/nmfs.db-wal"), "derniers tours").unwrap();
        dir
    }

    fn names(dir: &Path) -> Vec<String> {
        list(dir).into_iter().map(|b| b.name).collect()
    }

    fn read(dir: &Path, file: &str) -> String {
        std::fs::read_to_string(dir.join(file)).unwrap_or_default()
    }

    #[test]
    fn a_new_version_copies_the_data_once() {
        let t = folder();
        let dir = t.path();
        assert_eq!(before_update(dir, "0.2.0", "2026-12-26 13h05").unwrap().as_deref(), Some("2026-12-26 13h05, version d'avant"));
        assert_eq!(before_update(dir, "0.2.0", "2026-12-26 13h06").unwrap(), None);
        assert_eq!(before_update(dir, "0.3.0", "2026-12-27 08h00").unwrap().as_deref(), Some("2026-12-27 08h00, version 0.2.0"));
        assert_eq!(names(dir), ["2026-12-27 08h00, version 0.2.0", "2026-12-26 13h05, version d'avant"]);
        let copy = dir.join("sauvegardes/2026-12-27 08h00, version 0.2.0");
        assert_eq!((read(&copy, "config.json"), read(&copy, "solo/nmfs.db"), read(&copy, "solo/nmfs.db-wal")), ("réglages".into(), "tours".into(), "derniers tours".into()));
        assert!(!copy.join("sauvegardes").exists(), "copies are not copied");
        assert_eq!(list(dir)[0].bytes, ("réglages".len() + "tours".len() + "derniers tours".len()) as u64);
        // The data are where they were.
        assert_eq!(read(dir, "solo/nmfs.db"), "tours");
    }

    #[test]
    fn a_first_launch_has_nothing_to_copy() {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().join("NMFS");
        assert_eq!(before_update(&dir, "0.2.0", "a").unwrap(), None);
        assert!(list(&dir).is_empty());
        assert_eq!(before_update(&dir, "0.2.0", "a").unwrap(), None);
    }

    #[test]
    fn the_three_latest_are_kept_and_never_those_put_aside() {
        let t = folder();
        let dir = t.path();
        before_update(dir, "1", "2026-01-01").unwrap();
        restore(dir, "2026-01-01, version d'avant", "2026-01-02").unwrap();
        for v in 2..=5 {
            before_update(dir, &v.to_string(), &format!("2026-02-0{v}")).unwrap();
        }
        assert_eq!(names(dir), ["2026-02-05, version 4", "2026-02-04, version 3", "2026-02-03, version 2", "2026-01-02, avant un retour"]);
    }

    /// The data may be one version ahead of what is on screen: a copy is a way back, both ways.
    #[test]
    fn going_back_puts_the_data_aside() {
        let t = folder();
        let dir = t.path();
        before_update(dir, "2", "2026-01-01").unwrap();
        std::fs::write(dir.join("solo/nmfs.db"), "abîmé").unwrap();
        std::fs::write(dir.join("strategies.json"), "nouveau").unwrap();
        restore(dir, "2026-01-01, version d'avant", "2026-01-02").unwrap();
        assert_eq!((read(dir, "solo/nmfs.db"), read(dir, "strategies.json")), ("tours".into(), String::new()));
        assert_eq!(names(dir), ["2026-01-02, avant un retour", "2026-01-01, version d'avant"]);
        restore(dir, "2026-01-02, avant un retour", "2026-01-03").unwrap();
        assert_eq!((read(dir, "solo/nmfs.db"), read(dir, "strategies.json")), ("abîmé".into(), "nouveau".into()));
        // The same version runs: no other copy.
        assert_eq!(before_update(dir, "2", "2026-01-04").unwrap(), None);
    }

    #[test]
    fn a_way_back_that_fails_changes_nothing() {
        let t = folder();
        let dir = t.path();
        before_update(dir, "2", "2026-01-01").unwrap();
        std::fs::write(dir.join("solo/nmfs.db"), "maintenant").unwrap();
        // Still open somewhere, without the right to move it.
        use std::os::windows::fs::OpenOptionsExt;
        let held = std::fs::OpenOptions::new().read(true).share_mode(1).open(dir.join("solo/nmfs.db")).unwrap();
        assert!(restore(dir, "2026-01-01, version d'avant", "2026-01-02").unwrap_err().contains("n'ont pas bougé"));
        drop(held);
        assert_eq!((read(dir, "config.json"), read(dir, "solo/nmfs.db")), ("réglages".into(), "maintenant".into()));
        assert_eq!(names(dir), ["2026-01-01, version d'avant"]);
        for name in ["", "..", "en cours", "2026-01-01"] {
            assert!(restore(dir, name, "x").is_err(), "{name}");
            assert!(remove(dir, name).is_err(), "{name}");
        }
        assert_eq!(read(dir, "solo/nmfs.db"), "maintenant");
        remove(dir, "2026-01-01, version d'avant").unwrap();
        assert!(list(dir).is_empty());
    }

    /// The PC went off in the middle of a copy.
    #[test]
    fn a_copy_cut_short_is_no_backup() {
        let t = folder();
        let dir = t.path();
        std::fs::create_dir_all(dir.join("sauvegardes/en cours")).unwrap();
        std::fs::write(dir.join("sauvegardes/en cours/vieux.db"), "à moitié").unwrap();
        assert!(list(dir).is_empty());
        assert!(restore(dir, "en cours", "x").is_err() && remove(dir, "en cours").is_err());
        before_update(dir, "2", "2026-01-01").unwrap();
        assert_eq!(names(dir), ["2026-01-01, version d'avant"]);
        assert!(!dir.join("sauvegardes/2026-01-01, version d'avant/vieux.db").exists());
    }

    #[test]
    fn data_already_aside_come_back_when_the_copy_cannot_take_their_place() {
        let t = folder();
        let dir = t.path();
        before_update(dir, "2", "2026-01-01").unwrap();
        // Tampered with: it would go in the place of all the copies.
        std::fs::create_dir(dir.join("sauvegardes/2026-01-01, version d'avant/sauvegardes")).unwrap();
        std::fs::write(dir.join("solo/nmfs.db"), "maintenant").unwrap();
        assert!(restore(dir, "2026-01-01, version d'avant", "2026-01-02").is_err());
        assert_eq!((read(dir, "config.json"), read(dir, "solo/nmfs.db")), ("réglages".into(), "maintenant".into()));
        assert_eq!(names(dir), ["2026-01-01, version d'avant"]);
    }

    #[test]
    fn dates_sort_as_names() {
        let d = date_name();
        assert!(d.starts_with("20") && d.len() == "2026-12-26 13h05m00".len(), "{d}");
    }
}
