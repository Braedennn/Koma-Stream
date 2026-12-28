use crate::{
    app::{AppContext, Route},
    components::ErrorMessage,
    icons::Icon,
    model::{Media, media_from_value},
};
use chrono::{DateTime, Datelike, Duration, Local, NaiveDate, TimeZone};
use dioxus::prelude::*;
use serde_json::Value;

#[component]
pub fn Schedule() -> Element {
    let context = use_context::<AppContext>();
    let account = use_context::<crate::account::Account>();
    let mut week = use_signal(|| 0_i32);
    let today = Local::now().date_naive();
    let dates = week_dates(week());
    let today_index = dates.iter().position(|date| *date == today);
    let mut day = use_signal(|| today_index.unwrap_or(0));
    let mut mine = use_signal(|| false);
    let alerts = context.state.read().saved.settings.air_notifications;
    let request = use_resource(move || {
        let api = context.api;
        let week = week();
        async move {
            let (start, end) = week_bounds(week);
            api.get(&format!("/api/schedule?from={start}&to={end}"))
                .await
        }
    });
    let timezone = iana_time_zone::get_timezone().unwrap_or_else(|_| "Local time".into());
    let start_label = dates[0].format("%b %d").to_string();
    let end_label = dates[6].format("%b %d").to_string();
    let snapshot = request.read();
    let data = snapshot.as_ref().and_then(|result| result.as_ref().ok());
    let by_day = dates
        .iter()
        .map(|date| schedule_for_day(data, *date, mine(), account))
        .collect::<Vec<_>>();
    let selected = day().min(6);
    let items = &by_day[selected];
    let day_counts = by_day
        .iter()
        .map(|items| {
            format!(
                "{} {}",
                items.len(),
                if items.len() == 1 { "show" } else { "shows" }
            )
        })
        .collect::<Vec<_>>();
    let count_label = if data.is_some() {
        format!(
            "{} {} on {}",
            items.len(),
            if items.len() == 1 {
                "episode"
            } else {
                "episodes"
            },
            dates[selected].format("%A, %B %d")
        )
    } else {
        "Loading…".into()
    };
    rsx! {
        div { class: "page",
            div { class: "page-head",
                div { h1 { "Airing schedule" }, p { "Every episode this week, in your time zone ({timezone})." } }
                div { class: "week-nav",
                    button { class: "icon-btn", disabled: week() <= -8, aria_label: "Previous week", onclick: move |_| { week -= 1; day.set(0); }, Icon { name: "left" } }
                    strong { "{start_label} – {end_label}" }
                    button { class: "icon-btn", disabled: week() >= 8, aria_label: "Next week", onclick: move |_| { week += 1; day.set(0); }, Icon { name: "right" } }
                    if week() != 0 { button { class: "btn btn-ghost btn-sm", onclick: move |_| { week.set(0); day.set(week_dates(0).iter().position(|date|*date==today).unwrap_or(0)); }, "This week" } }
                }
            }
            div { class: "days", role: "tablist", aria_label: "Day",
                for (index, date) in dates.iter().enumerate() {
                    button { class: if Some(index) == today_index { "day-btn today" } else { "day-btn" }, r#type: "button", role: "tab", "data-day": index, aria_selected: selected == index,
                        onclick: move |_| day.set(index),
                        small { {day_label(index, today_index, *date)} }
                        b { "{date.day()}" }
                        span { class: "n", if data.is_some() { {day_counts[index].clone()} } else { " " } }
                    }
                }
            }
            div { class: "sched-tools",
                span { id: "count", {count_label} }
                label { class: "switch", input { r#type: "checkbox", id: "mine", checked: mine(), onchange: move |event| mine.set(event.checked()) }, span { class: "knob" }, "Only my list" }
                label { class: "switch", input { r#type: "checkbox", id: "airnotify", checked: alerts, onchange: move |event| { let enabled = event.checked(); if enabled {document::eval("window.Notification?.requestPermission?.()");} context.update_saved(|saved| saved.settings.air_notifications = enabled); } }, span { class: "knob" }, "Desktop alerts" }
            }
            div { class: "slots", id: "slots",
                if let Some(Err(error)) = snapshot.as_ref() {
                    ErrorMessage { message: error.to_string() }
                } else if data.is_none() {
                    for _ in 0..6 { div { class: "sk", style: "height:96px" } }
                } else if items.is_empty() {
                    div { class: "empty-state",
                        div { class: "bubble", Icon { name: "calendar" } }
                        h2 { if mine() { "Nothing from your list" } else { "Nothing airs this day" } }
                        p { if mine() { "None of the shows on your list air on this day. Turn off “Only my list” to see everything." } else { "Pick another day, or check next week." } }
                    }
                } else {
                    for (index, (entry, airing, local)) in items.iter().enumerate() {
                        ScheduleSlot { entry: (*entry).clone(), airing: *airing, local: *local, index }
                    }
                }
            }
        }
    }
}

type DayItems = Vec<(Value, i64, DateTime<Local>)>;

fn schedule_for_day(
    data: Option<&Value>,
    date: NaiveDate,
    mine: bool,
    account: crate::account::Account,
) -> DayItems {
    let Some(data) = data else {
        return Vec::new();
    };
    data.get("schedules")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|entry| {
            !mine
                || entry
                    .get("media")
                    .and_then(|media| media.get("id"))
                    .and_then(Value::as_i64)
                    .is_some_and(|id| account.library.read().in_library(id))
        })
        .filter_map(|entry| {
            let airing = entry.get("airingAt").and_then(Value::as_i64)?;
            let local = Local.timestamp_opt(airing, 0).single()?;
            (local.date_naive() == date).then_some((entry.clone(), airing, local))
        })
        .collect()
}

#[component]
fn ScheduleSlot(entry: Value, airing: i64, local: DateTime<Local>, index: usize) -> Element {
    let context = use_context::<AppContext>();
    let media = entry
        .get("media")
        .and_then(media_from_value)
        .unwrap_or_default();
    let episode = entry.get("episode").and_then(Value::as_u64).unwrap_or(1) as u32;
    let now = Local::now().timestamp();
    let minutes = (airing - now) / 60;
    let aired = airing <= now;
    let in_list = use_context::<crate::account::Account>().library.read().in_library(media.id);
    let destination = if aired {
        Route::Watch {
            anime_id: media.id,
            episode: 0, // the viewer's own next one, not the newest
            at: None,
        }
    } else {
        Route::Anime(media.id)
    };
    let href = destination.href();
    let time_label = local.format("%I:%M %p").to_string();
    let time_label = time_label.trim_start_matches('0').to_owned();
    let image = media
        .cover_image
        .medium
        .clone()
        .or_else(|| media.cover_image.large.clone())
        .unwrap_or_default();
    let episode_label = episode_text(&media, episode, in_list);
    let pill_class = if aired {
        "pill done"
    } else if minutes < 180 {
        "pill soon"
    } else {
        "pill up"
    };
    let pill = if aired {
        "Aired".into()
    } else {
        relative_time(airing - now)
    };
    let delay = index.min(12) * 35;
    rsx! {
        a { class: if in_list { "slot mine" } else { "slot" }, href, style: "animation-delay:{delay}ms", onclick: move |event| { event.prevent_default(); context.navigate(destination.clone()); },
            time { datetime: local.to_rfc3339(), {time_label} }
            img { class: "fade loaded", src: image, alt: "", loading: "lazy", decoding: "async" }
            span { b { {media.name().to_owned()} } small { {episode_label} } }
            span { class: pill_class, {pill} }
        }
    }
}

fn episode_text(media: &Media, episode: u32, in_list: bool) -> String {
    let mut label = format!("Episode {episode}");
    if let Some(total) = media.episodes {
        label.push_str(&format!(" of {total}"));
    }
    if in_list {
        label.push_str(" · In your list");
    }
    label
}

fn relative_time(seconds: i64) -> String {
    let minutes = (seconds as f64 / 60.0).round() as i64;
    if minutes <= 0 {
        return "Aired".into();
    }
    if minutes < 60 {
        return format!("In {minutes}m");
    }
    if minutes < 1440 {
        return format!("In {}h {}m", minutes / 60, minutes % 60);
    }
    let days = (minutes as f64 / 1440.0).round() as i64;
    format!("In {days} day{}", if days == 1 { "" } else { "s" })
}

fn day_label(index: usize, today_index: Option<usize>, date: NaiveDate) -> String {
    if Some(index) == today_index {
        "Today".into()
    } else {
        date.format("%a").to_string()
    }
}

fn week_dates(offset: i32) -> Vec<NaiveDate> {
    let today = Local::now().date_naive();
    let monday = today - Duration::days(today.weekday().num_days_from_monday() as i64)
        + Duration::weeks(offset as i64);
    (0..7).map(|day| monday + Duration::days(day)).collect()
}

fn week_bounds(offset: i32) -> (i64, i64) {
    let dates = week_dates(offset);
    let start = Local
        .from_local_datetime(&dates[0].and_hms_opt(0, 0, 0).unwrap())
        .single()
        .map(|date| date.timestamp())
        .unwrap_or_default();
    let end = Local
        .from_local_datetime(&(dates[6] + Duration::days(1)).and_hms_opt(0, 0, 0).unwrap())
        .single()
        .map(|date| date.timestamp())
        .unwrap_or_default();
    (start, end)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn week_has_seven_consecutive_days() {
        for offset in -8..=8 {
            let dates = week_dates(offset);
            assert_eq!(dates.len(), 7);
            assert_eq!(dates[0].weekday(), chrono::Weekday::Mon);
            assert_eq!((dates[6] - dates[0]).num_days(), 6);
        }
    }

    #[test]
    fn countdowns_match_the_schedule_labels() {
        assert_eq!(relative_time(30 * 60), "In 30m");
        assert_eq!(relative_time(150 * 60), "In 2h 30m");
        assert_eq!(relative_time(2 * 86400), "In 2 days");
    }
}
