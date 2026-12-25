//! The app was called FBT Bridge: what it kept on this PC is taken over once, under the new name.

use crate::auth_store::TokenStore;
use std::path::{Path, PathBuf};

const OLD: &str = "FBT Bridge";
const NEW: &str = "NMFS";

/// The data folder, with what the old one held. An error means that some of it is still under the old
/// name: starting then would show an empty app.
pub fn folder(appdata: &Path) -> Result<PathBuf, String> {
    let (old, new) = (appdata.join(OLD), appdata.join(NEW));
    // All at once, and refused by Windows while the old app has a file open.
    if old.exists() && !new.exists() {
        rename(&old, &new)?;
    }
    for space in ["solo", "equipe"].map(|s| new.join(s)) {
        // The database last: once it has its new name, nothing is left to do.
        for end in ["-wal", "-shm", ""] {
            let (from, to) = (space.join(format!("fbt.db{end}")), space.join(format!("nmfs.db{end}")));
            if from.exists() && !space.join("nmfs.db").exists() {
                rename(&from, &to)?;
            }
        }
    }
    Ok(new)
}

fn rename(from: &Path, to: &Path) -> Result<(), String> {
    std::fs::rename(from, to).map_err(|e| format!("{} : {e}", from.display()))
}

/// A key of Windows Credential Manager: this PC's identity and the team's code, or the account.
pub fn key(old: &dyn TokenStore, new: &dyn TokenStore) -> Result<(), String> {
    if let (Some(k), None) = (old.get(), new.get()) {
        new.set(&k)?;
        old.clear();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth_store::MemoryStore;
    use std::fs;
    use std::os::windows::fs::OpenOptionsExt;

    /// What the old app left: settings, both databases, one with its side files, and a copy put aside.
    fn old_app() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join(OLD);
        for (file, text) in [("config.json", "{}"), ("solo/fbt.db", "solo"), ("solo/fbt.db-wal", "wal"), ("solo/fbt.db-shm", "shm"), ("equipe/fbt.db", "equipe"), ("equipe/journal.db", "journal"), ("equipe/copies/spa.db", "copie")] {
            fs::create_dir_all(old.join(file).parent().unwrap()).unwrap();
            fs::write(old.join(file), text).unwrap();
        }
        (dir, old)
    }

    fn read(dir: &Path, file: &str) -> String {
        fs::read_to_string(dir.join(file)).unwrap_or_else(|e| panic!("{file}: {e}"))
    }

    #[test]
    fn folder_and_databases_take_the_new_name() {
        let (dir, old) = old_app();
        let new = folder(dir.path()).unwrap();
        assert_eq!(new, dir.path().join("NMFS"));
        for (file, text) in [("config.json", "{}"), ("solo/nmfs.db", "solo"), ("solo/nmfs.db-wal", "wal"), ("solo/nmfs.db-shm", "shm"), ("equipe/nmfs.db", "equipe"), ("equipe/journal.db", "journal"), ("equipe/copies/spa.db", "copie")] {
            assert_eq!(read(&new, file), text);
        }
        assert!(!old.exists() && !new.join("solo/fbt.db").exists());
        // The next starts change nothing.
        assert_eq!(folder(dir.path()).unwrap(), new);
        assert_eq!(read(&new, "solo/nmfs.db"), "solo");
    }

    #[test]
    fn a_first_install_has_nothing_to_take_over() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(folder(dir.path()).unwrap(), dir.path().join("NMFS"));
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn data_already_under_the_new_name_is_never_replaced() {
        let (dir, old) = old_app();
        let new = dir.path().join("NMFS");
        fs::create_dir_all(new.join("solo")).unwrap();
        fs::write(new.join("solo/nmfs.db"), "mine").unwrap();
        assert_eq!(folder(dir.path()).unwrap(), new);
        assert_eq!((read(&new, "solo/nmfs.db"), read(&old, "solo/fbt.db")), ("mine".into(), "solo".into()));
    }

    #[test]
    fn while_the_old_app_holds_its_data_nothing_starts_empty() {
        let (dir, old) = old_app();
        // As SQLite opens them: shared to read and write, not to rename.
        let held = |file: &str| fs::OpenOptions::new().read(true).share_mode(3).open(old.join(file)).unwrap();
        for file in ["solo/fbt.db-wal", "solo/fbt.db", "equipe/journal.db"] {
            let open = held(file);
            assert!(folder(dir.path()).is_err(), "{file}");
            assert!(!dir.path().join("NMFS").exists(), "{file}");
            drop(open);
        }
        // Whatever was done before it stopped, the next start goes on.
        let new = folder(dir.path()).unwrap();
        assert_eq!((read(&new, "solo/nmfs.db"), read(&new, "solo/nmfs.db-wal"), read(&new, "equipe/nmfs.db")), ("solo".into(), "wal".into(), "equipe".into()));
    }

    #[test]
    fn stopped_half_way_it_goes_on() {
        let dir = tempfile::tempdir().unwrap();
        let new = dir.path().join("NMFS");
        for space in ["solo", "equipe"] {
            fs::create_dir_all(new.join(space)).unwrap();
        }
        for (file, text) in [("solo/nmfs.db-wal", "wal"), ("solo/fbt.db", "solo"), ("equipe/nmfs.db", "mine"), ("equipe/fbt.db", "older")] {
            fs::write(new.join(file), text).unwrap();
        }
        folder(dir.path()).unwrap();
        assert_eq!((read(&new, "solo/nmfs.db"), read(&new, "solo/nmfs.db-wal")), ("solo".into(), "wal".into()));
        assert_eq!((read(&new, "equipe/nmfs.db"), read(&new, "equipe/fbt.db")), ("mine".into(), "older".into()), "never replaced");
    }

    /// The old app killed in the middle of a session: its last laps are still in the side file.
    #[tokio::test]
    async fn laps_still_in_the_side_file_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        let (live, old) = (dir.path().join("live.db"), dir.path().join(OLD).join("solo"));
        let db = nmfs_server::db::connect(&live).await.unwrap();
        sqlx::query("INSERT INTO users (username, password_hash) VALUES ('pilote', 'x')").execute(&db).await.unwrap();
        fs::create_dir_all(&old).unwrap();
        for end in ["", "-wal"] {
            fs::copy(format!("{}{end}", live.display()), old.join(format!("fbt.db{end}"))).unwrap();
        }
        db.close().await;
        let new = folder(dir.path()).unwrap();
        let db = nmfs_server::db::connect(&new.join("solo").join("nmfs.db")).await.unwrap();
        let name: String = sqlx::query_scalar("SELECT username FROM users").fetch_one(&db).await.unwrap();
        assert_eq!(name, "pilote");
    }

    #[test]
    fn a_key_moves_once_and_never_replaces_another() {
        let (old, new) = (MemoryStore::default(), MemoryStore::default());
        key(&old, &new).unwrap();
        assert_eq!(new.get(), None);
        old.set("ancienne").unwrap();
        key(&old, &new).unwrap();
        assert_eq!((old.get(), new.get().as_deref()), (None, Some("ancienne")));
        old.set("autre").unwrap();
        key(&old, &new).unwrap();
        assert_eq!((old.get().as_deref(), new.get().as_deref()), (Some("autre"), Some("ancienne")));
    }

    #[test]
    fn a_key_that_cannot_move_stays() {
        struct Full;
        impl TokenStore for Full {
            fn get(&self) -> Option<String> {
                None
            }
            fn set(&self, _: &str) -> Result<(), String> {
                Err("plein".into())
            }
            fn clear(&self) {}
        }
        let old = MemoryStore::default();
        old.set("ancienne").unwrap();
        assert!(key(&old, &Full).is_err());
        assert_eq!(old.get().as_deref(), Some("ancienne"));
    }
}
