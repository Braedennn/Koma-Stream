use crate::{
    app::{AppContext, Route},
    components::{ErrorMessage, MediaCard, MediaRow, PageHead, SkeletonCard},
    icons::Icon,
    model::{Media, media_list},
};
use dioxus::prelude::*;

/// "Ep 12 · 5h ago"
fn note(media: &Media, now: i64) -> Option<String> {
    let latest = media.latest.as_ref()?;
    let minutes = ((now - latest.airing_at) / 60).max(1);
    let ago = match minutes {
        0..60 => format!("{minutes}m ago"),
        60..1440 => format!("{}h ago", minutes / 60),
        _ => {
            let days = minutes / 1440;
            format!("{days} day{} ago", if days == 1 { "" } else { "s" })
        }
    };
    Some(format!("Ep {} · {ago}", latest.episode))
}

#[component]
pub(crate) fn LatestCard(media: Media) -> Element {
    let note = note(&media, chrono::Local::now().timestamp());
    // Episode 0 is the viewer's own next one: the newest would spoil a show just being started.
    rsx! { MediaCard { media, note, resume: (0, None) } }
}

#[component]
pub fn Latest() -> Element {
    let api = use_context::<AppContext>().api;
    let request = use_resource(move || async move { api.get("/api/latest").await });
    let snapshot = request.read();
    rsx! {
        div { class: "page",
            PageHead { title: "Latest releases", subtitle: "New episodes from the past week, newest first." }
            match &*snapshot {
                None => rsx! { div { class: "grid", for _ in 0..12 { SkeletonCard {} } } },
                Some(Err(error)) => rsx! { ErrorMessage { message: error.to_string() } },
                Some(Ok(data)) => {
                    let shows = media_list(data, "media");
                    rsx! {
                        if shows.is_empty() {
                            div { class: "empty-state",
                                div { class: "bubble", Icon { name: "clock" } }
                                h2 { "Nothing new this week" }
                                p { "New episodes show up here as soon as they air." }
                            }
                        } else {
                            div { class: "grid", for media in shows { LatestCard { key: "{media.id}", media } } }
                        }
                    }
                }
            }
        }
    }
}

/// The Home row. It loads on its own, so the page never waits for it.
#[component]
pub(crate) fn LatestRow() -> Element {
    let api = use_context::<AppContext>().api;
    let request = use_resource(move || async move { api.get("/api/latest").await });
    let shows = match &*request.read() {
        Some(Ok(data)) => media_list(data, "media").into_iter().take(18).collect::<Vec<_>>(),
        _ => Vec::new(),
    };
    rsx! {
        if !shows.is_empty() {
            MediaRow { title: "Latest releases", subtitle: "New episodes from the past week.", items: shows, link: Route::Latest }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_latest_show_says_which_episode_and_how_long_ago() {
        let data = serde_json::json!({ "media": [{ "id": 1, "latest": { "episode": 12, "airingAt": 1_000_000 } }, { "id": 2 }] });
        let shows = media_list(&data, "media");
        let at = |minutes: i64| note(&shows[0], 1_000_000 + minutes * 60).unwrap();
        assert_eq!(at(0), "Ep 12 · 1m ago");
        assert_eq!(at(59), "Ep 12 · 59m ago");
        assert_eq!(at(150), "Ep 12 · 2h ago");
        assert_eq!(at(1500), "Ep 12 · 1 day ago");
        assert_eq!(at(3 * 1440), "Ep 12 · 3 days ago");
        assert_eq!(note(&shows[1], 0), None);
    }
}
