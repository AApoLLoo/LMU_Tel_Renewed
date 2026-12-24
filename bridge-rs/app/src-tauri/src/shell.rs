//! The desktop window: the bridge's own page beside the team's site, signed in with one account.

use tauri::Url;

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

/// Runs before the site's own code: signs it in with the bridge's account, or out. Once per page
/// opened by the app, so that reloading keeps what the user did on the site since.
pub fn session_script(site_url: &Url, token: Option<&str>) -> String {
    let js = |s: &str| serde_json::Value::from(s).to_string();
    let set = match token {
        Some(t) => format!(r#"localStorage.setItem("fbt.token",{})"#, js(t)),
        None => r#"localStorage.removeItem("fbt.token")"#.into(),
    };
    let origin = js(&site_url.origin().ascii_serialization());
    format!(r#"if(location.origin==={origin}&&!sessionStorage.getItem("fbt.session")){{sessionStorage.setItem("fbt.session","1");{set}}}"#)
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
        assert_eq!(site_start(&site(), true, Some("FBT 24h/é")).as_str(), "http://127.0.0.1:4173/equipe/FBT%2024h%2F%C3%A9");
        assert_eq!(site_start(&site(), true, None).path(), "/equipes");
        assert_eq!(site_start(&site(), false, Some("fbt")).path(), "/");
    }

    #[test]
    fn other_origins_are_not_the_site() {
        let is = |u: &str| same_site(&site(), &Url::parse(u).unwrap());
        assert!(is("http://127.0.0.1:4173/equipe/fbt"));
        assert!(!is("http://127.0.0.1:41730/"));
        assert!(!is("http://127.0.0.1.evil.fr:4173/"));
        assert!(!is("https://127.0.0.1:4173/"));
    }

    #[test]
    fn session_script_quotes_the_token() {
        let js = session_script(&site(), Some("a\"b"));
        assert!(js.contains(r#"location.origin==="http://127.0.0.1:4173""#), "{js}");
        assert!(js.contains(r#"localStorage.setItem("fbt.token","a\"b")"#), "{js}");
    }

    #[test]
    fn session_script_without_token_clears_it() {
        assert!(session_script(&site(), None).contains(r#"localStorage.removeItem("fbt.token")"#));
    }
}
