use crate::{
    app::{AppContext, BrowseOptions, Route},
    components::{ErrorMessage, MediaCard, PageHead},
    icons::Icon,
    model::{Media, media_list},
    state::LibraryEntry,
};
use dioxus::prelude::*;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

const FILTERS: [(&str, &str); 7] = [
    ("all", "All"),
    ("planned", "Plan to watch"),
    ("watching", "Continue watching"),
    ("new", "Not started"),
    ("done", "Watched"),
    ("hold", "On hold"),
    ("dropped", "Dropped"),
];

#[component]
pub fn Library() -> Element {
    let context = use_context::<AppContext>();
    let account = use_context::<crate::account::Account>();
    let mut filter = use_signal(|| "all");
    let request = use_resource(move || {
        let api = context.api;
        let ids = account.library.read().library_ids();
        async move { load_library(api, &ids).await }
    });
    let saved = account.library.read();
    let library_ids = saved.library_ids();
    if library_ids.is_empty() {
        return rsx! {
            div { class: "page",
                div { class: "empty-state", style: "padding-top:110px",
                    div { class: "bubble", Icon { name: "bookmark" } }
                    h2 { "Your library is empty" }
                    p { "Tap the + on any poster to put a show here — on your list, or on a shelf: planned, watching, watched, on hold, dropped. Koma also remembers which episodes you’ve watched." }
                    a { class: "btn btn-primary", href: "/browse", onclick: move |event| { event.prevent_default(); context.navigate(Route::Browse(BrowseOptions::default())); }, Icon { name: "search" }, "Find something to watch" }
                }
            }
        };
    }
    let snapshot = request.read();
    let media = snapshot
        .as_ref()
        .and_then(|result| result.as_ref().ok())
        .map(|data| media_list(data, "media"))
        .unwrap_or_default();
    rsx! {
        div { class: "page",
            PageHead { title: "Library", subtitle: if media.is_empty() { " " } else { "Everything you saved, and where it sits: planned, watching, finished, on hold, dropped." } }
            if let Some(Err(error)) = snapshot.as_ref() {
                ErrorMessage { message: error.to_string() }
            } else if media.is_empty() && snapshot.is_some() {
                ErrorMessage {message:"The catalogue returned no matching titles. Your saved list is still intact."}
            } else if media.is_empty() {
                div { class: "grid", for _ in 0..library_ids.len().min(12) { LibrarySkeleton {} } }
            } else {
                div { class: "filter-tabs", role: "tablist", aria_label: "Filter",
                    for (key, label) in FILTERS {
                        button { r#type: "button", role: "tab", "data-f": key, aria_selected: filter() == key, onclick: move |_| filter.set(key),
                            "{label}" small { {media.iter().filter(|media| in_filter(media, key, &saved.library, &saved.continue_hidden)).count().to_string()} }
                        }
                    }
                }
                div { class: "grid", id: "grid",
                    {render_items(&media, filter(), &saved.library, &saved.continue_hidden)}
                }
            }
        }
    }
}

#[component]
fn LibrarySkeleton() -> Element {
    rsx! { div { class: "card", aria_hidden: "true", div { class: "sk sk-poster" }, div { class: "sk sk-line" }, div { class: "sk sk-line short" } } }
}

fn render_items(
    media: &[Media],
    filter: &str,
    library: &BTreeMap<i64, LibraryEntry>,
    hidden: &BTreeSet<i64>,
) -> Element {
    let shown = media
        .iter()
        .filter(|media| in_filter(media, filter, library, hidden))
        .cloned()
        .collect::<Vec<_>>();
    if shown.is_empty() {
        let (icon, title, text) = empty_copy(filter);
        return rsx! {
            div { class: "empty-state", div { class: "bubble", Icon { name: icon } }, h2 { {title} }, p { {text} } }
        };
    }
    rsx! {
        for media in shown {
            {
                let entry = library.get(&media.id);
                let watching = filter == "watching" && entry.is_some();
                let note = if watching {
                    Some(format!("Episode {} next", entry.map(|entry| entry.progress + 1).unwrap_or(1)))
                } else {
                    entry.and_then(|entry| match entry.status.as_str() {
                        "Planning" => Some("Plan to watch".into()),
                        "Completed" => Some("Watched".into()),
                        "On hold" => Some("On hold".into()),
                        "Dropped" => Some("Dropped".into()),
                        _ => None,
                    })
                };
                rsx! {
                    MediaCard { key: "{media.id}", media, note, progress: watching, seen: entry.map(|entry| entry.progress), dismiss: watching }
                }
            }
        }
    }
}

fn in_filter(
    media: &Media,
    filter: &str,
    library: &BTreeMap<i64, LibraryEntry>,
    hidden: &BTreeSet<i64>,
) -> bool {
    filter == "all"
        || (stage(media, library.get(&media.id)) == filter
            && !(filter == "watching" && hidden.contains(&media.id)))
}

fn stage(media: &Media, entry: Option<&LibraryEntry>) -> &'static str {
    let Some(entry) = entry else {
        return "new";
    };
    match entry.status.as_str() {
        "Dropped" => "dropped",
        "On hold" => "hold",
        "Completed" => "done",
        "Planning" => "planned",
        _ if media.status.as_deref() == Some("FINISHED")
            && media.aired_count() > 0
            && entry.progress >= media.aired_count() =>
        {
            "done"
        }
        "Watching" => "watching",
        _ if entry.progress > 0 => "watching",
        _ => "new",
    }
}

fn empty_copy(filter: &str) -> (&'static str, &'static str, &'static str) {
    match filter {
        "planned" => (
            "calendar",
            "Nothing planned",
            "Shows you mean to watch later — put them on the Plan to watch shelf and they wait here.",
        ),
        "watching" => (
            "play",
            "Nothing to continue",
            "Start an episode, mark it Watching or Rewatching on your connected account, or put it on this shelf yourself.",
        ),
        "new" => (
            "list",
            "Nothing here yet",
            "These are the shows in your library that you haven’t started in Koma.",
        ),
        "done" => (
            "check",
            "Nothing finished yet",
            "Shows you’ve watched all the way through — or put on the Watched shelf — show up here.",
        ),
        "hold" => (
            "clock",
            "Nothing on hold",
            "A show you’re pausing for later can wait here.",
        ),
        "dropped" => (
            "x",
            "Nothing dropped",
            "A show you gave up on can sit here, out of the way.",
        ),
        _ => (
            "list",
            "Nothing here",
            "No shows in your library match this filter yet.",
        ),
    }
}

pub(super) async fn load_library(
    api: &crate::api::ApiClient,
    ids: &[i64],
) -> Result<Value, crate::api::ApiError> {
    let mut media = Vec::new();
    for chunk in ids.chunks(50) {
        let ids = chunk
            .iter()
            .map(i64::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let data = api.get(&format!("/api/media?ids={ids}")).await?;
        media.extend(
            data.get("media")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default(),
        );
    }
    Ok(json!({ "media": media }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_but_unstarted_show_is_not_continue_watching() {
        let media = Media {
            id: 1,
            status: Some("FINISHED".into()),
            episodes: Some(12),
            ..Media::default()
        };
        assert_eq!(stage(&media, Some(&LibraryEntry::default())), "new");
        assert_eq!(
            stage(
                &media,
                Some(&LibraryEntry {
                    progress: 4,
                    ..LibraryEntry::default()
                })
            ),
            "watching"
        );
        assert_eq!(
            stage(
                &media,
                Some(&LibraryEntry {
                    progress: 12,
                    ..LibraryEntry::default()
                })
            ),
            "done"
        );
    }
}
