use crate::{
    app::{AppContext, Route},
    components::{ErrorMessage, Loading},
    icons::Icon,
    model::{pretty, string_at},
};
use dioxus::prelude::*;
use serde_json::{Value, json};

const SOURCES: [(&str, &str); 4] = [
    ("auto", "Automatic"), ("mangadex", "MangaDex"), ("weebcentral", "WeebCentral"), ("atsumaru", "Atsumaru"),
];

pub(super) fn chosen_source(context: AppContext, id: &str) -> String {
    context.state.peek().saved.settings.manga_sources.get(id).cloned().unwrap_or_else(|| "auto".into())
}

#[component]
pub fn MangaDetails(id: String) -> Element {
    let context = use_context::<AppContext>();
    let source = use_signal(|| chosen_source(context, &id));
    let request = use_resource(move || {
        let api = context.api;
        let id = id.clone();
        let source = source();
        async move {
            let manga = api.get(&format!("/api/manga/{id}")).await?;
            let feed = api
                .get(&format!("/api/manga/{id}/chapters?source={source}"))
                .await
                .unwrap_or_else(|_| json!({ "chapters": [] }));
            Ok::<Value, crate::api::ApiError>(json!({ "manga": manga, "feed": feed }))
        }
    });
    let oldest_first = use_signal(|| true);
    let snapshot = request.read();
    match &*snapshot {
        None => rsx! { Loading { label: "Opening manga…" } },
        Some(Err(error)) => rsx! { ErrorMessage { message: error.to_string() } },
        Some(Ok(data)) => render_details(context, data, oldest_first, source),
    }
}

fn render_details(context: AppContext, data: &Value, mut oldest_first: Signal<bool>, mut source: Signal<String>) -> Element {
    let manga = &data["manga"];
    let id = string_at(manga, &["id"]).unwrap_or_default();
    let title = string_at(manga, &["title"]).unwrap_or_else(|| "Untitled manga".into());
    let description = string_at(manga, &["description"])
        .unwrap_or_default()
        .replace("\n\n", " ")
        .replace('\n', " ");
    let cover = string_at(manga, &["cover"]).map(|path| context.api.absolute(&path));
    let chapters = data["feed"]
        .get("chapters")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let saved = context.state.read().saved.reading.get(&id).cloned();
    let resume = saved.as_ref().and_then(|progress| chapters.iter().find(|chapter| string_at(chapter, &["id"]).as_deref() == Some(&progress.chapter_id)).cloned())
        .or_else(|| saved.as_ref().map(|progress| json!({ "id": progress.chapter_id, "chapter": progress.chapter, "title": "" })));
    let start = resume.clone().or_else(|| chapters.last().cloned());
    let tags = manga
        .get("tags")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .take(6)
        .map(ToOwned::to_owned)
        .collect::<Vec<_>>();
    let mut ordered = chapters.clone();
    if oldest_first() {
        ordered.reverse();
    }
    rsx! {
        section { class: "d-hero",
            div { class: "d-backdrop cover",
                if let Some(cover) = &cover { img { class: "d-fill", src: "{cover}", alt: "" } }
            }
            div { class: "d-head",
                div { class: "d-poster",
                    if let Some(cover) = &cover { img { src: "{cover}", alt: "Cover of {title}" } }
                }
                div { class: "d-info",
                    nav { class: "crumbs", aria_label: "Breadcrumb",
                        a { href: "/manga", onclick: move |event| { event.prevent_default(); context.navigate(Route::Manga); }, "Manga" }
                        Icon { name: "right" }
                        span { {title.clone()} }
                    }
                    h1 { {title.clone()} }
                    if let Some(alternate) = string_at(manga, &["altTitle"]) { p { class: "d-alt", {alternate} } }
                    div { class: "chips",
                        span { class: "chip", "Manga" }
                        if let Some(status) = string_at(manga, &["status"]) { span { class: "chip", {pretty(&status)} } }
                        if let Some(year) = manga.get("year").and_then(Value::as_i64) { span { class: "chip", "{year}" } }
                        if let Some(chapter) = string_at(manga, &["lastChapter"]) { span { class: "chip", "Chapter {chapter}" } }
                        for tag in tags { span { class: "chip", {tag} } }
                    }
                    if !description.is_empty() { p { class: "d-syn clamp", {description} } }
                    div { class: "d-actions",
                        if let Some(start) = &start {
                            button { class: "btn btn-primary", onclick: {
                                let chapter_id = string_at(start, &["id"]).unwrap_or_default();
                                move |_| context.navigate(Route::Reader(chapter_id.clone()))
                            }, if resume.is_some() { "Continue reading" } else { "Start reading" } }
                        }
                        span { class: "chip", "{chapters.len()} chapters" }
                    }
                }
            }
        }
        section { class: "panel manga-details-panel",
            div { class: "manga-chapters-head",
                div { h2 { "Chapters" }, p { "English chapters available to read in Koma." } }
                div { class: "manga-chapters-tools",
                select { class: "btn btn-ghost btn-sm", aria_label: "Chapter source", onchange: move |event| {
                    let (id, value) = (id.clone(), event.value());
                    source.set(value.clone());
                    context.update_saved(move |saved| {
                        saved.settings.manga_sources.remove(&id);
                        if value != "auto" { saved.settings.manga_sources.insert(id, value); }
                    });
                }, for (value, label) in SOURCES { option { value, selected: source() == value, "{label}" } } }
                button { class: "btn btn-ghost btn-sm", onclick: move |_| oldest_first.toggle(), if oldest_first() { "Newest first" } else { "Oldest first" } }
                }
            }
            if ordered.is_empty() {
                div { class: "empty-state", h2 { "No English chapters here" }, p { "No English chapters are available to read from this source yet." } }
            } else {
                div { class: "manga-chapter-list", for chapter in ordered {
                    {chapter_row(context, &chapter, saved.as_ref().map(|entry| entry.chapter_id.as_str()))}
                } }
            }
        }
    }
}

fn chapter_row(context: AppContext, chapter: &Value, current: Option<&str>) -> Element {
    let id = string_at(chapter, &["id"]).unwrap_or_default();
    let number = string_at(chapter, &["chapter"]).unwrap_or_else(|| "?".into());
    let title = string_at(chapter, &["title"]).unwrap_or_else(|| "Untitled chapter".into());
    let group = string_at(chapter, &["group"]).unwrap_or_default();
    let pages = chapter
        .get("pages")
        .and_then(Value::as_u64)
        .unwrap_or_default();
    let class_name = if current == Some(id.as_str()) {
        "manga-chapter current"
    } else {
        "manga-chapter"
    };
    rsx! {
        button { class: class_name, onclick: move |_| context.navigate(Route::Reader(id.clone())),
            span { class: "manga-chapter-number", "Chapter {number}" }
            span { class: "manga-chapter-name", {title} if !group.is_empty() { small { {group} } } }
            span { class: "manga-chapter-pages", if pages > 0 { "{pages} pages" } else { "" } }
            span { class: "manga-chapter-state", Icon { name: "right" } }
        }
    }
}
