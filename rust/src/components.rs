use crate::{
    app::{AppContext, BrowseOptions, Route},
    icons::Icon,
    model::{MangaCard, Media, pretty},
    state::ReadingProgress,
};
use dioxus::prelude::*;
use std::time::{SystemTime, UNIX_EPOCH};

const DISCORD_URL: &str = "https://discord.gg/ssVPb8WBVA";
const GITHUB_URL: &str = "https://github.com/Braedennn/Koma-Stream";

#[component]
pub fn Navigation() -> Element {
    let mut context = use_context::<AppContext>();
    let route = context.state.read().route.clone();
    let initial_query = match &route {
        Route::Browse(options) => options.search.clone(),
        Route::Manga | Route::MangaDetail(_) | Route::Reader(_) => {
            context.state.read().manga_search.clone()
        }
        _ => String::new(),
    };
    let mut query = use_signal(|| initial_query.clone());
    let mut focused = use_signal(|| false);
    let manga = matches!(
        route,
        Route::Manga | Route::MangaDetail(_) | Route::Reader(_)
    );
    let count = use_context::<crate::account::Account>()
        .library
        .read()
        .library_ids()
        .len();
    let suggestion_query = query;
    let scope = use_memo(move || {
        matches!(
            context.state.read().route,
            Route::Manga | Route::MangaDetail(_) | Route::Reader(_)
        )
    });
    use_effect(move || {
        let _ = scope();
        query.set(initial_query.clone());
        focused.set(false);
    });
    let suggestions = use_resource(move || {
        let api = context.api;
        let manga = scope();
        let query = suggestion_query().trim().to_owned();
        async move {
            if query.chars().count() < 2 {
                return None;
            }
            tokio::time::sleep(std::time::Duration::from_millis(180)).await;
            let query = url::form_urlencoded::byte_serialize(query.as_bytes()).collect::<String>();
            let path = if manga {
                format!("/api/manga/suggest?q={query}")
            } else {
                format!("/api/suggest?q={query}")
            };
            api.get(&path).await.ok()
        }
    });
    let submit_query = query;
    let search_label = if manga {
        "Search manga"
    } else {
        "Search anime"
    };
    rsx! {
        header { class: "top", id: "top",
            div { class: "title-drag", onmousedown: move |_| {
                #[cfg(not(target_os="android"))]
                dioxus::desktop::window().drag();
            } }
            button { class: "icon-btn menu-btn", id: "menu-btn", r#type: "button", aria_label: "Menu", aria_haspopup: "dialog", aria_expanded: context.state.read().menu_open, title: "Menu",
                onclick: move |_| context.state.write().menu_open = true,
                Icon { name: "menu" }
            }
            Logo { footer: false }
            nav { class: "nav", aria_label: "Main",
                NavLink { route: Route::Home, label: "Home", active: matches!(route, Route::Home) }
                NavLink { route: Route::Browse(BrowseOptions::default()), label: "Browse", active: browse_active(&route, false) }
                NavLink { route: Route::Latest, label: "Latest", active: matches!(route, Route::Latest) }
                NavLink { route: Route::Manga, label: "Manga", active: matches!(route, Route::Manga | Route::MangaDetail(_) | Route::Reader(_)) }
                NavLink { route: Route::Schedule, label: "Schedule", active: matches!(route, Route::Schedule) }
                NavLink { route: Route::Browse(BrowseOptions::trending()), label: "Trending", active: browse_active(&route, true) }
                NavLink { route: Route::Library, label: "Library", count, active: matches!(route, Route::Library) }
                if cfg!(windows) { NavLink { route: Route::Downloads, label: "Downloads", active: matches!(route, Route::Downloads) } }
                NavLink { route: Route::Stats, label: "Stats", active: matches!(route, Route::Stats) }
            }
            form { class: "search", role: "search", action: if manga { "/manga" } else { "/browse" }, autocomplete: "off", aria_label: search_label,
                onsubmit: move |event| {
                    event.prevent_default();
                    let value = submit_query().trim().to_owned();
                    focused.set(false);
                    if manga { context.search_manga(value); } else { context.search_anime(value); }
                },
                label { class: "search-field",
                    Icon { name: "search" }
                    span { class: "sr", if manga { "Search manga" } else { "Search anime" } }
                    input { id: "q", name: "search", r#type: "search", placeholder: if manga { "Search manga" } else { "Search anime" }, role: "combobox", aria_expanded: focused() && query().trim().len() >= 2, aria_controls: "suggest", aria_autocomplete: "list", enterkeyhint: "search", value: "{query}",
                        oninput: move |event| query.set(event.value()),
                        onfocus: move |_| focused.set(true),
                        onblur: move |_| {
                            spawn(async move {
                                tokio::time::sleep(std::time::Duration::from_millis(160)).await;
                                focused.set(false);
                            });
                        },
                        onkeydown: move |event| if event.key() == Key::Escape { focused.set(false); },
                    }
                    kbd { class: "kbd", aria_hidden: "true", "Ctrl K" }
                }
                if focused() && query().trim().len() >= 2 {
                    SearchSuggestions { request: suggestions, manga, query: query(), onchoose: move |_| focused.set(false) }
                } else {
                    ul { id: "suggest", class: "suggest", role: "listbox", aria_label: "Suggestions", hidden: true }
                }
            }
            div { class: "top-actions",
                a { class: "icon-btn", href: DISCORD_URL, target: "_blank", rel: "noopener", title: "Koma on Discord", aria_label: "Koma on Discord", Icon { name: "discord" } }
                button { class: "icon-btn", id: "surprise", r#type: "button", title: "Surprise me — a well-rated pick you haven't seen", aria_label: "Surprise me: roll a random well-rated anime you haven't seen", onclick: move |_| surprise(context), Icon { name: "dice" } }
                button { class: "icon-btn", id: "settings-btn", r#type: "button", title: "Settings", aria_label: "Settings", onclick: move |_| context.open_settings(), Icon { name: "gear" } }
                crate::account::AccountButton {}
            }
            WindowControls {}
        }
    }
}

#[component]
fn Logo(footer: bool) -> Element {
    let context = use_context::<AppContext>();
    rsx! {
        a { class: "logo", href: "/", aria_label: "Koma home", onclick: move |event| { event.prevent_default(); context.navigate(Route::Home); },
            span { class: "logo-mark", Icon { name: "logo" } }
            if footer { span { "koma" } } else { span { class: "logo-word", "koma" } }
        }
    }
}

#[component]
fn NavLink(route: Route, label: String, active: bool, #[props(default)] count: usize) -> Element {
    let context = use_context::<AppContext>();
    let href = route.href();
    rsx! {
        a { href, aria_current: if active { "page" } else { "" }, onclick: move |event| { event.prevent_default(); context.navigate(route.clone()); },
            "{label}"
            if label == "Library" { span { class: "count", "data-count": true, hidden: count == 0, if count > 0 { "{count}" } } }
        }
    }
}

fn browse_active(route: &Route, trending: bool) -> bool {
    match route {
        Route::Browse(options) => (options.sort == "TRENDING_DESC") == trending,
        _ => false,
    }
}

#[component]
fn SearchSuggestions(
    request: Resource<Option<serde_json::Value>>,
    manga: bool,
    query: String,
    onchoose: EventHandler<()>,
) -> Element {
    let context = use_context::<AppContext>();
    let snapshot = request.read();
    let media = snapshot
        .as_ref()
        .and_then(Option::as_ref)
        .and_then(|data| data.get("media"))
        .and_then(serde_json::Value::as_array)
        .cloned()
        .unwrap_or_default();
    rsx! {
        ul { id: "suggest", class: "suggest", role: "listbox", aria_label: "Suggestions",
            for (index, value) in media.iter().take(6).enumerate() {
                if manga {
                    {manga_suggestion(context, value, index, onchoose)}
                } else if let Some(media) = crate::model::media_from_value(value) {
                    {anime_suggestion(context, media, index, onchoose)}
                }
            }
            li { role: "option", class: "all", id: "sg-{media.len()}", aria_selected: "false",
                a { href: if manga { "/manga" } else { "/browse" }, tabindex: "-1", onclick: move |event| {
                    event.prevent_default();
                    onchoose.call(());
                    if manga { context.search_manga(query.clone()); } else { context.search_anime(query.clone()); }
                }, if media.is_empty() { "No quick matches. Search everything" } else { "See all results" }, Icon { name: "right" } }
            }
        }
    }
}

fn anime_suggestion(
    context: AppContext,
    media: Media,
    index: usize,
    onchoose: EventHandler<()>,
) -> Element {
    let image = media
        .cover_image
        .medium
        .clone()
        .or_else(|| media.cover_image.large.clone())
        .unwrap_or_default();
    let subtitle = [
        media.format.as_deref().map(pretty).unwrap_or_default(),
        media
            .season_year
            .map(|year| year.to_string())
            .unwrap_or_default(),
    ]
    .into_iter()
    .filter(|part| !part.is_empty())
    .collect::<Vec<_>>()
    .join(" · ");
    let destination = Route::Anime(media.id);
    let href = destination.href();
    rsx! {
        li { role: "option", id: "sg-{index}", aria_selected: "false",
            a { href, tabindex: "-1", onclick: move |event| { event.prevent_default(); onchoose.call(()); context.navigate(destination.clone()); },
                img { src: image, alt: "" }
                span { b { {media.name().to_owned()} } small { {subtitle} } }
                if let Some(score) = media.score() { span { class: "sc", Icon { name: "star" }, "{score}" } } else { span {} }
            }
        }
    }
}

fn manga_suggestion(
    context: AppContext,
    value: &serde_json::Value,
    index: usize,
    onchoose: EventHandler<()>,
) -> Element {
    let manga = MangaCard::from_value(value, context.api.base());
    let destination = Route::MangaDetail(manga.id.clone());
    let href = destination.href();
    let image = manga
        .cover
        .clone()
        .map(|url| context.api.absolute(&url))
        .unwrap_or_default();
    let subtitle = [
        manga.year.map(|year| year.to_string()).unwrap_or_default(),
        manga
            .latest_chapter
            .as_ref()
            .map(|chapter| format!("Chapter {chapter}"))
            .unwrap_or_else(|| "Manga".into()),
    ]
    .into_iter()
    .filter(|part| !part.is_empty())
    .collect::<Vec<_>>()
    .join(" · ");
    rsx! {
        li { role: "option", id: "sg-{index}", aria_selected: "false",
            a { href, tabindex: "-1", onclick: move |event| { event.prevent_default(); onchoose.call(()); context.navigate(destination.clone()); },
                img { src: image, alt: "" }
                span { b { {manga.title.clone()} } small { {subtitle} } }
                span {}
            }
        }
    }
}

fn surprise(mut context: AppContext) {
    spawn(async move {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|time| time.subsec_nanos() as usize)
            .unwrap_or(0);
        for attempt in 0..3 {
            let page = (stamp.wrapping_add(attempt * 7) % 8) + 1;
            let Ok(data) = context
                .api
                .get(&format!("/api/browse?sort=SCORE_DESC&page={page}"))
                .await
            else {
                continue;
            };
            let good = crate::model::media_list(&data, "media")
                .into_iter()
                .filter(|media| {
                    media.status.as_deref() != Some("NOT_YET_RELEASED")
                        && media.average_score.unwrap_or(0) >= 72
                        && !media.genres.iter().any(|genre| genre == "Hentai")
                        && !context.state.read().saved.in_library(media.id)
                        && !context.state.read().saved.hidden.contains(&media.id)
                })
                .collect::<Vec<_>>();
            if !good.is_empty() {
                let media = &good[stamp % good.len()];
                context.state.write().notice = Some(format!("🎲 Rolling: {}", media.name()));
                context.navigate(Route::Anime(media.id));
                return;
            }
        }
        context.state.write().notice = Some("No lucky roll — try again".into());
    });
}

#[cfg(not(target_os = "android"))]
#[component]
fn WindowControls() -> Element {
    let window = dioxus::desktop::use_window();
    let minimized = window.clone();
    let maximized = window.clone();
    let observer = window.clone();
    let mut restored = use_signal(|| window.is_maximized());
    dioxus::desktop::use_wry_event_handler(move |event, _| {
        if matches!(
            event,
            dioxus::desktop::tao::event::Event::WindowEvent {
                event: dioxus::desktop::WindowEvent::Resized(_),
                ..
            }
        ) {
            restored.set(observer.is_maximized());
        }
    });
    let label = if restored() { "Restore" } else { "Maximise" };
    rsx! {
        div { class: "win-ctl", id: "win-ctl",
            button { class: "icon-btn win-btn", id: "win-min", r#type: "button", title: "Minimise", aria_label: "Minimise", onclick: move |_| minimized.set_minimized(true), Icon { name: "min" } }
            button { class: "icon-btn win-btn", id: "win-max", r#type: "button", title: label, aria_label: label, onclick: move |_| maximized.toggle_maximized(), Icon { name: if restored() { "restore" } else { "max" } } }
            button { class: "icon-btn win-btn win-close", id: "win-close", r#type: "button", title: "Close", aria_label: "Close", onclick: move |_| window.close(), Icon { name: "x" } }
        }
    }
}

#[cfg(target_os = "android")]
#[component]
fn WindowControls() -> Element {
    rsx! {}
}

#[component]
pub fn TvNavigation() -> Element {
    let context = use_context::<AppContext>();
    let route = context.state.read().route.clone();
    rsx! {
        nav { class: "tv-rail", aria_label: "Main",
            div { class: "tv-rail-logo", aria_hidden: "true", span { class: "tv-rail-mark", Icon { name: "play" } }, span { class: "tv-rail-word", "Koma TV" } }
            button { class: "tv-rail-item tv-focus", r#type: "button", "data-tv-search": true, onclick: move |_| {
                context.navigate(Route::Browse(BrowseOptions::default()));
                document::eval("requestAnimationFrame(()=>requestAnimationFrame(()=>document.querySelector('.filter-bar input[type=search]')?.focus()))");
            }, Icon { name: "search" }, span { "Search" } }
            TvLink { route: Route::Home, icon: "home", label: "Home", active: matches!(route, Route::Home) }
            TvLink { route: Route::Browse(BrowseOptions::default()), icon: "grid", label: "Browse", active: browse_active(&route, false) }
            TvLink { route: Route::Latest, icon: "clock", label: "Latest", active: matches!(route, Route::Latest) }
            TvLink { route: Route::Manga, icon: "book", label: "Manga", active: matches!(route, Route::Manga | Route::MangaDetail(_) | Route::Reader(_)) }
            TvLink { route: Route::Schedule, icon: "calendar", label: "Schedule", active: matches!(route, Route::Schedule) }
            TvLink { route: Route::Browse(BrowseOptions::trending()), icon: "fire", label: "Trending", active: browse_active(&route, true) }
            TvLink { route: Route::Library, icon: "bookmark", label: "Library", active: matches!(route, Route::Library) }
            TvLink { route: Route::Stats, icon: "chart", label: "Stats", active: matches!(route, Route::Stats) }
            span { class: "tv-rail-gap" }
            button { class: "tv-rail-item tv-focus", r#type: "button", "data-tv-surprise": true, onclick: move |_| surprise(context), Icon { name: "dice" }, span { "Surprise" } }
            button { class: "tv-rail-item tv-focus", r#type: "button", "data-tv-settings": true, onclick: move |_| context.open_settings(), Icon { name: "gear" }, span { "Settings" } }
        }
    }
}

#[component]
fn TvLink(route: Route, icon: String, label: String, active: bool) -> Element {
    let context = use_context::<AppContext>();
    let href = route.href();
    let data_href = href.clone();
    rsx! {
        a { class: "tv-rail-item tv-focus", href, "data-tv-href": data_href, aria_current: if active { "page" } else { "" }, onclick: move |event| { event.prevent_default(); context.navigate(route.clone()); }, Icon { name: icon }, span { {label} } }
    }
}

#[component]
pub fn MenuDialog() -> Element {
    let mut context = use_context::<AppContext>();
    let route = context.state.read().route.clone();
    rsx! {
        dialog { class: "modal menu-sheet", id: "menu", aria_label: "Menu",
            onmounted: move |_| { document::eval("document.getElementById('menu')?.showModal()"); },
            oncancel: move |_| context.state.write().menu_open = false,
            nav { class: "menu-nav", aria_label: "Main",
                MenuLink { route: Route::Home, icon: "home", label: "Home", active: matches!(route, Route::Home) }
                MenuLink { route: Route::Browse(BrowseOptions::default()), icon: "grid", label: "Browse", active: browse_active(&route, false) }
                MenuLink { route: Route::Latest, icon: "clock", label: "Latest", active: matches!(route, Route::Latest) }
                MenuLink { route: Route::Manga, icon: "book", label: "Manga", active: matches!(route, Route::Manga | Route::MangaDetail(_) | Route::Reader(_)) }
                MenuLink { route: Route::Schedule, icon: "calendar", label: "Schedule", active: matches!(route, Route::Schedule) }
                MenuLink { route: Route::Browse(BrowseOptions::trending()), icon: "fire", label: "Trending", active: browse_active(&route, true) }
                MenuLink { route: Route::Library, icon: "bookmark", label: "Library", active: matches!(route, Route::Library) }
                if cfg!(windows) { MenuLink { route: Route::Downloads, icon: "download", label: "Downloads", active: matches!(route, Route::Downloads) } }
                MenuLink { route: Route::Stats, icon: "chart", label: "Stats", active: matches!(route, Route::Stats) }
            }
        }
    }
}

#[component]
fn MenuLink(route: Route, icon: String, label: String, active: bool) -> Element {
    let context = use_context::<AppContext>();
    let href = route.href();
    rsx! { a { href, aria_current: if active { "page" } else { "" }, onclick: move |event| { event.prevent_default(); context.navigate(route.clone()); }, Icon { name: icon }, "{label}" } }
}

#[component]
pub fn Footer() -> Element {
    rsx! {
        footer { class: "foot",
            div {
                Logo { footer: true }
                p { "Discover anime, follow the weekly schedule and watch every episode right here — subbed or dubbed." }
                div { class: "foot-social",
                    a { class: "icon-btn", href: DISCORD_URL, target: "_blank", rel: "noopener", title: "Koma on Discord", aria_label: "Koma on Discord", Icon { name: "discord" } }
                    a { class: "icon-btn", href: GITHUB_URL, target: "_blank", rel: "noopener", title: "Koma on GitHub", aria_label: "Koma on GitHub", Icon { name: "github" } }
                }
            }
            div { h4 { "Explore" }
                nav { aria_label: "Explore",
                    FooterLink { route: Route::Browse(BrowseOptions::trending()), label: "Trending" }
                    FooterLink { route: Route::Browse(BrowseOptions::top_rated()), label: "Top rated" }
                    FooterLink { route: Route::Browse(BrowseOptions { status: "RELEASING".into(), ..BrowseOptions::default() }), label: "Airing now" }
                    FooterLink { route: Route::Latest, label: "Latest releases" }
                    FooterLink { route: Route::Schedule, label: "Schedule" }
                }
            }
            div { h4 { "You" }
                nav { aria_label: "You",
                    FooterLink { route: Route::Library, label: "Library" }
                    FooterLink { route: Route::Browse(BrowseOptions::default()), label: "Browse all" }
                    a { href: "https://anilist.co", target: "_blank", rel: "noopener", "AniList" }
                }
            }
            p { class: "fine", "Catalog data from AniList. Video from your local streaming servers. Your list and progress are saved in this browser." }
            p { class: "foot-ver",
                span { "Koma " b { id: "fv-version", {env!("CARGO_PKG_VERSION")} } }
                {update_controls()}
            }
        }
    }
}

pub(crate) fn update_controls() -> Element {
    #[cfg(windows)]
    return rsx! { crate::updater::UpdateControls {} };
    #[cfg(not(windows))]
    rsx! {}
}

#[component]
fn FooterLink(route: Route, label: String) -> Element {
    let context = use_context::<AppContext>();
    let href = route.href();
    rsx! { a { href, onclick: move |event| { event.prevent_default(); context.navigate(route.clone()); }, "{label}" } }
}

#[component]
pub fn Loading(label: Option<String>) -> Element {
    rsx! {
        div { class: "empty-state", role: "status",
            div { class: "bubble", Icon { name: "reload" } }
            p { {label.unwrap_or_else(|| "Loading…".into())} }
        }
    }
}

#[component]
pub fn SkeletonHome() -> Element {
    rsx! {
        div { class: "sk sk-hero" }
        div { class: "rows", SkeletonRow {}, SkeletonRow {} }
    }
}

#[component]
pub fn SkeletonRow() -> Element {
    rsx! {
        section { class: "row", aria_hidden: "true",
            div { class: "row-head", div { class: "sk sk-line", style: "width:220px;height:24px;margin:0" } }
            div { class: "rail", div { class: "track", for _ in 0..9 { SkeletonCard {} } } }
        }
    }
}

#[component]
pub fn SkeletonCard() -> Element {
    rsx! { div { class: "card", aria_hidden: "true", div { class: "sk sk-poster" }, div { class: "sk sk-line" }, div { class: "sk sk-line short" } } }
}

#[component]
pub fn ErrorMessage(message: String) -> Element {
    rsx! {
        div { class: "err", role: "alert",
            div { class: "bubble", Icon { name: "alert" } }
            h2 { "Something didn’t load" }
            p { {message} }
            button { class: "btn btn-primary", r#type: "button", onclick: move |_| { document::eval("location.reload()"); }, "Try again" }
        }
    }
}

#[component]
pub fn PageHead(title: String, subtitle: Option<String>) -> Element {
    rsx! { div { class: "page-head", div { h1 { {title} }, if let Some(subtitle) = subtitle { p { class: "sub", {subtitle} } } } } }
}

#[component]
pub fn MediaCard(
    media: Media,
    #[props(default)] note: Option<String>,
    #[props(default)] progress: bool,
    #[props(default)] seen: Option<u32>,
    #[props(default)] dismiss: bool,
    #[props(default)] resume: Option<(u32, Option<u32>)>,
) -> Element {
    let context = use_context::<AppContext>();
    let id = media.id;
    let seen = seen
        .or_else(|| {
            progress.then(|| {
                context
                    .state
                    .read()
                    .saved
                    .library
                    .get(&id)
                    .map(|entry| entry.progress)
                    .unwrap_or(0)
            })
        })
        .unwrap_or(0);
    let destination = if (progress || resume.is_some()) && !context.television {
        Route::Watch {
            anime_id: id,
            episode: resume.map_or(seen + 1, |r| r.0),
            at: resume.and_then(|r| r.1),
        }
    } else {
        Route::Anime(id)
    };
    let href = destination.href();
    let image = media
        .cover_image
        .large
        .clone()
        .or_else(|| media.image().map(ToOwned::to_owned))
        .map(|url| context.api.absolute(&url))
        .unwrap_or_default();
    let srcset = match (&media.cover_image.large, &media.cover_image.extra_large) {
        (Some(large), Some(extra)) => format!("{large} 230w, {extra} 460w"),
        _ => String::new(),
    };
    let mut menu = use_signal(|| false);
    let mut loaded = use_signal(|| false);
    // Read from the merged library, so a list on the account counts as well.
    let (in_library, mark, mark_label) = {
        let library = use_context::<crate::account::Account>().library;
        let saved = library.read();
        if !saved.in_library(id) {
            (false, "plus", "Add to your library")
        } else {
            match crate::views::stage(&media, saved.library.get(&id), saved.started(id)) {
                "planned" => (true, "calendar", "Plan to watch"),
                "watching" => (true, "play", "Continue watching"),
                "done" => (true, "check", "Watched"),
                "hold" => (true, "clock", "On hold"),
                "dropped" => (true, "thumbs-down", "Dropped"),
                _ => (true, "bookmark", "In your library"),
            }
        }
    };
    let title = media.name().to_owned();
    let score = media.score();
    let hover = [
        media.studio().unwrap_or(""),
        media.genres.first().map(String::as_str).unwrap_or(""),
    ]
    .into_iter()
    .filter(|part| !part.is_empty())
    .collect::<Vec<_>>()
    .join(" · ");
    let trailer = media.youtube_trailer().unwrap_or("");
    let total = media
        .episodes
        .filter(|episodes| *episodes > 0)
        .unwrap_or_else(|| media.aired_count());
    let line = note.unwrap_or_else(|| {
        if progress {
            format!(
                "Episode {} next{}",
                seen + 1,
                if total > 0 {
                    format!(" of {total}")
                } else {
                    String::new()
                }
            )
        } else {
            media.meta()
        }
    });
    let percent = if total > 0 {
        (seen as f64 / total as f64 * 100.0).min(100.0)
    } else {
        0.0
    };
    let card_title = title.clone();
    let title_destination = destination.clone();
    rsx! {
        article { class: "card", "data-trailer": trailer,
            div { class: "poster-wrap",
                a { class: "poster", href: href.clone(), tabindex: "-1", aria_hidden: "true", onclick: move |event| { event.prevent_default(); context.navigate(destination.clone()); },
                    img { class: if loaded() { "fade loaded" } else { "fade" }, src: image, srcset, sizes: "(max-width: 560px) 45vw, (max-width: 1150px) 22vw, 15vw", alt: "", loading: "lazy", decoding: "async", onload: move |_| loaded.set(true), onerror: move |_| loaded.set(true) }
                    if let Some(score) = &score { span { class: "badge score", Icon { name: "star" }, "{score}" } }
                    else if media.status.as_deref() == Some("NOT_YET_RELEASED") { span { class: "badge new", "Soon" } }
                    if let Some(format) = &media.format { span { class: "badge fmt", {pretty(format)} } }
                    span { class: "play-hint", Icon { name: "play" } }
                    if progress && total > 0 { span { class: "bar", i { style: "width:{percent}%" } } }
                }
                div { class: "aud-row", "data-audio-badge": id, aria_hidden: "true", crate::audio::Badge { id } }
                button { class: "quick", r#type: "button", "data-list": id, "data-shelf-open": id, aria_pressed: in_library, aria_expanded: menu(), aria_haspopup: "menu", aria_label: mark_label, title: mark_label,
                    onclick: move |event| {
                        event.prevent_default();
                        event.stop_propagation();
                        menu.toggle();
                    },
                    Icon { name: mark }
                }
                if menu() { ShelfMenu { id, menu } }
                if dismiss {
                    button { class: "card-x", r#type: "button", "data-continue-remove": id, aria_label: "Take {card_title} out of Continue watching", title: "Take out of Continue watching",
                        onclick: move |event| {
                            event.prevent_default();
                            event.stop_propagation();
                            context.update_saved(|saved| { saved.continue_hidden.insert(id); });
                        },
                        Icon { name: "x" }
                    }
                }
                div { class: "card-hover",
                    if let Some(score) = &score { b { Icon { name: "star" }, "{score}" } }
                    span { {hover} }
                }
            }
            a { class: "card-title", href, onclick: move |event| { event.prevent_default(); context.navigate(title_destination.clone()); }, {title} }
            p { class: "card-meta", {line} }
        }
    }
}

#[component]
pub fn MangaCardView(manga: MangaCard, #[props(default)] resume: Option<ReadingProgress>) -> Element {
    let context = use_context::<AppContext>();
    let destination = match &resume {
        Some(entry) => Route::Reader(entry.chapter_id.clone()),
        None => Route::MangaDetail(manga.id.clone()),
    };
    let title_destination = destination.clone();
    let href = destination.href();
    // Progress saved by older versions has no cover yet.
    let (id, missing) = (manga.id.clone(), resume.is_some() && manga.cover.is_none());
    let found = use_resource(move || {
        let id = id.clone();
        async move {
            if !missing { return None; }
            let details = context.api.get(&format!("/api/manga/{id}")).await.ok()?;
            crate::model::string_at(&details, &["cover"])
        }
    });
    let image = manga
        .cover
        .clone()
        .or_else(|| found.read().clone().flatten())
        .map(|url| context.api.absolute(&url))
        .unwrap_or_default();
    let mut loaded = use_signal(|| false);
    let subtitle = resume
        .map(|entry| match entry.chapter.as_str() {
            "" | "?" => format!("Oneshot · Page {}", entry.page),
            chapter => format!("Chapter {chapter} · Page {}", entry.page),
        })
        .or_else(|| manga.latest_chapter.as_ref().map(|chapter| format!("Chapter {chapter}")))
        .or(manga.year.map(|year| year.to_string()))
        .unwrap_or_default();
    rsx! {
        article { class: "card manga-card",
            div { class: "poster-wrap",
                a { class: "poster", href: href.clone(), tabindex: "-1", aria_hidden: "true", onclick: move |event| { event.prevent_default(); context.navigate(destination.clone()); },
                    img { class: if loaded() { "fade loaded" } else { "fade" }, src: image, alt: "", loading: "lazy", decoding: "async", onload: move |_| loaded.set(true), onerror: move |_| loaded.set(true) }
                    span { class: "badge fmt", "Manga" }
                }
                div { class: "aud-row", aria_hidden: "true" }
            }
            a { class: "card-title", href, onclick: move |event| { event.prevent_default(); context.navigate(title_destination.clone()); }, {manga.title.clone()} }
            p { class: "card-meta", {subtitle} }
        }
    }
}

#[component]
pub fn MediaRow(
    title: String,
    subtitle: String,
    items: Vec<Media>,
    #[props(default)] link: Option<Route>,
    #[props(default)] link_label: Option<String>,
    #[props(default)] wide: bool,
    #[props(default)] ranked: bool,
    #[props(default)] continuing: bool,
) -> Element {
    let context = use_context::<AppContext>();
    let state = context.state.read();
    // A hidden show stays off Home; the ranked row keeps everyone's real place.
    let items = items
        .into_iter()
        .enumerate()
        .filter(|(_, media)| state.route != Route::Home || !state.saved.hidden.contains(&media.id))
        .collect::<Vec<_>>();
    if items.is_empty() {
        return rsx! {};
    }
    let rail_id = format!(
        "rail-{}",
        title
            .to_ascii_lowercase()
            .chars()
            .map(|character| if character.is_ascii_alphanumeric() {
                character
            } else {
                '-'
            })
            .collect::<String>()
    );
    rsx! {
        section { class: "row", id: rail_id.clone(),
            div { class: "row-head",
                h2 { class: "section-title", "{title}" if !subtitle.is_empty() { span { {subtitle} } } }
                if let Some(link) = link {
                    a { class: "link-btn", href: link.href(), onclick: move |event| { event.prevent_default(); context.navigate(link.clone()); }, {link_label.unwrap_or_else(|| "View all".into())}, Icon { name: "right" } }
                }
            }
            Rail { id: rail_id.clone(), wide,
                for (index, media) in items {
                    if continuing {
                        crate::views::ContinueCard { key: "{media.id}", media }
                    } else if media.latest.is_some() {
                        crate::views::LatestCard { key: "{media.id}", media }
                    } else if ranked {
                        div { class: "rank-card", key: "{media.id}", span { class: "rank-num", aria_hidden: "true", "{index + 1}" }, MediaCard { media } }
                    } else {
                        MediaCard { key: "{media.id}", media }
                    }
                }
            }
        }
    }
}

/// Cards side by side with scroll buttons. `id` is the section around it.
#[component]
pub fn Rail(id: String, #[props(default)] wide: bool, children: Element) -> Element {
    let track_id = format!("{id}-track");
    let previous_id = track_id.clone();
    let next_id = track_id.clone();
    rsx! {
        div { class: if wide { "rail wide" } else { "rail" },
            onmounted: move |_| { init_rail(&id); },
            button { class: "rail-btn prev", r#type: "button", aria_label: "Scroll left", disabled: true, onclick: move |_| { scroll_rail(&previous_id, -1); }, span { Icon { name: "left" } } }
            div { class: "track", id: track_id, {children} }
            button { class: "rail-btn next", r#type: "button", aria_label: "Scroll right", onclick: move |_| { scroll_rail(&next_id, 1); }, span { Icon { name: "right" } } }
        }
    }
}

fn init_rail(id: &str) {
    let script = format!(
        r#"(()=>{{const r=document.getElementById({id:?});if(!r)return;const t=r.querySelector('.track'),p=r.querySelector('.prev'),n=r.querySelector('.next');const update=()=>{{p.disabled=t.scrollLeft<8;n.disabled=t.scrollLeft+t.clientWidth>=t.scrollWidth-8;}};const size=()=>{{const poster=t.querySelector('.poster');if(poster)r.style.setProperty('--poster-h',poster.offsetHeight+'px');update();}};t.addEventListener('scroll',update,{{passive:true}});new ResizeObserver(size).observe(t);size();}})()"#
    );
    document::eval(&script);
}

fn scroll_rail(id: &str, direction: i32) {
    document::eval(&format!(
        "(()=>{{const t=document.getElementById({id:?});if(t)t.scrollBy({{left:{direction}*t.clientWidth*.85,behavior:document.documentElement.classList.contains('no-motion')?'auto':'smooth'}});}})()"
    ));
}

#[component]
pub fn MediaGrid(items: Vec<Media>) -> Element {
    rsx! { div { class: "grid", for media in items { MediaCard { key: "{media.id}", media } } } }
}

#[component]
fn ShelfMenu(id: i64, mut menu: Signal<bool>) -> Element {
    let mut context = use_context::<AppContext>();
    let entry = context
        .state
        .read()
        .saved
        .library
        .get(&id)
        .cloned()
        .unwrap_or_default();
    let hidden = context.state.read().saved.hidden.contains(&id);
    // The tick follows the account's list too, until one is picked here.
    let marked = use_context::<crate::account::Account>().library.read().library.get(&id).map(|entry| entry.status.clone()).unwrap_or_default();
    rsx! {
        div { class: "shelf-menu", role: "menu", "popover":"auto", aria_label:"Add to your library",
            onmounted: move |_| {
                spawn(async move {
                    let mut script=document::eval(r#"
                        const el=document.querySelector('.shelf-menu:not(:popover-open)');
                        if(!el)return;
                        el.addEventListener('toggle', e=>{if(e.newState==='closed')dioxus.send(true)});
                        const r=el.previousElementSibling.getBoundingClientRect();
                        el.showPopover();
                        const m=el.getBoundingClientRect();
                        el.style.left=Math.max(10,Math.min(r.right-m.width,innerWidth-m.width-10))+'px';
                        el.style.top=(r.top-m.height>=18?r.top-m.height-8:Math.min(r.bottom+8,innerHeight-m.height-10))+'px';
                    "#);
                    if script.recv::<bool>().await.is_ok(){menu.set(false);}
                });
            },
            p { "Add to library" }
            for (status,label,icon) in [("list","My list","bookmark"),("Planning","Plan to watch","calendar"),("Watching","Continue watching","play"),("Completed","Watched","check"),("On hold","On hold","clock"),("Dropped","Dropped","thumbs-down"),("hidden","Hide from Home","eye-off")] {
                button { r#type:"button", role:if matches!(status,"list"|"hidden") {"menuitemcheckbox"} else {"menuitemradio"},
                    aria_checked: if status=="list" {entry.listed} else if status=="hidden" {hidden} else {marked==status},
                    onclick:move |_|{
                        menu.set(false);
                        let mut added=false;
                        context.update_saved(|saved|{
                            if status=="list" {added=saved.toggle_list(id);return}
                            if status=="hidden" {added=!saved.hidden.remove(&id);if added{saved.hidden.insert(id);}return}
                            let item=saved.library.entry(id).or_default();
                            added=item.status!=status;
                            item.status=if added {status.into()} else {String::new()};
                            item.updated_at=chrono::Local::now().timestamp();
                            if added && matches!(status,"Planning"|"Completed"|"Dropped"){saved.playback.remove(&id);}
                            if added && status=="Watching"{saved.continue_hidden.remove(&id);}
                        });
                        let verb=if added {"Added to"} else {"Removed from"};
                        context.state.write().notice=Some(match (status,added) {
                            ("hidden",true) => "Hidden from Home. Find it under Hidden in your Library".into(),
                            ("hidden",false) => "Shown on Home again".into(),
                            _ => format!("{verb} {label}"),
                        });
                    },
                    span { class:"lead", Icon {name:icon} }
                    span { class:"lbl", "{label}" }
                    span { class:"tick", Icon {name:"check"} }
                }
            }
        }
    }
}
