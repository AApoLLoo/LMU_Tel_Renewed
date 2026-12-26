//! The journal on disk, and the file a driver sends when something is wrong: nothing secret in it.

use crate::backup::local_time;
use crate::log::{Level, LogLine};
use std::fmt::Write as _;
use std::fs::File;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

const FILE: &str = "journal.txt";
/// The journal before this one.
const BEFORE: &str = "journal d'avant.txt";
const FILE_MAX: u64 = 1024 * 1024;
/// Lines of the journal in a report.
const LINES: usize = 1500;
/// A run of letters and digits this long is a key, a token or an identity, not a word.
const SECRET_RUN: usize = 32;

struct Journal {
    dir: PathBuf,
    file: File,
    len: u64,
}

impl Journal {
    fn open(dir: &Path) -> std::io::Result<Journal> {
        std::fs::create_dir_all(dir)?;
        let file = File::options().create(true).append(true).open(dir.join(FILE))?;
        let len = file.metadata()?.len();
        Ok(Journal { dir: dir.into(), file, len })
    }

    fn write(&mut self, line: &str) -> std::io::Result<()> {
        if self.len > FILE_MAX {
            std::fs::rename(self.dir.join(FILE), self.dir.join(BEFORE))?;
            *self = Journal::open(&self.dir)?;
        }
        self.file.write_all(line.as_bytes())?;
        self.len += line.len() as u64;
        Ok(())
    }
}

static JOURNAL: OnceLock<Mutex<Option<Journal>>> = OnceLock::new();

/// From now on the journal goes to a file too, crashes of the app included.
pub fn keep_in(dir: &Path) {
    let _ = JOURNAL.set(Mutex::new(Journal::open(dir).ok()));
    let hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |p| {
        keep(&LogLine { at_ms: 0, level: Level::Error, text: format!("Panne : {p}") });
        hook(p);
    }));
}

/// Without a file (disk full, folder locked), the journal is still on screen.
pub fn keep(line: &LogLine) {
    if let Some(Ok(mut journal)) = JOURNAL.get().map(Mutex::lock)
        && let Some(journal) = journal.as_mut()
    {
        let _ = journal.write(&format!("{} [{:?}] {}\n", clock(), line.level, line.text.replace('\n', " ")));
    }
}

/// Lets go of the file, before the folder is moved.
pub fn let_go() {
    if let Some(Ok(mut journal)) = JOURNAL.get().map(Mutex::lock) {
        *journal = None;
    }
}

/// Keeps the journal again: the folder was not moved after all.
pub fn resume(dir: &Path) {
    if let Some(Ok(mut journal)) = JOURNAL.get().map(Mutex::lock) {
        *journal = Journal::open(dir).ok();
    }
}

fn clock() -> String {
    let [y, mo, d, h, mi, s] = local_time();
    format!("{y}-{mo:02}-{d:02} {h:02}:{mi:02}:{s:02}")
}

/// Without codes, tokens, identities nor the name of the Windows account.
fn masked(text: &str, home: Option<&str>) -> String {
    let text = match home {
        Some(home) if home.len() > 3 => text.replace(home, "%USERPROFILE%").replace(&home.replace('\\', r"\\"), "%USERPROFILE%"),
        _ => text.into(),
    };
    let word = |c: char| c.is_ascii_alphanumeric() || "-_".contains(c);
    let mut out = String::with_capacity(text.len());
    let mut rest = text.as_str();
    while let Some(first) = rest.chars().next() {
        let same = word(first);
        let end = rest.find(|c| word(c) != same).unwrap_or(rest.len());
        let (run, after) = rest.split_at(end);
        out.push_str(if same && run.len() >= SECRET_RUN { "[masqué]" } else { run });
        rest = after;
    }
    out
}

fn windows() -> String {
    let read = || {
        let key = winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE).open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")?;
        Ok::<_, std::io::Error>(format!("{} ({})", key.get_value::<String, _>("DisplayVersion")?, key.get_value::<String, _>("CurrentBuild")?))
    };
    read().unwrap_or_else(|_| "inconnu".into())
}

/// `facts`: what the app knows of its state, one title and one text each. `dir` holds the journal.
pub fn text(dir: &Path, facts: &[(&str, String)]) -> String {
    let mut out = format!("Rapport de panne NMFS\nFait le {}\nVersion : {}\nWindows : {}\n", clock(), env!("CARGO_PKG_VERSION"), windows());
    for (title, fact) in facts {
        let _ = writeln!(out, "{title} : {fact}");
    }
    let mut lines: Vec<String> = Vec::new();
    for file in [BEFORE, FILE] {
        let bytes = std::fs::read(dir.join(file)).unwrap_or_default();
        lines.extend(String::from_utf8_lossy(&bytes).lines().map(str::to_owned));
    }
    let _ = writeln!(out, "\nJournal, {LINES} dernières lignes :");
    for l in &lines[lines.len().saturating_sub(LINES)..] {
        let _ = writeln!(out, "{l}");
    }
    masked(&out, std::env::var("USERPROFILE").ok().as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_secret_goes_out() {
        let code = "PADDOCK-q83vASNFZ4mrze8BI0VniavN7wEjRWeJq83vASNFZ4mrze8BI0VniQ";
        let token = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjF9abcdefghijklmnopqrstuvwxyz012345.c2lnbmF0dXJlc2lnbmF0dXJlc2lnbmF0dXJl";
        let said = masked(&format!(r#"code {code}, jeton {token} dans C:\Users\Zoé\AppData et "C:\\Users\\Zoé\\x""#), Some(r"C:\Users\Zoé"));
        for secret in ["q83v", "sdWIi", "c2lnbm", "Zoé"] {
            assert!(!said.contains(secret), "{said}");
        }
        assert!(said.contains(r"dans %USERPROFILE%\AppData"), "{said}");
        let plain = "Équipe : relié à Max-Émile (18 ms), http://127.0.0.1:47800/equipe/seul";
        assert_eq!(masked(plain, None), plain);
    }

    #[test]
    fn a_journal_stays_small_and_keeps_the_one_before() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = Journal::open(dir.path()).unwrap();
        let line = format!("{}\n", "a".repeat(1023));
        for _ in 0..1030 {
            j.write(&line).unwrap();
        }
        j.write("la dernière\n").unwrap();
        drop(j);
        let len = |f: &str| std::fs::metadata(dir.path().join(f)).unwrap().len();
        assert!(len(FILE) < 10_000 && len(BEFORE) > FILE_MAX, "{} {}", len(FILE), len(BEFORE));
        // Goes on after a restart.
        Journal::open(dir.path()).unwrap().write("après\n").unwrap();
        let report = text(dir.path(), &[("Mode", "seul".into())]);
        assert!(report.contains("Mode : seul\n") && report.ends_with("la dernière\naprès\n"), "{}", &report[report.len() - 200..]);
        // The one before is in it too.
        assert!((1000..LINES + 20).contains(&report.lines().count()));
        assert!(report.contains(concat!("Version : ", env!("CARGO_PKG_VERSION"))));
    }
}
