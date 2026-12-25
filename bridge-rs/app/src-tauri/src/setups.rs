//! The game's setup files: `UserData\player\Settings\<circuit>\*.svm`. Read to offer them to
//! friends; a friend's one is always written to a new file.

use crate::peer::clean_name;
use crate::share::{SETUP_LIMIT, SetupFile};
use axum::extract::Query;
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use std::collections::BTreeSet;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

const EXT: &str = "svm";

/// One folder or file name, that Windows takes as it is.
fn plain(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or_default().trim_end().to_ascii_uppercase();
    let device = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")));
    !name.is_empty() && name.len() <= 120 && !device && !name.starts_with('.') && !name.ends_with(['.', ' ']) && !name.chars().any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
}

/// The setups saved in the game, by circuit then by name.
pub fn list(dir: &Path) -> Vec<SetupFile> {
    let entries = |d: &Path| std::fs::read_dir(d).into_iter().flatten().flatten().map(|e| e.path()).collect::<Vec<_>>();
    let name = |p: &Path| p.file_name().and_then(|n| n.to_str()).map(str::to_owned);
    let mut all: Vec<SetupFile> = entries(dir)
        .into_iter()
        .filter(|d| d.is_dir())
        .filter_map(|d| Some((name(&d)?, d)))
        .flat_map(|(track, d)| {
            entries(&d).into_iter().filter_map(move |f| {
                let file = name(&f)?;
                let stem = f.file_stem()?.to_str()?.to_owned();
                (f.extension()?.eq_ignore_ascii_case(EXT) && f.is_file()).then(|| SetupFile { id: format!("{track}/{file}"), track: track.clone(), name: stem })
            })
        })
        .collect();
    all.sort_by_key(|s| (s.track.to_lowercase(), s.name.to_lowercase()));
    all
}

/// `None` when `id` is not one of the listed files, or is too big to be a setup.
pub fn read(dir: &Path, id: &str) -> Option<Vec<u8>> {
    list(dir).iter().find(|s| s.id == id)?;
    let path = dir.join(id);
    (std::fs::metadata(&path).ok()?.len() <= SETUP_LIMIT as u64).then(|| std::fs::read(path).ok())?
}

/// Names of the files offered to the friends, changed at will.
pub type Offered = Arc<Mutex<BTreeSet<String>>>;

#[derive(serde::Deserialize)]
struct Wanted {
    id: String,
}

/// What friends read: the offered files, and no other.
pub fn router(dir: PathBuf, offered: Offered) -> Router {
    let (dir2, offered2) = (dir.clone(), offered.clone());
    let shown = async move || {
        let names = offered.lock().unwrap().clone();
        Json(list(&dir).into_iter().filter(|s| names.contains(&s.id)).collect::<Vec<_>>())
    };
    let one = async move |Query(w): Query<Wanted>| {
        let asked = offered2.lock().unwrap().contains(&w.id);
        if asked { read(&dir2, &w.id) } else { None }.ok_or(StatusCode::NOT_FOUND)
    };
    Router::new().route("/partage/setups", get(shown)).route("/partage/setup", get(one))
}

/// Writes a friend's setup beside mine and returns its name in the game. Never replaces a file.
pub fn save_new(dir: &Path, from: &str, file: &SetupFile, bytes: &[u8]) -> Result<String, String> {
    if !dir.is_dir() {
        return Err("Dossier des setups du jeu introuvable".into());
    }
    let from: String = clean_name(from).chars().filter(|c| c.is_alphanumeric() || " -_".contains(*c)).collect();
    let base = format!("{} ({})", file.name, from.trim());
    if !plain(&file.track) || !plain(&file.name) || !plain(&base) {
        return Err("Nom de setup refusé".into());
    }
    if bytes.is_empty() || bytes.len() > SETUP_LIMIT {
        return Err("Ce fichier n'est pas un setup".into());
    }
    let folder = dir.join(&file.track);
    std::fs::create_dir_all(&folder).map_err(|e| format!("Setup non enregistré : {e}"))?;
    for n in 1..100 {
        let name = if n == 1 { base.clone() } else { format!("{base} {n}") };
        match std::fs::File::create_new(folder.join(format!("{name}.{EXT}"))) {
            Ok(mut f) => {
                f.write_all(bytes).map_err(|e| format!("Setup non enregistré : {e}"))?;
                return Ok(name);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(format!("Setup non enregistré : {e}")),
        }
    }
    Err("Trop de copies de ce setup : efface-en dans le jeu".into())
}

/// The library folders in Steam's own list.
fn libraries(vdf: &str) -> Vec<PathBuf> {
    vdf.lines().filter_map(|l| l.trim().strip_prefix("\"path\"")).map(|p| PathBuf::from(p.trim().trim_matches('"').replace(r"\\", r"\"))).collect()
}

fn steam_path() -> Option<String> {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam").ok()?.get_value("SteamPath").ok()
}

/// Where the game keeps the setups, found through Steam.
pub fn game_dir() -> Option<PathBuf> {
    let steam = PathBuf::from(steam_path()?);
    let mut roots = libraries(&std::fs::read_to_string(steam.join("steamapps").join("libraryfolders.vdf")).unwrap_or_default());
    roots.push(steam);
    roots.into_iter().map(|r| r.join(r"steamapps\common\Le Mans Ultimate\UserData\player\Settings")).find(|d| d.is_dir())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(track: &str, name: &str) -> SetupFile {
        SetupFile { id: format!("{track}/{name}.svm"), track: track.into(), name: name.into() }
    }

    fn game() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (track, name) in [("Spa", "b.svm"), ("Monza", "Quali.SVM"), ("Monza", "course.svm"), ("Monza", "Sauvegarde auto.rrbin")] {
            std::fs::create_dir_all(dir.path().join(track)).unwrap();
            std::fs::write(dir.path().join(track).join(name), name).unwrap();
        }
        dir
    }

    #[test]
    fn lists_svm_files_by_track() {
        let dir = game();
        let ids: Vec<String> = list(dir.path()).into_iter().map(|s| s.id).collect();
        assert_eq!(ids, ["Monza/course.svm", "Monza/Quali.SVM", "Spa/b.svm"]);
        assert_eq!(read(dir.path(), "Spa/b.svm").unwrap(), b"b.svm");
        for id in ["Monza/Sauvegarde auto.rrbin", "../secret.svm", "Spa/../Spa/b.svm", "Spa/x.svm"] {
            assert_eq!(read(dir.path(), id), None, "{id}");
        }
        assert!(list(Path::new("nulle/part")).is_empty());
    }

    #[test]
    fn setup_names_cannot_leave_the_folder() {
        let dir = game();
        for (track, name) in [("..", "a"), ("Spa/..", "a"), ("Spa", r"..\a"), ("Spa", "a/b"), ("C:", "a"), ("Spa", "CON"), ("NUL", "a"), ("Spa", "a:b"), ("Spa", ""), ("", "a"), ("Spa.", "a"), ("Spa", "a\0")] {
            assert!(save_new(dir.path(), "Max", &file(track, name), b"x").is_err(), "{track} / {name}");
        }
        assert_eq!(list(dir.path()).len(), 3);
        assert!(save_new(dir.path(), "Max", &file("Spa", "gros"), &vec![0; SETUP_LIMIT + 1]).is_err());
        assert!(save_new(&dir.path().join("absent"), "Max", &file("Spa", "a"), b"x").is_err());
    }

    #[test]
    fn saving_never_replaces() {
        let dir = game();
        let f = file("Monza", "course");
        assert_eq!(save_new(dir.path(), "Max/..", &f, b"1").unwrap(), "course (Max)");
        assert_eq!(save_new(dir.path(), "Max", &f, b"2").unwrap(), "course (Max) 2");
        let at = |n: &str| std::fs::read(dir.path().join("Monza").join(n)).unwrap();
        assert_eq!((at("course.svm"), at("course (Max).svm"), at("course (Max) 2.svm")), (b"course.svm".to_vec(), b"1".to_vec(), b"2".to_vec()));
        // A circuit never driven here.
        assert_eq!(save_new(dir.path(), "Léa", &file("Fuji", "a"), b"3").unwrap(), "a (Léa)");
    }

    #[tokio::test]
    async fn friends_read_the_offered_files_only() {
        use tower::ServiceExt;
        let dir = game();
        let offered = Offered::default();
        let ask = async |path: &str| {
            let r = router(dir.path().into(), offered.clone()).oneshot(axum::http::Request::get(path).body(axum::body::Body::empty()).unwrap()).await.unwrap();
            (r.status().as_u16(), axum::body::to_bytes(r.into_body(), 10_000).await.unwrap())
        };
        assert_eq!(ask("/partage/setups").await.1, "[]");
        offered.lock().unwrap().insert("Monza/course.svm".into());
        assert!(ask("/partage/setups").await.1.starts_with(b"[{\"id\":\"Monza/course.svm\""));
        assert_eq!(ask("/partage/setup?id=Monza%2Fcourse%2Esvm").await, (200, "course.svm".into()));
        assert_eq!(ask("/partage/setup?id=Spa%2Fb%2Esvm").await.0, 404);
    }

    #[test]
    fn steam_libraries_are_read() {
        let vdf = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"C:\\\\Program Files (x86)\\\\Steam\"\n\t}\n\t\"1\"\n\t{\n\t\t\"path\"\t\t\"E:\\\\SteamLibrary\"\n\t}\n}";
        assert_eq!(libraries(vdf), [PathBuf::from(r"C:\Program Files (x86)\Steam"), PathBuf::from(r"E:\SteamLibrary")]);
    }
}
