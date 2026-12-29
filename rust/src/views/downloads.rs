use crate::{
    app::{AppContext, Route},
    components::{ErrorMessage, PageHead},
    icons::Icon,
};
use dioxus::prelude::*;
use serde_json::{Value, json};

fn size(bytes: u64) -> String {
    if bytes >= 1_000_000_000 {
        format!("{:.1} GB", bytes as f64 / 1e9)
    } else {
        format!("{} MB", ((bytes + 500_000) / 1_000_000).max(1))
    }
}

/// The episodes saved on this computer. They play without internet.
#[component]
pub fn Downloads() -> Element {
    let context = use_context::<AppContext>();
    let mut request = use_resource(move || async move { context.api.get("/api/downloads").await });
    let snapshot = request.read();
    let shows = match &*snapshot {
        Some(Ok(data)) => data["shows"].as_array().cloned().unwrap_or_default(),
        Some(Err(error)) => return rsx! { div { class: "page", ErrorMessage { message: error.to_string() } } },
        None => return rsx! { div { class: "page", PageHead { title: "Downloads" } } },
    };
    let all: Vec<u64> = shows.iter().flat_map(|show| show["episodes"].as_array().into_iter().flatten())
        .map(|entry| entry["size"].as_u64().unwrap_or(0)).collect();
    let subtitle = if all.is_empty() {
        "Episodes you save play here without internet.".to_owned()
    } else {
        format!("{} episode{}, {}. They play without internet.", all.len(), if all.len() == 1 { "" } else { "s" }, size(all.iter().sum()))
    };
    rsx! {
        div { class: "page",
            PageHead { title: "Downloads", subtitle }
            if shows.is_empty() {
                div { class: "empty-state",
                    div { class: "bubble", Icon { name: "download" } }
                    h2 { "Nothing saved yet" }
                    p { "Open an episode and press Download to keep it on this computer." }
                }
            }
            for show in shows {
                section { key: "{show[\"id\"]}", class: "dl-show",
                    img { src: context.api.absolute(show["cover"].as_str().unwrap_or("")), alt: "", loading: "lazy" }
                    div {
                        ShowTitle { id: show["id"].as_i64().unwrap_or(0), title: show["title"].as_str().unwrap_or("").to_owned() }
                        ul {
                            for entry in show["episodes"].as_array().cloned().unwrap_or_default() {
                                SavedEpisode { key: "{entry[\"key\"]}", id: show["id"].as_i64().unwrap_or(0), entry, on_removed: move |_| request.restart() }
                            }
                        }
                    }
                }
            }
        }
    }
}

#[component]
fn ShowTitle(id: i64, title: String) -> Element {
    let context = use_context::<AppContext>();
    rsx! { h2 { a { href: "/anime/{id}", onclick: move |event| { event.prevent_default(); context.navigate(Route::Anime(id)); }, {title} } } }
}

#[component]
fn SavedEpisode(id: i64, entry: Value, on_removed: EventHandler<()>) -> Element {
    let mut context = use_context::<AppContext>();
    let account = use_context::<crate::account::Account>();
    let mut sure = use_signal(|| false);
    let episode = entry["ep"].as_u64().unwrap_or(0) as u32;
    let slot = context.state.read().saved.playback.get(&id).cloned().filter(|slot| slot.ep == episode && slot.t > 20.0);
    let at = slot.map(|slot| slot.t as u32);
    let state = if account.library.read().watched_episodes(id).contains(&episode) {
        " · Watched".to_owned()
    } else {
        at.map(|at| format!(" · {} min in", ((at + 30) / 60).max(1))).unwrap_or_default()
    };
    let playable = entry["playable"] == true;
    let detail = format!("{} · {}{state}{}", entry["audio"].as_str().unwrap_or(""), size(entry["size"].as_u64().unwrap_or(0)),
        if playable { "" } else { " · Open it in another video player" });
    let audio = if entry["type"] == "dub" { format!("dub-{}", entry["dubLang"].as_str().unwrap_or("en")) } else { "sub".into() };
    let key = entry["key"].clone();
    let text = rsx! { span { b { "Episode {episode}" } small { {detail} } } };
    rsx! {
        li {
            if playable {
                a { href: "/watch/{id}?ep={episode}", onclick: move |event| {
                    event.prevent_default();
                    *crate::download::PLAY_AS.write() = Some(audio.clone());
                    context.navigate(Route::Watch { anime_id: id, episode, at });
                }, Icon { name: "play" } {text} }
            } else {
                div { Icon { name: "film" } {text} }
            }
            // Deleting cannot be undone, so the first press only asks.
            button { class: "btn btn-ghost btn-sm", r#type: "button", aria_label: "Delete episode {episode}", onclick: move |_| {
                if !sure() {
                    sure.set(true);
                    spawn(async move { tokio::time::sleep(std::time::Duration::from_secs(4)).await; sure.set(false); });
                    return;
                }
                let body = json!({ "key": key });
                spawn(async move {
                    match context.api.post("/api/downloads/remove", &body).await {
                        Ok(_) => on_removed.call(()),
                        Err(error) => context.state.write().notice = Some(error.to_string()),
                    }
                });
            }, Icon { name: "x" }, span { class: "lbl", if sure() { "Delete file?" } else { "Delete" } } }
        }
    }
}
