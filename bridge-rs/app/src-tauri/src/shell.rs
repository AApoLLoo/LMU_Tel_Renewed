//! The desktop window: the bridge's own page beside the team's site, signed in with one account.

use crate::commands::{AppState, Core, app_log};
use crate::log::Level;
use std::sync::atomic::Ordering;
use tauri::webview::WebviewBuilder;
use tauri::window::WindowBuilder;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl, Window};

/// Height of the folded bridge, above the site.
const BAR_H: f64 = 48.0;
/// Width of the open bridge, left of the site.
const COLUMN_W: f64 = 420.0;

/// In logical pixels.
#[derive(Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// Where the bridge and the site go in a `w` × `h` window.
pub fn layout(w: f64, h: f64, open: bool) -> (Rect, Rect) {
    if open {
        (Rect { x: 0., y: 0., w: COLUMN_W, h }, Rect { x: COLUMN_W, y: 0., w: (w - COLUMN_W).max(0.), h })
    } else {
        (Rect { x: 0., y: 0., w, h: BAR_H }, Rect { x: 0., y: BAR_H, w, h: (h - BAR_H).max(0.) })
    }
}

/// The site's page to open: the team's dashboard as soon as there is one.
pub fn site_start(site_url: &Url, logged_in: bool, team: Option<&str>) -> Url {
    let mut url = site_url.clone();
    if let Ok(mut path) = url.path_segments_mut() {
        path.clear();
        match team {
            _ if !logged_in => {}
            None => {
                path.push("equipes");
            }
            Some(id) => {
                path.extend(["equipe", id]);
            }
        }
    }
    url
}

pub fn same_site(site_url: &Url, url: &Url) -> bool {
    site_url.origin() == url.origin()
}

/// Whose data the site shows; it hides what does not apply.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Space {
    Online,
    /// A driver alone: no team to manage.
    Mine,
    /// A friend's session: read only.
    Friend,
    /// A team race: the app chooses the team.
    Team,
}

/// Runs before the site's own code: signs it in with the bridge's account, or out. Once per page
/// opened by the app, so that reloading keeps what the user did on the site since.
pub fn session_script(site_url: &Url, token: Option<&str>, space: Space) -> String {
    let js = |s: &str| serde_json::Value::from(s).to_string();
    let set = match token {
        Some(t) => format!(r#"localStorage.setItem("nmfs.token",{})"#, js(t)),
        None => r#"localStorage.removeItem("nmfs.token")"#.into(),
    };
    let solo = match space {
        Space::Online => r#"localStorage.removeItem("nmfs.solo")"#,
        Space::Mine => r#"localStorage.setItem("nmfs.solo","1")"#,
        Space::Friend => r#"localStorage.setItem("nmfs.solo","ami")"#,
        Space::Team => r#"localStorage.setItem("nmfs.solo","equipe")"#,
    };
    let origin = js(&site_url.origin().ascii_serialization());
    format!(r#"if(location.origin==={origin}&&!sessionStorage.getItem("nmfs.session")){{sessionStorage.setItem("nmfs.session","1");{set};{solo}}}"#)
}

// ---- Tauri glue ----

/// The window with the bridge's page; `open_site` adds the site.
pub fn build_window(app: &tauri::App) -> tauri::Result<()> {
    let window = WindowBuilder::new(app, "main").title("NMFS").inner_size(1280., 800.).min_inner_size(900., 600.).build()?;
    let bridge = WebviewBuilder::new("bridge", WebviewUrl::App("index.html".into()));
    window.add_child(bridge, LogicalPosition::new(0., 0.), LogicalSize::new(COLUMN_W, 800.))?;
    Ok(())
}

pub fn apply_layout(window: &Window) {
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    let size = size.to_logical::<f64>(scale);
    let open = window.state::<AppState>().panel_open.load(Ordering::Relaxed);
    let (bridge, site) = layout(size.width, size.height, open);
    for view in window.webviews() {
        let r = if view.label() == "bridge" { &bridge } else { &site };
        let _ = view.set_position(LogicalPosition::new(r.x, r.y));
        let _ = view.set_size(LogicalSize::new(r.w, r.h));
    }
}

/// Opens the site afresh, signed in or out like the bridge. Async code only: creating a page from
/// a synchronous command or an event handler blocks the app on Windows.
pub fn open_site(app: &AppHandle, core: &Core) {
    let Some(window) = app.get_window("main") else { return };
    if let Some(old) = app.get_webview("site") {
        let _ = old.close();
    }
    let Some((start, token)) = core.site_session() else { return };
    let site = start.clone();
    let page = WebviewBuilder::new("site", WebviewUrl::External(start.clone()))
        .initialization_script(session_script(&start, token.as_deref(), core.space()))
        .on_navigation(move |url| same_site(&site, url));
    match window.add_child(page, LogicalPosition::new(COLUMN_W, 0.), LogicalSize::new(1., 1.)) {
        Ok(_) => apply_layout(&window),
        Err(e) => app_log(app).log(Level::Warn, format!("Impossible d'afficher le site : {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn site() -> Url {
        Url::parse("http://127.0.0.1:4173").unwrap()
    }

    #[test]
    fn layout_bar_and_column() {
        let r = |x, y, w, h| Rect { x, y, w, h };
        assert_eq!(layout(1280., 800., false), (r(0., 0., 1280., 48.), r(0., 48., 1280., 752.)));
        assert_eq!(layout(1280., 800., true), (r(0., 0., 420., 800.), r(420., 0., 860., 800.)));
        // A minimised window reports a tiny size: never negative.
        assert_eq!(layout(300., 20., true).1.w, 0.);
        assert_eq!(layout(300., 20., false).1.h, 0.);
    }

    #[test]
    fn site_start_encodes_team() {
        assert_eq!(site_start(&site(), true, Some("NMFS 24h/é")).as_str(), "http://127.0.0.1:4173/equipe/NMFS%2024h%2F%C3%A9");
        assert_eq!(site_start(&site(), true, None).path(), "/equipes");
        assert_eq!(site_start(&site(), false, Some("nmfs")).path(), "/");
    }

    #[test]
    fn other_origins_are_not_the_site() {
        let is = |u: &str| same_site(&site(), &Url::parse(u).unwrap());
        assert!(is("http://127.0.0.1:4173/equipe/nmfs"));
        assert!(!is("http://127.0.0.1:41730/"));
        assert!(!is("http://127.0.0.1.evil.fr:4173/"));
        assert!(!is("https://127.0.0.1:4173/"));
    }

    #[test]
    fn session_script_quotes_the_token() {
        let js = session_script(&site(), Some("a\"b"), Space::Mine);
        assert!(js.contains(r#"location.origin==="http://127.0.0.1:4173""#), "{js}");
        assert!(js.contains(r#"localStorage.setItem("nmfs.token","a\"b")"#), "{js}");
        assert!(js.contains(r#"localStorage.setItem("nmfs.solo","1")"#), "{js}");
        // Read only: the page must know.
        assert!(session_script(&site(), Some("a"), Space::Friend).contains(r#"localStorage.setItem("nmfs.solo","ami")"#));
    }

    #[test]
    fn session_script_without_token_clears_it() {
        let js = session_script(&site(), None, Space::Online);
        assert!(js.contains(r#"localStorage.removeItem("nmfs.token")"#), "{js}");
        assert!(js.contains(r#"localStorage.removeItem("nmfs.solo")"#), "{js}");
    }
}
