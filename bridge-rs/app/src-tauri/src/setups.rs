//! The game's setup files: `UserData\player\Settings\<circuit>\*.svm`. Read to offer them in
//! the Paddock and to make others from them. What is written is always a new file.

use crate::peer::clean_name;
use axum::Router;
use axum::extract::{Json, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use protocol::{GameSetup, GameSetups, Notch, SetupFile};
use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

const EXT: &str = "svm";
pub const SIZE_MAX: usize = 256 * 1024;
/// Holds the game's own demo car, not a circuit.
const NOT_A_TRACK: &str = "Showroom";

/// Where the file keeps what the garage calls `VM_<first>`: `[second]`, then `<third>Setting=<notch>//<text>`.
const CAR: [(&str, &str, &str); 26] = [
    ("ANTILOCKBRAKESYSTEMMAP", "CONTROLS", "AntilockBrakeSystemMap"),
    ("BRAKE_BALANCE", "CONTROLS", "RearBrake"),
    ("BRAKE_PRESSURE", "CONTROLS", "BrakePressure"),
    ("BRAKE_MIGRATION", "CONTROLS", "BrakeMigration"),
    ("STEER_LOCK", "CONTROLS", "SteerLock"),
    ("TRACTIONCONTROLMAP", "CONTROLS", "TractionControlMap"),
    ("TRACTIONCONTROLPOWERCUTMAP", "CONTROLS", "TCPowerCutMap"),
    ("TRACTIONCONTROLSLIPANGLEMAP", "CONTROLS", "TCSlipAngleMap"),
    ("BRAKE_DUCTS", "BODYAERO", "BrakeDuct"),
    ("BRAKE_DUCTS_REAR", "BODYAERO", "BrakeDuctRear"),
    ("WATER_RADIATOR", "BODYAERO", "WaterRadiator"),
    ("OIL_RADIATOR", "BODYAERO", "OilRadiator"),
    ("DIFF_PRELOAD", "DRIVELINE", "DiffPreload"),
    ("DIFF_POWER", "DRIVELINE", "DiffPower"),
    ("DIFF_COAST", "DRIVELINE", "DiffCoast"),
    ("ENGINE_MIXTURE", "ENGINE", "EngineMixture"),
    ("REGEN_LEVEL", "ENGINE", "RegenerationMap"),
    ("FRONT_ANTISWAY", "SUSPENSION", "FrontAntiSway"),
    ("REAR_ANTISWAY", "SUSPENSION", "RearAntiSway"),
    ("FRONT_TOEIN", "SUSPENSION", "FrontToeIn"),
    ("REAR_TOEIN", "SUSPENSION", "RearToeIn"),
    ("FRONT_WING", "FRONTWING", "FW"),
    ("REAR_WING", "REARWING", "RW"),
    ("FUEL_LEVEL", "GENERAL", "Fuel"),
    ("VIRTUAL_ENERGY", "GENERAL", "VirtualEnergy"),
    ("NUM_PITSTOPS", "GENERAL", "NumPitstops"),
];
/// `WM_<first>-W_<wheel>`.
const WHEEL: [(&str, &str); 10] = [
    ("COMPOUND", "Compound"),
    ("PRESSURE", "Pressure"),
    ("CAMBER", "Camber"),
    ("SPRING", "Spring"),
    ("RIDEHEIGHT", "RideHeight"),
    ("PACKERS", "Packer"),
    ("SLOWBUMP", "SlowBump"),
    ("SLOWREBOUND", "SlowRebound"),
    ("FASTBUMP", "FastBump"),
    ("FASTREBOUND", "FastRebound"),
];
const CORNERS: [(&str, &str); 4] = [("FL", "FRONTLEFT"), ("FR", "FRONTRIGHT"), ("RL", "REARLEFT"), ("RR", "REARRIGHT")];

/// The garage's name for a setting of the file.
fn key(section: &str, name: &str) -> Option<String> {
    if let Some((wheel, _)) = CORNERS.iter().find(|c| c.1 == section) {
        return WHEEL.iter().find(|w| w.1 == name).map(|(k, _)| format!("WM_{k}-W_{wheel}"));
    }
    CAR.iter().find(|c| (c.1, c.2) == (section, name)).map(|(k, ..)| format!("VM_{k}"))
}

/// Each byte is one character both ways, so that a file comes out as it went in.
fn text(bytes: &[u8]) -> String {
    bytes.iter().map(|b| char::from(*b)).collect()
}

/// The settings of a file that the garage has too, each with the number of its line.
fn notches(file: &str) -> Vec<(usize, Notch)> {
    let mut section = "";
    let mut all = Vec::new();
    for (n, line) in file.lines().enumerate() {
        if let Some(s) = line.strip_prefix('[').and_then(|l| l.split_once(']')) {
            section = s.0;
        } else if let Some((set, text)) = line.split_once("//")
            && let Some((name, value)) = set.split_once("Setting=")
            && let (Some(key), Ok(value)) = (key(section, name), value.parse())
        {
            all.push((n, Notch { key, value, text: text.trim().into() }));
        }
    }
    all
}

/// One folder or file name, that Windows takes as it is.
pub fn plain(name: &str) -> bool {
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
    (std::fs::metadata(&path).ok()?.len() <= SIZE_MAX as u64).then(|| std::fs::read(path).ok())?
}

/// The circuits and the setups of the game, with their settings.
pub fn all(dir: &Path) -> GameSetups {
    let mut tracks: Vec<String> = std::fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.path().is_dir()).filter_map(|e| e.file_name().into_string().ok()).filter(|t| t != NOT_A_TRACK).collect();
    tracks.sort_by_key(|t| t.to_lowercase());
    let files = list(dir).into_iter().filter_map(|file| {
        let read = text(&read(dir, &file.id)?);
        let car = read.lines().find_map(|l| l.strip_prefix("VehicleClassSetting="))?.trim_matches('"').to_owned();
        let notches = notches(&read).into_iter().map(|(_, n)| n).collect();
        Some(GameSetup { file, car, notches })
    });
    GameSetups { files: files.collect(), tracks }
}

/// A setup made from another: its file with some notches changed.
#[derive(Deserialize)]
pub struct Made {
    pub base: String,
    pub track: String,
    pub name: String,
    pub notches: HashMap<String, i32>,
}

/// Writes it beside the others and returns its name in the game. Never replaces a file.
pub fn make(dir: &Path, made: &Made) -> Result<String, String> {
    let base = text(&read(dir, &made.base).ok_or("Ce setup n'est plus dans le jeu")?);
    let name = made.name.trim();
    if !all(dir).tracks.contains(&made.track) {
        return Err("Ce circuit n'est pas dans le jeu".into());
    }
    if !plain(name) {
        return Err("Ce nom ne peut pas être celui d'un fichier".into());
    }
    let mut lines: Vec<String> = base.split_inclusive('\n').map(str::to_owned).collect();
    let known = notches(&base);
    for (key, value) in &made.notches {
        let (n, was) = known.iter().find(|(_, k)| k.key == *key).ok_or_else(|| format!("Réglage absent de ce setup : {key}"))?;
        if was.value != *value {
            let (set, end) = (lines[*n].split_once('=').expect("a setting").0, if lines[*n].ends_with("\r\n") { "\r\n" } else { "\n" });
            // The game writes its own text when it saves the setup.
            lines[*n] = format!("{set}={value}//{value}{end}");
        }
    }
    // Otherwise the game may give the right side what the left one has.
    let at = |key: &str| made.notches.get(key).copied().or_else(|| known.iter().find(|(_, k)| k.key == key).map(|(_, k)| k.value));
    if WHEEL.iter().any(|(k, _)| [("FL", "FR"), ("RL", "RR")].iter().any(|(l, r)| at(&format!("WM_{k}-W_{l}")) != at(&format!("WM_{k}-W_{r}"))))
        && let Some(line) = lines.iter_mut().find(|l| l.trim_end() == "Symmetric=1")
    {
        *line = line.replace('1', "0");
    }
    let bytes: Vec<u8> = lines.concat().chars().map(|c| c as u8).collect();
    new_file(&dir.join(&made.track), name, EXT, &bytes).map_err(unsaved)
}

/// Writes `stem.ext` in this folder, numbered when the name is taken; returns the name without its extension.
pub fn new_file(folder: &Path, stem: &str, ext: &str, bytes: &[u8]) -> std::io::Result<String> {
    for n in 1..100 {
        let name = if n == 1 { stem.to_owned() } else { format!("{stem} {n}") };
        match std::fs::File::create_new(folder.join(format!("{name}.{ext}"))) {
            Ok(mut f) => return f.write_all(bytes).map(|()| name),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(ErrorKind::AlreadyExists.into())
}

fn unsaved(e: std::io::Error) -> String {
    if e.kind() == ErrorKind::AlreadyExists { "Trop de copies de ce setup : efface-en dans le jeu".into() } else { format!("Setup non enregistré : {e}") }
}

type Game = State<Arc<OnceLock<PathBuf>>>;

/// For the page of this PC.
pub fn router(game: Arc<OnceLock<PathBuf>>) -> Router {
    /// `null` when the game is not found on this PC.
    async fn read_all(State(game): Game) -> Json<Option<GameSetups>> {
        Json(game.get().map(|dir| all(dir)))
    }
    async fn write(State(game): Game, Json(made): Json<Made>) -> Response {
        match game.get().ok_or("Le Mans Ultimate est introuvable sur ce PC".to_owned()).and_then(|dir| make(dir, &made)) {
            Ok(name) => Json(json!({ "name": name })).into_response(),
            Err(why) => (StatusCode::UNPROCESSABLE_ENTITY, Json(json!({ "error": why }))).into_response(),
        }
    }
    Router::new().route("/pc/setups", get(read_all).post(write)).with_state(game)
}

/// Writes another garage's setup beside mine and returns its name in the game. Never replaces a file.
pub fn save_new(dir: &Path, from: &str, file: &SetupFile, bytes: &[u8]) -> Result<String, String> {
    if !dir.is_dir() {
        return Err("Dossier des setups du jeu introuvable".into());
    }
    let from: String = clean_name(from).chars().filter(|c| c.is_alphanumeric() || " -_".contains(*c)).collect();
    let base = format!("{} ({})", file.name, from.trim());
    if !plain(&file.track) || !plain(&file.name) || !plain(&base) {
        return Err("Nom de setup refusé".into());
    }
    if bytes.is_empty() || bytes.len() > SIZE_MAX {
        return Err("Ce fichier n'est pas un setup".into());
    }
    let folder = dir.join(&file.track);
    std::fs::create_dir_all(&folder).map_err(unsaved)?;
    new_file(&folder, &base, EXT, bytes).map_err(unsaved)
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
        assert!(save_new(dir.path(), "Max", &file("Spa", "gros"), &vec![0; SIZE_MAX + 1]).is_err());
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

    /// Invented, with an accent as the game writes it.
    const FILE: &[u8] = b"VehicleClassSetting=\"Marque_X_GT3 GT3 WEC\"\r\n//BOP=3\r\n\r\n[GENERAL]\r\nNotes=\"\xe9t\xe9\"\r\nSymmetric=1\r\nCGRearSetting=0//Non-adjustable\r\nFuelSetting=40//0.41\r\n\r\n[REARWING]\r\nRWSetting=3//6.0 deg\r\n\r\n[CONTROLS]\r\nRearBrakeSetting=12//54.0:46.0\r\n\r\n[FRONTLEFT]\r\nCamberSetting=7//-3.0 deg\r\n\r\n[FRONTRIGHT]\r\nCamberSetting=7//-3.0 deg\r\n\r\n[BASIC]\r\nCustom=1\r\n";

    fn garage() -> tempfile::TempDir {
        let dir = game();
        std::fs::create_dir_all(dir.path().join("Showroom")).unwrap();
        std::fs::write(dir.path().join("Spa").join("base.svm"), FILE).unwrap();
        dir
    }

    fn made(name: &str, notches: &[(&str, i32)]) -> Made {
        Made { base: "Spa/base.svm".into(), track: "Monza".into(), name: name.into(), notches: notches.iter().map(|(k, v)| (k.to_string(), *v)).collect() }
    }

    #[test]
    fn settings_are_read_by_the_names_of_the_garage() {
        let dir = garage();
        let all = all(dir.path());
        assert_eq!(all.tracks, ["Monza", "Spa"]);
        // The others are no setups.
        let [setup] = &all.files[..] else { panic!("{:?}", all.files) };
        assert_eq!((setup.file.id.as_str(), setup.car.as_str()), ("Spa/base.svm", "Marque_X_GT3 GT3 WEC"));
        let read: Vec<_> = setup.notches.iter().map(|n| (n.key.as_str(), n.value, n.text.as_str())).collect();
        assert_eq!(read, [("VM_FUEL_LEVEL", 40, "0.41"), ("VM_REAR_WING", 3, "6.0 deg"), ("VM_BRAKE_BALANCE", 12, "54.0:46.0"), ("WM_CAMBER-W_FL", 7, "-3.0 deg"), ("WM_CAMBER-W_FR", 7, "-3.0 deg")]);
    }

    #[test]
    fn a_made_setup_changes_only_what_was_asked() {
        let dir = garage();
        let at = |n: &str| std::fs::read(dir.path().join(n)).unwrap();
        assert_eq!(make(dir.path(), &made(" Aileron haut ", &[("VM_REAR_WING", 5), ("VM_BRAKE_BALANCE", 12)])).unwrap(), "Aileron haut");
        let wanted = text(FILE).replace("RWSetting=3//6.0 deg", "RWSetting=5//5");
        assert_eq!(text(&at("Monza/Aileron haut.svm")), wanted);
        // The same name again is another file, and the base stays as it was.
        assert_eq!(make(dir.path(), &made("Aileron haut", &[])).unwrap(), "Aileron haut 2");
        assert_eq!((at("Monza/Aileron haut 2.svm"), at("Spa/base.svm"), text(&at("Monza/Aileron haut.svm"))), (FILE.to_vec(), FILE.to_vec(), wanted));
    }

    #[test]
    fn two_sides_apart_are_no_longer_symmetric() {
        let dir = garage();
        make(dir.path(), &made("a", &[("WM_CAMBER-W_FL", 9)])).unwrap();
        make(dir.path(), &made("b", &[("WM_CAMBER-W_FL", 9), ("WM_CAMBER-W_FR", 9)])).unwrap();
        let has = |n: &str, line: &str| text(&std::fs::read(dir.path().join("Monza").join(n)).unwrap()).contains(line);
        assert!(has("a.svm", "\r\nSymmetric=0\r\n") && has("b.svm", "\r\nSymmetric=1\r\n"));
    }

    #[test]
    fn a_setup_is_not_made_out_of_anything() {
        let dir = garage();
        let refused = |change: &dyn Fn(&mut Made)| {
            let mut m = made("a", &[]);
            change(&mut m);
            make(dir.path(), &m).unwrap_err()
        };
        assert!(refused(&|m| m.base = "Spa/absent.svm".into()).contains("n'est plus dans le jeu"));
        for track in ["Fuji", "..", "Showroom", ""] {
            assert!(refused(&|m| m.track = track.into()).contains("circuit"), "{track}");
        }
        for name in ["", "../a", "CON", "a:b"] {
            assert!(refused(&|m| m.name = name.into()).contains("nom"), "{name}");
        }
        assert!(refused(&|m| m.notches = [("VM_FRONT_WING".into(), 1)].into()).contains("VM_FRONT_WING"));
        assert_eq!(list(dir.path()).len(), 4, "nothing written");
    }

    #[tokio::test]
    async fn the_page_reads_and_makes_them() {
        use axum::body::{Body, to_bytes};
        use tower::ServiceExt;
        let dir = garage();
        let game = Arc::new(OnceLock::new());
        let app = router(game.clone());
        let ask = async |method: &str, body: String| {
            let req = axum::http::Request::builder().method(method).uri("/pc/setups").header("content-type", "application/json").body(Body::from(body)).unwrap();
            let r = app.clone().oneshot(req).await.unwrap();
            (r.status().as_u16(), serde_json::from_slice::<serde_json::Value>(&to_bytes(r.into_body(), 100_000).await.unwrap()).unwrap())
        };
        let wing = json!({ "base": "Spa/base.svm", "track": "Spa", "name": "a", "notches": { "VM_REAR_WING": 4 } }).to_string();
        assert_eq!(ask("GET", String::new()).await, (200, serde_json::Value::Null));
        assert_eq!(ask("POST", wing.clone()).await.0, 422);
        game.set(dir.path().into()).unwrap();
        assert_eq!(ask("POST", wing).await, (200, json!({ "name": "a" })));
        let (_, all) = ask("GET", String::new()).await;
        assert_eq!((&all["files"][0]["id"], &all["files"][0]["notches"][1]), (&json!("Spa/a.svm"), &json!({ "key": "VM_REAR_WING", "value": 4, "text": "4" })));
    }

    #[test]
    fn steam_libraries_are_read() {
        let vdf = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"C:\\\\Program Files (x86)\\\\Steam\"\n\t}\n\t\"1\"\n\t{\n\t\t\"path\"\t\t\"E:\\\\SteamLibrary\"\n\t}\n}";
        assert_eq!(libraries(vdf), [PathBuf::from(r"C:\Program Files (x86)\Steam"), PathBuf::from(r"E:\SteamLibrary")]);
    }
}
