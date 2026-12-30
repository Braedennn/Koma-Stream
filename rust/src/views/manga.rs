use super::browse::{BrowseSelect, SelectOption, init_outside_close, metadata_options};
use crate::{
    app::AppContext,
    components::{ErrorMessage, Loading, MangaCardView, PageHead, Rail},
    icons::Icon,
    model::MangaCard,
};
use dioxus::prelude::*;
use serde_json::{Value, json};

#[component]
pub fn Manga() -> Element {
    let context = use_context::<AppContext>();
    let mut input = use_signal(|| context.state.read().manga_search.clone());
    let mut search = use_signal(|| context.state.read().manga_search.clone());
    let mut sort = use_signal(String::new);
    let mut tag = use_signal(String::new);
    let mut open_select = use_signal(|| "");
    let mut pages = use_signal(|| 1_u32);
    let request = use_resource(move || {
        let api = context.api.clone();
        let base = api.base().to_owned();
        let search = search();
        let sort = sort();
        let tag = tag();
        let pages = pages();
        async move { load_pages(&api, &base, &search, &tag, &sort, pages).await }
    });
    let tags = use_resource(move || {
        let api = context.api.clone();
        async move { api.get("/api/manga/tags").await }
    });
    let mut saved = context
        .state
        .read()
        .saved
        .reading
        .values()
        .filter(|entry| !entry.completed)
        .cloned()
        .collect::<Vec<_>>();
    saved.sort_by_key(|entry| std::cmp::Reverse(entry.updated_at));
    saved.truncate(12);
    let heading = if search().is_empty() {
        "Manga".to_owned()
    } else {
        format!("Manga results for “{}”", search())
    };
    rsx! {
        div { class: "page manga-catalogue",
            PageHead { title: heading, subtitle: "Browse and read manga, with progress kept on this device." }
            if !saved.is_empty() && search().is_empty() && tag().is_empty() {
                section { class: "manga-continue", id: "manga-continue", aria_label: "Continue reading",
                    div { class: "row-head", h2 { class: "section-title", "Continue reading" span { "Pick up where you stopped." } } }
                    Rail { id: "manga-continue", for entry in saved {
                        MangaCardView { key: "{entry.manga_id}", manga: MangaCard::from_value(&json!({ "id": entry.manga_id, "title": entry.title, "cover": entry.cover }), context.api.base()), resume: entry }
                    } }
                }
            }
            form { class: "filter-bar", role: "search", aria_label: "Search manga",
                onmounted: move |_| init_outside_close(),
                onsubmit: move |event| { event.prevent_default(); search.set(input().trim().to_owned()); pages.set(1); },
                label { class: "field",
                    Icon { name: "search" }
                    span { class: "sr", "Manga title" }
                    input { r#type: "search", placeholder: "Search manga", maxlength: "100", value: "{input}", oninput: move |event| input.set(event.value()) }
                }
                BrowseSelect {
                    name: "tag",
                    label: "Tags",
                    value: tag(),
                    options: metadata_options(&tags, "tags", &[]),
                    any: "Any",
                    find: true,
                    multi: true,
                    open: open_select() == "tag",
                    on_open: move |open| open_select.set(if open { "tag" } else { "" }),
                    on_change: move |value| { tag.set(value); pages.set(1); },
                }
                BrowseSelect {
                    name: "sort",
                    label: "Sort",
                    value: sort(),
                    options: vec![
                        SelectOption::new("latest", "Latest chapters"),
                        SelectOption::new("updated", "Recently updated"),
                        SelectOption::new("title", "Title A–Z"),
                    ],
                    any: if search().is_empty() { "Most popular" } else { "Best match" },
                    align: "right",
                    open: open_select() == "sort",
                    on_open: move |open| open_select.set(if open { "sort" } else { "" }),
                    on_change: move |value| { sort.set(value); pages.set(1); },
                }
                button { class: "btn btn-primary", r#type: "submit", "Search" }
                button { id: "browse-close-selects", r#type: "button", hidden: true, onclick: move |_| open_select.set("") }
            }
            {render_results(&request, !tag().is_empty(), pages)}
        }
    }
}

fn render_results(
    request: &Resource<Result<Value, crate::api::ApiError>>,
    tagged: bool,
    mut pages: Signal<u32>,
) -> Element {
    let snapshot = request.read();
    match &*snapshot {
        None => rsx! { Loading { label: "Finding manga…" } },
        Some(Err(error)) => rsx! { ErrorMessage { message: error.to_string() } },
        Some(Ok(data)) => {
            let base = use_context::<AppContext>().api.base().to_owned();
            let media = data
                .get("media")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|item| MangaCard::from_value(item, &base))
                .collect::<Vec<_>>();
            let has_next = data
                .pointer("/pageInfo/hasNextPage")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            rsx! {
                if media.is_empty() { div { class: "empty-state", h2 { "No manga match" }, p { if tagged { "Try removing a tag." } else { "Try another title or a shorter search." } } } }
                else { div { class: "grid", for manga in media { MangaCardView { key: "{manga.id}", manga } } } }
                if has_next { div { class: "d-actions", justify_content: "center", margin_top: "28px", button { class: "btn btn-ghost", onclick: move |_| pages += 1, "Load more" } } }
            }
        }
    }
}

async fn load_pages(
    api: &crate::api::ApiClient,
    base: &str,
    search: &str,
    tag: &str,
    sort: &str,
    pages: u32,
) -> Result<Value, crate::api::ApiError> {
    let mut media = Vec::new();
    let mut page_info = Value::Null;
    for page in 1..=pages {
        let mut query = url::form_urlencoded::Serializer::new(String::new());
        if !search.trim().is_empty() {
            query.append_pair("search", search.trim());
        }
        if !tag.is_empty() {
            query.append_pair("tag", tag);
        }
        if !sort.is_empty() {
            query.append_pair("sort", sort);
        }
        query.append_pair("page", &page.to_string());
        let data = api.get(&format!("/api/manga?{}", query.finish())).await?;
        media.extend(
            data.get("media")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default(),
        );
        page_info = data.get("pageInfo").cloned().unwrap_or(Value::Null);
        if !page_info
            .get("hasNextPage")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            break;
        }
    }
    let _ = base;
    Ok(json!({ "media": media, "pageInfo": page_info }))
}
