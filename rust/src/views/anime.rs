use super::watch::format_time as player_time;
use super::{
    browse::{BrowseSelect, SelectOption},
    watch::{Episode, EpisodeFlags, episode_index, load_episode_flags},
};
use crate::{
    api::ApiClient,
    app::{AppContext, BrowseOptions, Route},
    components::{ErrorMessage, MediaCard},
    icons::Icon,
    model::{Media, media_from_value, pretty, strip_html},
    state::PersistentState,
};
use chrono::{Local, TimeZone};
use dioxus::prelude::*;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    time::Duration,
};

const EPISODES_PER_PAGE: usize = 50;

use crate::audio::{AudioBadge, AudioBadgeView};
#[derive(Clone, Debug, Default, PartialEq)]
struct WatchOrder {
    line: Vec<Value>,
    extras: Vec<(String, Value)>,
}

#[component]
fn AnimeSkeleton() -> Element {
    rsx! {
        section { class: "d-hero",
            div { class: "d-head",
                div { class: "sk d-poster" }
                div {
                    div { class: "sk sk-line", style: "width:40%;height:14px" }
                    div { class: "sk sk-line", style: "width:70%;height:46px;margin-top:16px" }
                    div { class: "sk sk-line", style: "width:55%;height:30px;margin-top:18px" }
                    div { class: "sk sk-line", style: "width:90%;height:70px;margin-top:18px" }
                }
            }
        }
    }
}

#[component]
pub fn AnimeDetails(id: i64, #[props(default)] initial_tab: Option<String>) -> Element {
    let context = use_context::<AppContext>();
    let request = use_resource(move || {
        let api = context.api;
        async move { api.get(&format!("/api/anime/{id}")).await }
    });
    let source_request = use_resource(move || {
        let api = context.api;
        async move { load_source_episodes(api, id).await }
    });
    let audio_request = use_resource(move || {
        let api = context.api;
        async move { load_audio_badges(api, id).await }
    });
    // Finding a stream is the slow part of starting an episode, so the one the watch
    // button opens is looked up while the page is being read. Passing through costs nothing.
    let library = use_context::<crate::account::Account>().library;
    use_resource(move || {
        let startable = matches!(&*request.read(), Some(Ok(raw)) if raw["status"] != "NOT_YET_RELEASED");
        async move {
            if !startable { return; }
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            let (episode, kind) = {
                let saved = library.peek();
                let watched = saved.watched_episodes(id);
                let episode = resume_slot(&saved, id).map(|slot| slot.ep)
                    .unwrap_or_else(|| (1..).find(|n| !watched.contains(n)).unwrap_or(1));
                (episode, context.state.peek().saved.settings.audio())
            };
            super::watch::warm_stream(context.api, id, episode, &kind).await;
        }
    });
    let order_request = use_resource(move || {
        let api = context.api;
        let raw = request.read().clone();
        async move {
            let Some(Ok(raw)) = raw else {
                return None;
            };
            if has_story_link(&raw) {
                Some(load_watch_order(api, &raw).await)
            } else {
                None
            }
        }
    });
    let snapshot = request.read().clone();
    match snapshot {
        None => rsx! { AnimeSkeleton {} },
        Some(Err(error)) => rsx! { ErrorMessage { message: error.to_string() } },
        Some(Ok(raw)) => {
            let linked = has_story_link(&raw);
            let order_snapshot = order_request.read().clone();
            rsx! {
                AnimeLoaded {
                    raw,
                    source: source_request.read().clone(),
                    audio: audio_request.read().clone().flatten(),
                    order: order_snapshot.clone().flatten(),
                    order_pending: linked && order_snapshot.is_none(),
                    initial_tab,
                }
            }
        }
    }
}

#[component]
fn AnimeLoaded(
    raw: Value,
    source: Option<Value>,
    audio: Option<AudioBadge>,
    order: Option<WatchOrder>,
    order_pending: bool,
    initial_tab: Option<String>,
) -> Element {
    let context = use_context::<AppContext>();
    let media = media_from_value(&raw).unwrap_or_default();
    let id = media.id;
    let selected_tab = use_signal(|| {
        initial_tab
            .filter(|tab| valid_tab(tab))
            .unwrap_or_else(|| "overview".into())
    });
    let trailer_playing = use_signal(|| false);
    let library_open = use_signal(|| false);
    let title = media.name().to_owned();
    use_effect(move || {
        let title = serde_json::to_string(&format!("{title} | Koma")).unwrap_or_default();
        document::eval(&format!("document.title={title};"));
        if context.television {
            document::eval(
                "setTimeout(()=>{(document.querySelector('.d-actions .btn-primary')||document.querySelector('.d-actions [data-list]'))?.focus({preventScroll:true});},0);",
            );
        }
    });
    let standalone = order.as_ref().is_some_and(|order| order.line.len() < 2);
    use_effect(move || {
        if selected_tab() == "order" && standalone {
            select_tab(selected_tab, "overview");
        }
    });

    let cast = raw
        .pointer("/characters/edges")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let relations = raw
        .pointer("/relations/edges")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|edge| edge.get("node").is_some())
        .cloned()
        .collect::<Vec<_>>();
    let recommendations = raw
        .pointer("/recommendations/nodes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|node| node.get("mediaRecommendation").is_some())
        .count();
    let linked = has_story_link(&raw);
    let standalone = order.as_ref().is_some_and(|order| order.line.len() < 2);
    let order_count = order
        .as_ref()
        .filter(|order| order.line.len() > 1)
        .map(|order| order.line.len().to_string())
        .unwrap_or_default();
    let mut tabs = vec![(
        "overview".to_string(),
        "Overview".to_string(),
        String::new(),
    )];
    tabs.push((
        "episodes".into(),
        "Episodes".into(),
        media
            .episodes
            .map(|count| count.to_string())
            .unwrap_or_default(),
    ));
    if linked && !standalone {
        tabs.push(("order".into(), "Watch order".into(), order_count));
    }
    if !cast.is_empty() {
        tabs.push((
            "characters".into(),
            "Characters".into(),
            cast.len().to_string(),
        ));
    }
    if !relations.is_empty() || recommendations > 0 {
        tabs.push((
            "related".into(),
            "Related".into(),
            (relations.len() + recommendations).to_string(),
        ));
    }
    let current = selected_tab();
    let current = if tabs.iter().any(|tab| tab.0 == current) {
        current
    } else {
        "overview".into()
    };

    rsx! {
        AnimeHero { raw: raw.clone(), audio, selected_tab, trailer_playing, library_open }
        div { class: "tabs", role: "tablist", aria_label: "Sections",
            for (key, label, count) in tabs {
                button { class: "tab", r#type: "button", role: "tab", "data-tab": key.clone(),
                    aria_selected: current == key, aria_controls: "panel",
                    onclick: move |_| select_tab(selected_tab, &key),
                    "{label}" if !count.is_empty() { small { " {count}" } }
                }
            }
        }
        div { class: "panel", id: "panel", role: "tabpanel",
            DetailPanel {
                tab: current,
                raw,
                source,
                order,
                order_pending,
                trailer_playing,
            }
        }
        if library_open() {
            TVLibraryDialog { id, title: media.name().to_owned(), open: library_open }
        }
    }
}

#[component]
fn AnimeHero(
    raw: Value,
    audio: Option<AudioBadge>,
    selected_tab: Signal<String>,
    trailer_playing: Signal<bool>,
    library_open: Signal<bool>,
) -> Element {
    let context = use_context::<AppContext>();
    let media = media_from_value(&raw).unwrap_or_default();
    let title = media.name().to_owned();
    let art = media
        .banner_image
        .as_deref()
        .or(media.image())
        .map(|url| context.api.absolute(url))
        .unwrap_or_default();
    let poster = media
        .image()
        .map(|url| context.api.absolute(url))
        .unwrap_or_default();
    let description = media
        .description
        .as_deref()
        .map(strip_html)
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let english = media.title.english.as_deref();
    let romaji = media.title.romaji.as_deref();
    let native = media.title.native.as_deref();
    let show_romaji = english.is_some_and(|english| Some(english) != romaji);
    let format_route = Route::Browse(BrowseOptions {
        format: media.format.clone().unwrap_or_default(),
        ..BrowseOptions::default()
    });
    let format_href = format_route.href();
    rsx! {
        section { class: "d-hero",
            div { class: if media.banner_image.is_some() { "d-backdrop" } else { "d-backdrop cover" },
                img { class: "d-fill fade", src: art, alt: "", decoding: "async" }
            }
            div { class: "d-head",
                div { class: "d-poster",
                    img { class: "fade", src: poster, alt: "Cover of {title}", loading: "lazy", decoding: "async" }
                }
                div { class: "d-info",
                    nav { class: "crumbs", aria_label: "Breadcrumb",
                        a { href: "/", onclick: move |event| { event.prevent_default(); context.navigate(Route::Home); }, "Home" }
                        Icon { name: "right" }
                        a { href: format_href, onclick: move |event| { event.prevent_default(); context.navigate(format_route.clone()); },
                            {media.format.as_deref().map(pretty).filter(|text| !text.is_empty()).unwrap_or_else(|| "Anime".into())}
                        }
                        Icon { name: "right" }
                        span { {title.clone()} }
                    }
                    h1 { {title.clone()} }
                    if show_romaji {
                        p { class: "d-alt",
                            {romaji.unwrap_or_default().to_owned()}
                            if let Some(native) = native { " · " span { lang: "ja", {native.to_owned()} } }
                        }
                    } else if let Some(native) = native {
                        p { class: "d-alt", lang: "ja", {native.to_owned()} }
                    }
                    HeroChips { raw: raw.clone(), audio }
                    TagChips { tags: tag_names(&raw, 8), class: "chips d-tags" }
                    if !description.is_empty() { p { class: "d-syn clamp", {description} } }
                    HeroActions { raw: raw.clone(), selected_tab, trailer_playing, library_open }
                    if !context.television { MyTake { id: media.id } }
                }
            }
        }
    }
}

#[component]
fn HeroChips(raw: Value, audio: Option<AudioBadge>) -> Element {
    let context = use_context::<AppContext>();
    let media = media_from_value(&raw).unwrap_or_default();
    let rank = raw
        .get("rankings")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .find(|rank| {
            rank.get("type").and_then(Value::as_str) == Some("RATED")
                && rank
                    .get("allTime")
                    .and_then(Value::as_bool)
                    .unwrap_or(false)
        });
    let season_route = Route::Browse(BrowseOptions {
        season: media.season.clone().unwrap_or_default(),
        year: media
            .season_year
            .map(|year| year.to_string())
            .unwrap_or_default(),
        ..BrowseOptions::default()
    });
    let season_href = season_route.href();
    rsx! {
        div { class: "chips",
            if let Some(score) = media.score() {
                span { class: "chip star", Icon { name: "star" }, "{score}" }
            }
            if media.status.as_deref() == Some("RELEASING") {
                span { class: "chip live", "Airing" }
            } else if let Some(status) = &media.status {
                span { class: "chip", {pretty(status)} }
            }
            if let Some(format) = &media.format {
                span { class: "chip", Icon { name: if format == "MOVIE" { "film" } else { "tv" } }, {pretty(format)} }
            }
            if let Some(episodes) = media.episodes.filter(|episodes| *episodes > 0) {
                span { class: "chip", "{episodes} episodes" }
            }
            if let Some(season) = &media.season {
                a { class: "chip", href: season_href, onclick: move |event| { event.prevent_default(); context.navigate(season_route.clone()); },
                    Icon { name: "calendar" }, "{pretty(season)} {media.season_year.unwrap_or_default()}"
                }
            }
            span { class: "chip aud-chips", "data-audio-badge": media.id,
                if let Some(audio) = audio { AudioBadgeView { counts: audio } }
            }
            if let Some(rank) = rank.and_then(|rank| rank.get("rank")).and_then(Value::as_u64) {
                span { class: "chip", Icon { name: "trophy" }, "#{rank} rated" }
            }
            for genre in media.genres.clone() {
                {
                    let route = Route::Browse(BrowseOptions { genre: genre.clone(), ..BrowseOptions::default() });
                    let href = route.href();
                    rsx! {
                        a { class: "chip", href, onclick: move |event| { event.prevent_default(); context.navigate(route.clone()); }, {genre} }
                    }
                }
            }
        }
    }
}

/// The show's tags without spoilers: who it is made for first, then the strongest.
fn tag_names(raw: &Value, limit: usize) -> Vec<String> {
    let mut names = raw["tags"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|tag| tag["isMediaSpoiler"] != true)
        .filter_map(|tag| tag["name"].as_str().map(ToOwned::to_owned))
        .collect::<Vec<_>>();
    names.sort_by_key(|name| !matches!(name.as_str(), "Shounen" | "Shoujo" | "Seinen" | "Josei" | "Kids"));
    names.truncate(limit);
    names
}

#[component]
fn TagChips(tags: Vec<String>, class: String, #[props(default)] style: String) -> Element {
    let context = use_context::<AppContext>();
    if tags.is_empty() {
        return rsx! {};
    }
    rsx! {
        div { class, style, aria_label: "Tags",
            for tag in tags {
                {
                    let route = Route::Browse(BrowseOptions { tag: tag.clone(), ..BrowseOptions::default() });
                    let href = route.href();
                    rsx! {
                        a { class: "chip", href, onclick: move |event| { event.prevent_default(); context.navigate(route.clone()); }, {tag} }
                    }
                }
            }
        }
    }
}

#[component]
fn HeroActions(
    raw: Value,
    selected_tab: Signal<String>,
    trailer_playing: Signal<bool>,
    library_open: Signal<bool>,
) -> Element {
    let context = use_context::<AppContext>();
    let media = media_from_value(&raw).unwrap_or_default();
    let id = media.id;
    let account = use_context::<crate::account::Account>();
    let saved = account.library.read();
    let watched = saved.watched_episodes(id);
    let resume = resume_slot(&saved, id);
    let startable = media.status.as_deref() != Some("NOT_YET_RELEASED");
    let primary = startable.then(|| {
        if let Some(slot) = &resume {
            (
                Route::Watch {
                    anime_id: id,
                    episode: slot.ep,
                    at: Some(slot.t.round() as u32),
                },
                format!("Continue Episode {} at {}", slot.ep, player_time(slot.t)),
            )
        } else {
            (
                Route::Watch {
                    anime_id: id,
                    episode: 0,
                    at: None,
                },
                if watched.is_empty() {
                    "Watch now".into()
                } else {
                    "Continue watching".into()
                },
            )
        }
    });
    let secondary_episode = resume.as_ref().map(|slot| slot.ep).unwrap_or(0);
    let secondary = resume.as_ref().map(|slot| Route::Watch {
        anime_id: id,
        episode: slot.ep,
        at: Some(0),
    });
    let primary_href = primary
        .as_ref()
        .map(|primary| primary.0.href())
        .unwrap_or_default();
    let secondary_href = secondary.as_ref().map(Route::href).unwrap_or_default();
    let in_list = saved.in_list(id);
    let shelf = saved
        .library
        .get(&id)
        .map(|entry| entry.status.as_str())
        .unwrap_or("");
    let shelf_label = match shelf {
        "Planning" => Some("Plan to watch"),
        "Watching" => Some("Continue watching"),
        "Completed" => Some("Watched"),
        "On hold" => Some("On hold"),
        "Dropped" => Some("Dropped"),
        _ => None,
    };
    let list_label = if context.television {
        shelf_label.map(ToOwned::to_owned).unwrap_or_else(|| {
            if in_list {
                "In my list".into()
            } else {
                "My list".into()
            }
        })
    } else if in_list {
        "In my list".into()
    } else {
        "My list".into()
    };
    let trailer = media.youtube_trailer().is_some() && !context.television;
    rsx! {
        div { class: "d-actions",
            if let Some((route, label)) = primary {
                a { class: "btn btn-primary", href: primary_href,
                    onclick: move |event| { event.prevent_default(); context.navigate(route.clone()); },
                    Icon { name: "play" }, "{label}"
                }
            }
            if let Some(route) = secondary {
                a { class: "btn btn-ghost", href: secondary_href,
                    onclick: move |event| { event.prevent_default(); context.navigate(route.clone()); },
                    "Episode {secondary_episode} from the start"
                }
            }
            button { class: "btn btn-ghost", r#type: "button", "data-list": id, aria_pressed: in_list,
                onclick: move |_| {
                    if context.television {
                        let mut open = library_open;
                        open.set(true);
                    } else {
                        context.update_saved(|saved| { saved.toggle_list(id); });
                    }
                },
                Icon { name: if context.television && shelf_label.is_some() { "bookmark" } else if in_list { "check" } else { "plus" } },
                span { {list_label} }
            }
            if trailer {
                button { class: "btn btn-ghost", r#type: "button", "data-trailer": true,
                    onclick: move |_| {
                        let mut playing = trailer_playing;
                        playing.set(true);
                        select_tab(selected_tab, "overview");
                        let behavior = if context.state.read().saved.settings.reduce_motion { "auto" } else { "smooth" };
                        document::eval(&format!("setTimeout(()=>document.querySelector('.tabs')?.scrollIntoView({{behavior:'{behavior}'}}),0);"));
                    },
                    Icon { name: "film" }, "Trailer"
                }
            }
        }
    }
}

#[component]
fn MyTake(id: i64) -> Element {
    let context = use_context::<AppContext>();
    let entry = context
        .state
        .read()
        .saved
        .library
        .get(&id)
        .cloned()
        .unwrap_or_default();
    let flash = use_signal(|| false);
    rsx! {
        div { class: "take", id: "take",
            div { class: "take-head",
                h2 { class: "section-title", "My take" span { "private to this device" } }
                span { class: if flash() { "take-flash in" } else { "take-flash" }, aria_live: "polite",
                    if flash() { "saved" }
                }
            }
            div { class: "take-row",
                span { class: "take-label", "Score" }
                div { class: "stars", role: "radiogroup", aria_label: "Your score, 1 to 10",
                    for score in 1..=10_u8 {
                        button { r#type: "button", class: if entry.score.is_some_and(|current| current >= score) { "star on" } else { "star" },
                            "data-star": score, aria_label: "{score} of 10",
                            onclick: move |_| {
                                context.update_saved(|saved| {
                                    let entry = saved.library.entry(id).or_default();
                                    entry.score = (entry.score != Some(score)).then_some(score);
                                    entry.updated_at = unix_now();
                                });
                                ping_take(flash);
                            },
                            Icon { name: "star" }
                        }
                    }
                }
                b { class: "take-val", if let Some(score) = entry.score.filter(|score| *score > 0) { "{score}/10" } }
            }
            div { class: "take-row",
                span { class: "take-label", "Rewatches" }
                div { class: "stepper", role: "group", aria_label: "Rewatch count",
                    button { r#type: "button", "data-rew": "-1", aria_label: "One rewatch fewer",
                        onclick: move |_| {
                            context.update_saved(|saved| {
                                let entry = saved.library.entry(id).or_default();
                                entry.rewatch = entry.rewatch.saturating_sub(1);
                                entry.updated_at = unix_now();
                            });
                            ping_take(flash);
                        }, "−"
                    }
                    b { "data-rew-n": true, "{entry.rewatch}" }
                    button { r#type: "button", "data-rew": "1", aria_label: "One rewatch more",
                        onclick: move |_| {
                            context.update_saved(|saved| {
                                let entry = saved.library.entry(id).or_default();
                                entry.rewatch = entry.rewatch.saturating_add(1);
                                entry.updated_at = unix_now();
                            });
                            ping_take(flash);
                        }, "+"
                    }
                }
            }
            TakeTags { id, tags: entry.tags.clone(), flash }
            TakeNote { id, flash }
        }
    }
}

#[component]
fn TakeTags(id: i64, tags: Vec<String>, flash: Signal<bool>) -> Element {
    let context = use_context::<AppContext>();
    let mut draft = use_signal(String::new);
    let existing_tags = tags.clone();
    rsx! {
        div { class: "take-row take-tags",
            span { class: "take-label", "Tags" }
            div { class: "tagrow",
                for tag in tags {
                    span { class: "tagchip",
                        {tag.clone()}
                        button { r#type: "button", "data-untag": tag.clone(), aria_label: "Remove {tag}",
                            onclick: move |_| {
                                context.update_saved(|saved| {
                                    if let Some(entry) = saved.library.get_mut(&id) {
                                        entry.tags.retain(|candidate| candidate != &tag);
                                        entry.updated_at = unix_now();
                                    }
                                });
                                ping_take(flash);
                            }, Icon { name: "x" }
                        }
                    }
                }
                input { class: "tag-input", maxlength: "24", placeholder: "add tag", aria_label: "Add a tag",
                    value: draft(),
                    oninput: move |event| draft.set(event.value()),
                    onkeydown: move |event| {
                        if event.key() != Key::Enter { return; }
                        event.prevent_default();
                        let tag = draft().split_whitespace().collect::<Vec<_>>().join(" ");
                        if tag.is_empty() || existing_tags.iter().any(|current| current.eq_ignore_ascii_case(&tag)) || existing_tags.len() >= 8 { return; }
                        draft.set(String::new());
                        context.update_saved(|saved| {
                            let entry = saved.library.entry(id).or_default();
                            entry.tags.push(tag);
                            entry.updated_at = unix_now();
                        });
                        ping_take(flash);
                    }
                }
            }
        }
    }
}

#[component]
fn TakeNote(id: i64, flash: Signal<bool>) -> Element {
    let context = use_context::<AppContext>();
    let initial = context
        .state
        .read()
        .saved
        .library
        .get(&id)
        .and_then(|entry| entry.notes.clone())
        .unwrap_or_default();
    let mut draft = use_signal(|| initial);
    let mut generation = use_signal(|| 0_u64);
    rsx! {
        textarea { class: "take-note", rows: "2", maxlength: "500",
            placeholder: "A private note — what landed, where you dropped it…",
            value: draft(),
            oninput: move |event| {
                let note = event.value();
                draft.set(note.clone());
                generation += 1;
                let own = generation();
                spawn(async move {
                    tokio::time::sleep(Duration::from_millis(600)).await;
                    if generation() == own {
                        save_note(context, id, &note);
                        ping_take(flash);
                    }
                });
            },
            onblur: move |_| {
                generation += 1;
                save_note(context, id, &draft());
                ping_take(flash);
            }
        }
    }
}

#[component]
fn TVLibraryDialog(id: i64, title: String, open: Signal<bool>) -> Element {
    let context = use_context::<AppContext>();
    let saved = context.state.read().saved.clone();
    let in_list = saved.in_list(id);
    let shelf = saved
        .library
        .get(&id)
        .map(|entry| entry.status.clone())
        .unwrap_or_default();
    rsx! {
        dialog { class: "modal tv-menu tv-library", id: "tv-library", aria_labelledby: "tv-lib-title",
            onmounted: move |_| { document::eval("document.getElementById('tv-library')?.showModal();setTimeout(()=>document.querySelector('#tv-library .tv-menu-item')?.focus(),0);"); },
            oncancel: move |_| { let mut open = open; open.set(false); },
            div { class: "modal-body tv-menu-body",
                header { class: "settings-head",
                    h3 { id: "tv-lib-title", "Add {title} to your library" }
                    button { class: "icon-btn", r#type: "button", "data-tv-menu-close": true, aria_label: "Close",
                        onclick: move |_| { let mut open = open; open.set(false); }, "×"
                    }
                }
                div { class: "tv-menu-list", role: "menu",
                    button { class: "tv-menu-item", r#type: "button", role: "menuitemcheckbox", aria_checked: in_list,
                        onclick: move |_| {
                            context.update_saved(|saved| { saved.toggle_list(id); });
                            let mut open = open;
                            open.set(false);
                        },
                        span { class: "lbl", "My list" }
                        span { class: "tick", if in_list { Icon { name: "check" } } }
                    }
                    for (status, label) in [("Planning", "Plan to watch"), ("Watching", "Continue watching"), ("Completed", "Watched"), ("On hold", "On hold"), ("Dropped", "Dropped")] {
                        button { class: "tv-menu-item", r#type: "button", role: "menuitemradio", aria_checked: shelf == status,
                            onclick: move |_| {
                                context.update_saved(|saved| {
                                    let entry = saved.library.entry(id).or_default();
                                    let selected = if entry.status == status { "" } else { status };
                                    entry.status = selected.into();
                                    entry.updated_at = unix_now();
                                    if matches!(selected, "Planning" | "Completed" | "Dropped") {
                                        saved.playback.remove(&id);
                                    }
                                });
                                let mut open = open;
                                open.set(false);
                            },
                            span { class: "lbl", "{label}" }
                            span { class: "tick", if shelf == status { Icon { name: "check" } } }
                        }
                    }
                }
            }
        }
    }
}

#[component]
fn DetailPanel(
    tab: String,
    raw: Value,
    source: Option<Value>,
    order: Option<WatchOrder>,
    order_pending: bool,
    trailer_playing: Signal<bool>,
) -> Element {
    match tab.as_str() {
        "episodes" => rsx! { EpisodesPanel { raw, source } },
        "order" => rsx! { WatchOrderPanel { raw, order, pending: order_pending } },
        "characters" => rsx! { CharactersPanel { raw } },
        "related" => rsx! { RelatedPanel { raw } },
        _ => rsx! { OverviewPanel { raw, playing: trailer_playing } },
    }
}

#[component]
fn OverviewPanel(raw: Value, playing: Signal<bool>) -> Element {
    let media = media_from_value(&raw).unwrap_or_default();
    let title = media.name().to_owned();
    let description = media
        .description
        .as_deref()
        .map(strip_html)
        .filter(|text| !text.is_empty())
        .unwrap_or_else(|| "No synopsis yet.".into());
    let trailer = media.youtube_trailer().map(ToOwned::to_owned);
    let tags = tag_names(&raw, 14);
    let streams = raw
        .get("externalLinks")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|link| link.get("type").and_then(Value::as_str) == Some("STREAMING"))
        .cloned()
        .collect::<Vec<_>>();
    let facts = detail_facts(&raw, &media);
    let site_url = raw
        .get("siteUrl")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned();
    rsx! {
        div { class: "overview",
            div { class: "stack",
                if let Some(trailer) = trailer {
                    section {
                        h2 { class: "section-title", "Trailer" }
                        div { class: "video",
                            if playing() {
                                iframe { src: "https://www.youtube-nocookie.com/embed/{trailer}?autoplay=1&rel=0",
                                    title: "{title} trailer",
                                    allow: "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture",
                                    referrerpolicy: "strict-origin-when-cross-origin", allowfullscreen: true,
                                }
                            } else {
                                button { class: "video-cover", r#type: "button", "data-yt": trailer.clone(), aria_label: "Play the {title} trailer",
                                    onclick: move |_| { let mut playing = playing; playing.set(true); },
                                    img { src: "https://i.ytimg.com/vi/{trailer}/hqdefault.jpg", alt: "", loading: "lazy" }
                                    span { class: "big-play", Icon { name: "play" } }
                                }
                            }
                        }
                    }
                }
                section {
                    h2 { class: "section-title", "Synopsis" }
                    p { class: "d-syn", style: "margin:0", {description} }
                }
                if !tags.is_empty() {
                    section {
                        h2 { class: "section-title", "Tags" }
                        TagChips { tags, class: "chips", style: "margin:0" }
                    }
                }
            }
            aside {
                div { class: "box",
                    h3 { "Where to watch" }
                    if streams.is_empty() {
                        p { class: "muted", style: "font-size:14px", "No official streaming service is listed for this title yet." }
                    } else {
                        div { class: "platforms",
                            for stream in streams {
                                a { class: "platform", href: stream.get("url").and_then(Value::as_str).unwrap_or("").to_owned(),
                                    target: "_blank", rel: "noopener",
                                    style: stream.get("color").and_then(Value::as_str).map(|color| format!("--pc:{color}")).unwrap_or_default(),
                                    span { class: "pdot" }
                                    {stream.get("site").and_then(Value::as_str).unwrap_or("").to_owned()}
                                    Icon { name: "external" }
                                }
                            }
                        }
                    }
                }
                div { class: "box",
                    h3 { "Details" }
                    dl { class: "facts",
                        for (label, value) in facts { dt { "{label}" } dd { "{value}" } }
                    }
                    p { style: "margin-top:16px",
                        a { class: "link-btn", href: site_url, target: "_blank", rel: "noopener", "View on AniList", Icon { name: "external" } }
                    }
                }
            }
        }
    }
}

#[component]
fn CharactersPanel(raw: Value) -> Element {
    let cast = raw
        .pointer("/characters/edges")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    rsx! {
        div { class: "cast",
            for character in cast {
                {
                    let node = character.get("node").cloned().unwrap_or(Value::Null);
                    let actor = character.get("voiceActors").and_then(Value::as_array)
                        .and_then(|actors| actors.first()).cloned();
                    let image = node.pointer("/image/medium").and_then(Value::as_str).unwrap_or("").to_owned();
                    let name = node.pointer("/name/full").and_then(Value::as_str).unwrap_or("").to_owned();
                    let role = character.get("role").and_then(Value::as_str).map(pretty).unwrap_or_default();
                    rsx! {
                        div { class: "role",
                            img { class: "fade", src: image, alt: "", loading: "lazy", decoding: "async" }
                            span { b { {name} }, small { {role} } }
                            if let Some(actor) = actor {
                                span { class: "va",
                                    b { {actor.pointer("/name/full").and_then(Value::as_str).unwrap_or("").to_owned()} }
                                    small { "Japanese" }
                                }
                                img { class: "fade", src: actor.pointer("/image/medium").and_then(Value::as_str).unwrap_or("").to_owned(), alt: "", loading: "lazy", decoding: "async" }
                            } else {
                                span {} span {}
                            }
                        }
                    }
                }
            }
        }
    }
}

#[component]
fn RelatedPanel(raw: Value) -> Element {
    let relations = raw
        .pointer("/relations/edges")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|edge| edge.get("node").is_some())
        .cloned()
        .collect::<Vec<_>>();
    let recommendations = raw
        .pointer("/recommendations/nodes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|node| node.get("mediaRecommendation"))
        .filter_map(media_from_value)
        .collect::<Vec<_>>();
    rsx! {
        div { class: "stack",
            if !relations.is_empty() {
                section {
                    h2 { class: "section-title", "Related" }
                    div { class: "grid", for relation in relations { RelationCard { edge: relation } } }
                }
            }
            if !recommendations.is_empty() {
                section {
                    h2 { class: "section-title", "You might also like" }
                    div { class: "grid", for media in recommendations { MediaCard { media } } }
                }
            }
        }
    }
}

#[component]
fn RelationCard(edge: Value) -> Element {
    let node = edge.get("node").cloned().unwrap_or(Value::Null);
    let relation = edge
        .get("relationType")
        .and_then(Value::as_str)
        .map(pretty)
        .unwrap_or_default();
    let kind = node.get("type").and_then(Value::as_str).unwrap_or("");
    if kind == "ANIME" {
        let mut media = media_from_value(&node).unwrap_or_default();
        media.cover_image.large = media.cover_image.medium.clone();
        media.cover_image.extra_large = None;
        let note = format!(
            "{}{}",
            relation,
            media
                .format
                .as_deref()
                .map(|format| format!(" · {}", pretty(format)))
                .unwrap_or_default()
        );
        return rsx! { MediaCard { media, note } };
    }
    let id = node.get("id").and_then(Value::as_i64).unwrap_or(0);
    let href = format!("https://anilist.co/{}/{id}", kind.to_ascii_lowercase());
    let image = node
        .pointer("/coverImage/medium")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned();
    let title = node
        .pointer("/title/english")
        .and_then(Value::as_str)
        .or_else(|| node.pointer("/title/romaji").and_then(Value::as_str))
        .unwrap_or("Untitled")
        .to_owned();
    let format = node
        .get("format")
        .and_then(Value::as_str)
        .map(pretty)
        .unwrap_or_default();
    rsx! {
        article { class: "card",
            div { class: "poster-wrap",
                a { class: "poster", href: href.clone(), target: "_blank", rel: "noopener", tabindex: "-1", aria_hidden: "true",
                    img { class: "fade", src: image, alt: "", loading: "lazy", decoding: "async" }
                    span { class: "badge fmt", {format} }
                }
            }
            a { class: "card-title", href, target: "_blank", rel: "noopener", {title} }
            p { class: "card-meta", {relation} }
        }
    }
}

#[component]
fn WatchOrderPanel(raw: Value, order: Option<WatchOrder>, pending: bool) -> Element {
    let id = raw.get("id").and_then(Value::as_i64).unwrap_or(0);
    if pending || order.is_none() {
        return rsx! { div { class: "wo-list", for _ in 0..5 { div { class: "sk wo-sk" } } } };
    }
    let order = order.unwrap_or_default();
    if order.line.len() < 2 {
        return rsx! {
            div { class: "empty-state",
                div { class: "bubble", Icon { name: "list" } }
                h2 { "Nothing to order" }
                p { "There’s no sequel, prequel or side story here — this title stands on its own." }
            }
        };
    }
    rsx! {
        div { class: "wo-list",
            for (index, media) in order.line.iter().cloned().enumerate() {
                WatchOrderRow { raw: media, index, current_id: id }
            }
        }
        if !order.extras.is_empty() {
            section { class: "wo-extras",
                h2 { class: "section-title", "Extras" span { "side stories & spin-offs · not needed to follow the story" } }
                div { class: "grid",
                    for (relation, raw) in order.extras {
                        {
                            let media = media_from_value(&raw).unwrap_or_default();
                            rsx! { MediaCard { media, note: pretty(&relation) } }
                        }
                    }
                }
            }
        }
    }
}

#[component]
fn WatchOrderRow(raw: Value, index: usize, current_id: i64) -> Element {
    let context = use_context::<AppContext>();
    let media = media_from_value(&raw).unwrap_or_default();
    let here = media.id == current_id;
    let destination = Route::Anime(media.id);
    let href = destination.href();
    let content = rsx! { WatchOrderContent { raw: raw.clone(), index, here } };
    if here {
        rsx! { div { class: "wo-row active", {content} } }
    } else {
        rsx! {
            a { class: "wo-row", href,
                onclick: move |event| { event.prevent_default(); context.navigate(destination.clone()); },
                {content}
            }
        }
    }
}

#[component]
fn WatchOrderContent(raw: Value, index: usize, here: bool) -> Element {
    let media = media_from_value(&raw).unwrap_or_default();
    let image = media
        .cover_image
        .large
        .as_deref()
        .or(media.cover_image.medium.as_deref())
        .unwrap_or("")
        .to_owned();
    let title = media.name().to_owned();
    let alt = if here {
        format!("Cover of {title}")
    } else {
        String::new()
    };
    rsx! {
        span { class: "wo-n", "{index + 1}" }
        span { class: "wo-poster", img { class: "fade", src: image, alt, loading: "lazy", decoding: "async" } }
        span { class: "wo-body", b { {title} }, small { {order_meta(&raw, &media)} } }
        span { class: "wo-chips",
            if here {
                span { class: "chip wo-here", "You are here" }
            } else if index == 0 {
                span { class: "chip", "Start here" }
            }
            if media.status.as_deref() == Some("RELEASING") { span { class: "chip live", "Airing" } }
        }
    }
}

#[component]
fn EpisodesPanel(raw: Value, source: Option<Value>) -> Element {
    let account = use_context::<crate::account::Account>();
    let context = use_context::<AppContext>();
    let media = media_from_value(&raw).unwrap_or_default();
    let id = media.id;
    let schedule_request = use_resource(move || {
        let api = context.api;
        async move { load_airing_schedule(api, id).await }
    });
    let season_raw = raw.clone();
    let season_request = use_resource(move || {
        let api = context.api;
        let raw = season_raw.clone();
        async move { load_season_chain(api, &raw).await }
    });
    let flags = use_resource(move || load_episode_flags(context.api, id));
    let mut source_grace = use_signal(|| false);
    use_effect(move || {
        spawn(async move {
            tokio::time::sleep(Duration::from_millis(1500)).await;
            source_grace.set(true);
        });
    });
    let episode_page = use_signal(|| None::<usize>);
    let range_open = use_signal(|| false);
    let thumbs = use_signal(BTreeMap::<u32, String>::new);
    let requested_thumbs = use_signal(BTreeSet::<(u32, u32)>::new);
    let schedule_snapshot = schedule_request.read().clone();
    if schedule_snapshot.is_none() || (source.is_none() && !source_grace()) {
        return rsx! { div { class: "ep-grid", for _ in 0..8 { div { class: "sk", style: "aspect-ratio:16/12" } } } };
    }
    let schedule = schedule_snapshot.unwrap_or_default();
    let source_data = source
        .clone()
        .unwrap_or_else(|| json!({ "episodes": [], "offset": 0 }));
    let episodes = episode_index(&raw, &media, &schedule, &source_data);
    let seasons = season_request.read().clone();
    if episodes.is_empty() {
        return rsx! {
            SeasonNavigation { current_id: id, seasons }
            div { class: "empty-state",
                div { class: "bubble", Icon { name: "tv" } }
                h2 { "No episodes yet" }
                p { "AniList hasn’t listed episodes for this title. Check back once it starts airing." }
            }
        };
    }
    let watched = account.library.read().watched_episodes(id);
    let next_up = episodes
        .iter()
        .find(|episode| !episode.later && !watched.contains(&episode.n))
        .map(|episode| episode.n);
    let page_count = episodes.len().div_ceil(EPISODES_PER_PAGE);
    let start_page = next_up
        .map(|next| (next as usize - 1) / EPISODES_PER_PAGE)
        .unwrap_or(0);
    let page = episode_page()
        .unwrap_or(start_page)
        .min(page_count.saturating_sub(1));
    let start = page * EPISODES_PER_PAGE;
    let mut page_episodes = episodes
        .iter()
        .skip(start)
        .take(EPISODES_PER_PAGE)
        .cloned()
        .collect::<Vec<_>>();
    let cached_thumbs = thumbs.read().clone();
    for episode in &mut page_episodes {
        if episode.thumb.is_none() {
            episode.thumb = cached_thumbs.get(&episode.n).cloned();
        }
    }
    let range_options = (0..page_count)
        .map(|page| {
            let first = page * EPISODES_PER_PAGE + 1;
            let last = episodes.len().min((page + 1) * EPISODES_PER_PAGE);
            SelectOption::new(page.to_string(), format!("{first}–{last}"))
        })
        .collect::<Vec<_>>();
    rsx! {
        SeasonNavigation { current_id: id, seasons }
        div { class: "ep-tools",
            span { "{episodes.len()} episodes · {watched.len()} watched" }
            if page_count > 1 {
                BrowseSelect { name: "range", label: "Episodes", value: page.to_string(), options: range_options,
                    any: "", required: true, align: "right", open: range_open(),
                    on_open: move |open| { let mut range_open = range_open; range_open.set(open); },
                    on_change: move |value: String| {
                        if let Ok(page) = value.parse::<usize>() { let mut episode_page = episode_page; episode_page.set(Some(page)); }
                    },
                }
            }
        }
        EpisodeGrid { episodes: page_episodes.clone(), flags: flags.read().clone().unwrap_or_default(), anime_id: id, watched: watched.clone(), next_up, tint: media.cover_image.color.clone().unwrap_or_else(|| "#4b4b8f".into()) }
        {rsx! { EpisodeThumbLoader { key: "{id}-{page}-{source.is_some()}", anime_id: id, episodes: page_episodes, thumbs, requested: requested_thumbs } }}
    }
}

#[component]
fn SeasonNavigation(current_id: i64, seasons: Option<Vec<Value>>) -> Element {
    let context = use_context::<AppContext>();
    let seasons = seasons.unwrap_or_default();
    rsx! {
        nav { class: "season-pills", aria_label: "Seasons", hidden: seasons.len() < 2,
            for (index, raw) in seasons.iter().cloned().enumerate() {
                {
                    let media = media_from_value(&raw).unwrap_or_default();
                    let destination = Route::AnimeTab(media.id, "episodes".into());
                    let href = destination.href();
                    let suffix = match media.status.as_deref() {
                        Some("RELEASING") => " · airing",
                        Some("NOT_YET_RELEASED") => " · upcoming",
                        _ => "",
                    };
                    rsx! {
                        a { href, aria_current: if media.id == current_id { "page" } else { "" },
                            onclick: move |event| { event.prevent_default(); context.navigate(destination.clone()); },
                            small { "Season {index + 1}{suffix}" }
                            b { {media.name().to_owned()} }
                        }
                    }
                }
            }
        }
    }
}

#[component]
fn EpisodeGrid(
    episodes: Vec<Episode>,
    flags: EpisodeFlags,
    anime_id: i64,
    watched: BTreeSet<u32>,
    next_up: Option<u32>,
    tint: String,
) -> Element {
    rsx! {
        div { class: "ep-grid",
            for episode in episodes {
                {
                    let seen = watched.contains(&episode.n);
                    let tag = flags.tag(episode.n);
                    rsx! { EpisodeCard { key: "{episode.n}", tag, episode, anime_id, seen, next_up, tint: tint.clone() } }
                }
            }
        }
    }
}

#[component]
fn EpisodeCard(
    episode: Episode,
    tag: Option<&'static str>,
    anime_id: i64,
    seen: bool,
    next_up: Option<u32>,
    tint: String,
) -> Element {
    let context = use_context::<AppContext>();
    let destination = Route::Watch {
        anime_id,
        episode: episode.n,
        at: None,
    };
    let href = destination.href();
    let image = episode
        .thumb
        .as_deref()
        .map(|url| context.api.absolute(url));
    let class = format!(
        "ep{}{}",
        if episode.later { " later" } else { "" },
        if next_up == Some(episode.n) {
            " next-up"
        } else {
            ""
        }
    );
    let date = if next_up == Some(episode.n) {
        format!(
            "Up next · {}",
            episode
                .at
                .map(episode_when)
                .unwrap_or_else(|| "Available".into())
        )
    } else if let Some(at) = episode.at {
        episode_when(at)
    } else if episode.later {
        "Not aired yet".into()
    } else {
        "Available".into()
    };
    rsx! {
        a { class, href, style: "--c:{tint}", tabindex: if episode.later { "-1" } else { "" }, aria_disabled: episode.later,
            "data-ep-preview": if episode.later {0} else {episode.n}, "data-ep-thumb":image.clone().unwrap_or_default(),
            onclick: move |event| {
                event.prevent_default();
                if !episode.later { context.navigate(destination.clone()); }
            },
            div { class: "ep-thumb",
                if let Some(image) = image.clone() {
                    img { class: "fade", src: image, alt: "", loading: "lazy", decoding: "async" }
                } else {
                    span { class: "big-n", "{episode.n}" }
                }
                span { class: "ep-tag", "EP {episode.n}" }
                if seen { span { class: "ep-seen", aria_label: "Watched", Icon { name: "check" } } }
                span { class: "play-hint", Icon { name: "play" } }
            }
            div { class: "ep-body",
                b { {episode.display_title()} }
                small { if let Some(tag) = tag { em { class: "ep-kind", {tag} } } if episode.dub { em { class: "ep-kind", "Dub" } } {date} }
            }
        }
    }
}

fn unix_now() -> i64 {
    Local::now().timestamp()
}

fn valid_tab(tab: &str) -> bool {
    matches!(
        tab,
        "overview" | "episodes" | "order" | "characters" | "related"
    )
}

fn select_tab(mut selected: Signal<String>, tab: &str) {
    selected.set(tab.into());
    document::eval("document.querySelector('.tabs')?.scrollIntoView({block:'start'});");
}

fn ping_take(mut flash: Signal<bool>) {
    flash.set(true);
    spawn(async move {
        tokio::time::sleep(Duration::from_millis(1400)).await;
        flash.set(false);
    });
}

fn save_note(context: AppContext, id: i64, note: &str) {
    context.update_saved(|saved| {
        let entry = saved.library.entry(id).or_default();
        entry.notes = (!note.trim().is_empty()).then(|| note.trim().into());
        entry.updated_at = unix_now();
    });
}

fn resume_slot(saved: &PersistentState, id: i64) -> Option<&crate::state::PlaybackProgress> {
    saved
        .playback
        .get(&id)
        .filter(|p| p.ep > 0 && p.t > 0. && (p.dur <= 0. || p.t < p.dur))
}

fn episode_when(at: i64) -> String {
    Local
        .timestamp_opt(at, 0)
        .single()
        .map(|date| {
            date.format(if at > unix_now() {
                "%a, %b %-d, %-I:%M %p"
            } else {
                "%b %-d, %Y"
            })
            .to_string()
        })
        .unwrap_or_default()
}

fn fuzzy_date(date: &Value) -> String {
    let Some(year) = date["year"].as_i64() else {
        return String::new();
    };
    let Some(month) = date["month"].as_u64() else {
        return year.to_string();
    };
    chrono::NaiveDate::from_ymd_opt(
        year as i32,
        month as u32,
        date["day"].as_u64().unwrap_or(1) as u32,
    )
    .map(|d| {
        d.format(if date["day"].is_number() {
            "%b %-d, %Y"
        } else {
            "%b %Y"
        })
        .to_string()
    })
    .unwrap_or_default()
}

fn order_meta(raw: &Value, m: &Media) -> String {
    [
        pretty(m.format.as_deref().unwrap_or("")),
        m.episode_label().unwrap_or_default(),
        fuzzy_date(&raw["startDate"]),
        match m.status.as_deref() {
            Some("RELEASING") => "Airing",
            Some("NOT_YET_RELEASED") => "Upcoming",
            _ => "",
        }
        .into(),
    ]
    .into_iter()
    .filter(|v| !v.is_empty())
    .collect::<Vec<_>>()
    .join(" · ")
}

fn detail_facts(raw: &Value, m: &Media) -> Vec<(&'static str, String)> {
    let mut aired = fuzzy_date(&raw["startDate"]);
    let end = fuzzy_date(&raw["endDate"]);
    if !aired.is_empty() {
        if !end.is_empty() {
            aired.push_str(&format!(" to {end}"))
        } else if m.status.as_deref() == Some("RELEASING") {
            aired.push_str(" to now")
        }
    }
    let number = |key: &str| {
        raw[key].as_u64().map(|n| {
            let digits = n.to_string();
            digits
                .chars()
                .enumerate()
                .fold(String::new(), |mut out, (i, c)| {
                    if i > 0 && (digits.len() - i) % 3 == 0 {
                        out.push(',')
                    }
                    out.push(c);
                    out
                })
        })
    };
    let next = &raw["nextAiringEpisode"];
    [
        ("Format", m.format.as_deref().map(pretty)),
        ("Episodes", m.episodes.map(|n| n.to_string())),
        (
            "Duration",
            m.duration.map(|n| {
                format!(
                    "{n} min{}",
                    if m.format.as_deref() == Some("MOVIE") {
                        ""
                    } else {
                        " per ep"
                    }
                )
            }),
        ),
        ("Status", m.status.as_deref().map(pretty)),
        (
            "Next episode",
            next["airingAt"]
                .as_i64()
                .map(|at| format!("Ep {}, {}", next["episode"], episode_when(at))),
        ),
        ("Aired", Some(aired)),
        (
            "Season",
            m.season
                .as_deref()
                .zip(m.season_year)
                .map(|(s, y)| format!("{} {y}", pretty(s))),
        ),
        (
            "Studio",
            raw["studios"]["nodes"].as_array().map(|nodes| {
                nodes
                    .iter()
                    .filter_map(|n| n["name"].as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            }),
        ),
        ("Source", raw["source"].as_str().map(pretty)),
        ("Score", m.score().map(|v| format!("{v} / 10"))),
        (
            "Popularity",
            number("popularity").map(|v| format!("{v} members")),
        ),
        ("Favourites", number("favourites")),
    ]
    .into_iter()
    .filter_map(|(k, v)| Some((k, v.filter(|s| !s.is_empty())?)))
    .collect()
}

pub(super) async fn load_source_episodes(api: &ApiClient, id: i64) -> Value {
    api.get(&format!(
        "/api/stream/episodes?anilistId={id}&source=anikoto"
    ))
    .await
    .unwrap_or_else(|_| json!({"episodes":[],"offset":0}))
}

pub(super) async fn load_airing_schedule(api: &ApiClient, id: i64) -> Vec<Value> {
    let mut nodes = Vec::new();
    for page in 1..=6 {
        let Ok(data) = api
            .get(&format!("/api/anime/{id}/episodes?page={page}"))
            .await
        else {
            break;
        };
        nodes.extend(data["nodes"].as_array().into_iter().flatten().cloned());
        if data["pageInfo"]["hasNextPage"] != true {
            break;
        }
    }
    nodes
}

async fn load_audio_badges(api: &ApiClient, id: i64) -> Option<AudioBadge> {
    let data = api.get(&format!("/api/audio?ids={id}")).await.ok()?;
    let counts = data["counts"].get(id.to_string())?;
    Some(AudioBadge {
        sub: counts["sub"].as_u64().unwrap_or_default() as u32,
        dub: counts["dub"].as_u64().unwrap_or_default() as u32,
    })
}

fn anime_edges(raw: &Value) -> impl Iterator<Item = &Value> {
    raw["relations"]["edges"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|e| e["node"]["type"] == "ANIME")
}

fn has_story_link(raw: &Value) -> bool {
    anime_edges(raw).any(|e| matches!(e["relationType"].as_str(), Some("PREQUEL" | "SEQUEL")))
}

fn season(raw: &Value) -> bool {
    matches!(raw["format"].as_str(), Some("TV" | "TV_SHORT" | "ONA"))
}

async fn story_line(api: &ApiClient, raw: &Value, limit: usize) -> Vec<Value> {
    let mut seen = BTreeSet::from([raw["id"].as_i64().unwrap_or_default()]);
    let mut line = Vec::new();
    for rel in ["PREQUEL", "SEQUEL"] {
        let mut current = raw;
        let mut branch = Vec::new();
        for _ in 0..limit {
            let next = anime_edges(current)
                .filter(|e| e["relationType"] == rel)
                .filter_map(|e| Some((!season(&e["node"]), e["node"]["id"].as_i64()?)))
                .filter(|(_, id)| !seen.contains(id))
                .min_by_key(|(other, _)| *other);
            let Some((_, id)) = next else { break };
            seen.insert(id);
            let Ok(data) = api.get(&format!("/api/anime/{id}")).await else {
                break;
            };
            branch.push(data);
            current = branch.last().unwrap();
        }
        if rel == "PREQUEL" {
            branch.reverse();
            branch.push(raw.clone())
        }
        line.extend(branch);
    }
    line
}

async fn load_season_chain(api: &ApiClient, raw: &Value) -> Vec<Value> {
    story_line(api, raw, 8)
        .await
        .into_iter()
        .filter(|m| season(m) || m["id"] == raw["id"])
        .collect()
}

async fn load_watch_order(api: &ApiClient, raw: &Value) -> WatchOrder {
    let line = story_line(api, raw, 10).await;
    let mut seen = line
        .iter()
        .filter_map(|m| m["id"].as_i64())
        .collect::<BTreeSet<_>>();
    let mut extras = line
        .iter()
        .flat_map(anime_edges)
        .filter_map(|e| {
            let rel = e["relationType"].as_str()?;
            let node = &e["node"];
            (matches!(rel, "SIDE_STORY" | "SPIN_OFF") && seen.insert(node["id"].as_i64()?))
                .then(|| (rel.to_owned(), node.clone()))
        })
        .collect::<Vec<_>>();
    extras.sort_by_key(|(_, m)| {
        ["year", "month", "day"].map(|k| m["startDate"][k].as_i64().unwrap_or_default())
    });
    extras.truncate(12);
    WatchOrder { line, extras }
}

#[component]
fn EpisodeThumbLoader(
    anime_id: i64,
    episodes: Vec<Episode>,
    mut thumbs: Signal<BTreeMap<u32, String>>,
    mut requested: Signal<BTreeSet<(u32, u32)>>,
) -> Element {
    let api = use_context::<AppContext>().api;
    use_future(move || {
        let mut missing = episodes
            .iter()
            .filter(|ep| ep.thumb.is_none() && !ep.later)
            .map(|ep| ep.n);
        let range = missing
            .next()
            .map(|from| (from, missing.last().unwrap_or(from)));
        async move {
            let Some((from, to)) = range else { return };
            if !requested.write().insert((from, to)) {
                return;
            }
            if let Ok(data) = api
                .get(&format!(
                    "/api/stream/episode-thumbs?anilistId={anime_id}&from={from}&to={to}"
                ))
                .await
            {
                thumbs
                    .write()
                    .extend(data["thumbs"].as_object().into_iter().flatten().filter_map(
                        |(n, url)| Some((n.parse::<u32>().ok()?, url.as_str()?.to_owned())),
                    ));
            }
        }
    });
    rsx! {}
}
