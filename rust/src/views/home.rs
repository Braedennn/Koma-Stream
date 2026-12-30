use crate::{
    app::{AppContext, BrowseOptions, Route},
    components::{ErrorMessage, MediaRow, SkeletonHome},
    icons::Icon,
    model::{Media, media_list, pretty, strip_html},
};
use dioxus::prelude::*;
use std::collections::{BTreeMap, BTreeSet};

#[component]
pub fn Home() -> Element {
    let context = use_context::<AppContext>();
    let request = use_resource(move || {
        let api = context.api.clone();
        async move { api.get("/api/home").await }
    });
    let snapshot = request.read();
    match &*snapshot {
        None => rsx! { SkeletonHome {} },
        Some(Err(error)) => rsx! { ErrorMessage { message: error.to_string() } },
        Some(Ok(data)) => render_home(data.clone(), &context.state.read().saved.hidden),
    }
}

fn render_home(data: serde_json::Value, hidden: &BTreeSet<i64>) -> Element {
    let trending = media_list(&data, "trending");
    let airing = media_list(&data, "airing");
    let top = media_list(&data, "top");
    let upcoming = media_list(&data, "upcoming");
    let pool = if data.get("trending").is_some_and(|value| !value.is_null()) {
        trending.clone()
    } else {
        airing.clone()
    }
    .into_iter()
    .filter(|media| !hidden.contains(&media.id))
    .collect::<Vec<_>>();
    let banners = pool
        .iter()
        .filter(|media| media.banner_image.is_some())
        .cloned()
        .collect::<Vec<_>>();
    let spotlight = if banners.len() >= 3 { banners } else { pool }
        .into_iter()
        .take(7)
        .collect::<Vec<_>>();
    let season = season_label(&data, "season");
    let next_season = season_label(&data, "nextSeason");
    let season_options = browse_season(&data, "season");
    let next_options = browse_season(&data, "nextSeason");
    let genres = data
        .get("genres")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(serde_json::Value::as_str)
        .collect::<Vec<_>>();
    rsx! {
        if !spotlight.is_empty() { Hero { items: spotlight } }
        div { class: "rows",
            PersonalRows {}
            super::LatestRow {}
            if data.get("trending").is_some_and(|value| !value.is_null()) {
                MediaRow { title: "Trending now", subtitle: "What everyone is watching this week.", items: trending, link: Route::Browse(BrowseOptions::trending()) }
            }
            if data.get("airing").is_some_and(|value| !value.is_null()) {
                MediaRow { title: "{season} season", subtitle: "Airing right now, most popular first.", items: airing, link: Route::Browse(season_options) }
            }
            if data.get("top").is_some_and(|value| !value.is_null()) {
                MediaRow { title: "Top 10 of all time", subtitle: "The highest rated anime on AniList.", items: top.into_iter().take(10).collect(), link: Route::Browse(BrowseOptions::top_rated()), wide: true, ranked: true }
            }
            if data.get("upcoming").is_some_and(|value| !value.is_null()) {
                MediaRow { title: "Coming {next_season}", subtitle: "Next season’s most anticipated shows.", items: upcoming, link: Route::Browse(next_options) }
            }
            if !genres.is_empty() {
                section { class: "row",
                    div { class: "row-head", h2 { class: "section-title", "Browse by genre" span { "Jump straight into what you’re in the mood for." } } }
                    div { class: "genre-grid", for genre in genres { GenreTile { genre: genre.to_owned() } } }
                }
            }
        }
    }
}

fn season_label(data: &serde_json::Value, key: &str) -> String {
    let season = data.get(key);
    format!(
        "{} {}",
        pretty(
            season
                .and_then(|value| value.get("season"))
                .and_then(serde_json::Value::as_str)
                .unwrap_or("")
        ),
        season
            .and_then(|value| value.get("year"))
            .and_then(serde_json::Value::as_i64)
            .unwrap_or_default()
    )
}

fn browse_season(data: &serde_json::Value, key: &str) -> BrowseOptions {
    let season = data.get(key);
    BrowseOptions {
        season: season
            .and_then(|value| value.get("season"))
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .into(),
        year: season
            .and_then(|value| value.get("year"))
            .and_then(serde_json::Value::as_i64)
            .map(|year| year.to_string())
            .unwrap_or_default(),
        ..BrowseOptions::default()
    }
}

#[component]
fn GenreTile(genre: String) -> Element {
    let context = use_context::<AppContext>();
    let hue = genre.bytes().fold(7_u32, |hue, byte| {
        (hue.wrapping_mul(31) + byte as u32) % 360
    });
    let destination = Route::Browse(BrowseOptions {
        genre: genre.clone(),
        ..BrowseOptions::default()
    });
    let href = destination.href();
    rsx! { a { class: "genre", style: "--h:{hue}", href, onclick: move |event| { event.prevent_default(); context.navigate(destination.clone()); }, {genre} } }
}

#[component]
fn Hero(items: Vec<Media>) -> Element {
    let context = use_context::<AppContext>();
    let mut current = use_signal(|| 0_usize);
    let mut paused = use_signal(|| false);
    let len = items.len();
    // Hiding a show can leave fewer slides than the one that was up.
    let shown = current() % len;
    let reduced = context.state.read().saved.settings.reduce_motion;
    rsx! {
        section { class: if paused() || reduced { "hero paused" } else { "hero" }, aria_roledescription: "carousel", aria_label: "Spotlight",
            onmouseenter: move |_| paused.set(true),
            onmouseleave: move |_| paused.set(false),
            onfocusin: move |_| paused.set(true),
            onfocusout: move |_| paused.set(false),
            div { class: "hero-inner",
                for (index, media) in items.iter().cloned().enumerate() {
                    HeroSlide { key: "{media.id}", media, index, total: len, active: shown == index }
                }
                if len > 1 {
                    div { class: "hero-ctrl",
                        button { class: "icon-btn", r#type: "button", aria_label: "Previous slide", onclick: move |_| current.set((current() + len - 1) % len), Icon { name: "left" } }
                        div { class: "dots", for index in 0..len {
                            button { class: if shown == index { "dot on" } else { "dot" }, r#type: "button", aria_label: "Show slide {index + 1}", onclick: move |_| current.set(index), i { onanimationend: move |_| { if !reduced && shown==index {current.set((index+1)%len);} } } }
                        } }
                        button { class: "icon-btn", r#type: "button", aria_label: "Next slide", onclick: move |_| current.set((current() + 1) % len), Icon { name: "right" } }
                    }
                }
            }
        }
    }
}

#[component]
fn HeroSlide(media: Media, index: usize, total: usize, active: bool) -> Element {
    let context = use_context::<AppContext>();
    let id = media.id;
    let image = media
        .banner_image
        .clone()
        .or_else(|| media.image().map(ToOwned::to_owned))
        .unwrap_or_default();
    let in_list = context.state.read().saved.in_list(id);
    let progress = use_context::<crate::account::Account>()
        .library
        .read()
        .library
        .get(&id)
        .map(|entry| entry.progress)
        .unwrap_or(0);
    let episode = if progress > 0 { 0 } else { 1 };
    let destination = Route::Watch {
        anime_id: id,
        episode,
        at: None,
    };
    let href = destination.href();
    let action = if progress > 0 {
        "Continue watching"
    } else if media.episodes == Some(1) || media.format.as_deref() == Some("MOVIE") {
        "Watch now"
    } else {
        "Watch Episode 1"
    };
    let description = media
        .description
        .as_deref()
        .map(strip_html)
        .unwrap_or_default();
    let loading = if index == 0 { "eager" } else { "lazy" };
    let backdrop_image = image.clone();
    let figure_image = image.clone();
    let blur_image = image.clone();
    rsx! {
        article { class: if active { "slide on" } else { "slide" }, aria_roledescription: "slide", aria_label: "{index + 1} of {total}", aria_hidden: if active { "false" } else { "true" }, inert: (!active).then_some(""),
            div { class: if media.banner_image.is_some() { "hero-backdrop has-banner" } else { "hero-backdrop has-cover" },
                img { src: backdrop_image, alt: "", loading, fetchpriority: if index == 0 { "high" } else { "auto" }, decoding: "async" }
            }
            div { class: "hero-body",
                span { class: "hero-badge", Icon { name: "spark" }, "Spotlight {index + 1} of {total}", Icon { name: "right" } }
                h1 { class: "hero-title", {media.name().to_owned()} }
                div { class: "hero-meta",
                    if let Some(score) = media.score() { span { span { class: "star", Icon { name: "star" }, "{score}" } } }
                    if let Some(format) = &media.format { span { {pretty(format)} } }
                    if let Some(episodes) = media.episode_label() { span { {episodes} } }
                    if let Some(year) = media.season_year { span { "{year}" } }
                    if media.status.as_deref() == Some("RELEASING") { span { "Airing" } }
                    span { class: "hero-aud", "data-audio-badge": id, crate::audio::Badge { id } }
                }
                p { class: "hero-sub", {description} }
                div { class: "hero-actions",
                    a { class: "btn btn-primary", href, onclick: move |event| { event.prevent_default(); context.navigate(destination.clone()); }, Icon { name: "play" }, "{action}" }
                    button { class: "btn btn-ghost", r#type: "button", "data-list": id, aria_pressed: in_list, onclick: move |_| {
                        context.update_saved(|saved| {
                            saved.toggle_list(id);
                        });
                    }, Icon { name: if in_list { "check" } else { "plus" } }, span { if in_list { "In my list" } else { "My list" } } }
                }
            }
            div { class: if media.banner_image.is_some() { "hero-figure" } else { "hero-figure cover" },
                if media.banner_image.is_some() {
                    img { src: figure_image, alt: "", loading, fetchpriority: if index == 0 { "high" } else { "auto" }, decoding: "async" }
                } else {
                    img { class: "blur", src: blur_image, alt: "", aria_hidden: "true" }
                    img { class: "shot", src: image, alt: "", loading, fetchpriority: if index == 0 { "high" } else { "auto" }, decoding: "async" }
                }
            }
        }
    }
}

pub(super) fn continuation(
    saved: &crate::state::PersistentState,
    m: &Media,
) -> Option<(u32, Option<u32>, String, u32)> {
    let id = m.id;
    if saved.continue_hidden.contains(&id)
        || saved.library.get(&id).is_some_and(|e| {
            matches!(
                e.status.as_str(),
                "Planning" | "Completed" | "Dropped" | "On hold"
            )
        })
    {
        return None;
    }
    let mut watched = saved.watched_episodes(id);
    watched.extend(saved.journal.iter().filter(|e| e.id == id).map(|e| e.ep));
    if let Some(p) = saved.playback.get(&id).filter(|p| p.ep > 0) {
        watched.insert(p.ep);
        let mut label = format!("Episode {}", p.ep);
        if p.dur > p.t {
            label.push_str(&format!(
                " · {} min left",
                ((p.dur - p.t) / 60.).round().max(1.)
            ))
        }
        return Some((p.ep, Some(p.t.round() as u32), label, watched.len() as u32));
    }
    let aired = m.aired_count();
    let ep = if aired > 0 {
        (1..=aired).find(|n| !watched.contains(n))?
    } else {
        watched.last().copied().unwrap_or_default() + 1
    };
    Some((ep, None, format!("Episode {ep} next"), watched.len() as u32))
}

#[component]
pub(crate) fn ContinueCard(media: Media) -> Element {
    let account = use_context::<crate::account::Account>();
    let Some((episode, at, note, seen)) = continuation(&account.library.read(), &media) else {
        return rsx! {};
    };
    rsx! {crate::components::MediaCard{key:"{media.id}",media,progress:true,dismiss:true,seen,note,resume:(episode,at)}}
}

#[component]
fn PersonalRows() -> Element {
    let context = use_context::<AppContext>();
    let api = context.api;
    let account = use_context::<crate::account::Account>();
    let recent = use_resource(move || {
        let saved = account.library.read();
        let mut times = BTreeMap::<i64, i64>::new();
        for event in &saved.journal {
            let at = times.entry(event.id).or_default();
            *at = (*at).max(event.at);
        }
        for (&id, p) in &saved.playback {
            let at = times.entry(id).or_default();
            *at = (*at).max(p.at);
        }
        for (&id, e) in &saved.library {
            if e.status == "Watching" {
                times.entry(id).or_insert(e.updated_at * 1000);
            }
        }
        async move {
            let ids = times.keys().copied().collect::<Vec<_>>();
            let data = super::library::load_library(api, &ids).await.ok()?;
            let mut shows = media_list(&data, "media");
            shows.sort_by_key(|m| std::cmp::Reverse(times.get(&m.id).copied().unwrap_or_default()));
            Some(shows)
        }
    });
    let picks = use_resource(move || {
        let shows = recent.read().clone().flatten();
        let journal = context.state.peek().saved.journal.clone();
        async move {
            if journal.len() < 5 {
                return None;
            }
            let shows = shows?;
            let mut weights = BTreeMap::<String, f64>::new();
            let now = chrono::Local::now().timestamp_millis();
            for event in journal {
                if let Some(show) = shows.iter().find(|m| m.id == event.id) {
                    let weight = 0.5_f64.powf((now - event.at).max(0) as f64 / 10_368_000_000.);
                    for genre in &show.genres {
                        *weights.entry(genre.clone()).or_default() += weight
                    }
                }
            }
            let mut genres = weights.keys().cloned().collect::<Vec<_>>();
            genres.sort_by(|a, b| weights[b].total_cmp(&weights[a]));
            let best = genres.first()?.clone();
            let max = weights[&best].max(1.);
            let mut seen = shows.iter().map(|m| m.id).collect::<BTreeSet<_>>();
            let mut ranked = Vec::new();
            for genre in genres.into_iter().take(2) {
                let options = BrowseOptions {
                    genre,
                    ..BrowseOptions::top_rated()
                };
                let Ok(page) = api
                    .get(&format!("/api/browse?{}", options.query_string()))
                    .await
                else {
                    continue;
                };
                for raw in page["media"].as_array().into_iter().flatten() {
                    let Some(m) = crate::model::media_from_value(raw) else {
                        continue;
                    };
                    let score = m.average_score.unwrap_or_default();
                    if !seen.insert(m.id)
                        || score < 60
                        || m.status.as_deref() == Some("NOT_YET_RELEASED")
                        || m.genres.iter().any(|g| g == "Hentai")
                    {
                        continue;
                    }
                    let affinity =
                        m.genres.iter().filter_map(|g| weights.get(g)).sum::<f64>() / max;
                    let reach = (raw["popularity"].as_f64().unwrap_or_default() + 10.).log10() / 6.;
                    ranked.push((2. * affinity + score as f64 / 100. + reach, m));
                }
            }
            ranked.sort_by(|a, b| b.0.total_cmp(&a.0));
            (ranked.len() >= 5).then(|| {
                (
                    best,
                    ranked
                        .into_iter()
                        .take(14)
                        .map(|(_, m)| m)
                        .collect::<Vec<_>>(),
                )
            })
        }
    });
    let saved = account.library.read();
    let items = recent
        .read()
        .as_ref()
        .and_then(Option::as_ref)
        .into_iter()
        .flatten()
        .filter(|m| continuation(&saved, m).is_some())
        .take(18)
        .cloned()
        .collect::<Vec<_>>();
    let recommended = picks.read().clone().flatten();
    rsx! {
        if !items.is_empty(){
            MediaRow{title:"Continue watching",subtitle:"Your watching here, plus Watching and Rewatching on your connected account.",link:Route::Library,items,continuing:true}
        }
        if let Some((genre,items))=recommended{
            MediaRow{title:"For you",subtitle:"Grown from what you finish.",link:Route::Browse(BrowseOptions{genre,..BrowseOptions::top_rated()}),link_label:"More like this",items}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::{PersistentState, PlaybackProgress};
    #[test]
    fn continue_uses_gaps_resume_and_dismissal() {
        let mut saved = PersistentState::default();
        let show = Media {
            id: 7,
            episodes: Some(3),
            status: Some("FINISHED".into()),
            ..Media::default()
        };
        saved.watched.insert(7, BTreeSet::from([1, 3]));
        assert_eq!(continuation(&saved, &show).unwrap().0, 2);
        saved.watched.get_mut(&7).unwrap().insert(2);
        assert!(continuation(&saved, &show).is_none());
        saved.playback.insert(
            7,
            PlaybackProgress {
                ep: 1,
                t: 90.,
                dur: 210.,
                at: 0,
            },
        );
        assert_eq!(
            continuation(&saved, &show).unwrap().2,
            "Episode 1 · 2 min left"
        );
        saved.continue_hidden.insert(7);
        assert!(continuation(&saved, &show).is_none());
    }
}
