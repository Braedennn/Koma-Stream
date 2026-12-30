use crate::{
    api::ApiError,
    app::{AppContext, BrowseOptions, Route},
    components::MediaCard,
    icons::Icon,
    model::{Media, media_list, pretty},
};
use chrono::Datelike;
use dioxus::prelude::*;
use serde_json::Value;
use std::time::{Duration, Instant};

const SEASONS: &[&str] = &["WINTER", "SPRING", "SUMMER", "FALL"];
const FORMATS: &[&str] = &["TV", "TV_SHORT", "MOVIE", "SPECIAL", "OVA", "ONA", "MUSIC"];
const STATUSES: &[&str] = &[
    "RELEASING",
    "FINISHED",
    "NOT_YET_RELEASED",
    "HIATUS",
    "CANCELLED",
];
const SORTS: &[(&str, &str)] = &[
    ("TRENDING_DESC", "Trending"),
    ("SCORE_DESC", "Highest rated"),
    ("START_DATE_DESC", "Newest"),
    ("FAVOURITES_DESC", "Most favourited"),
    ("TITLE_ROMAJI", "Title A–Z"),
];

#[derive(Clone, Debug, Default, PartialEq)]
struct BrowseFilters {
    search: String,
    genre: String,
    tag: String,
    language: String,
    year: String,
    season: String,
    format: String,
    status: String,
    sort: String,
}

impl From<BrowseOptions> for BrowseFilters {
    fn from(options: BrowseOptions) -> Self {
        Self {
            search: options.search,
            genre: options.genre,
            tag: options.tag,
            language: options.language,
            year: options.year,
            season: options.season,
            format: options.format,
            status: options.status,
            sort: (options.sort != "POPULARITY_DESC")
                .then_some(options.sort)
                .unwrap_or_default(),
        }
    }
}

impl BrowseFilters {
    fn query(&self, page: Option<u32>) -> String {
        let mut query = url::form_urlencoded::Serializer::new(String::new());
        for (key, value) in [
            ("search", self.search.trim()),
            ("genre", self.genre.as_str()),
            ("tag", self.tag.as_str()),
            ("lang", self.language.as_str()),
            ("year", self.year.as_str()),
            ("season", self.season.as_str()),
            ("format", self.format.as_str()),
            ("status", self.status.as_str()),
            ("sort", self.sort.as_str()),
        ] {
            if !value.is_empty() {
                query.append_pair(key, value);
            }
        }
        if let Some(page) = page {
            query.append_pair("page", &page.to_string());
        }
        query.finish()
    }

    fn set(&mut self, field: FilterField, value: String) {
        match field {
            FilterField::Genre => self.genre = value,
            FilterField::Tag => self.tag = value,
            FilterField::Language => self.language = value,
            FilterField::Year => self.year = value,
            FilterField::Season => self.season = value,
            FilterField::Format => self.format = value,
            FilterField::Status => self.status = value,
            FilterField::Sort => self.sort = value,
        }
    }

    fn get(&self, field: FilterField) -> &str {
        match field {
            FilterField::Genre => &self.genre,
            FilterField::Tag => &self.tag,
            FilterField::Language => &self.language,
            FilterField::Year => &self.year,
            FilterField::Season => &self.season,
            FilterField::Format => &self.format,
            FilterField::Status => &self.status,
            FilterField::Sort => &self.sort,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum FilterField {
    Genre,
    Tag,
    Language,
    Year,
    Season,
    Format,
    Status,
    Sort,
}

impl FilterField {
    const CHIP_ORDER: &[Self] = &[
        Self::Genre,
        Self::Tag,
        Self::Language,
        Self::Year,
        Self::Season,
        Self::Format,
        Self::Status,
    ];
}

#[derive(Clone, Debug)]
enum ClearFilter {
    All,
    Search,
    Field(FilterField),
    Tag(String),
}

#[derive(Clone, Debug)]
struct CatalogState {
    media: Vec<Media>,
    next_page: u32,
    has_next: bool,
    total: String,
    loading: bool,
    settled: bool,
    error: Option<ApiError>,
    append_error: bool,
}

impl Default for CatalogState {
    fn default() -> Self {
        Self {
            media: Vec::new(),
            next_page: 1,
            has_next: false,
            total: String::new(),
            loading: true,
            settled: false,
            error: None,
            append_error: false,
        }
    }
}

#[derive(Clone, Copy)]
struct BrowseController {
    context: AppContext,
    input: Signal<String>,
    filters: Signal<BrowseFilters>,
    results: Signal<CatalogState>,
    requests: Signal<u64>,
    typing: Signal<u64>,
}

impl BrowseController {
    fn search(mut self, value: String) {
        self.input.set(value);
        let revision = {
            let mut typing = self.typing;
            let next = typing() + 1;
            typing.set(next);
            next
        };
        spawn(async move {
            tokio::time::sleep(Duration::from_millis(400)).await;
            if (self.typing)() == revision {
                self.apply();
            }
        });
    }

    fn change(mut self, field: FilterField, value: String) {
        self.filters.write().set(field, value);
        self.apply();
    }

    fn clear(mut self, target: ClearFilter) {
        let mut filters = self.filters.read().clone();
        match target {
            ClearFilter::All => {
                self.input.set(String::new());
                let sort = filters.sort.clone();
                filters = BrowseFilters {
                    sort,
                    ..BrowseFilters::default()
                };
            }
            ClearFilter::Search => {
                self.input.set(String::new());
                filters.search.clear();
            }
            ClearFilter::Field(field) => filters.set(field, String::new()),
            ClearFilter::Tag(tag) => {
                let tags = split_tags(&filters.tag)
                    .into_iter()
                    .filter(|value| value != &tag)
                    .collect::<Vec<_>>();
                filters.tag = tags.join(",");
            }
        }
        self.filters.set(filters);
        self.apply();
    }

    fn apply(mut self) {
        let next_revision = (self.typing)() + 1;
        self.typing.set(next_revision);
        let mut filters = self.filters.read().clone();
        filters.search = self.input.read().trim().to_owned();
        self.filters.set(filters.clone());

        let query = filters.query(None);
        let path = if query.is_empty() {
            "/browse".to_owned()
        } else {
            format!("/browse?{query}")
        };
        let path = serde_json::to_string(&path).unwrap_or_else(|_| "\"/browse\"".into());
        document::eval(&format!(
            "history.replaceState(history.state,'',{path});dispatchEvent(new Event('koma:url'));"
        ));
        self.begin_load(true);
    }

    fn begin_load(self, reset: bool) {
        spawn(async move { self.load(reset).await });
    }

    async fn load(mut self, reset: bool) {
        if !reset {
            let state = self.results.read();
            if state.loading || !state.has_next {
                return;
            }
        }

        let request = {
            let mut requests = self.requests;
            let next = requests() + 1;
            requests.set(next);
            next
        };
        let filters = self.filters.read().clone();
        let page = {
            let mut results = self.results.write();
            results.loading = true;
            results.error = None;
            results.append_error = false;
            if reset {
                results.media.clear();
                results.next_page = 1;
                results.has_next = false;
                results.settled = false;
            }
            results.next_page
        };
        let api = self.context.api.clone();
        let response = api
            .get(&format!("/api/browse?{}", filters.query(Some(page))))
            .await;

        if (self.requests)() != request {
            return;
        }
        match response {
            Ok(data) => {
                let incoming = media_list(&data, "media");
                let info = data.get("pageInfo").cloned().unwrap_or(Value::Null);
                let total = total_label(&info, &filters.language);
                let has_next = info
                    .get("hasNextPage")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let next_page = info
                    .get("next")
                    .and_then(Value::as_u64)
                    .and_then(|value| u32::try_from(value).ok())
                    .unwrap_or(page.saturating_add(1));
                let mut results = self.results.write();
                if reset {
                    results.media = incoming;
                } else {
                    results.media.extend(incoming);
                }
                results.total = total;
                results.has_next = has_next;
                results.next_page = next_page;
                results.loading = false;
                results.settled = true;
                results.error = None;
                results.append_error = false;
            }
            Err(error) => {
                let mut results = self.results.write();
                results.loading = false;
                results.settled = true;
                if reset {
                    results.error = Some(error);
                    results.has_next = false;
                } else {
                    results.append_error = true;
                }
            }
        }
    }
}

#[component]
pub fn Browse(options: BrowseOptions) -> Element {
    let context = use_context::<AppContext>();
    let initial = BrowseFilters::from(options);
    let input = use_signal(|| initial.search.clone());
    let filters = use_signal(|| initial);
    let results = use_signal(CatalogState::default);
    let requests = use_signal(|| 0_u64);
    let typing = use_signal(|| 0_u64);
    let mut open_select = use_signal(|| None::<String>);
    let controller = BrowseController {
        context,
        input,
        filters,
        results,
        requests,
        typing,
    };
    use_future(move || async move { controller.load(true).await });

    let genre_request = use_resource(move || {
        let api = context.api.clone();
        async move { api.get("/api/genres").await }
    });
    let tag_request = use_resource(move || {
        let api = context.api.clone();
        async move { api.get("/api/tags").await }
    });

    let active = controller.filters.read().clone();
    let catalog = controller.results.read().clone();
    let search_value = controller.input.read().clone();
    let heading = heading_for(&active);
    let opened = open_select.read().clone();

    let selected_tags = split_tags(&active.tag);
    let genre_options = metadata_options(
        &genre_request,
        "genres",
        std::slice::from_ref(&active.genre),
    );
    let tag_options = metadata_options(&tag_request, "tags", &selected_tags);
    let language_options = raw_options(&[("sub", "Subbed"), ("dub", "Dubbed")]);
    let this_year = chrono::Local::now().year();
    let years = (1960..=this_year + 1)
        .rev()
        .map(|year| SelectOption::new(year.to_string(), year.to_string()))
        .collect::<Vec<_>>();
    let season_options = pretty_options(SEASONS);
    let format_options = pretty_options(FORMATS);
    let status_options = pretty_options(STATUSES);
    let sort_options = SORTS
        .iter()
        .map(|(value, label)| SelectOption::new(*value, *label))
        .collect::<Vec<_>>();
    let sort_any = if active.search.is_empty() {
        "Most popular"
    } else {
        "Best match"
    };

    let genre_label = option_label(&genre_options, &active.genre);
    let language_label = option_label(&language_options, &active.language);
    let season_label = option_label(&season_options, &active.season);
    let format_label = option_label(&format_options, &active.format);
    let status_label = option_label(&status_options, &active.status);
    let has_active = !active.search.is_empty()
        || FilterField::CHIP_ORDER
            .iter()
            .any(|field| !active.get(*field).is_empty());

    rsx! {
        document::Title { "{heading} | Koma" }
        div { class: "page", id: "browse-page",
            div { class: "page-head",
                div {
                    h1 { "{heading}" }
                    p { "Filter by genre, tags, season, format and more. Results load as you scroll." }
                }
            }
            form {
                class: "filter-bar",
                role: "search",
                aria_label: "Filter anime",
                onmounted: move |_| init_outside_close(),
                onsubmit: move |event| {
                    event.prevent_default();
                    controller.apply();
                },
                label { class: "field",
                    Icon { name: "search" }
                    span { class: "sr", "Title" }
                    input {
                        name: "search",
                        r#type: "search",
                        value: "{search_value}",
                        placeholder: "Search titles",
                        autocomplete: "off",
                        oninput: move |event| controller.search(event.value()),
                    }
                }
                BrowseSelect {
                    name: "genre",
                    label: "Genre",
                    value: active.genre.clone(),
                    options: genre_options.clone(),
                    any: "Any",
                    open: opened.as_deref() == Some("genre"),
                    on_open: move |open| update_open(open_select, "genre", open),
                    on_change: move |value| controller.change(FilterField::Genre, value),
                }
                BrowseSelect {
                    name: "tag",
                    label: "Tags",
                    value: active.tag.clone(),
                    options: tag_options.clone(),
                    any: "Any",
                    find: true,
                    multi: true,
                    open: opened.as_deref() == Some("tag"),
                    on_open: move |open| update_open(open_select, "tag", open),
                    on_change: move |value| controller.change(FilterField::Tag, value),
                }
                BrowseSelect {
                    name: "lang",
                    label: "Language",
                    value: active.language.clone(),
                    options: language_options.clone(),
                    any: "Any",
                    open: opened.as_deref() == Some("lang"),
                    on_open: move |open| update_open(open_select, "lang", open),
                    on_change: move |value| controller.change(FilterField::Language, value),
                }
                BrowseSelect {
                    name: "year",
                    label: "Year",
                    value: active.year.clone(),
                    options: years.clone(),
                    any: "Any",
                    open: opened.as_deref() == Some("year"),
                    on_open: move |open| update_open(open_select, "year", open),
                    on_change: move |value| controller.change(FilterField::Year, value),
                }
                BrowseSelect {
                    name: "season",
                    label: "Season",
                    value: active.season.clone(),
                    options: season_options.clone(),
                    any: "Any",
                    open: opened.as_deref() == Some("season"),
                    on_open: move |open| update_open(open_select, "season", open),
                    on_change: move |value| controller.change(FilterField::Season, value),
                }
                BrowseSelect {
                    name: "format",
                    label: "Format",
                    value: active.format.clone(),
                    options: format_options.clone(),
                    any: "Any",
                    open: opened.as_deref() == Some("format"),
                    on_open: move |open| update_open(open_select, "format", open),
                    on_change: move |value| controller.change(FilterField::Format, value),
                }
                BrowseSelect {
                    name: "status",
                    label: "Status",
                    value: active.status.clone(),
                    options: status_options.clone(),
                    any: "Any",
                    open: opened.as_deref() == Some("status"),
                    on_open: move |open| update_open(open_select, "status", open),
                    on_change: move |value| controller.change(FilterField::Status, value),
                }
                BrowseSelect {
                    name: "sort",
                    label: "Sort",
                    value: active.sort.clone(),
                    options: sort_options.clone(),
                    any: sort_any,
                    align: "right",
                    open: opened.as_deref() == Some("sort"),
                    on_open: move |open| update_open(open_select, "sort", open),
                    on_change: move |value| controller.change(FilterField::Sort, value),
                }
                button {
                    id: "browse-close-selects",
                    r#type: "button",
                    hidden: true,
                    onclick: move |_| open_select.set(None),
                }
            }
            div { class: "active-filters", aria_live: "polite",
                span { class: "total", "{catalog.total}" }
                if !active.search.is_empty() {
                    FilterChip {
                        label: format!("“{}”", active.search),
                        clear: "search",
                        on_clear: move |_| controller.clear(ClearFilter::Search),
                    }
                }
                if !active.genre.is_empty() {
                    FilterChip {
                        label: genre_label,
                        clear: "genre",
                        on_clear: move |_| controller.clear(ClearFilter::Field(FilterField::Genre)),
                    }
                }
                for tag in selected_tags.clone() {
                    FilterChip {
                        key: "tag-{tag}",
                        label: option_label(&tag_options, &tag),
                        clear: "tag:{tag}",
                        on_clear: move |_| controller.clear(ClearFilter::Tag(tag.clone())),
                    }
                }
                if !active.language.is_empty() {
                    FilterChip {
                        label: language_label,
                        clear: "lang",
                        on_clear: move |_| controller.clear(ClearFilter::Field(FilterField::Language)),
                    }
                }
                if !active.year.is_empty() {
                    FilterChip {
                        label: active.year.clone(),
                        clear: "year",
                        on_clear: move |_| controller.clear(ClearFilter::Field(FilterField::Year)),
                    }
                }
                if !active.season.is_empty() {
                    FilterChip {
                        label: season_label,
                        clear: "season",
                        on_clear: move |_| controller.clear(ClearFilter::Field(FilterField::Season)),
                    }
                }
                if !active.format.is_empty() {
                    FilterChip {
                        label: format_label,
                        clear: "format",
                        on_clear: move |_| controller.clear(ClearFilter::Field(FilterField::Format)),
                    }
                }
                if !active.status.is_empty() {
                    FilterChip {
                        label: status_label,
                        clear: "status",
                        on_clear: move |_| controller.clear(ClearFilter::Field(FilterField::Status)),
                    }
                }
                if has_active {
                    button {
                        class: "clear",
                        r#type: "button",
                        "data-clear": "all",
                        onclick: move |_| controller.clear(ClearFilter::All),
                        "Clear all"
                    }
                }
            }
            div { class: "grid", id: "grid",
                if catalog.loading && !catalog.settled {
                    for _ in 0..12 {
                        SkeletonBrowseCard {}
                    }
                } else if let Some(error) = catalog.error.clone() {
                    BrowseError {
                        error,
                        on_retry: move |_| controller.begin_load(true),
                    }
                } else if catalog.media.is_empty() && catalog.settled {
                    div { class: "empty-state",
                        div { class: "bubble", Icon { name: "search" } }
                        h2 { "No anime match" }
                        p {
                            if active.language == "dub" {
                                "No dubbed titles here yet — try another filter."
                            } else {
                                "Try removing a filter or searching a shorter title."
                            }
                        }
                    }
                } else {
                    for media in catalog.media.clone() {
                        MediaCard { key: "{media.id}", media }
                    }
                }
            }
            div {
                class: "sentinel",
                onmounted: move |_| init_infinite_scroll(),
            }
            button {
                class: "btn btn-ghost more",
                id: "browse-more",
                r#type: "button",
                hidden: !catalog.has_next || catalog.loading,
                onclick: move |_| controller.begin_load(false),
                if catalog.append_error { "Loading failed. Try again" } else { "Load more" }
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct SelectOption {
    value: String,
    label: String,
}

impl SelectOption {
    pub(crate) fn new(value: impl Into<String>, label: impl Into<String>) -> Self {
        Self {
            value: value.into(),
            label: label.into(),
        }
    }
}

#[component]
pub(crate) fn BrowseSelect(
    name: String,
    label: String,
    value: String,
    options: Vec<SelectOption>,
    any: String,
    #[props(default)] find: Option<bool>,
    #[props(default)] align: String,
    #[props(default)] multi: bool,
    #[props(default)] required: bool,
    open: bool,
    on_open: EventHandler<bool>,
    on_change: EventHandler<String>,
) -> Element {
    let find = find.unwrap_or(options.len() > 12);
    let mut find_query = use_signal(String::new);
    let mut active = use_signal(|| None::<usize>);
    let mut typed = use_signal(|| (String::new(), Instant::now()));
    let select_name = name.clone();
    let id = use_signal(move || format!("browse-select-{select_name}"))();
    let selected = split_tags(&value);
    let all_options = if multi || required {
        options.clone()
    } else {
        std::iter::once(SelectOption::new("", any))
            .chain(options.iter().cloned())
            .collect::<Vec<_>>()
    };
    let current = if multi {
        SelectOption::default()
    } else {
        all_options
            .iter()
            .find(|option| option.value == value)
            .cloned()
            .unwrap_or_else(|| all_options[0].clone())
    };
    let root_value = if multi {
        selected.join(",")
    } else {
        current.value.clone()
    };
    let query = find_query.read().clone();
    let visible = visible_indices(&all_options, &query);
    let mut class = String::from("select");
    if multi {
        class.push_str(" multi");
    }
    if (multi && !selected.is_empty()) || (!multi && !required && !value.is_empty()) {
        class.push_str(" set");
    }
    if !align.is_empty() {
        class.push(' ');
        class.push_str(&align);
    }
    if open {
        class.push_str(" open");
    }
    let menu_label = label.clone();
    let filter_label = label.to_lowercase();
    let placeholder = format!("Any {}", label.to_lowercase());

    let toggle_options = all_options.clone();
    let toggle_current = current.value.clone();
    let toggle_id = id.clone();
    let remove_value = value.clone();
    let key_options = all_options.clone();
    let key_visible = visible.clone();
    let key_current = current.value.clone();
    let key_value = value.clone();
    let key_id = id.clone();
    let find_options = all_options.clone();
    let find_id = id.clone();

    rsx! {
        div {
            class,
            id: id.clone(),
            "data-name": name,
            "data-value": root_value,
            "data-multi": if multi { "true" } else { "" },
            onkeydown: move |event| {
                if !open {
                    if matches!(event.key(), Key::ArrowDown | Key::ArrowUp) {
                        event.prevent_default();
                        find_query.set(String::new());
                        active.set(initial_active(&key_options, &key_current, multi));
                        on_open.call(true);
                        focus_select_menu(&key_id);
                    }
                    return;
                }
                match event.key() {
                    Key::ArrowDown | Key::ArrowUp => {
                        event.prevent_default();
                        let down = event.key() == Key::ArrowDown;
                        let position = active()
                            .and_then(|index| key_visible.iter().position(|candidate| *candidate == index));
                        let next = match (position, down) {
                            (Some(position), true) => (position + 1).min(key_visible.len().saturating_sub(1)),
                            (Some(position), false) => position.saturating_sub(1),
                            _ => 0,
                        };
                        active.set(key_visible.get(next).copied());
                        scroll_active_option(&key_id);
                    }
                    Key::Home if !find => {
                        event.prevent_default();
                        active.set(key_visible.first().copied());
                        scroll_active_option(&key_id);
                    }
                    Key::End if !find => {
                        event.prevent_default();
                        active.set(key_visible.last().copied());
                        scroll_active_option(&key_id);
                    }
                    Key::Enter => {
                        event.prevent_default();
                        if let Some(option) = active().and_then(|index| key_options.get(index)) {
                            pick_option(
                                option.value.clone(),
                                multi,
                                &key_value,
                                &key_current,
                                on_change,
                                on_open,
                                find_query,
                                active,
                                &key_id,
                            );
                        }
                    }
                    Key::Escape => {
                        event.prevent_default();
                        close_select(on_open, find_query, active, &key_id, true);
                    }
                    Key::Tab => close_select(on_open, find_query, active, &key_id, false),
                    Key::Character(character) if !find && character.chars().count() == 1 => {
                        let now = Instant::now();
                        let mut prefix = typed();
                        if now.duration_since(prefix.1) > Duration::from_millis(700) {
                            prefix.0.clear();
                        }
                        prefix.0.push_str(&character);
                        prefix.1 = now;
                        let needle = prefix.0.to_lowercase();
                        typed.set(prefix);
                        let next = key_visible.iter().copied().find(|index| {
                            key_options[*index].label.to_lowercase().starts_with(&needle)
                        });
                        if next.is_some() {
                            active.set(next);
                            scroll_active_option(&key_id);
                        }
                    }
                    _ => {}
                }
            },
            button {
                r#type: "button",
                class: "select-btn",
                aria_haspopup: "listbox",
                aria_expanded: open,
                onclick: move |_| {
                    if open {
                        close_select(on_open, find_query, active, &toggle_id, true);
                    } else {
                        find_query.set(String::new());
                        active.set(initial_active(&toggle_options, &toggle_current, multi));
                        on_open.call(true);
                        focus_select_menu(&toggle_id);
                    }
                },
                small { "{label}" }
                span { class: "val",
                    if multi {
                        if selected.is_empty() {
                            span { class: "ph", "{placeholder}" }
                        } else {
                            for tag in selected.clone() {
                                SelectedTag {
                                    key: "{tag}",
                                    value: tag.clone(),
                                    label: option_label(&options, &tag),
                                    all_values: remove_value.clone(),
                                    on_change,
                                }
                            }
                        }
                    } else {
                        "{current.label}"
                    }
                }
                Icon { name: "down" }
            }
            div {
                class: "select-menu",
                role: "listbox",
                aria_multiselectable: if multi { "true" } else { "" },
                aria_label: menu_label,
                tabindex: "-1",
                if find {
                    div { class: "select-find",
                        input {
                            r#type: "text",
                            placeholder: "Filter {filter_label}",
                            aria_label: "Filter {label}",
                            autocomplete: "off",
                            value: "{query}",
                            oninput: move |event| {
                                let query = event.value();
                                active.set(visible_indices(&find_options, &query).first().copied());
                                find_query.set(query);
                                scroll_active_option(&find_id);
                            },
                        }
                    }
                }
                for (index, option) in all_options.iter().cloned().enumerate() {
                    SelectOptionRow {
                        key: "{option.value}-{index}",
                        id: "{id}-opt-{index}",
                        menu_id: id.clone(),
                        index,
                        option: option.clone(),
                        selected: if multi { selected.contains(&option.value) } else { option.value == current.value },
                        active: active() == Some(index),
                        hidden: !visible.contains(&index),
                        multi,
                        value: value.clone(),
                        current: current.value.clone(),
                        on_change,
                        on_open,
                        find_query,
                        active_signal: active,
                        on_hover: move |index| active.set(Some(index)),
                    }
                }
                div { class: "opt-empty", hidden: !visible.is_empty(), "No matches" }
            }
        }
    }
}

impl Default for SelectOption {
    fn default() -> Self {
        Self::new("", "")
    }
}

#[component]
fn SelectOptionRow(
    id: String,
    menu_id: String,
    index: usize,
    option: SelectOption,
    selected: bool,
    active: bool,
    hidden: bool,
    multi: bool,
    value: String,
    current: String,
    on_change: EventHandler<String>,
    on_open: EventHandler<bool>,
    find_query: Signal<String>,
    active_signal: Signal<Option<usize>>,
    on_hover: EventHandler<usize>,
) -> Element {
    rsx! {
        div {
            id,
            class: if active { "opt active" } else { "opt" },
            role: "option",
            "data-value": option.value.clone(),
            aria_selected: selected,
            hidden,
            onclick: move |_| pick_option(
                option.value.clone(),
                multi,
                &value,
                &current,
                on_change,
                on_open,
                find_query,
                active_signal,
                &menu_id,
            ),
            onmousemove: move |_| on_hover.call(index),
            span { "{option.label}" }
            Icon { name: "check" }
        }
    }
}

#[component]
fn SelectedTag(
    value: String,
    label: String,
    all_values: String,
    on_change: EventHandler<String>,
) -> Element {
    rsx! {
        span { class: "sel-chip", "data-val": value.clone(),
            "{label}"
            i {
                role: "button",
                tabindex: "-1",
                aria_label: "Remove",
                onclick: move |event| {
                    event.stop_propagation();
                    let tags = split_tags(&all_values)
                        .into_iter()
                        .filter(|tag| tag != &value)
                        .collect::<Vec<_>>();
                    on_change.call(tags.join(","));
                },
                Icon { name: "x" }
            }
        }
    }
}

#[component]
fn FilterChip(label: String, clear: String, on_clear: EventHandler<()>) -> Element {
    rsx! {
        button {
            class: "chip-x",
            r#type: "button",
            "data-clear": clear,
            onclick: move |_| on_clear.call(()),
            "{label}"
            Icon { name: "x" }
        }
    }
}

#[component]
fn SkeletonBrowseCard() -> Element {
    rsx! {
        div { class: "card", aria_hidden: "true",
            div { class: "sk sk-poster" }
            div { class: "sk sk-line" }
            div { class: "sk sk-line short" }
        }
    }
}

#[component]
fn BrowseError(error: ApiError, on_retry: EventHandler<()>) -> Element {
    let context = use_context::<AppContext>();
    let missing = error.status.is_some_and(|status| status.as_u16() == 404);
    let mut message = if missing {
        "It may have been removed from AniList, or the link is wrong.".to_owned()
    } else {
        error.message.clone()
    };
    if !missing && error.status.is_some_and(|status| status.as_u16() == 429) {
        message.push_str(" AniList is busy right now; wait a few seconds.");
    }
    rsx! {
        div { class: "err", role: "alert",
            div { class: "bubble", Icon { name: if missing { "search" } else { "alert" } } }
            h2 { if missing { "We couldn’t find that anime" } else { "Something didn’t load" } }
            p { "{message}" }
            if missing {
                a {
                    class: "btn btn-primary",
                    href: "/browse",
                    onclick: move |event| {
                        event.prevent_default();
                        context.navigate(Route::Browse(BrowseOptions::default()));
                    },
                    Icon { name: "search" }
                    "Browse anime"
                }
            } else {
                button {
                    class: "btn btn-primary",
                    r#type: "button",
                    onclick: move |_| on_retry.call(()),
                    "Try again"
                }
            }
        }
    }
}

fn update_open(mut open: Signal<Option<String>>, name: &str, expanded: bool) {
    if expanded {
        open.set(Some(name.to_owned()));
    } else if open.read().as_deref() == Some(name) {
        open.set(None);
    }
}

fn pick_option(
    picked: String,
    multi: bool,
    value: &str,
    current: &str,
    on_change: EventHandler<String>,
    on_open: EventHandler<bool>,
    find_query: Signal<String>,
    active: Signal<Option<usize>>,
    id: &str,
) {
    if multi {
        let mut selected = split_tags(value);
        if !selected.contains(&picked) {
            selected.push(picked);
            on_change.call(selected.join(","));
        }
        return;
    }
    if picked != current {
        on_change.call(picked);
    }
    close_select(on_open, find_query, active, id, true);
}

fn close_select(
    on_open: EventHandler<bool>,
    mut find_query: Signal<String>,
    mut active: Signal<Option<usize>>,
    id: &str,
    focus: bool,
) {
    find_query.set(String::new());
    active.set(None);
    on_open.call(false);
    if focus {
        let id = serde_json::to_string(&format!("{id} .select-btn")).unwrap_or_default();
        let _ = id;
        let selector = serde_json::to_string(&format!("#{id} .select-btn")).unwrap_or_default();
        document::eval(
            &r#"setTimeout(()=>{document.querySelector(__SELECTOR__)?.focus({preventScroll:true});},0)"#
                .replace("__SELECTOR__", &selector),
        );
    }
}

fn initial_active(options: &[SelectOption], current: &str, multi: bool) -> Option<usize> {
    let selected = split_tags(current);
    options
        .iter()
        .position(|option| {
            if multi {
                selected.contains(&option.value)
            } else {
                option.value == current
            }
        })
        .or((!options.is_empty()).then_some(0))
}

fn visible_indices(options: &[SelectOption], query: &str) -> Vec<usize> {
    let query = query.to_lowercase();
    options
        .iter()
        .enumerate()
        .filter(|(_, option)| option.label.to_lowercase().contains(&query))
        .map(|(index, _)| index)
        .collect()
}

fn focus_select_menu(id: &str) {
    let id = serde_json::to_string(id).unwrap_or_else(|_| "\"\"".into());
    document::eval(
        &r#"setTimeout(()=>{const e=document.getElementById(__ID__);if(!e)return;const m=e.querySelector('.select-menu');e.classList.remove('flip');if(m.getBoundingClientRect().right>document.documentElement.clientWidth-8)e.classList.add('flip');if(document.documentElement.classList.contains('tv')){e.querySelector('.select-btn').focus({preventScroll:true});return;}(e.querySelector('.select-find input')||m).focus({preventScroll:true});},0)"#
            .replace("__ID__", &id),
    );
}

fn scroll_active_option(id: &str) {
    let id = serde_json::to_string(id).unwrap_or_else(|_| "\"\"".into());
    document::eval(
        &r#"setTimeout(()=>{const m=document.getElementById(__ID__)?.querySelector('.select-menu');const o=m?.querySelector('.opt.active');if(!m||!o)return;const mr=m.getBoundingClientRect(),r=o.getBoundingClientRect();if(r.top<mr.top)m.scrollTop-=mr.top-r.top;else if(r.bottom>mr.bottom)m.scrollTop+=r.bottom-mr.bottom;},0)"#
            .replace("__ID__", &id),
    );
}

pub(super) fn init_outside_close() {
    document::eval(
        r#"(() => {
            window.__komaBrowseOutside?.abort();
            const close = document.getElementById('browse-close-selects');
            if (!close) return;
            const controller = window.__komaBrowseOutside = new AbortController();
            document.addEventListener('pointerdown', event => {
                if (!close.isConnected) return controller.abort();
                if (!event.target.closest('.filter-bar .select')) close.click();
            }, { signal: controller.signal });
        })()"#,
    );
}

fn init_infinite_scroll() {
    document::eval(
        r#"(()=>{window.__komaBrowseObserver?.disconnect();const sentinel=document.querySelector('#browse-page .sentinel');if(!sentinel)return;const observer=new IntersectionObserver(([entry])=>{if(!sentinel.isConnected){observer.disconnect();return;}const more=document.getElementById('browse-more');if(entry.isIntersecting&&more&&!more.hidden&&!more.disabled)more.click();},{rootMargin:'900px 0px'});window.__komaBrowseObserver=observer;observer.observe(sentinel);})()"#,
    );
}

fn heading_for(filters: &BrowseFilters) -> String {
    if !filters.search.is_empty() {
        format!("Results for “{}”", filters.search)
    } else if !filters.genre.is_empty() {
        format!("{} anime", filters.genre)
    } else if !filters.tag.is_empty() {
        format!("{} anime", filters.tag)
    } else if !filters.season.is_empty() && !filters.year.is_empty() {
        format!("{} {}", pretty(&filters.season), filters.year)
    } else if filters.sort == "TRENDING_DESC" {
        "Trending".into()
    } else if filters.sort == "SCORE_DESC" {
        "Top rated".into()
    } else {
        "Browse anime".into()
    }
}

pub(super) fn metadata_options(
    request: &Resource<Result<Value, ApiError>>,
    key: &str,
    fallback: &[String],
) -> Vec<SelectOption> {
    let snapshot = request.read();
    let values = match snapshot.as_ref() {
        Some(Ok(data)) => data
            .get(key)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(ToOwned::to_owned)
            .collect::<Vec<_>>(),
        _ => fallback.to_vec(),
    };
    values
        .into_iter()
        .map(|value| SelectOption::new(value.clone(), value))
        .collect()
}

fn raw_options(options: &[(&str, &str)]) -> Vec<SelectOption> {
    options
        .iter()
        .map(|(value, label)| SelectOption::new(*value, *label))
        .collect()
}

fn pretty_options(options: &[&str]) -> Vec<SelectOption> {
    options
        .iter()
        .map(|value| SelectOption::new(*value, pretty(value)))
        .collect()
}

fn option_label(options: &[SelectOption], value: &str) -> String {
    options
        .iter()
        .find(|option| option.value == value)
        .map(|option| option.label.clone())
        .unwrap_or_else(|| value.to_owned())
}

fn split_tags(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .collect()
}

fn total_label(info: &Value, language: &str) -> String {
    if let Some(total) = info
        .get("total")
        .and_then(Value::as_u64)
        .filter(|total| *total > 0)
    {
        format!("{} titles", grouped_number(total))
    } else {
        match language {
            "dub" => "English dub only".into(),
            "sub" => "Japanese subtitles".into(),
            _ => String::new(),
        }
    }
}

fn grouped_number(value: u64) -> String {
    let digits = value.to_string();
    let mut output = String::with_capacity(digits.len() + digits.len() / 3);
    for (index, character) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index) % 3 == 0 {
            output.push(',');
        }
        output.push(character);
    }
    output
}
