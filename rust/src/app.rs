use crate::{
    api::ApiClient,
    components::{Footer, MenuDialog, Navigation, TvNavigation},
    state::{PersistentState, Storage},
    views,
};
use dioxus::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct BrowseOptions {
    pub search: String,
    pub genre: String,
    #[serde(default)]
    pub tag: String,
    pub year: String,
    pub season: String,
    pub format: String,
    pub status: String,
    pub sort: String,
    pub language: String,
}

impl Default for BrowseOptions {
    fn default() -> Self {
        Self {
            search: String::new(),
            genre: String::new(),
            tag: String::new(),
            year: String::new(),
            season: String::new(),
            format: String::new(),
            status: String::new(),
            sort: "POPULARITY_DESC".into(),
            language: String::new(),
        }
    }
}

impl BrowseOptions {
    pub fn trending() -> Self {
        Self {
            sort: "TRENDING_DESC".into(),
            ..Self::default()
        }
    }

    pub fn top_rated() -> Self {
        Self {
            sort: "SCORE_DESC".into(),
            ..Self::default()
        }
    }

    pub fn query_string(&self) -> String {
        let mut query = url::form_urlencoded::Serializer::new(String::new());
        for (key, value) in [
            ("search", &self.search),
            ("genre", &self.genre),
            ("tag", &self.tag),
            ("year", &self.year),
            ("season", &self.season),
            ("format", &self.format),
            ("status", &self.status),
            ("sort", &self.sort),
            ("lang", &self.language),
        ] {
            if !value.is_empty() && !(key == "sort" && value == "POPULARITY_DESC") {
                query.append_pair(key, value);
            }
        }
        query.finish()
    }
}

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub enum Route {
    Home,
    Browse(BrowseOptions),
    Latest,
    Manga,
    Schedule,
    Library,
    Downloads,
    Stats,
    Anime(i64),
    AnimeTab(i64, String),
    MangaDetail(String),
    Reader(String),
    Watch {
        anime_id: i64,
        episode: u32,
        at: Option<u32>,
    },
}

impl Route {
    pub fn immersive(&self) -> bool {
        matches!(self, Self::Reader(_) | Self::Watch { .. })
    }

    pub fn href(&self) -> String {
        match self {
            Self::Home => "/".into(),
            Self::Browse(options) => {
                let query = options.query_string();
                if query.is_empty() {
                    "/browse".into()
                } else {
                    format!("/browse?{query}")
                }
            }
            Self::Latest => "/latest".into(),
            Self::Manga => "/manga".into(),
            Self::Schedule => "/schedule".into(),
            Self::Library => "/list".into(),
            Self::Downloads => "/downloads".into(),
            Self::Stats => "/stats".into(),
            Self::Anime(id) => format!("/anime/{id}"),
            Self::AnimeTab(id, tab) => format!("/anime/{id}?tab={tab}"),
            Self::MangaDetail(id) => format!("/manga/{id}"),
            Self::Reader(id) => format!("/read/{id}"),
            Self::Watch {
                anime_id,
                episode,
                at,
            } => {
                let mut href = if *episode == 0 {
                    format!("/watch/{anime_id}")
                } else {
                    format!("/watch/{anime_id}?ep={episode}")
                };
                if *episode > 0 {
                    if let Some(at) = at.filter(|at| *at > 0) {
                        href.push_str(&format!("&t={at}"));
                    }
                }
                href
            }
        }
    }
}

#[derive(Clone, Debug)]
pub struct AppState {
    pub route: Route,
    pub history: Vec<Route>,
    pub manga_search: String,
    pub saved: PersistentState,
    pub notice: Option<String>,
    pub settings_open: bool,
    pub menu_open: bool,
    pub account_open: bool,
}

#[derive(Clone, Copy)]
pub struct AppContext {
    pub state: Signal<AppState>,
    pub api: &'static ApiClient,
    pub storage: Signal<Storage>,
    pub television: bool,
}

impl AppContext {
    pub fn navigate(mut self, route: Route) {
        let mut state = self.state.write();
        if state.route == route {
            state.menu_open = false;
            return;
        }
        let previous = std::mem::replace(&mut state.route, route);
        crate::resume::navigate(&state.route);
        state.history.push(previous);
        document::eval("scrollTo(0,0);dispatchEvent(new Event('koma:route'));");
        if state.history.len() > 100 {
            state.history.remove(0);
        }
        state.notice = None;
        state.menu_open = false;
    }

    pub fn back(mut self) {
        let mut state = self.state.write();
        document::eval("scrollTo(0,0);dispatchEvent(new Event('koma:route'));");
        state.route = state.history.pop().unwrap_or(Route::Home);
        crate::resume::navigate(&state.route);
        state.notice = None;
        state.menu_open = false;
    }

    pub fn search_anime(self, query: String) {
        self.navigate(Route::Browse(BrowseOptions {
            search: query,
            ..BrowseOptions::default()
        }));
    }

    pub fn search_manga(mut self, query: String) {
        self.state.write().manga_search = query;
        self.navigate(Route::Manga);
    }

    pub fn update_saved(mut self, update: impl FnOnce(&mut PersistentState)) {
        let save = {
            let mut state = self.state.write();
            update(&mut state.saved);
            self.storage.peek().save(&state.saved)
        };
        if let Err(error) = save {
            self.state.write().notice = Some(error);
        }
    }

    pub fn open_settings(mut self) {
        self.state.write().settings_open = true;
    }

    pub fn close_settings(mut self) {
        self.state.write().settings_open = false;
    }
}

#[component]
pub fn App() -> Element {
    let storage = use_signal(Storage::default_location);
    let state = use_signal(|| AppState {
        route: crate::resume::current().route.unwrap_or(Route::Home),
        history: Vec::new(),
        manga_search: String::new(),
        saved: storage.peek().load().unwrap_or_default(),
        notice: None,
        settings_open: false,
        menu_open: false,
        account_open: false,
    });
    let television =
        cfg!(feature = "tv") || std::env::var("KOMA_TV").is_ok_and(|value| value == "1");
    let api = use_hook(|| &*Box::leak(Box::new(ApiClient::from_environment())));
    use_context_provider(|| AppContext {
        state,
        api,
        storage,
        television,
    });

    crate::account::init(state);
    crate::audio::use_badges(api);
    #[cfg(windows)]
    crate::updater::use_updates();
    rsx! {
        document::Title { "Koma | Watch anime, track every episode" }
        document::Link { rel: "preconnect", href: "https://fonts.googleapis.com" }
        document::Link { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "true" }
        document::Link { rel: "preconnect", href: "https://s4.anilist.co" }
        document::Link { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" }
        document::Style { {include_str!("../../public/css/koma.css")} }
        document::Style { {include_str!("../../public/css/tv.css")} }
        document::Style { {include_str!("../assets/rust.css")} }
        Shell {}
        {update_dialog()}
    }
}

fn update_dialog() -> Element {
    #[cfg(windows)]
    return rsx! { crate::updater::UpdateDialog {} };
    #[cfg(not(windows))]
    rsx! {}
}

#[component]
fn Shell() -> Element {
    let context = use_context::<AppContext>();
    crate::integrations::use_integrations();
    #[cfg(not(target_os = "android"))]
    {
        let window = dioxus::desktop::use_window();
        #[cfg(windows)]
        use_tray(context);
        let mut resized = use_signal(|| None);
        dioxus::desktop::use_wry_event_handler(move |event, _| {
            if let dioxus::desktop::tao::event::Event::WindowEvent {
                event: dioxus::desktop::WindowEvent::Resized(size), ..
            } = event {
                resized.set(Some(*size));
            }
        });
        use_resource(move || {
            let size = resized();
            let window = window.clone();
            async move {
                let Some(size) = size else { return };
                tokio::time::sleep(std::time::Duration::from_millis(180)).await;
                if window.fullscreen().is_some() || size.width == 0 || size.height == 0 { return; }
                let logical = size.to_logical::<u32>(window.scale_factor());
                crate::resume::update(|state| {
                    state.maximized = window.is_maximized();
                    if !state.maximized { state.size = Some((logical.width, logical.height)); }
                });
            }
        });
    }
    // WebView2 fills its client area. The host window must cover the taskbar too.
    #[cfg(not(target_os = "android"))]
    use_future(|| async {
        let window = dioxus::desktop::window();
        let mut events = document::eval(r#"
            const sync = () => dioxus.send(!!document.fullscreenElement ||
                !!document.querySelector('#koma-player[data-window-full]'));
            document.addEventListener('fullscreenchange', sync);
            window.addEventListener('koma:window-full', sync);
            await dioxus.recv();
        "#);
        let mut restore_maximized = false;
        while let Ok(full) = events.recv::<bool>().await {
            if window.fullscreen().is_some() == full {
                continue;
            }
            if full {
                // A maximized frameless window keeps the work-area client height on Windows.
                restore_maximized = cfg!(windows) && window.is_maximized();
                crate::resume::update(|state| {
                    state.maximized = window.is_maximized();
                    state.fullscreen = matches!(state.route, Some(Route::Watch { .. }));
                });
                if restore_maximized {
                    window.set_maximized(false);
                }
            } else {
                crate::resume::update(|state| state.fullscreen = false);
            }
            window.set_fullscreen(full);
            if !full && restore_maximized {
                window.set_maximized(true);
                restore_maximized = false;
            }
        }
    });
    use_effect(|| {
        document::eval(&include_str!("../../public/js/scrollbar.js").replace(
            "export function initScrollbar()",
            "initScrollbar(); function initScrollbar()",
        ));
        document::eval(include_str!("../assets/shell.js"));
    });
    let mut notices = context.state;
    use_resource(move || {
        let notice = notices.read().notice.clone();
        async move {
            if notice.is_some() {
                tokio::time::sleep(std::time::Duration::from_millis(2600)).await;
                notices.write().notice = None;
            }
        }
    });
    let route = context.state.read().route.clone();
    let immersive = matches!(route, Route::Reader(_)) || (context.television && route.immersive());
    use_effect(move || {
        let route = context.state.read().route.clone();
        let hero = matches!(
            &route,
            Route::Home | Route::Anime(_) | Route::AnimeTab(_, _) | Route::MangaDetail(_)
        );
        let reader = matches!(&route, Route::Reader(_));
        let television = context.television;
        let android = cfg!(target_os = "android");
        let desktop = !television && !android;
        document::eval(&format!(
            "const h=document.documentElement;h.classList.toggle('has-hero',{hero});h.classList.toggle('manga-reader-open',{reader});h.classList.toggle('tv',{television});h.classList.toggle('android',{android});h.classList.toggle('in-app',{desktop});"
        ));
    });
    use_effect(move || {
        document::eval(
            r#"if(!window.komaRustImages){window.komaRustImages=true;const settle=e=>{if(e.target instanceof HTMLImageElement&&e.target.classList.contains('fade'))e.target.classList.add('loaded');};document.addEventListener('load',settle,true);document.addEventListener('error',settle,true);document.querySelectorAll('img.fade').forEach(i=>{if(i.complete)i.classList.add('loaded');});}"#,
        );
    });
    use_effect(move || {
        let theme = context.state.read().saved.settings.theme.clone();
        let reduce_motion = context.state.read().saved.settings.reduce_motion;
        document::eval(&format!(
            "const h=document.documentElement;h.dataset.theme={theme:?};h.classList.toggle('no-motion',{reduce_motion});"
        ));
    });
    // Discord Rich Presence for the rest of the app. The watch view reports the
    // episode it is playing; every other route reports where the viewer is.
    let mut last_presence = use_signal(|| String::new());
    use_effect(move || {
        let route = context.state.read().route.clone();
        let enabled = context.state.read().saved.settings.discord_presence;
        let key = if !enabled {
            "off"
        } else {
            match &route {
                Route::Watch { .. } => "watch",
                Route::Reader(_) | Route::Manga | Route::MangaDetail(_) => "manga",
                Route::Browse(_) => "browse",
                Route::Anime(_) | Route::AnimeTab(_, _) => "anime",
                Route::Latest => "latest",
                Route::Schedule => "schedule",
                Route::Library | Route::Downloads => "library",
                Route::Stats => "stats",
                Route::Home => "home",
            }
        };
        if last_presence.peek().as_str() == key {
            return;
        }
        last_presence.set(key.to_owned());
        let api = context.api;
        let label = match key {
            "off" => "",
            "watch" => return,
            "manga" => "Reading manga",
            "browse" => "Browsing anime",
            "anime" => "Viewing an anime",
            "latest" => "Checking the latest releases",
            "schedule" => "Checking the schedule",
            "library" => "In their library",
            "stats" => "Viewing stats",
            _ => "Browsing anime",
        };
        spawn(async move {
            if key == "off" {
                crate::presence::clear(api).await;
            } else {
                crate::presence::push(api, crate::presence::browsing(label)).await;
            }
        });
    });
    rsx! {
        div { class: "rust-app",
            a { class: "skip", href: "#app", "Skip to content" }
            if !immersive {
                if context.television { TvNavigation {} } else { Navigation {} }
            }
            main { id: "app", tabindex: "-1", {render_route(route)} }
            Footer {}
            div { class: if context.state.read().notice.is_some() { "toast show" } else { "toast" }, id: "toast", role: "status", aria_live: "polite",
                if let Some(notice) = context.state.read().notice.clone() { crate::icons::Icon { name: "check" } span { {notice} } }
            }
            if context.state.read().menu_open { MenuDialog {} }
            if context.state.read().account_open { crate::account::AccountDialog {} }
            if context.state.read().settings_open { views::SettingsDialog {} }
            crate::download::DownloadDialog {}
        }
    }
}

#[cfg(windows)]
static SHOW: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// One Koma per user. A window hidden in the tray keeps Koma running, so opening
/// it again shows that window. A second copy would hold the installed files open
/// where neither the viewer nor an update can see it.
#[cfg(windows)]
pub fn claim_instance() -> bool {
    use windows_sys::{
        Win32::{
            Foundation::{CloseHandle, ERROR_ALREADY_EXISTS, GetLastError},
            System::Threading::{CreateEventW, INFINITE, SetEvent, WaitForSingleObject},
            UI::WindowsAndMessaging::{ASFW_ANY, AllowSetForegroundWindow},
        },
        w,
    };
    unsafe {
        let event = CreateEventW(std::ptr::null(), 0, 0, w!("Local\\KomaRustShow"));
        if event.is_null() {
            return true;
        }
        if GetLastError() == ERROR_ALREADY_EXISTS {
            AllowSetForegroundWindow(ASFW_ANY);
            SetEvent(event);
            CloseHandle(event);
            return false;
        }
        let event = event as usize;
        std::thread::spawn(move || {
            while WaitForSingleObject(event as _, INFINITE) == 0 {
                SHOW.notify_one();
            }
        });
    }
    true
}

#[cfg(windows)]
fn tray_action(id: &str, handle: &dioxus::desktop::DesktopContext) {
    match id {
        "koma-open" => {
            handle.set_visible(true);
            handle.set_minimized(false);
            handle.set_focus();
        }
        "koma-quit" => {
            // Close the captured window directly: a hidden window must still
            // exit the event loop instead of being hidden again.
            handle.set_close_behavior(dioxus::desktop::WindowCloseBehaviour::WindowCloses);
            handle.close();
        }
        _ => (),
    }
}

#[cfg(windows)]
fn use_tray(context: AppContext) {
    use dioxus::desktop::{self, WindowCloseBehaviour, trayicon::{Icon, TrayIconBuilder, menu::{Menu, MenuItem}}};
    let tray = use_hook(|| {
        let menu = Menu::new();
        let open = MenuItem::with_id("koma-open", "Show Koma", true, None);
        let quit = MenuItem::with_id("koma-quit", "Quit Koma", true, None);
        menu.append_items(&[&open, &quit]).ok()?;
        let image = image::load_from_memory(include_bytes!("../../assets/icon-256.png")).ok()?.into_rgba8();
        let icon = Icon::from_rgba(image.to_vec(), image.width(), image.height()).ok()?;
        TrayIconBuilder::new().with_tooltip("Koma").with_icon(icon).with_menu(Box::new(menu))
            .with_menu_on_left_click(false).build().ok()
    });
    let window = desktop::use_window();
    // Dioxus installs muda's one-shot menu-event cell for the menubar receiver
    // before its tray receiver runs, so tray menu clicks arrive as MudaMenuEvent
    // rather than TrayMenuEvent. Listen to both so Show and Quit always work.
    let menu_handle = window.clone();
    desktop::use_muda_event_handler(move |event| tray_action(event.id.as_ref(), &menu_handle));
    let tray_handle = window.clone();
    desktop::use_tray_menu_event_handler(move |event| tray_action(event.id.as_ref(), &tray_handle));
    let show_handle = window.clone();
    use_future(move || {
        let handle = show_handle.clone();
        async move {
            loop {
                SHOW.notified().await;
                tray_action("koma-open", &handle);
            }
        }
    });
    let hide = use_memo(move || context.state.read().saved.settings.close_to_tray);
    use_effect(move || {
        let enabled = hide() && tray.as_ref().is_some_and(|icon| icon.set_visible(true).is_ok());
        if !enabled && let Some(icon) = &tray { let _ = icon.set_visible(false); }
        window.set_close_behavior(if enabled { WindowCloseBehaviour::WindowHides } else { WindowCloseBehaviour::WindowCloses });
    });
}

#[cfg(windows)]
pub(crate) fn quit() {
    let window = dioxus::desktop::window();
    window.set_close_behavior(dioxus::desktop::WindowCloseBehaviour::WindowCloses);
    window.close();
}

fn render_route(route: Route) -> Element {
    match route {
        Route::Home => rsx! { views::Home {} },
        Route::Browse(options) => rsx! { views::Browse { key: "{options:?}", options } },
        Route::Manga => rsx! { views::Manga {} },
        Route::Latest => rsx! { views::Latest {} },
        Route::Schedule => rsx! { views::Schedule {} },
        Route::Library => rsx! { views::Library {} },
        Route::Downloads => rsx! { views::Downloads {} },
        Route::Stats => rsx! { views::Stats {} },
        Route::Anime(id) => rsx! { views::AnimeDetails { key: "anime-{id}", id } },
        Route::AnimeTab(id, tab) => {
            rsx! { views::AnimeDetails { key: "anime-{id}", id, initial_tab: tab } }
        }
        Route::MangaDetail(id) => rsx! { views::MangaDetails { id } },
        Route::Reader(id) => rsx! { views::MangaReader { id } },
        Route::Watch {
            anime_id,
            episode,
            at,
        } => rsx! { views::Watch { key: "{anime_id}-{episode}", anime_id, episode, at } },
    }
}
