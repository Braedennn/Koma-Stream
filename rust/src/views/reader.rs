use crate::{
    app::{AppContext, Route},
    components::{ErrorMessage, Loading},
    model::string_at,
    state::{ReaderFit, ReaderMode, ReadingProgress},
};
use dioxus::prelude::*;
use serde_json::{Value, json};
use std::time::{SystemTime, UNIX_EPOCH};

#[component]
pub fn MangaReader(id: String) -> Element {
    let context = use_context::<AppContext>();
    let request_id = id.clone();
    let request = use_resource(move || {
        let api = context.api;
        let id = request_id.clone();
        async move {
            let chapter = api.get(&format!("/api/manga/chapter/{id}")).await?;
            let manga_id =
                string_at(&chapter, &["mangaId"]).ok_or_else(|| crate::api::ApiError {
                    message: "This chapter has no manga details.".into(),
                    status: None,
                    retry_after: None,
                })?;
            let manga = api.get(&format!("/api/manga/{manga_id}")).await?;
            let feed = api
                .get(&format!("/api/manga/{manga_id}/chapters?source={}", super::manga_detail::chosen_source(context, &manga_id)))
                .await
                .unwrap_or_else(|_| json!({ "chapters": [] }));
            Ok::<Value, crate::api::ApiError>(
                json!({ "chapterData": chapter, "manga": manga, "feed": feed }),
            )
        }
    });
    let snapshot = request.read();
    match &*snapshot {
        None => rsx! { Loading { label: "Opening chapter…" } },
        Some(Err(error)) => rsx! { ErrorMessage { message: error.to_string() } },
        Some(Ok(data)) => rsx! { ReaderLoaded { data: data.clone(), chapter_id: id.clone() } },
    }
}

#[component]
fn ReaderLoaded(data: Value, chapter_id: String) -> Element {
    let context = use_context::<AppContext>();
    let chapter_data = &data["chapterData"];
    let manga = &data["manga"];
    let manga_id = string_at(chapter_data, &["mangaId"]).unwrap_or_default();
    let title = string_at(manga, &["title"]).unwrap_or_else(|| "Manga".into());
    let chapter = &chapter_data["chapter"];
    let chapter_number = string_at(chapter, &["chapter"]).unwrap_or_else(|| "?".into());
    let chapter_title = string_at(chapter, &["title"]).unwrap_or_default();
    let total = chapter_data
        .get("pages")
        .and_then(Value::as_u64)
        .unwrap_or(1)
        .max(1) as u32;
    let saved_page = context
        .state
        .read()
        .saved
        .reading
        .values()
        .find(|entry| entry.chapter_id == chapter_id)
        .map(|entry| entry.page)
        .unwrap_or(1);
    let page = use_signal(|| saved_page.clamp(1, total));
    let saved = context.state.read().saved.settings.clone();
    let mut mode = use_signal(|| {
        if context.television {
            ReaderMode::Paged
        } else {
            saved.manga_mode
        }
    });
    let mut fit = use_signal(|| {
        if context.television {
            saved.tv_manga_fit
        } else {
            saved.manga_fit
        }
    });
    let chapters = data["feed"]
        .get("chapters")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let index = chapters
        .iter()
        .position(|entry| string_at(entry, &["id"]).as_deref() == Some(chapter_id.as_str()))
        // Opened from another source than the chosen one: go on from the same chapter number.
        .or_else(|| chapters.iter().position(|entry| string_at(entry, &["chapter"]).is_some_and(|number| number == chapter_number)));
    let newer = index
        .filter(|index| *index > 0)
        .and_then(|index| chapters.get(index - 1))
        .cloned();
    let older = index.and_then(|index| chapters.get(index + 1)).cloned();
    let page_base = string_at(chapter_data, &["pageBase"]).unwrap_or_default();
    let page_base = context.api.absolute(&page_base);
    let title_manga_id = manga_id.clone();
    let end_manga_id = manga_id.clone();
    let previous_data = data.clone();
    let select_data = data.clone();
    let next_data = data.clone();
    let keyboard_data = data.clone();
    let mode_name = if mode() == ReaderMode::Paged {
        "paged"
    } else {
        "continuous"
    };
    let fit_name = if fit() == ReaderFit::Screen {
        "screen"
    } else {
        "width"
    };
    rsx! {
        div { class: "reader-shell", "data-mode": mode_name, "data-fit": fit_name,
            header { class: "reader-toolbar",
                button { class: "reader-title", onclick: move |_| context.navigate(Route::MangaDetail(title_manga_id.clone())),
                    span { "←" }
                    span { b { {title.clone()} } small { "Chapter {chapter_number}" if !chapter_title.is_empty() { " · {chapter_title}" } } }
                }
                div { class: "reader-tools", aria_label: "Reading mode",
                    button { class: "btn btn-ghost btn-sm", aria_pressed: mode() == ReaderMode::Paged, onclick: move |_| {
                        mode.set(ReaderMode::Paged);
                        context.update_saved(|saved| saved.settings.manga_mode = ReaderMode::Paged);
                    }, "Paged" }
                    button { class: "btn btn-ghost btn-sm", aria_pressed: mode() == ReaderMode::Continuous, onclick: move |_| {
                        mode.set(ReaderMode::Continuous);
                        context.update_saved(|saved| saved.settings.manga_mode = ReaderMode::Continuous);
                    }, "Continuous" }
                    if mode() == ReaderMode::Paged {
                        button { class: "btn btn-ghost btn-sm", aria_pressed: fit() == ReaderFit::Screen, onclick: move |_| {
                            fit.set(ReaderFit::Screen);
                            let television = context.television;
                            context.update_saved(move |saved| if television { saved.settings.tv_manga_fit = ReaderFit::Screen } else { saved.settings.manga_fit = ReaderFit::Screen });
                        }, "Fit page" }
                        button { class: "btn btn-ghost btn-sm", aria_pressed: fit() == ReaderFit::Width, onclick: move |_| {
                            fit.set(ReaderFit::Width);
                            let television = context.television;
                            context.update_saved(move |saved| if television { saved.settings.tv_manga_fit = ReaderFit::Width } else { saved.settings.manga_fit = ReaderFit::Width });
                        }, "Fit width" }
                    }
                }
                nav { class: "reader-chapter-nav", aria_label: "Chapter navigation",
                    if let Some(chapter) = &older { ChapterButton { chapter: chapter.clone(), label: "Previous chapter", symbol: "←" } }
                    if let Some(chapter) = &newer { ChapterButton { chapter: chapter.clone(), label: "Next chapter", symbol: "→" } }
                }
            }
            div { class: "reader-page-bar",
                button { class: "icon-btn", disabled: page() <= 1, aria_label: "Previous page", onclick: move |_| set_page(context, page, previous_data.clone(), page() - 1, total), "←" }
                select { aria_label: "Page", value: "{page}", onchange: move |event| {
                    if let Ok(number) = event.value().parse::<u32>() { set_page(context, page, select_data.clone(), number, total); }
                },
                    for number in 1..=total { option { value: "{number}", "Page {number} of {total}" } }
                }
                button { class: "icon-btn", disabled: page() >= total, aria_label: "Next page", onclick: move |_| set_page(context, page, next_data.clone(), page() + 1, total), "→" }
                span { class: "reader-page-status", "{page() * 100 / total}%" }
            }
            div { class: "reader-stage", tabindex: "0", autofocus: true, aria_label: "Manga pages. Use the left and right arrow keys to change pages.",
                onkeydown: move |event| {
                    match event.key() {
                        Key::ArrowLeft if page() > 1 => { event.prevent_default(); set_page(context, page, keyboard_data.clone(), page() - 1, total); }
                        Key::ArrowRight if page() < total => { event.prevent_default(); set_page(context, page, keyboard_data.clone(), page() + 1, total); }
                        _ => {}
                    }
                },
                for number in reader_pages(mode(), page(), total) {
                    figure { class: "reader-page", "data-page": "{number}",
                        if mode() == ReaderMode::Continuous || (number + 1 >= page() && number <= page() + 1) {
                            img { src: "{page_base}{number}", alt: "Chapter {chapter_number}, page {number} of {total}", loading: "lazy" }
                        } else {
                            div { class: "reader-page-placeholder", style: "width:min(720px,90vw);height:70vh;display:grid;place-items:center;color:#777", "Page {number}" }
                        }
                        figcaption { "Page {number}" }
                    }
                }
            }
            footer { class: "reader-end",
                if let Some(chapter) = &newer {
                    p { "Chapter complete" }
                    NextChapterButton { chapter: chapter.clone() }
                } else {
                    button { class: "btn btn-primary", onclick: move |_| context.navigate(Route::MangaDetail(end_manga_id.clone())), "Back to chapters →" }
                }
            }
        }
    }
}

#[component]
fn ChapterButton(chapter: Value, label: String, symbol: String) -> Element {
    let context = use_context::<AppContext>();
    let id = string_at(&chapter, &["id"]).unwrap_or_default();
    rsx! { button { class: "icon-btn", aria_label: label.clone(), title: label, onclick: move |_| context.navigate(Route::Reader(id.clone())), {symbol} } }
}

#[component]
fn NextChapterButton(chapter: Value) -> Element {
    let context = use_context::<AppContext>();
    let id = string_at(&chapter, &["id"]).unwrap_or_default();
    let number = string_at(&chapter, &["chapter"]).unwrap_or_else(|| "?".into());
    rsx! { button { class: "btn btn-primary", onclick: move |_| context.navigate(Route::Reader(id.clone())), "Next: Chapter {number} →" } }
}

fn reader_pages(mode: ReaderMode, page: u32, total: u32) -> Vec<u32> {
    match mode {
        ReaderMode::Paged => vec![page.clamp(1, total)],
        ReaderMode::Continuous => (1..=total).collect(),
    }
}

fn set_page(context: AppContext, mut page: Signal<u32>, data: Value, number: u32, total: u32) {
    let number = number.clamp(1, total);
    page.set(number);
    let chapter_data = &data["chapterData"];
    let chapter = &chapter_data["chapter"];
    let manga_id = string_at(chapter_data, &["mangaId"]).unwrap_or_default();
    let chapter_id = string_at(chapter, &["id"]).unwrap_or_default();
    let entry = ReadingProgress {
        manga_id: manga_id.clone(),
        title: string_at(&data["manga"], &["title"]).unwrap_or_else(|| "Manga".into()),
        cover: string_at(&data["manga"], &["cover"]).unwrap_or_default(),
        chapter_id,
        chapter: string_at(chapter, &["chapter"]).unwrap_or_else(|| "?".into()),
        page: number,
        completed: number == total,
        updated_at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|time| time.as_secs() as i64)
            .unwrap_or_default(),
    };
    context.update_saved(move |saved| {
        saved.reading.insert(manga_id, entry);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paged_reader_only_renders_current_page() {
        assert_eq!(reader_pages(ReaderMode::Paged, 4, 12), vec![4]);
        assert_eq!(reader_pages(ReaderMode::Continuous, 4, 3), vec![1, 2, 3]);
    }
}
