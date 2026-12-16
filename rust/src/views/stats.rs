use crate::{
    app::{AppContext, BrowseOptions, Route},
    components::{ErrorMessage, PageHead},
    icons::Icon,
    model::{Media, media_list},
    state::{EpisodeEvent, PersistentState},
};
use chrono::{DateTime, Datelike, Duration, Local, NaiveDate, TimeZone, Timelike};
use dioxus::prelude::*;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, PartialEq)]
struct BadgeDef {
    id: &'static str,
    icon: &'static str,
    name: &'static str,
    hint: &'static str,
    kind: &'static str,
    target: u32,
}

const BADGES: [BadgeDef; 13] = [
    BadgeDef {
        id: "first",
        icon: "play",
        name: "First Step",
        hint: "Finish your first episode",
        kind: "eps",
        target: 1,
    },
    BadgeDef {
        id: "habit",
        icon: "spark",
        name: "Solid Habit",
        hint: "Finish 25 episodes",
        kind: "eps",
        target: 25,
    },
    BadgeDef {
        id: "century",
        icon: "trophy",
        name: "Century Club",
        hint: "Finish 100 episodes",
        kind: "eps",
        target: 100,
    },
    BadgeDef {
        id: "warm",
        icon: "fire",
        name: "On Fire",
        hint: "Watch on 3 days in a row",
        kind: "streak",
        target: 3,
    },
    BadgeDef {
        id: "week",
        icon: "fire",
        name: "Week Strong",
        hint: "Watch on 7 days in a row",
        kind: "streak",
        target: 7,
    },
    BadgeDef {
        id: "fortnight",
        icon: "fire",
        name: "Fortnight Flame",
        hint: "Watch on 14 days in a row",
        kind: "streak",
        target: 14,
    },
    BadgeDef {
        id: "marathon",
        icon: "clock",
        name: "Marathon",
        hint: "5 episodes in one day",
        kind: "day",
        target: 5,
    },
    BadgeDef {
        id: "blur",
        icon: "skip",
        name: "Blur Vision",
        hint: "10 episodes in one day",
        kind: "day",
        target: 10,
    },
    BadgeDef {
        id: "owl",
        icon: "tv",
        name: "Night Owl",
        hint: "5 episodes between midnight and 5",
        kind: "night",
        target: 5,
    },
    BadgeDef {
        id: "bird",
        icon: "reload",
        name: "Early Bird",
        hint: "5 episodes before breakfast (5–8 am)",
        kind: "morning",
        target: 5,
    },
    BadgeDef {
        id: "genres",
        icon: "grid",
        name: "Genre Explorer",
        hint: "Watch 8 different genres",
        kind: "genres",
        target: 8,
    },
    BadgeDef {
        id: "dub",
        icon: "mic",
        name: "Dub Believer",
        hint: "Finish 10 dubbed episodes",
        kind: "dub",
        target: 10,
    },
    BadgeDef {
        id: "film",
        icon: "film",
        name: "Film Buff",
        hint: "Finish 5 movies",
        kind: "movies",
        target: 5,
    },
];

#[derive(Default)]
struct Computed {
    episodes: u32,
    seconds: f64,
    days_active: usize,
    unique_anime: usize,
    current_streak: u32,
    best_streak: u32,
    by_day: BTreeMap<i32, DayCount>,
    top_genres: Vec<(String, u32)>,
    badges: Vec<BadgeState>,
}

#[derive(Clone, Copy, Default, PartialEq)]
struct DayCount {
    count: u32,
    first_at: i64,
    last_at: i64,
}

#[derive(Clone, PartialEq)]
struct BadgeState {
    def: BadgeDef,
    value: u32,
    unlocked_at: Option<i64>,
}

#[component]
pub fn Stats() -> Element {
    let context = use_context::<AppContext>();
    let request = use_resource(move || {
        let api = context.api;
        let saved = context.state.read().saved.clone();
        async move { load_stats_media(api, &saved).await }
    });
    let saved = context.state.read().saved.clone();
    let snapshot = request.read();
    if let Some(Err(error)) = snapshot.as_ref() {
        return rsx! { ErrorMessage { message: error.to_string() } };
    }
    let Some(result) = snapshot.as_ref() else {
        return rsx! {
            div { class: "sk sk-line", style: "width:28%;height:34px;margin:0 0 18px" }
            div { class: "st-tiles", for _ in 0..4 { div { class: "st-tile", div { class: "sk sk-line" }, div { class: "sk sk-line short" } } } }
            div { class: "stack", div { class: "sk", style: "height:118px" }, div { class: "sk", style: "height:200px" } }
        };
    };
    let media = match result {
        Ok(data) => media_list(data, "media")
            .into_iter()
            .map(|media| (media.id, media))
            .collect::<BTreeMap<_, _>>(),
        Err(_) => BTreeMap::new(),
    };
    let stats = compute_stats(&saved.journal, &media, Local::now());
    if saved.journal.is_empty() {
        return rsx! {
            div { class: "empty-state",
                div { class: "bubble", Icon { name: "bookmark" } }
                h2 { "No stats to show" }
                p { "Koma logs your finished episodes on this device from here on — this page fills up as you watch. Your Library and sync run regardless." }
                a { class: "btn btn-primary", href: "/browse", onclick: move |event| { event.prevent_default(); context.navigate(Route::Browse(BrowseOptions::default())); }, Icon { name: "search" }, "Find something to watch" }
            }
        };
    }
    let hours = stats.seconds / 3600.0;
    let hours_label = if hours >= 0.1 {
        format!("{} h", decimal(hours))
    } else if stats.seconds >= 30.0 {
        format!("{} min", (stats.seconds / 60.0).round() as u64)
    } else {
        "< 1 min".into()
    };
    let rated = saved
        .library
        .iter()
        .filter_map(|(id, entry)| {
            entry
                .score
                .filter(|score| *score > 0)
                .map(|score| (*id, score))
        })
        .collect::<Vec<_>>();
    let rewatches = saved
        .library
        .values()
        .map(|entry| entry.rewatch)
        .sum::<u32>();
    let earned = stats
        .badges
        .iter()
        .filter(|badge| badge.unlocked_at.is_some())
        .count();
    rsx! {
        div { class: "page",
            PageHead { title: "Your stats", subtitle: "Everything here is logged on this device — finished episodes only, so the numbers are honest." }
            div { class: "st-tiles",
                StatTile { value: stats.episodes.to_string(), label: "Episodes finished", sub: format!("{} show{} · {} active day{}", stats.unique_anime, if stats.unique_anime == 1 { "" } else { "s" }, stats.days_active, if stats.days_active == 1 { "" } else { "s" }) }
                StatTile { value: hours_label, label: "Watch time", sub: "counted from completed plays" }
                StatTile { value: stats.current_streak.to_string(), label: "Current streak", sub: if stats.current_streak > 0 { format!("{} in a row", days(stats.current_streak)) } else { "finish an episode today".into() } }
                StatTile { value: stats.best_streak.to_string(), label: "Longest streak", sub: if stats.best_streak == stats.current_streak && stats.best_streak > 0 { "current run leads".into() } else { format!("{} in a row", days(stats.best_streak)) } }
            }
            div { class: "stack",
                section {
                    h2 { class: "section-title", "Watch log" span { "last 12 weeks" } }
                    Heatmap { by_day: stats.by_day.clone() }
                    div { class: "hm-legend", span { "less" }, i { class: "hm hm0" }, i { class: "hm hm1" }, i { class: "hm hm2" }, i { class: "hm hm3" }, i { class: "hm hm4" }, span { "more" } }
                }
                section {
                    h2 { class: "section-title", "Genres you lean into" }
                    if stats.top_genres.is_empty() {
                        p { class: "st-mute", "Genre data isn't available for your shows right now." }
                    } else {
                        div { class: "gb-list", for (index, (genre, count)) in stats.top_genres.iter().enumerate() {
                            div { class: "gb-row", span { {genre.clone()} }, i { style: "width:{count * 100 / stats.top_genres[0].1}%" }, b { "{count}" }, if index == 0 { em { "top" } } }
                        } }
                    }
                }
                if !rated.is_empty() || rewatches > 0 { TakesSection { saved: saved.clone(), media: media.clone(), rated, rewatches } }
                section {
                    h2 { class: "section-title", "Badges" span { "{earned} of {BADGES.len()} earned" } }
                    div { class: "badge-grid", for badge in stats.badges { BadgeCard { badge } } }
                }
            }
        }
    }
}

#[component]
fn StatTile(value: String, label: String, sub: String) -> Element {
    rsx! { div { class: "st-tile", b { {value} }, span { {label} }, small { {sub} } } }
}

#[component]
fn Heatmap(by_day: BTreeMap<i32, DayCount>) -> Element {
    let today = Local::now().date_naive();
    let start = today - Duration::days(83);
    let pad = start.weekday().num_days_from_monday() as usize;
    rsx! {
        div { class: "heatmap",
            for row in 0..pad { span { class: "hm hm-pad", style: "grid-row:{row + 1};grid-column:1" } }
            for index in 0..84 {
                {
                    let date = start + Duration::days(index);
                    let key = day_key(date);
                    let count = by_day.get(&key).map(|day| day.count).unwrap_or(0);
                    let row = date.weekday().num_days_from_monday() as usize + 1;
                    let column = (pad + index as usize) / 7 + 1;
                    let level = count.min(4);
                    let title = format!("{key}: {count} episode{}", if count == 1 { "" } else { "s" });
                    rsx! { span { class: "hm hm{level}", style: "grid-row:{row};grid-column:{column}", title } }
                }
            }
        }
    }
}

#[component]
fn TakesSection(
    saved: PersistentState,
    media: BTreeMap<i64, Media>,
    mut rated: Vec<(i64, u8)>,
    rewatches: u32,
) -> Element {
    rated.sort_by(|(left_id, left), (right_id, right)| right.cmp(left).then(left_id.cmp(right_id)));
    let average =
        rated.iter().map(|(_, score)| *score as f64).sum::<f64>() / rated.len().max(1) as f64;
    let average_label = if rated.is_empty() {
        "—".into()
    } else {
        format!("{average:.1}")
    };
    let rated_count = rated.len();
    let rated_label = format!("show{} rated", if rated_count == 1 { "" } else { "s" });
    let rewatch_label = format!("rewatch{} logged", if rewatches == 1 { "" } else { "es" });
    let top_rewatch = saved
        .library
        .iter()
        .filter(|(_, entry)| entry.rewatch > 0)
        .max_by_key(|(_, entry)| entry.rewatch)
        .map(|(id, entry)| (*id, entry.rewatch));
    rsx! {
        section {
            h2 { class: "section-title", "My takes" span { "your own ratings, private to this device" } }
            div { class: "take-grid",
                div { class: "take-stat", b { {average_label} }, span { "average of your scores" } }
                div { class: "take-stat", b { "{rated_count}" }, span { {rated_label} } }
                div { class: "take-stat", b { "{rewatches}" }, span { {rewatch_label} } }
            }
            if !rated.is_empty() {
                div { class: "tk-list", for (id, score) in rated.into_iter().take(6) { TakeLink { id, name: media_name(&media, id), score } } }
            }
            if let Some((id, count)) = top_rewatch {
                a { class: "tk-rew", href: "/anime/{id}",
                    span { class: "lead", Icon { name: "reload" } }
                    span { class: "lbl", b { "Most rewatched" }, span { {media_name(&media, id)} } }
                    b { class: "n", "{count}×" }
                }
            }
        }
    }
}

#[component]
fn TakeLink(id: i64, name: String, score: u8) -> Element {
    let context = use_context::<AppContext>();
    rsx! { a { class: "tk-row", href: "/anime/{id}", onclick: move |event| { event.prevent_default(); context.navigate(Route::Anime(id)); }, span { {name} }, b { Icon { name: "star" }, "{score}" small { "/10" } } } }
}

#[component]
fn BadgeCard(badge: BadgeState) -> Element {
    let unlocked = badge.unlocked_at.is_some();
    let unlocked_label = badge
        .unlocked_at
        .and_then(local_millis)
        .map(|date| date.format("%b %d").to_string())
        .unwrap_or_default();
    let percent = (badge.value as f64 / badge.def.target as f64 * 100.0)
        .round()
        .min(100.0);
    rsx! {
        div { class: if unlocked { "badge got" } else { "badge" },
            span { class: "b-i", Icon { name: badge.def.icon } }
            b { {badge.def.name} }
            small { {badge.def.hint} }
            if badge.unlocked_at.is_some() {
                em { "Unlocked {unlocked_label}" }
            } else {
                div { class: "b-bar", i { style: "width:{percent}%" } }
                small { class: "b-side", "{badge.value} / {badge.def.target}" }
            }
        }
    }
}

fn compute_stats(
    events: &[EpisodeEvent],
    media: &BTreeMap<i64, Media>,
    now: DateTime<Local>,
) -> Computed {
    let mut events = events.to_vec();
    events.sort_by_key(|event| event.at);
    let mut result = Computed::default();
    let mut opened = BTreeMap::new();
    let mut ids = BTreeSet::new();
    let mut genres = BTreeMap::<String, u32>::new();
    let mut counters = BTreeMap::<&str, u32>::new();
    for event in &events {
        result.episodes += 1;
        ids.insert(event.id);
        if event.audio == "dub" {
            *counters.entry("dub").or_default() += 1;
        }
        if let Some(duration) = event
            .dur
            .filter(|duration| *duration > 0.0 && *duration < 86400.0)
        {
            result.seconds += duration;
        }
        let local = local_millis(event.at);
        let hour = local.map(|date| date.hour()).unwrap_or(12);
        if hour < 5 {
            *counters.entry("night").or_default() += 1;
        } else if hour < 8 {
            *counters.entry("morning").or_default() += 1;
        }
        if let Some(meta) = media.get(&event.id) {
            if meta.format.as_deref() == Some("MOVIE") {
                *counters.entry("movies").or_default() += 1;
            }
            for genre in &meta.genres {
                *genres.entry(genre.clone()).or_default() += 1;
            }
        }
        let key = local.map(|date| day_key(date.date_naive())).unwrap_or(0);
        let day = result.by_day.entry(key).or_insert(DayCount {
            count: 0,
            first_at: event.at,
            last_at: event.at,
        });
        day.count += 1;
        day.last_at = event.at;
        unlock(&mut opened, "eps", result.episodes, event.at);
        for kind in ["dub", "movies", "night", "morning"] {
            unlock(
                &mut opened,
                kind,
                counters.get(kind).copied().unwrap_or(0),
                event.at,
            );
        }
        unlock(&mut opened, "genres", genres.len() as u32, event.at);
    }
    result.days_active = result.by_day.len();
    result.unique_anime = ids.len();
    let days = result
        .by_day
        .iter()
        .filter(|(key, _)| **key > 0)
        .collect::<Vec<_>>();
    let mut run = 0_u32;
    let mut previous: Option<NaiveDate> = None;
    let max_day = days.iter().map(|(_, day)| day.count).max().unwrap_or(0);
    let mut max_day_recorded = false;
    for (key, day) in &days {
        let date = date_key(**key);
        run = if previous
            .and_then(|previous| date.map(|date| date == previous + Duration::days(1)))
            .unwrap_or(false)
        {
            run + 1
        } else {
            1
        };
        previous = date;
        result.best_streak = result.best_streak.max(run);
        unlock(&mut opened, "streak", run, day.first_at);
        if day.count == max_day && !max_day_recorded {
            unlock(&mut opened, "day", day.count, day.last_at);
            max_day_recorded = true;
        }
    }
    if let Some((last_key, _)) = days.last() {
        let today = now.date_naive();
        let last = date_key(**last_key);
        if last == Some(today) || last == Some(today - Duration::days(1)) {
            result.current_streak = 1;
            for pair in days.windows(2).rev() {
                if date_key(*pair[0].0).and_then(|previous| {
                    date_key(*pair[1].0).map(|next| next == previous + Duration::days(1))
                }) == Some(true)
                {
                    result.current_streak += 1;
                } else {
                    break;
                }
            }
        }
    }
    let mut top_genres = genres.into_iter().collect::<Vec<_>>();
    top_genres.sort_by(|(left_name, left), (right_name, right)| {
        right.cmp(left).then(left_name.cmp(right_name))
    });
    result.top_genres = top_genres.into_iter().take(8).collect();
    result.badges = BADGES
        .into_iter()
        .map(|def| {
            let value = match def.kind {
                "eps" => result.episodes,
                "streak" => result.best_streak,
                "day" => max_day,
                "genres" => result.top_genres.len().min(8) as u32,
                kind => counters.get(kind).copied().unwrap_or(0),
            };
            BadgeState {
                def,
                value,
                unlocked_at: opened.get(def.id).copied(),
            }
        })
        .collect();
    result
}

fn unlock(opened: &mut BTreeMap<&'static str, i64>, kind: &str, value: u32, at: i64) {
    for badge in BADGES
        .iter()
        .filter(|badge| badge.kind == kind && value >= badge.target)
    {
        opened.entry(badge.id).or_insert(at);
    }
}

fn day_key(date: NaiveDate) -> i32 {
    date.year() * 10000 + date.month() as i32 * 100 + date.day() as i32
}
fn date_key(key: i32) -> Option<NaiveDate> {
    NaiveDate::from_ymd_opt(key / 10000, (key / 100 % 100) as u32, (key % 100) as u32)
}
fn local_millis(at: i64) -> Option<DateTime<Local>> {
    Local.timestamp_millis_opt(at).single()
}
fn days(count: u32) -> String {
    format!("{count} day{}", if count == 1 { "" } else { "s" })
}
fn decimal(value: f64) -> String {
    if value.fract() == 0.0 {
        format!("{value:.0}")
    } else {
        format!("{value:.1}")
    }
}
fn media_name(media: &BTreeMap<i64, Media>, id: i64) -> String {
    media
        .get(&id)
        .map(|media| media.name().to_owned())
        .unwrap_or_else(|| format!("#{id}"))
}

async fn load_stats_media(
    api: &crate::api::ApiClient,
    saved: &PersistentState,
) -> Result<Value, crate::api::ApiError> {
    let ids = saved
        .journal
        .iter()
        .map(|event| event.id)
        .chain(
            saved
                .library
                .iter()
                .filter(|(_, entry)| entry.score.is_some() || entry.rewatch > 0)
                .map(|(id, _)| *id),
        )
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>();
    let mut media = Vec::new();
    for chunk in ids.chunks(50) {
        let query = chunk
            .iter()
            .map(i64::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let data = api.get(&format!("/api/media?ids={query}")).await?;
        media.extend(
            data.get("media")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default(),
        );
    }
    Ok(json!({ "media": media }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(id: i64, ep: u32, at: i64) -> EpisodeEvent {
        EpisodeEvent {
            id,
            ep,
            at,
            dur: Some(1440.0),
            audio: "sub".into(),
        }
    }

    #[test]
    fn stats_count_finished_episodes_and_consecutive_days() {
        let first = Local
            .with_ymd_and_hms(2026, 12, 7, 22, 0, 0)
            .single()
            .unwrap();
        let second = Local
            .with_ymd_and_hms(2026, 12, 8, 22, 0, 0)
            .single()
            .unwrap();
        let events = vec![
            event(1, 1, first.timestamp_millis()),
            event(1, 2, second.timestamp_millis()),
            event(2, 1, second.timestamp_millis()),
        ];
        let stats = compute_stats(&events, &BTreeMap::new(), second);
        assert_eq!(stats.episodes, 3);
        assert_eq!(stats.unique_anime, 2);
        assert_eq!(stats.current_streak, 2);
        assert_eq!(stats.best_streak, 2);
        assert_eq!(stats.seconds, 4320.0);
        assert!(
            stats
                .badges
                .iter()
                .find(|badge| badge.def.id == "first")
                .unwrap()
                .unlocked_at
                .is_some()
        );
    }
}
