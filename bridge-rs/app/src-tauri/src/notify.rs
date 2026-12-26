//! A line shown by Windows itself, for what happens while nobody looks at the page.

use axum::Json;
use axum::Router;
use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::post;
use serde::Deserialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::TypedEventHandler;
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};

/// Of the Start menu entry that the installer makes: without it, Windows shows nothing.
const APP: &str = "com.nmfs.bridge";
/// In characters. Windows shows less.
const TEXT_MAX: usize = 300;

type Show = Box<dyn Fn(&str, &str) + Send + Sync>;

#[derive(Default)]
pub struct Notifier {
    /// Chosen in the settings.
    pub on: AtomicBool,
    /// Set once there is an app to show them.
    pub show: OnceLock<Show>,
}

impl Notifier {
    pub fn tell(&self, title: &str, text: &str) {
        if self.on.load(Ordering::Relaxed)
            && let Some(show) = self.show.get()
        {
            let short = |s: &str| s.chars().filter(|c| !c.is_control()).take(TEXT_MAX).collect::<String>();
            show(&short(title), &short(text));
        }
    }
}

#[derive(Deserialize)]
struct Line {
    title: String,
    text: String,
}

/// For the page of this PC.
pub fn router(notifier: Arc<Notifier>) -> Router {
    async fn tell(State(n): State<Arc<Notifier>>, Json(line): Json<Line>) -> (StatusCode, &'static str) {
        n.tell(&line.title, &line.text);
        (StatusCode::OK, "null")
    }
    Router::new().route("/pc/notify", post(tell)).with_state(notifier)
}

fn escaped(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// Shows them through Windows; `clicked` when the driver clicks on one.
pub fn toasts(clicked: impl Fn() + Clone + Send + 'static + Sync) -> Show {
    // The last one is kept: dropped, it would no longer hear the click.
    let last = Mutex::new(None);
    Box::new(move |title, text| {
        let clicked = clicked.clone();
        let show = || {
            let xml = XmlDocument::new()?;
            xml.LoadXml(&format!(r#"<toast><visual><binding template="ToastGeneric"><text>{}</text><text>{}</text></binding></visual></toast>"#, escaped(title), escaped(text)).into())?;
            let toast = ToastNotification::CreateToastNotification(&xml)?;
            toast.Activated(&TypedEventHandler::new(move |_, _| {
                clicked();
                Ok(())
            }))?;
            ToastNotificationManager::CreateToastNotifierWithId(&APP.into())?.Show(&toast)?;
            Ok::<_, windows::core::Error>(toast)
        };
        // Refused by the settings of Windows: the page still says it.
        if let Ok(toast) = show() {
            *last.lock().unwrap() = Some(toast);
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn told_only_when_chosen() {
        let n = Notifier::default();
        let heard = Arc::new(Mutex::new(Vec::new()));
        n.tell("avant", "l'appli");
        let to = heard.clone();
        let _ = n.show.set(Box::new(move |title, text| to.lock().unwrap().push(format!("{title} / {text}"))));
        n.tell("éteint", "");
        n.on.store(true, Ordering::Relaxed);
        n.tell("Ton relais\n", &"é".repeat(400));
        let heard = heard.lock().unwrap();
        assert_eq!(heard.len(), 1);
        assert_eq!((heard[0].starts_with("Ton relais / é"), heard[0].chars().count()), (true, 13 + TEXT_MAX));
    }

    #[test]
    fn a_name_cannot_write_the_notification() {
        assert_eq!(escaped("<b>Léa & Co</b>"), "&lt;b&gt;Léa &amp; Co&lt;/b&gt;");
    }
}
