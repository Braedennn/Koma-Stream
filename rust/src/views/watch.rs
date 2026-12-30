use crate::{
    api::{ApiClient, ApiError},
    app::{AppContext, Route},
    components::{ErrorMessage, MediaRow},
    icons::Icon,
    model::{Media, media_from_value, strip_html},
    state::PersistentState,
};
use dioxus::prelude::*;
use reqwest::StatusCode;
use serde_json::{Value, json};
use std::{collections::{BTreeMap, BTreeSet}, time::Duration};

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Episode {
    pub(crate) n: u32,
    pub(crate) title: String,
    pub(crate) thumb: Option<String>,
    pub(crate) at: Option<i64>,
    pub(crate) later: bool,
    pub(crate) dub: bool,
}

/// Which episodes are filler or a recap, by number.
#[derive(Clone, Debug, Default, PartialEq, serde::Deserialize)]
pub(crate) struct EpisodeFlags {
    filler: BTreeSet<u32>,
    recap: BTreeSet<u32>,
}

impl EpisodeFlags {
    pub(crate) fn tag(&self, number: u32) -> Option<&'static str> {
        if self.filler.contains(&number) {
            Some("Filler")
        } else {
            self.recap.contains(&number).then_some("Recap")
        }
    }
}

/// A long show takes the server a while, so nothing waits for this.
pub(crate) async fn load_episode_flags(api: &ApiClient, id: i64) -> EpisodeFlags {
    api.get(&format!("/api/stream/episode-flags?anilistId={id}"))
        .await
        .ok()
        .and_then(|flags| serde_json::from_value(flags).ok())
        .unwrap_or_default()
}

/// The episode after `index` that may play: aired, and not one the viewer skips.
/// public/js/autoplay.js keeps the same rules for the phone and TV apps.
fn next_playable(episodes: &[Episode], index: usize, skip: impl Fn(u32) -> bool) -> Option<u32> {
    episodes.get(index + 1..)?.iter().find(|entry| !skip(entry.n))
        .filter(|entry| !entry.later).map(|entry| entry.n)
}

/// Does the sleep timer (0 = off) stop playback before `next`? No next episode
/// means another season would follow, and that always counts as after it.
fn sleep_stops(sleep_at: u32, next: Option<u32>) -> bool {
    sleep_at != 0 && next.is_none_or(|next| next > sleep_at)
}

#[derive(Clone, Debug, Default, PartialEq)]
struct AudioCounts {
    sub: u32,
    dub: u32,
}

#[derive(Clone, Debug, PartialEq)]
struct WatchData {
    media: Media,
    episodes: Vec<Episode>,
    recommendations: Vec<Media>,
    audio: Option<AudioCounts>,
    trailer: Option<String>,
    sequel: Option<Media>,
}

#[derive(Clone, Debug, PartialEq)]
struct ResolvedStream {
    data: Value,
    audio: String,
}

#[derive(Clone)]
struct StartupRetry {
    key: (u32, String, u32),
    position: f64,
    server: String,
}

#[derive(Clone, Debug, Default, PartialEq, serde::Serialize)]
struct SubtitleTrack {
    url: String,
    label: String,
    lang: String,
}

#[derive(Clone, Copy)]
struct PlayerSignals {
    started: Signal<bool>,
    playing: Signal<bool>,
    busy: Signal<bool>,
    time: Signal<f64>,
    duration: Signal<f64>,
    buffered: Signal<f64>,
    error: Signal<Option<String>>,
    next_shown: Signal<bool>,
    next_cancelled: Signal<bool>,
    countdown: Signal<u32>,
    intro_jumped: Signal<bool>,
    outro_jumped: Signal<bool>,
}

#[derive(Clone, Copy, Debug, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct MediaSnapshot {
    current_time: f64,
    duration: f64,
    buffered: f64,
    volume: f64,
    muted: bool,
    playback_rate: f64,
}

#[derive(Clone, Copy, PartialEq)]
struct SkipRange {
    start: f64,
    end: f64,
}

#[component]
pub fn Watch(anime_id: i64, episode: u32, at: Option<u32>) -> Element {
    let context = use_context::<AppContext>();
    let current_episode = use_signal(|| episode);
    let restore = use_hook(crate::resume::current);
    let restore_full = restore.fullscreen;
    let restore_paused = restore.paused;
    let mut checkpoint = use_signal(|| 0.0_f64);
    let mut initial_load = use_signal(|| true);
    // Where the show was left, unless the link names a position (0 is "from the start").
    let left_at = use_hook(|| context.state.peek().saved.playback.get(&anime_id)
        .filter(|slot| at.is_none() && slot.resumable()).map(|slot| (slot.ep, slot.t as u32)));
    let mut previous_number = use_signal(|| episode);
    use_effect(move || {
        let number = current_episode();
        if number != 0 && number != *previous_number.peek() {
            previous_number.set(number);
            checkpoint.set(0.0);
            crate::resume::checkpoint(anime_id, number, 0.0, Some(false));
        }
    });
    // "sub", or "dub-" and the language asked for.
    let audio = use_signal(|| crate::download::PLAY_AS.write().take().unwrap_or_else(|| context.state.peek().saved.settings.audio()));
    let mut stream_retry = use_signal(|| 0_u32);
    let mut recovery = use_signal(|| None::<StartupRetry>);
    let mut start_position = use_signal(|| 0.0_f64);
    use_effect(move || {
        let _ = (current_episode(), audio());
        recovery.set(None);
    });
    let details = use_resource(move || async move {
        context.api.get(&format!("/api/anime/{anime_id}")).await
    });
    let source = use_resource(move || super::anime::load_source_episodes(context.api, anime_id));
    let schedule = use_resource(move || super::anime::load_airing_schedule(context.api, anime_id));
    let flags = use_resource(move || load_episode_flags(context.api, anime_id));
    let mut sleep_at = use_signal(|| 0_u32); // the last episode to play, 0 when off
    let counts = use_resource(move || load_audio_counts(context.api, anime_id));
    let data_request = use_memo(move || {
        let raw = details.read();
        Some(raw.as_ref()?.as_ref().map(|raw| {
            build_watch_data(raw, schedule.read().as_deref().unwrap_or_default(),
                source.read().as_ref().unwrap_or(&Value::Null), counts.read().clone().flatten())
        }).map_err(Clone::clone))
    });
    let mut previous_retry = use_signal(|| 0_u32);
    let stream_request = use_resource(move || {
        let key = (current_episode(), audio(), stream_retry());
        let request = if *previous_retry.peek() != key.2 {
            previous_retry.set(key.2);
            match recovery.peek().as_ref().filter(|retry| retry.key == key) {
                Some(retry) => StreamRequest::Recover(retry.server.clone()),
                None => StreamRequest::Retry,
            }
        } else if *initial_load.peek() && key.0 == episode && resume_position(at) > 0.0 {
            StreamRequest::Resume
        } else {
            StreamRequest::Normal
        };
        async move {
            if key.0 == 0 { return None; }
            let result = resolve_stream(context.api, anime_id, key.0, &key.1, request).await;
            Some((key, result))
        }
    });
    let active_stream = use_memo(move || {
        let key = (current_episode(), audio(), stream_retry());
        stream_request.read().as_ref()?.as_ref()
            .filter(|(loaded, _)| *loaded == key)
            .map(|(_, result)| result.clone())
    });
    let mut preview = use_signal(|| None::<u32>);
    let mut trailer_mode = use_signal(||false);
    let mut season_offer = use_signal(||false);
    let mut season_seconds = use_signal(||10u32);
    use_resource(move || {
        let target = preview().filter(|n| *n != current_episode() && context.state.peek().saved.settings.previews && !context.state.peek().saved.settings.reduce_motion);
        let kind = audio();
        async move {
            if let Some(n) = target {
                tokio::time::sleep(Duration::from_millis(350)).await;
                let _ = resolve_stream(context.api, anime_id, n, &kind, StreamRequest::Normal).await;
            }
        }
    });

    let mut started = use_signal(|| false);
    let mut playing = use_signal(|| false);
    let mut busy = use_signal(|| true);
    let mut time = use_signal(|| 0.0_f64);
    let mut duration = use_signal(|| 0.0_f64);
    let mut buffered = use_signal(|| 0.0_f64);
    let mut media_error = use_signal(|| None::<String>);
    let mut next_shown = use_signal(|| false);
    let mut next_cancelled = use_signal(|| false);
    let mut countdown = use_signal(|| 10_u32);
    let mut intro_jumped = use_signal(|| false);
    let mut outro_jumped = use_signal(|| false);
    let mut player = PlayerSignals {
        started,
        playing,
        busy,
        time,
        duration,
        buffered,
        error: media_error,
        next_shown,
        next_cancelled,
        countdown,
        intro_jumped,
        outro_jumped,
    };
    let mut menu_open = use_signal(|| false);
    let mut drawer_open = use_signal(|| false);
    let mut synopsis_open = use_signal(|| false);
    let mut find = use_signal(|| String::new());
    let mut scrubbing = use_signal(|| false);
    let mut volume_drag = use_signal(|| false);
    let mut volume = use_signal(|| context.state.peek().saved.settings.volume);
    let mut muted = use_signal(|| context.state.peek().saved.settings.muted);
    let mut speed = use_signal(|| context.state.peek().saved.settings.speed);
    let quality = use_signal(|| context.state.peek().saved.settings.quality.unwrap_or(0));
    let levels = use_signal(|| Vec::<u32>::new());
    let mut captions = use_signal(|| context.state.peek().saved.settings.captions);
    let mut last_saved = use_signal(|| 0.0_f64);
    let mut presence_tick = use_signal(|| 0_u32);
    let mut selected_subtitle = use_signal(|| -2_i32);
    let mut extra_track=use_signal(||None::<SubtitleTrack>);
    let mut search_subtitles=use_signal(||false);
    let picture = context.state.read().saved.settings.picture.clone();
    let account=use_context::<crate::account::Account>();
    let mut auto_selected = use_signal(|| false);
    use_effect(move || {let _=current_episode();season_offer.set(false);trailer_mode.set(false);});
    // Going on past the stop yourself ends the timer.
    use_effect(move || if current_episode() > *sleep_at.peek() { sleep_at.set(0); });
    let night_mode = use_memo(move || context.state.read().saved.settings.night_mode);
    use_effect(move || media_command(&format!("night({})", night_mode())));
    let skip_seconds = use_memo(move || context.state.read().saved.settings.skip_seconds);
    use_effect(move || media_command(&format!("skipTime({})", skip_seconds())));

    use_effect(move || {
        if episode != 0 || *auto_selected.peek() {
            return;
        }
        let loaded = data_request.read().clone();
        let Some(Ok(data)) = loaded else {
            return;
        };
        let seen = account.library.read().watched_episodes(anime_id);
        // The one you are in, or the one waiting after skipped filler.
        let slot = context.state.peek().saved.playback.get(&anime_id).map(|slot| slot.ep);
        let next = data
            .episodes
            .iter()
            .find(|entry| Some(entry.n) == slot && !entry.later && !seen.contains(&entry.n))
            .or_else(|| data.episodes.iter().find(|entry| !entry.later && !seen.contains(&entry.n)))
            .or_else(|| data.episodes.iter().find(|entry| !entry.later))
            .or_else(|| data.episodes.first())
            .map(|entry| entry.n);
        auto_selected.set(true);
        {
            let next = next.unwrap_or(1);
            let mut current = current_episode;
            if *current.peek() != next {
                current.set(next);
            }
        }
    });

    use_effect(move || {
        document::eval(include_str!("../../../public/js/upscaler.js"));
        document::eval(include_str!("../../../public/js/night-audio.js"));
        document::eval(include_str!("../../../public/js/captions.js"));
        document::eval(include_str!("../../assets/hls-bridge.js"));
        context.update_saved(|saved| {
            saved.continue_hidden.remove(&anime_id);
        });
    });

    // Said once per visit: the next episodes are usually the same.
    let mut told_no_dub = use_signal(String::new);
    use_effect(move || {
        let stream = active_stream.read();
        let Some(Ok(stream)) = &*stream else { return };
        let wanted = audio.peek().clone();
        let Some((_, language)) = wanted.split_once('-') else { return };
        let heard = if stream.audio == "dub" { stream.data["dubLang"].as_str().unwrap_or("en") } else { "sub" };
        let told = format!("{wanted} {heard}");
        if heard == language || *told_no_dub.peek() == told { return; }
        let name = crate::state::dub_language_name;
        let instead = if heard == "sub" { "back to sub".into() } else { format!("playing {}", name(heard)) };
        let mut state = context.state;
        state.write().notice = Some(format!("No {} dub for this episode, {instead}", name(language)));
        told_no_dub.set(told);
    });

    // Episode titles and air dates can arrive after playback starts.
    let mut applied = use_signal(|| None);
    use_effect(move || {
        let stream = active_stream.read().clone();
        if stream.is_none() { applied.set(None); return; }
        let key = (*current_episode.peek(), audio.peek().clone(), *stream_retry.peek());
        if applied.peek().as_ref() == Some(&key) { return; }
        let loaded = data_request.read().clone();
        let (
            Some(Ok(ResolvedStream {
                data: stream,
                audio: _,
            })),
            Some(Ok(WatchData {
                media, episodes, ..
            })),
        ) = (stream, loaded)
        else {
            return;
        };
        let recovered_at = recovery.peek().as_ref().filter(|retry| retry.key == key)
            .map(|retry| retry.position);
        applied.set(Some(key));
        if stream.get("embedUrl").and_then(Value::as_str).is_some()
            && !stream.get("hlsProxyUrl").and_then(Value::as_str).is_some()
            && !stream.get("mp4ProxyUrl").and_then(Value::as_str).is_some()
            && !stream.get("streamUrl").and_then(Value::as_str).is_some()
        {
            return;
        }
        let number = *current_episode.peek();
        let info = episodes.iter().find(|entry| entry.n == number);
        let Some(src) = media_url(&stream)
        else {
            return;
        };
        let src = context.api.absolute(src);
        let mode = if stream.get("playbackMode").and_then(Value::as_str) == Some("mp4") {
            "mp4"
        } else {
            "hls"
        };
        let poster = info
            .and_then(|entry| entry.thumb.clone())
            .or_else(|| media.banner_image.clone())
            .or_else(|| media.image().map(ToOwned::to_owned))
            .map(|url| context.api.absolute(&url))
            .unwrap_or_default();
        let subtitles = subtitle_tracks(&stream, context.api);
        extra_track.set(None);
        search_subtitles.set(false);
        selected_subtitle.set(-2);
        let saved = context.state.peek().saved.settings.clone();
        let arriving = *initial_load.peek();
        let first = arriving && number == episode;
        initial_load.set(false);
        let resume_at = if let Some(position) = recovered_at {
            position
        } else if !first && *time.peek()>0.0 {
            *time.peek()
        } else if first && restore_paused.is_some() {
            at.unwrap_or_default() as f64
        } else {
            resume_position(at.filter(|_| first)
                .or(left_at.filter(|(ep, _)| arriving && *ep == number).map(|(_, seconds)| seconds)))
        };
        start_position.set(resume_at);
        let config = json!({
            "src": src,
            "mode": mode,
            "hlsScript": context.api.absolute("/js/lib/hls.min.js"),
            "title": media.name(),
            "episode": number,
            "episodeTitle": info.map(|entry| entry.title.clone()).unwrap_or_default(),
            "poster": poster,
            "subtitles": subtitles,
            "captions": *captions.peek(),
            "captionLanguage": if saved.subtitle_language.is_empty() { "en".into() } else { saved.subtitle_language.clone() },
            "resumeAt": resume_at,
            "autoplay": if first { restore_paused.map_or(saved.autoplay, |paused| !paused) } else { saved.autoplay },
            "volume": *volume.peek(),
            "muted": *muted.peek(),
            "speed": *speed.peek(),
            "quality": *quality.peek(),
            "upscale": saved.upscale,
            "night": saved.night_mode,
            "picture": saved.picture,
        });
        player.started.set(false);
        player.playing.set(false);
        player.busy.set(true);
        player.time.set(resume_at);
        player.duration.set(0.0);
        player.buffered.set(0.0);
        player.error.set(None);
        player.next_shown.set(false);
        player.next_cancelled.set(false);
        player.intro_jumped.set(false);
        player.outro_jumped.set(false);
        let command = format!("window.komaRustMedia?.load({config});");
        document::eval(&command);
    });

    // Discord Rich Presence: say what is playing. Play/pause, episode or
    // audio changes and seeks refresh it; the sidecar keeps the Discord
    // connection and resends on reconnect.
    use_effect(move || {
        let _ = presence_tick();
        let ready = active_stream.read().as_ref().is_some_and(|result| result.is_ok());
        let playing_now = playing();
        let kind = audio();
        let ep_no = current_episode();
        if !ready || ep_no == 0 {
            return;
        }
        let _ = data_request.read(); // re-run when the title data arrives
        let enabled = context.state.peek().saved.settings.discord_presence;
        let api = context.api;
        spawn(async move {
            if !enabled {
                crate::presence::clear(api).await;
                return;
            }
            let loaded = data_request.peek().clone();
            let Some(Ok(data)) = loaded else { return; };
            let title = data.media.name().to_owned();
            let cover = data.media.image().map(|url| api.absolute(url)).unwrap_or_default();
            let ep_title = data
                .episodes
                .iter()
                .find(|entry| entry.n == ep_no)
                .map(|entry| entry.title.clone())
                .unwrap_or_default();
            let now = *time.peek();
            let total = *duration.peek();
            let activity = crate::presence::watching(
                &title,
                ep_no,
                &ep_title,
                &cover,
                kind.starts_with("dub"),
                !playing_now,
                now,
                total,
            );
            crate::presence::push(api, activity).await;
        });
    });

    let data_snapshot = data_request.read().clone();
    let Some(data_result) = data_snapshot else {
        return rsx! {
            div { class: "watch",
                div { class: "watch-grid",
                    div { class: "sk player-shell", style: "border:0" }
                    div { class: "sk player-bar", style: "height:38px;margin:0" }
                    div { class: "sk ep-panel", style: "border:0" }
                }
            }
        };
    };
    let data = match data_result {
        Ok(data) => data,
        Err(error) => return rsx! { ErrorMessage { message: error.to_string() } },
    };
    let media = &data.media;
    let title = media.name().to_owned();
    let current = current_episode();
    let current_index = data.episodes.iter().position(|entry| entry.n == current);
    let current_info = current_index
        .and_then(|index| data.episodes.get(index))
        .cloned()
        .unwrap_or(Episode {
            n: current,
            title: String::new(),
            ..Episode::default()
        });
    let previous = current_index
        .and_then(|index| index.checked_sub(1))
        .and_then(|index| data.episodes.get(index))
        .filter(|entry| !entry.later)
        .map(|entry| entry.n);
    let flags = flags.read().clone().unwrap_or_default();
    let skip_filler = context.state.read().saved.settings.skip_filler;
    let skipped = |n: u32| skip_filler && flags.filler.contains(&n);
    let next = current_index.and_then(|index| next_playable(&data.episodes, index, skipped));
    let sleeping = sleep_stops(sleep_at(), next);
    let sequel=data.sequel.as_ref().filter(|_|current_index.is_some() && next.is_none() && data.media.status.as_deref()==Some("FINISHED"));
    let sequel_id=sequel.map(|media|media.id);
    let saved = context.state.read().saved.clone();
    let in_library = saved.in_list(anime_id);
    let watched = account.library.read().watched_episodes(anime_id);
    let seen = |number: u32| watched.contains(&number);
    let aired_count = data.episodes.iter().filter(|entry| !entry.later).count();
    let watched_count = data
        .episodes
        .iter()
        .filter(|entry| !entry.later && seen(entry.n))
        .count();
    let watched_percent = if aired_count > 0 {
        watched_count as f64 / aired_count as f64 * 100.0
    } else {
        0.0
    };
    let stream_snapshot = active_stream.read().clone();
    let resolving = stream_snapshot.is_none();
    let resolved = stream_snapshot
        .as_ref()
        .and_then(|result| result.as_ref().ok())
        .cloned();
    let stream_error = stream_snapshot
        .as_ref()
        .and_then(|result| result.as_ref().err());
    let preferred_audio = if audio().starts_with("dub") { "dub".to_owned() } else { "sub".into() };
    let effective_audio = resolved
        .as_ref()
        .map(|stream| stream.audio.clone())
        .unwrap_or(preferred_audio);
    let heard_language = resolved.as_ref().and_then(|stream| stream.data["dubLang"].as_str()).unwrap_or("en").to_owned();
    let dub_languages = resolved.as_ref().filter(|_| effective_audio == "dub")
        .and_then(|stream| stream.data["dubLangs"].as_array())
        .map(|codes| codes.iter().filter_map(Value::as_str).map(str::to_owned).collect::<Vec<_>>())
        .unwrap_or_default();
    let embed = resolved.as_ref().and_then(|stream| {
        let has_file = media_url(&stream.data).is_some();
        (!has_file)
            .then(|| stream.data.get("embedUrl").and_then(Value::as_str))
            .flatten()
            .map(|url| context.api.absolute(url))
    });
    let original_tracks = resolved
        .as_ref()
        .map(|stream| subtitle_tracks(&stream.data, context.api))
        .unwrap_or_default();
    let mut subtitles=original_tracks.clone();
    subtitles.extend(extra_track());
    let intro = resolved
        .as_ref()
        .and_then(|stream| skip_range(&stream.data, "intro"));
    let outro = resolved
        .as_ref()
        .and_then(|stream| skip_range(&stream.data, "outro"));
    let now = time();
    let total = duration();
    let skip_intro =
        intro.is_some_and(|range| now >= (range.start - 2.0).max(0.0) && now < range.end - 4.0);
    let skip_outro =
        outro.is_some_and(|range| next.is_some() && now >= range.start - 2.0 && now < range.end);
    let skip_target = if skip_intro {
        intro.map(|range| range.end)
    } else if skip_outro {
        outro.map(|range| range.end)
    } else {
        None
    };
    let played = if total > 0.0 {
        (now / total * 100.0).min(100.0)
    } else {
        0.0
    };
    let image = media
        .image()
        .map(|url| context.api.absolute(url))
        .unwrap_or_default();
    let description = media
        .description
        .as_deref()
        .map(strip_html)
        .filter(|text| !text.is_empty())
        .unwrap_or_else(|| "No synopsis yet.".into());
    let episode_heading =
        if current_info.title.is_empty() || current_info.title == format!("Episode {current}") {
            format!("Episode {current}")
        } else {
            format!("Episode {current} · {}", current_info.title)
        };
    let report_about = json!({ "title": media.name(), "id": anime_id, "episode": current,
        "audio": if effective_audio == "dub" { format!("Dub ({})", context.state.peek().saved.settings.dub_language) } else { "Sub".into() } });
    let mut episode_line = match media.episodes {
        Some(total) => format!("Episode {current} of {total}"),
        None => format!("Episode {current}"),
    };
    if !current_info.title.is_empty() && current_info.title != format!("Episode {current}") {
        episode_line.push_str(&format!(" · {}", current_info.title));
    }
    let next_episode_label = next
        .and_then(|number| data.episodes.iter().find(|entry| entry.n == number))
        .map(|entry| {
            if entry.title.is_empty() {
                format!("E{}", entry.n)
            } else {
                format!("E{} · {}", entry.n, entry.title)
            }
        })
        .unwrap_or_default();
    let settings = context.state.read().saved.settings.clone();
    let auto_next = settings.auto_next && !sleeping;
    let auto_season = settings.auto_season && !sleeping;
    let sleep_choices = data.episodes.iter().filter(|entry| !entry.later && (entry.n == current || entry.n > current && !skipped(entry.n))).map(|entry| entry.n).collect::<Vec<_>>();
    let query = find().trim().to_lowercase();
    let audio_sub_count = data.audio.as_ref().map(|counts| counts.sub).unwrap_or(0);
    let audio_dub_count = data.audio.as_ref().map(|counts| counts.dub).unwrap_or(0);
    // The counts are of English dubs; they say nothing about other languages.
    let can_dub = settings.dub_language != "en" || data
        .audio
        .as_ref()
        .map(|counts| counts.dub > 0)
        .unwrap_or(true);
    let poster = current_info
        .thumb
        .clone()
        .or_else(|| media.banner_image.clone())
        .or_else(|| media.image().map(ToOwned::to_owned))
        .map(|url| context.api.absolute(&url))
        .unwrap_or_default();
    let volume_percent = if muted() { 0.0 } else { volume() * 100.0 };
    let completion_audio = effective_audio.clone();
    let player_class = if playing() {
        "player-shell kplayer playing kp-has-video"
    } else if started() {
        "player-shell kplayer kp-has-video"
    } else {
        "player-shell kplayer"
    };

    rsx! {
        div { class: "watch",
            nav { class: "crumbs", aria_label: "Breadcrumb",
                a { href: "/", onclick: move |event| { event.prevent_default(); context.navigate(Route::Home); }, "Home" }
                Icon { name: "right" }
                a { href: "/anime/{anime_id}", "data-title-link": true, onclick: move |event| { event.prevent_default(); context.navigate(Route::Anime(anime_id)); }, {title.clone()} }
                Icon { name: "right" }
                span { class: "crumb-ep", "Episode {current}" }
            }
            if data.trailer.is_some() {
                div { class: "seg", role: "tablist", aria_label: "Player", "data-seg": true,
                    button { r#type: "button", role: "tab", "data-mode": "episode", aria_selected: !trailer_mode(), onclick:move |_|trailer_mode.set(false), Icon { name: "tv" }, span { class: "seg-ep", "Episode {current}" } }
                    button { r#type: "button", role: "tab", "data-mode": "trailer", aria_selected: trailer_mode(), onclick: move |_| {
                        media_command("pause()"); next_cancelled.set(true);next_shown.set(false);season_offer.set(false);trailer_mode.set(true);
                    }, Icon { name: "film" }, "Trailer" }
                }
            }
            div { class: "watch-grid",
                if trailer_mode() && let Some(trailer)=&data.trailer {
                    div {class:"player-shell",iframe {src:"https://www.youtube-nocookie.com/embed/{trailer}?rel=0&autoplay=1",style:"width:100%;height:100%;border:0",title:"Trailer",allow:"autoplay; fullscreen; encrypted-media",allowfullscreen:true}}
                }
                div {
                    id: "koma-player",
                    hidden:trailer_mode(),"data-anime":anime_id,"data-episode":current,"data-audio-type":effective_audio.clone(),"data-dub-lang":heard_language.clone(),
                    class: player_class,
                    tabindex: "0",
                    onmounted: move |_| {
                        document::eval(include_str!("../../assets/hls-bridge.js"));
                        if restore_full || context.television {
                            document::eval("window.komaRustMedia?.fullscreen();");
                        }
                    },
                    if let Some(embed) = embed {
                        div { class: "embed-wrap",
                            iframe { src: embed, title: "{title} — external player", allow: "autoplay; fullscreen; encrypted-media", referrerpolicy: "no-referrer", allowfullscreen: true }
                        }
                    } else {
                        div { class: "kp-ambient", aria_hidden: "true", style: "background-image:url('{poster}')" }
                        video {
                            id: "koma-video",
                            crossorigin:"anonymous",
                            playsinline: true,
                            preload: "metadata",
                            onclick: move |_| media_command("togglePlay()"),
                            onloadedmetadata: move |_| {
                                spawn(async move {
                                    if let Some(media) = media_snapshot().await {
                                        if media.duration.is_finite() { duration.set(media.duration); }
                                    }
                                    let tick = presence_tick.peek().wrapping_add(1);
                                        presence_tick.set(tick);
                                    refresh_levels(levels);
                                });
                            },
                            onloadeddata: move |_| { busy.set(false); },
                            oncanplay: move |_| { busy.set(false); },
                            onwaiting: move |_| { busy.set(true); },
                            onplaying: move |_| {
                                busy.set(false);
                                started.set(true);
                                playing.set(true);
                            },
                            onplay: move |_| {
                                playing.set(true);
                                let tick = presence_tick.peek().wrapping_add(1);
                                        presence_tick.set(tick);
                                if !resolving && current == *current_episode.peek() {
                                    crate::resume::checkpoint(anime_id, current, *time.peek(), Some(false));
                                }
                            },
                            onpause: move |_| {
                                playing.set(false);
                                let tick = presence_tick.peek().wrapping_add(1);
                                        presence_tick.set(tick);
                                if !resolving && current == *current_episode.peek() {
                                    crate::resume::checkpoint(anime_id, current, *time.peek(), Some(true));
                                }
                            },
                            onprogress: move |_| {
                                spawn(async move {
                                    if let Some(media) = media_snapshot().await {
                                        if media.duration > 0.0 { buffered.set((media.buffered / media.duration * 100.0).min(100.0)); }
                                    }
                                });
                            },
                            onvolumechange: move |_| {
                                spawn(async move {
                                    if let Some(media) = media_snapshot().await {
                                        volume.set(media.volume);
                                        muted.set(media.muted);
                                        context.update_saved(|saved| {
                                            saved.settings.volume = media.volume;
                                            saved.settings.muted = media.muted;
                                        });
                                    }
                                });
                            },
                            onratechange: move |_| {
                                spawn(async move {
                                    if let Some(media) = media_snapshot().await {
                                        speed.set(media.playback_rate);
                                        context.update_saved(|saved| saved.settings.speed = media.playback_rate);
                                    }
                                });
                            },
                            ontimeupdate: move |_| {
                                if resolving { return; }
                                spawn(async move {
                                let Some(media) = media_snapshot().await else { return; };
                                if *current_episode.peek() != current { return; }
                                let now = media.current_time;
                                let total = media.duration;
                                time.set(now);
                                if now > 0.0 && (now - *checkpoint.peek()).abs() >= 2.0 {
                                    checkpoint.set(now);
                                    crate::resume::checkpoint(anime_id, current, now, None);
                                }
                                if total.is_finite() { duration.set(total); }
                                let previous_save = *last_saved.peek();
                                if now > 10.0 && total.is_finite() && total - now > 25.0 && (now - previous_save >= 5.0 || now < previous_save) {
                                    last_saved.set(now);
                                    context.update_saved(|saved| {
                                        saved.playback.insert(anime_id, crate::state::PlaybackProgress {
                                            ep: current,
                                            t: now,
                                            dur: total,
                                            at: chrono::Local::now().timestamp_millis(),
                                        });
                                    });
                                }
                                let prefs = context.state.peek().saved.settings.clone();
                                if let Some(range) = intro {
                                    let plausible = range.start >= 3.0 && range.end - range.start >= 20.0;
                                    if plausible && prefs.skip_intro && !*intro_jumped.peek() && now >= range.start && now < range.end - 4.0 {
                                        intro_jumped.set(true);
                                        seek_to(range.end);
                                        return;
                                    }
                                }
                                if let Some(range) = outro {
                                    if prefs.skip_outro && !*outro_jumped.peek() && now >= range.start && now < range.end - 2.0 && range.end - range.start >= 20.0 {
                                        outro_jumped.set(true);
                                        if next.is_some() && auto_next {
                                            change_episode(context, anime_id, current_episode, next.unwrap(), player);
                                        } else {
                                            seek_to(range.end);
                                        }
                                        return;
                                    }
                                }
                                if let Some(next_number) = next {
                                    // The countdown lasts ten seconds, so the card appears
                                    // near the very end; switching only when the episode has
                                    // actually ended keeps autoplay from cutting the ending.
                                    let near_end = outro.map(|range| now >= range.start - 1.0 && now < range.end)
                                        .unwrap_or(total > 60.0 && total - now < 10.0);
                                    if near_end && auto_next && !*next_cancelled.peek() && !*next_shown.peek() {
                                        next_shown.set(true);
                                        countdown.set(10);
                                        spawn(async move {
                                            for left in (0..10).rev() {
                                                tokio::time::sleep(Duration::from_secs(1)).await;
                                                if *current_episode.peek() != current || *next_cancelled.peek() || !*next_shown.peek() { return; }
                                                if sleep_stops(*sleep_at.peek(), next) { next_shown.set(false); return; }
                                                countdown.set(left);
                                            }
                                            if *current_episode.peek() == current && !*next_cancelled.peek() && *next_shown.peek() {
                                                let total = *duration.peek();
                                                let now = *time.peek();
                                                // Give the episode its ending: the real ended
                                                // event advances, or the countdown does once
                                                // the playhead is at the end.
                                                if total <= 0.0 || total - now <= 1.5 {
                                                    change_episode(context, anime_id, current_episode, next_number, player);
                                                }
                                            }
                                        });
                                    // The last update can arrive after the ended event, which shows the card for good.
                                    } else if !near_end && total - now > 1.0 && *next_shown.peek() && !*next_cancelled.peek() {
                                        next_shown.set(false);
                                    }
                                }
                                });
                            },
                            onseeked: move |_| {
                                spawn(async move {
                                    if let Some(media) = media_snapshot().await {
                                        if !resolving && current == *current_episode.peek() {
                                            time.set(media.current_time);
                                            crate::resume::checkpoint(anime_id, current, media.current_time, None);
                                            let tick = presence_tick.peek().wrapping_add(1);
                                        presence_tick.set(tick);
                                        }
                                    }
                                });
                            },
                            onended: move |_| {
                                if resolving || *current_episode.peek() != current { return; }
                                playing.set(false);
                                record_completion(context, anime_id, current, total, completion_audio.clone(), next);
                                crate::resume::checkpoint(anime_id, current, 0.0, Some(true));
                                if let Some(next_number) = next {
                                    if auto_next && !*next_cancelled.peek() {
                                        change_episode(context, anime_id, current_episode, next_number, player);
                                    } else {
                                        next_shown.set(true);
                                    }
                                } else if let Some(id)=sequel_id {
                                    season_offer.set(true);
                                    season_seconds.set(10);
                                    if auto_season {
                                        spawn(async move {
                                            for remaining in (0..10).rev(){
                                                tokio::time::sleep(Duration::from_secs(1)).await;
                                                if !*season_offer.peek() || *current_episode.peek()!=current || *playing.peek() || !context.state.peek().saved.settings.auto_season{return;}
                                                season_seconds.set(remaining);
                                            }
                                            context.navigate(Route::Watch{anime_id:id,episode:1,at:None});
                                        });
                                    }
                                }
                            },
                            onerror: move |_| {
                                if resolving || *current_episode.peek() != current { return; }
                                let key = (current, audio.peek().clone(), *stream_retry.peek());
                                if applied.peek().as_ref() != Some(&key) { return; }
                                // A successful lookup can still point at an unusable playlist.
                                // Retry once before the first frame, keeping the original seek
                                // even if the failed video element has already reset to zero.
                                let retried = recovery.peek().as_ref().is_some_and(|retry| retry.key == key);
                                if !*started.peek() && !retried {
                                    let server = active_stream.peek().as_ref()
                                        .and_then(|result| result.as_ref().ok())
                                        .and_then(|stream| stream.data.get("server"))
                                        .and_then(Value::as_str).unwrap_or_default().to_owned();
                                    recovery.set(Some(StartupRetry {
                                        key: (current, key.1, key.2 + 1),
                                        position: *start_position.peek(),
                                        server,
                                    }));
                                    busy.set(true);
                                    stream_retry += 1;
                                    media_command("destroy()");
                                    return;
                                }
                                busy.set(false);
                                media_error.set(Some("The video could not be played. Try refreshing the stream.".into()));
                            }
                        }
                        div { class: "kp-shade" }
                        div { class: "kp-top",
                            div { class: "kp-now", h3 { {title.clone()} }, p { {episode_heading.clone()} } }
                        }
                        div { class: "kp-start", hidden: started() || resolving || stream_error.is_some() || media_error.read().is_some(),
                            div { class: "kp-start-bg", style: "background-image:url('{poster}')" }
                            button { class: "kp-bigplay", r#type: "button", aria_label: "Play", onclick: move |_| media_command("play()"), Icon { name: "play" } }
                            p { class: "kp-start-note" }
                        }
                        div { class: "kp-busy", hidden: (!resolving && !busy()) || stream_error.is_some() || media_error.read().is_some(),
                            span { class: "kp-spin" }
                            span { class: "kp-busy-note", hidden: !resolving, if resolving { "Looking for a stream…" } }
                        }
                        if let Some(error) = stream_error {
                            PlayerError { title: "Couldn’t get a stream", message: error.to_string(), retry: stream_retry, about: report_about.clone() }
                        } else if let Some(error) = media_error.read().clone() {
                            PlayerError { title: "Playback trouble", message: error, retry: stream_retry, about: report_about.clone() }
                        }
                        if skip_intro || skip_outro {
                            button { class: "kp-skipbtn", r#type: "button", "data-act": "skip", onclick: move |_| {
                                if skip_outro && next.is_some() && settings.auto_next {
                                    change_episode(context, anime_id, current_episode, next.unwrap(), player);
                                } else if let Some(target) = skip_target {
                                    seek_to(target);
                                }
                            }, if skip_intro { "Skip Intro" } else { "Next Episode" } }
                        }
                        if season_offer() && let Some(media)=sequel {
                            div {class:"kp-nextcard",
                                div {class:"kp-next-info",small {"Continue to the sequel?"} b {"{media.name()}"}}
                                button {class:"kp-next-go btn btn-primary btn-sm",onclick:move |_|if let Some(id)=sequel_id{context.navigate(Route::Watch{anime_id:id,episode:1,at:None});},"Play" if auto_season {" ({season_seconds})"}}
                                button {class:"btn btn-ghost btn-sm",onclick:move |_|season_offer.set(false),"Cancel"}
                            }
                        }
                        if next_shown() && next.is_some() {
                            div { class: "kp-nextcard",
                                div { class: "kp-next-info", small { if sleeping { "Sleep timer · Stopped here" } else { "Up next" } }, b { {next_episode_label.clone()} } }
                                button { class: "kp-next-go btn btn-primary btn-sm", r#type: "button", onclick: move |_| change_episode(context, anime_id, current_episode, next.unwrap(), player), Icon { name: "play" }, "Play now" }
                                if auto_next && !next_cancelled() {
                                    div { class: "kp-next-count",
                                        svg { view_box: "0 0 36 36", circle { class: "track", cx: "18", cy: "18", r: "16" }, circle { class: "fill", cx: "18", cy: "18", r: "16" } }
                                        b { "{countdown()}" }
                                    }
                                }
                                button { class: "kp-next-cancel", r#type: "button", aria_label: "Cancel autoplay", onclick: move |_| { next_cancelled.set(true); next_shown.set(false); }, "Cancel" }
                            }
                        }
                        div { class: "kp-drawer", hidden: !drawer_open(),
                            header { h4 { "Episodes" }, button { r#type: "button", class: "kp-x", aria_label: "Close", onclick: move |_| drawer_open.set(false), Icon { name: "x" } } }
                            div { class: "kp-drawer-body",
                                div { class: "kp-ep-scroll",
                                    for entry in data.episodes.clone().into_iter().filter(|entry| !entry.later) {
                                        button { r#type: "button", class: if entry.n == current { "kp-ep-item on" } else { "kp-ep-item" }, "data-ep": entry.n, onmouseenter: move |_| preview.set(Some(entry.n)), onmouseleave: move |_| preview.set(None), onclick: move |_| { drawer_open.set(false); change_episode(context, anime_id, current_episode, entry.n, player); },
                                            b { "{entry.n}" }
                                            span { if let Some(tag) = flags.tag(entry.n) { em { class: "ep-kind", {tag} } } {entry.display_title()} }
                                            if seen(entry.n) { Icon { name: "check" } }
                                        }
                                    }
                                }
                            }
                        }
                        div { class: "kp-bottom",
                            div { class: "kp-scrub", role: "slider", tabindex: "0", aria_label: "Seek", aria_valuemin: "0", aria_valuemax: "100", aria_valuenow: played.round().to_string(), aria_valuetext: "{format_time(now)} of {format_time(total)}",
                                onpointerdown: move |event| { scrubbing.set(true); seek_client_x(event.data.client_coordinates().x); },
                                onpointermove: move |event| { if scrubbing() { seek_client_x(event.data.client_coordinates().x); } },
                                onpointerup: move |_| { scrubbing.set(false); },
                                div { class: "kp-tip", hidden: true, {format_time(now)} }
                                div { class: "kp-rail", i { class: "kp-buf", style: "width:{buffered()}%" }, i { class: "kp-played", style: "width:{played}%" }, span { class: "kp-knob", style: "left:{played}%" } }
                            }
                            div { class: "kp-row",
                                div { class: "kp-side",
                                    button { class: "kp-ic", "data-act": "play", aria_label: if playing() { "Pause" } else { "Play" }, onclick: move |_| media_command("togglePlay()"), Icon { name: if playing() { "pause" } else { "play" } } }
                                    button { class: "kp-ic", "data-act": "prev", aria_label: "Previous episode", disabled: previous.is_none(), onmouseenter: move |_| preview.set(previous), onmouseleave: move |_| preview.set(None), onclick: move |_| if let Some(previous) = previous { change_episode(context, anime_id, current_episode, previous, player); }, Icon { name: "prev" } }
                                    button { class: "kp-ic", "data-act": "next", aria_label: "Next episode", disabled: next.is_none(), onmouseenter: move |_| preview.set(next), onmouseleave: move |_| preview.set(None), onclick: move |_| if let Some(next) = next { change_episode(context, anime_id, current_episode, next, player); }, Icon { name: "next" } }
                                    div { class: "kp-vol",
                                        button { class: "kp-ic", "data-act": "mute", aria_label: if muted() { "Unmute" } else { "Mute" }, onclick: move |_| media_command("mute()"), Icon { name: if muted() || volume() == 0.0 { "vol-mute" } else if volume() < 0.5 { "vol-low" } else { "vol" } } }
                                        div { class: "kp-vol-rail", role: "slider", aria_label: "Volume", aria_valuemin: "0", aria_valuemax: "100", aria_valuenow: (if muted() { 0.0 } else { volume() * 100.0 }).round().to_string(), tabindex: "0",
                                            onpointerdown: move |event| { volume_drag.set(true); volume_client_x(event.data.client_coordinates().x); },
                                            onpointermove: move |event| { if volume_drag() { volume_client_x(event.data.client_coordinates().x); } },
                                            onpointerup: move |_| { volume_drag.set(false); },
                                            i { style: "width:{volume_percent}%" }
                                            span { style: "left:{volume_percent}%" }
                                        }
                                    }
                                    span { class: "kp-time", b { class: "kp-cur", {format_time(now)} }, span { class: "kp-dur", {format_time(total)} } }
                                }
                                div { class: "kp-side",
                                    div { class: "kp-audio", role: "group", aria_label: "Audio",
                                        button { r#type: "button", "data-audio": "sub", aria_pressed: effective_audio == "sub", title: if audio_sub_count > 0 { "{audio_sub_count} subbed episodes" } else { "Japanese audio, subtitles" }, onclick: move |_| switch_audio(context, audio, "sub", None), "SUB" if audio_sub_count > 0 { small { "{audio_sub_count}" } } }
                                        button { r#type: "button", "data-audio": "dub", aria_pressed: effective_audio == "dub", disabled: !can_dub, title: if can_dub { "Dub" } else { "No dub available" }, onclick: move |_| switch_audio(context, audio, "dub", None), "DUB" if audio_dub_count > 0 { small { "{audio_dub_count}" } } }
                                    }
                                    if !subtitles.is_empty() {
                                        button { class: if captions() { "kp-ic on" } else { "kp-ic" }, "data-act": "cc", aria_label: "Subtitles", aria_pressed: captions(), onclick: move |_| {
                                            let enabled = !captions();
                                            captions.set(enabled);
                                            context.update_saved(|saved| saved.settings.captions = enabled);
                                        if enabled && *selected_subtitle.peek()<0 {
                                            let lang=context.state.peek().saved.settings.subtitle_language.clone();
                                            media_command(&format!("selectSubtitle({},true)", json!(if lang.is_empty(){"en"}else{&lang})));
                                        }else{media_command(&format!("selectSubtitle({});", if enabled { *selected_subtitle.peek() } else { -1 }));}
                                        }, Icon { name: "cc" } }
                                    }
                                    button { class: "kp-ic", "data-act": "settings", aria_label: "Settings", aria_haspopup: "menu", onclick: move |_| { drawer_open.set(false); menu_open.set(!menu_open()); refresh_levels(levels); }, Icon { name: "gear" } }
                                    button { class: "kp-ic", "data-act": "eps", aria_label: "Episodes", onclick: move |_| { menu_open.set(false); drawer_open.set(!drawer_open()); }, Icon { name: "list" } }
                                    button { class: "kp-ic", "data-act": "pip", aria_label: "Picture in picture", onclick: move |_| media_command("pip()"), Icon { name: "pip" } }
                                    button { class: "kp-ic", "data-act": "full", aria_label: "Fullscreen", onclick: move |_| media_command("fullscreen()"), Icon { name: "full" } }
                                    button { hidden: true, "data-act": "close-overlays", onclick: move |_| { menu_open.set(false); drawer_open.set(false); } }
                                }
                            }
                        }
                        if menu_open() {
                            PlayerMenu {
                                subtitles: subtitles.clone(),
                                captions,
                                selected_subtitle,
                                speed,
                                quality,
                                levels: levels(),
                                picture: picture.clone(),
                                dub_languages: dub_languages.clone(),
                                dub_language: heard_language.clone(),
                                audio,
                                menu_open,
                                search_subtitles,
                                sleep_at,
                                sleep_choices,
                            }
                        }
                        if search_subtitles(){
                            super::subtitles::SubtitleSearch {title:title.clone(),episode:current,movie:media.format.as_deref()==Some("MOVIE"),year:media.season_year,
                                on_close:move |_|search_subtitles.set(false),
                                on_add:move |track:Value|{
                                    let item=SubtitleTrack{url:context.api.absolute(track["url"].as_str().unwrap_or_default()),label:format!("{} · OpenSubtitles",track["lang"].as_str().unwrap_or("Subtitle")),lang:track["code"].as_str().unwrap_or("en").into()};
                                    let mut tracks=original_tracks.clone();
                                    let index=tracks.len();tracks.push(item.clone());
                                    media_command(&format!("tracks({},true,{index})",json!(tracks)));
                                    captions.set(true);selected_subtitle.set(index as i32);extra_track.set(Some(item));search_subtitles.set(false);
                                    context.update_saved(|s|s.settings.captions=true);
                                }
                            }
                        }
                    }
                }
                div { class: "player-bar",
                    div { class: "pb-left",
                        button { class: "btn btn-ghost btn-sm", r#type: "button", "data-nav": "prev", disabled: previous.is_none(), onmouseenter: move |_| preview.set(previous), onmouseleave: move |_| preview.set(None), onclick: move |_| if let Some(previous) = previous { change_episode(context, anime_id, current_episode, previous, player); }, Icon { name: "prev" }, "Previous" }
                        if next.is_some() { button { class: "btn btn-primary btn-sm", r#type: "button", "data-nav": "next", onclick: move |_| change_episode(context, anime_id, current_episode, next.unwrap(), player), "Next episode", Icon { name: "next" } } }
                    }
                    div { class: "pb-right",
                        button { class: "btn btn-ghost btn-sm", r#type: "button", "data-room-open": true, title: "Watch together — share what you are watching", onclick: move |_| {document::eval("window.komaFeatures.openRoom()");}, Icon { name: "users" }, span { class: "lbl", "data-room-label": true, "Watch together" } }
                        if cfg!(windows) { button { class: "btn btn-ghost btn-sm", r#type: "button", title: "Save episodes as video files", onclick: { let (kind, episodes) = (if effective_audio == "dub" { context.state.peek().saved.settings.audio() } else { "sub".into() }, data.episodes.iter().filter(|entry| !entry.later).map(|entry| entry.n).collect::<Vec<_>>()); move |_| crate::download::open(crate::download::Offer { anime_id, kind: kind.clone(), episode: current, episodes: episodes.clone() }) }, Icon { name: "download" }, span { class: "lbl", {crate::download::label()} } } }
                        button { class: "btn btn-ghost btn-sm btn-toggle", r#type: "button", "data-pref": "autoNext", aria_label: "Autoplay next episode", aria_pressed: settings.auto_next, title: "Play the next episode when this one ends", onclick: move |_| context.update_saved(|saved| saved.settings.auto_next = !saved.settings.auto_next), Icon { name: "next" }, span { class: "lbl", "Autoplay" }, span { class: "tg", aria_hidden: "true" } }
                        button { class: "btn btn-ghost btn-sm btn-toggle", r#type: "button", "data-pref": "skipIntro", aria_label: "Skip intro", aria_pressed: settings.skip_intro, title: "Jump past openings automatically", onclick: move |_| context.update_saved(|saved| saved.settings.skip_intro = !saved.settings.skip_intro), Icon { name: "skip" }, span { class: "lbl", "Skip" }, span { "Intro" }, span { class: "tg", aria_hidden: "true" } }
                        button { class: "btn btn-ghost btn-sm btn-toggle", r#type: "button", "data-pref": "skipOutro", aria_label: "Skip outro", aria_pressed: settings.skip_outro, title: "Jump past endings automatically", onclick: move |_| context.update_saved(|saved| saved.settings.skip_outro = !saved.settings.skip_outro), Icon { name: "skip" }, span { class: "lbl", "Skip" }, span { "Outro" }, span { class: "tg", aria_hidden: "true" } }
                    }
                }
                aside { class: "ep-panel", aria_label: "Episodes",
                    header {
                        h2 { "Episodes" }
                        p { class: "sub", "{watched_count} of {aired_count} watched" }
                        div { class: "prog", i { style: "width:{watched_percent}%" } }
                        label { class: "field ep-find", hidden: data.episodes.len() <= 12, Icon { name: "search" }, span { class: "sr", "Find an episode" }, input { r#type: "search", placeholder: "Find episode by number or title", value: find(), oninput: move |event| find.set(event.value()) } }
                    }
                    ol { class: "ep-list",
                        for entry in data.episodes.clone().into_iter().filter(|entry| query.is_empty() || entry.n.to_string().starts_with(&query) || entry.title.to_lowercase().contains(&query)) {
                            li { class: if entry.later { "ep-item later" } else { "ep-item" }, aria_current: if entry.n == current { "true" } else { "false" }, "data-n": entry.n, "data-t": entry.title.to_lowercase(),
                                a { href: "/watch/{anime_id}?ep={entry.n}", "data-ep-preview":if entry.later || entry.n==current {0}else{entry.n}, "data-ep-thumb":entry.thumb.clone().unwrap_or_default(), onclick: move |event| { event.prevent_default(); trailer_mode.set(false); if !entry.later { change_episode(context, anime_id, current_episode, entry.n, player); } },
                                    span { class: "no", "{entry.n}" }
                                    span { b { {entry.display_title()} },
                                        if entry.at.is_some() || entry.dub || flags.tag(entry.n).is_some() {
                                            small { if let Some(tag) = flags.tag(entry.n) { em { class: "ep-kind", {tag} } } if entry.dub { em { class: "ep-kind", "Dub" } } if let Some(at) = entry.at { {format_air_date(at)} } }
                                        }
                                    }
                                }
                                button { class: "check", r#type: "button", "data-seen": entry.n, aria_pressed: seen(entry.n), aria_label: "Episode {entry.n} watched", disabled: entry.later, onclick: move |_| set_watched(context, anime_id, entry.n, !account.library.peek().watched_episodes(anime_id).contains(&entry.n)), Icon { name: "check" } }
                            }
                        }
                    }
                }
                div { class: "watch-info",
                    div { class: "now",
                        img { class: "fade loaded", src: image, alt: "", loading: "lazy", decoding: "async", "data-title-img": true }
                        div {
                            h1 { a { href: "/anime/{anime_id}", "data-title-link": true, onclick: move |event| { event.prevent_default(); context.navigate(Route::Anime(anime_id)); }, {title.clone()} } }
                            p { class: "ep-line", {episode_line} }
                            p { class: if synopsis_open() { "syn open" } else { "syn" }, title: if synopsis_open() { "Click to collapse" } else { "Click to expand" }, onclick: move |_| synopsis_open.set(!synopsis_open()), {description} }
                            div { class: "now-actions",
                                button { class: if seen(current) { "btn btn-ghost btn-sm done" } else { "btn btn-ghost btn-sm" }, r#type: "button", "data-seen-btn": true, "data-seen": current, aria_pressed: seen(current), onclick: move |_| set_watched(context, anime_id, current, !account.library.peek().watched_episodes(anime_id).contains(&current)), Icon { name: "check" }, if seen(current) { "Watched" } else { "Mark watched" } }
                                button { class: "btn btn-ghost btn-sm", r#type: "button", "data-list": anime_id, aria_pressed: in_library, onclick: move |_| {
                                    context.update_saved(|saved| {
                                        saved.toggle_list(anime_id);
                                    });
                                }, Icon { name: if in_library { "check" } else { "plus" } }, span { if in_library { "In my list" } else { "My list" } } }
                            }
                        }
                    }
                }
            }
        }
        div { class: "recs-slot",
            if !data.recommendations.is_empty() {
                div { class: "rows", MediaRow { title: "More like this", subtitle: "Recommended by AniList users.", items: data.recommendations.clone() } }
            }
        }
    }
}

impl Episode {
    pub(crate) fn display_title(&self) -> String {
        if self.title.is_empty() {
            format!("Episode {}", self.n)
        } else {
            self.title.clone()
        }
    }
}

#[component]
fn PlayerError(title: String, message: String, retry: Signal<u32>, about: Value) -> Element {
    let mut retry = retry;
    let mut about = about;
    about["error"] = format!("{title}: {message}").into();
    rsx! {
        div { class: "kp-error",
            h3 { {title} }
            p { {message} }
            button { class: "btn btn-primary btn-sm", r#type: "button", "data-retry": true, onclick: move |_| { retry += 1; media_command("destroy()"); }, Icon { name: "reload" }, "Try again" }
            button { class: "btn btn-ghost btn-sm", r#type: "button", onclick: move |_| crate::integrations::open_report(about.clone()), Icon { name: "alert" }, "Report a problem" }
        }
    }
}

#[component]
fn PlayerMenu(
    search_subtitles: Signal<bool>,
    subtitles: Vec<SubtitleTrack>,
    captions: Signal<bool>,
    selected_subtitle: Signal<i32>,
    speed: Signal<f64>,
    quality: Signal<u32>,
    levels: Vec<u32>,
    picture: String,
    dub_languages: Vec<String>,
    dub_language: String,
    audio: Signal<String>,
    menu_open: Signal<bool>,
    sleep_at: Signal<u32>,
    sleep_choices: Vec<u32>,
) -> Element {
    let context = use_context::<AppContext>();
    let settings = context.state.read().saved.settings.clone();
    let mut captions = captions;
    let mut selected_subtitle = selected_subtitle;
    let mut speed = speed;
    let mut quality = quality;
    let mut menu_open = menu_open;
    let mut search_subtitles=search_subtitles;
    let mut sleep_at = sleep_at;
    rsx! {
        div { class: "kp-menu", role: "menu",
            if !levels.is_empty() {
                div { class: "kp-sec",
                    h5 { "Quality" }
                    MenuRadio { checked: quality() == 0, label: "Auto", onclick: move |_| { quality.set(0); context.update_saved(|saved| saved.settings.quality = None); media_command("quality(0)"); menu_open.set(false); } }
                    for height in levels {
                        MenuRadio { checked: quality() == height, label: if height >= 1080 { format!("{height}p HD") } else { format!("{height}p") }, onclick: move |_| { quality.set(height); context.update_saved(|saved| saved.settings.quality = Some(height)); media_command(&format!("quality({height})")); menu_open.set(false); } }
                    }
                }
            }
            div { class: "kp-sec",
                h5 { "Upscaler" }
                for (value, label) in [
                    ("off", "Off"), ("auto", "Auto · Optimize for device"),
                    ("light", "Light · 2×"), ("balanced", "Balanced · 2× denoise"),
                    ("high", "High · 2× restore"),
                ] {
                    MenuRadio {
                        checked: settings.upscale == value,
                        label: label,
                        onclick: move |_| {
                            context.update_saved(|saved| saved.settings.upscale = value.into());
                            media_command(&format!("upscale('{value}')"));
                            menu_open.set(false);
                        }
                    }
                }
            }
            if dub_languages.len() > 1 {
                div { class: "kp-sec",
                    h5 { "Dub language" }
                    for code in dub_languages {
                        MenuRadio { checked: dub_language == code, label: crate::state::dub_language_name(&code).to_owned(), onclick: move |_| { menu_open.set(false); switch_audio(context, audio, "dub", Some(code.clone())); } }
                    }
                }
            }
            div { class: "kp-sec",
                h5 { "Subtitles" }
                button {r#type:"button",role:"menuitem",onclick:move |_|{menu_open.set(false);search_subtitles.set(true);},"Find on OpenSubtitles"}
                MenuRadio { checked: !captions(), label: "Off", onclick: move |_| { captions.set(false); context.update_saved(|saved| saved.settings.captions = false); selected_subtitle.set(-1); media_command("selectSubtitle(-1)"); menu_open.set(false); } }
                for (index, subtitle) in subtitles.iter().enumerate() {
                    MenuRadio { checked: captions() && selected_subtitle() == index as i32, label: subtitle.label.clone(), onclick: move |_| { captions.set(true); context.update_saved(|saved| saved.settings.captions = true); selected_subtitle.set(index as i32); media_command(&format!("selectSubtitle({index})")); menu_open.set(false); } }
                }
            }
            div { class: "kp-sec",
                h5 { "Picture" }
                MenuRadio { checked: picture == "fill", label: "Fit to the screen", onclick: move |_| { context.update_saved(|saved| saved.settings.picture = "fill".into()); media_command("pictureMode('fill')"); menu_open.set(false); } }
                MenuRadio { checked: picture != "fill", label: "The whole frame", onclick: move |_| { context.update_saved(|saved| saved.settings.picture = "whole".into()); media_command("pictureMode('whole')"); menu_open.set(false); } }
            }
            div { class: "kp-sec",
                h5 { "Speed" }
                div { class: "kp-speeds", role: "group", aria_label: "Speed",
                    for rate in [0.5, 0.75, 1.0, 1.25, 1.5, 2.0] {
                        button { r#type: "button", role: "menuitemradio", "data-set": "speed", "data-val": rate, aria_checked: speed() == rate, onclick: move |_| { speed.set(rate); context.update_saved(|saved| saved.settings.speed = rate); media_command(&format!("speed({rate})")); }, {speed_label(rate)} }
                    }
                }
            }
            div { class: "kp-sec",
                h5 { "Playback" }
                PlayerToggle { label: "Autoplay on open", checked: settings.autoplay, preference: "autoplay" }
                PlayerToggle { label: "Autoplay next episode", checked: settings.auto_next, preference: "autoNext" }
                PlayerToggle { label: "Autoplay next season / movie", checked: settings.auto_season, preference: "autoSeason" }
                PlayerToggle { label: "Auto-skip intro", checked: settings.skip_intro, preference: "skipIntro" }
                PlayerToggle { label: "Auto-skip outro", checked: settings.skip_outro, preference: "skipOutro" }
                PlayerToggle { label: "Skip filler episodes", checked: settings.skip_filler, preference: "skipFiller" }
                PlayerToggle { label: "Night mode sound", checked: settings.night_mode, preference: "nightMode" }
            }
            div { class: "kp-sec",
                h5 { "Sleep timer" }
                MenuRadio { checked: sleep_at() == 0, label: "Off", onclick: move |_| { sleep_at.set(0); menu_open.set(false); } }
                // ponytail: the next 50 episodes, over 16 hours. Add a number field if anyone sleeps longer.
                for (index, number) in sleep_choices.into_iter().take(50).enumerate() {
                    MenuRadio { checked: sleep_at() == number, label: if index == 0 { format!("After episode {number} (this one)") } else { format!("After episode {number}") }, onclick: move |_| { sleep_at.set(number); menu_open.set(false); } }
                }
            }
        }
    }
}

#[component]
fn MenuRadio(checked: bool, label: String, onclick: EventHandler<MouseEvent>) -> Element {
    rsx! { button { r#type: "button", role: "menuitemradio", aria_checked: checked, onclick, span { {label} }, Icon { name: "check" } } }
}

#[component]
fn PlayerToggle(label: String, checked: bool, preference: &'static str) -> Element {
    let context = use_context::<AppContext>();
    rsx! {
        label { class: "kp-toggle",
            input { r#type: "checkbox", "data-set": preference, checked, onchange: move |event| {
                let enabled = event.checked();
                context.update_saved(|saved| match preference {
                    "autoplay" => saved.settings.autoplay = enabled,
                    "autoNext" => saved.settings.auto_next = enabled,
                    "autoSeason" => saved.settings.auto_season = enabled,
                    "skipIntro" => saved.settings.skip_intro = enabled,
                    "skipOutro" => saved.settings.skip_outro = enabled,
                    "skipFiller" => saved.settings.skip_filler = enabled,
                    "nightMode" => saved.settings.night_mode = enabled,
                    _ => {},
                });
            } }
            span { class: "knob" }
            {label}
        }
    }
}

async fn media_snapshot() -> Option<MediaSnapshot> {
    let mut eval = document::eval(
        "(()=>{const v=document.getElementById('koma-video');if(!v){dioxus.send('null');return;}let buffered=0;try{buffered=v.buffered.length?v.buffered.end(v.buffered.length-1):0;}catch{}dioxus.send(JSON.stringify({currentTime:v.currentTime,duration:v.duration,buffered,volume:v.volume,muted:v.muted,playbackRate:v.playbackRate}));})();",
    );
    let raw = eval.recv::<String>().await.ok()?;
    serde_json::from_str(&raw).ok()
}

fn media_command(command: &str) {
    document::eval(&format!("window.komaRustMedia?.{command};"));
}

fn seek_to(time: f64) {
    media_command(&format!("seek({time})"));
}

fn seek_client_x(x: f64) {
    media_command(&format!("seekClientX({x})"));
}

fn volume_client_x(x: f64) {
    media_command(&format!("volumeClientX({x})"));
}

fn refresh_levels(mut levels: Signal<Vec<u32>>) {
    spawn(async move {
        let mut eval =
            document::eval("dioxus.send(window.komaRustMedia?.levels() || '{\"heights\":[]}');");
        if let Ok(raw) = eval.recv::<String>().await {
            if let Ok(value) = serde_json::from_str::<Value>(&raw) {
                let heights = value
                    .get("heights")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_u64)
                    .map(|height| height as u32)
                    .collect();
                levels.set(heights);
            }
        }
    });
}

fn switch_audio(context: AppContext, mut audio: Signal<String>, kind: &'static str, language: Option<String>) {
    context.update_saved(|saved| {
        saved.settings.preferred_audio = kind.into();
        if let Some(language) = language { saved.settings.dub_language = language; }
    });
    let wanted = context.state.peek().saved.settings.audio();
    if *audio.peek() == wanted { return; }
    media_command("destroy()");
    audio.set(wanted);
}

fn change_episode(
    context: AppContext,
    anime_id: i64,
    mut current: Signal<u32>,
    next: u32,
    mut player: PlayerSignals,
) {
    let old = *current.peek();
    if old == next {
        return;
    }
    if next > old {
        set_watched(context, anime_id, old, true);
    }
    current.set(next);
    player.playing.set(false);
    player.started.set(false);
    player.busy.set(true);
    player.time.set(0.0);
    player.duration.set(0.0);
    player.buffered.set(0.0);
    player.error.set(None);
    player.next_shown.set(false);
    player.next_cancelled.set(false);
    player.countdown.set(10);
    player.intro_jumped.set(false);
    player.outro_jumped.set(false);
    media_command("destroy()");
    document::eval(&format!(
        "history.replaceState(history.state,'','/watch/{anime_id}?ep={next}');"
    ));
}

fn resume_position(explicit: Option<u32>) -> f64 {
    explicit
        .filter(|seconds| *seconds > 20)
        .map(f64::from)
        .unwrap_or(0.0)
}

fn update_watched(saved: &mut PersistentState, anime_id: i64, episode: u32, watched: bool) {
    let legacy = saved
        .library
        .get(&anime_id)
        .map(|entry| entry.progress)
        .unwrap_or(0);
    let episodes = saved.watched.entry(anime_id).or_default();
    if episodes.is_empty() && legacy > 0 {
        episodes.extend(1..=legacy);
    }
    if watched {
        episodes.insert(episode);
        if let Some(hidden)=saved.marked_unwatched.get_mut(&anime_id){hidden.remove(&episode);}
    } else {
        episodes.remove(&episode);
        saved.marked_unwatched.entry(anime_id).or_default().insert(episode);
    }
    let count = episodes.len() as u32;
    let entry = saved.library.entry(anime_id).or_default();
    entry.progress = count;
    entry.updated_at = chrono::Local::now().timestamp();
    if watched
        && saved
            .playback
            .get(&anime_id)
            .is_some_and(|slot| slot.ep == episode)
    {
        saved.playback.remove(&anime_id);
    }
}

fn set_watched(context: AppContext, anime_id: i64, episode: u32, watched: bool) {
    context.update_saved(|saved| update_watched(saved, anime_id, episode, watched));
}

fn record_completion(
    context: AppContext,
    anime_id: i64,
    episode: u32,
    duration: f64,
    kind: String,
    next: Option<u32>,
) {
    let event = crate::state::EpisodeEvent {
        id: anime_id,
        ep: episode,
        at: chrono::Local::now().timestamp_millis(),
        dur: duration.is_finite().then_some(duration),
        audio: kind,
    };
    context.update_saved(|saved| {
        update_watched(saved, anime_id, episode, true);
        saved.playback.remove(&anime_id);
        // Skipped filler stays unwatched, so Continue watching is told where the story goes on.
        if let Some(ep) = next.filter(|next| *next > episode + 1) {
            let at = event.at;
            saved.playback.insert(anime_id, crate::state::PlaybackProgress { ep, t: 0.0, dur: 0.0, at });
        }
        saved.journal.push(event);
    });
}

fn skip_range(data: &Value, key: &str) -> Option<SkipRange> {
    let range = data.get(key)?;
    let start = range.get("start")?.as_f64()?;
    let end = range.get("end")?.as_f64()?;
    (start.is_finite() && end.is_finite() && end > start).then_some(SkipRange { start, end })
}

fn is_thumbnail_track(url: &str, label: &str, kind: &str) -> bool {
    let kind = kind.to_ascii_lowercase();
    if !kind.is_empty() && !kind.contains("subtitle") && !kind.contains("caption") {
        return true;
    }
    let url = url.to_ascii_lowercase();
    let label = label.to_ascii_lowercase();
    url.contains("/preview/")
        || url.contains("thumbnails.vtt")
        || url.contains("thumbnail.vtt")
        || url.contains("sprite_")
        || label.contains("thumbnail")
        || label.contains("sprite")
}

fn subtitle_tracks(data: &Value, api: &ApiClient) -> Vec<SubtitleTrack> {
    data.get("subtitles")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|track| {
            let url = track
                .get("url")
                .or_else(|| track.get("file"))
                .and_then(Value::as_str)?;
            let label = track
                .get("label")
                .or_else(|| track.get("language"))
                .or_else(|| track.get("lang"))
                .and_then(Value::as_str)
                .unwrap_or("Subtitles");
            let kind = track.get("kind").and_then(Value::as_str).unwrap_or("");
            if is_thumbnail_track(url, label, kind) {
                return None;
            }
            Some(SubtitleTrack {
                url: api.absolute(url),
                label: label.into(),
                lang: track
                    .get("lang")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .into(),
            })
        })
        .collect()
}

#[derive(Clone, PartialEq)]
enum StreamRequest {
    Normal,
    Resume,
    Retry,
    Recover(String),
}

/// Has Koma's server find a stream ahead of time; what it learns makes the real request quick.
pub(super) async fn warm_stream(api: &ApiClient, anime_id: i64, episode: u32, kind: &str) {
    let _ = resolve_stream(api, anime_id, episode, kind, StreamRequest::Normal).await;
}

async fn resolve_stream(
    api: &ApiClient,
    anime_id: i64,
    episode: u32,
    kind: &str,
    request: StreamRequest,
) -> Result<ResolvedStream, ApiError> {
    let (kind, language) = kind.split_once('-').unwrap_or((kind, "en"));
    let mut path = format!(
        "/api/stream/watch?source=anikoto&fallback=animeheaven&anilistId={anime_id}&ep={episode}&type={kind}"
    );
    if kind == "dub" { path.push_str("&dubLang="); path.push_str(language); }
    let resume = request == StreamRequest::Resume;
    if !resume && request != StreamRequest::Normal { path.push_str("&fresh=1"); }
    if let StreamRequest::Recover(server) = &request {
        if !server.is_empty() {
            path.push_str("&avoidServer=");
            path.extend(url::form_urlencoded::byte_serialize(server.as_bytes()));
        }
    }
    // Leave room for a cold local server to recover within the original minute.
    let wait = Duration::from_secs(if resume { 30 } else { 60 });
    let mut result = api.get_with_deadline(&path, wait).await;
    if resume && result.as_ref().is_err_and(|e| matches!(e.status,
        None | Some(StatusCode::BAD_GATEWAY | StatusCode::SERVICE_UNAVAILABLE | StatusCode::GATEWAY_TIMEOUT)
    )) {
        tokio::time::sleep(Duration::from_millis(500)).await;
        path.push_str("&fresh=1");
        result = api.get_with_deadline(&path, wait - Duration::from_millis(500)).await;
    }
    // A busy source is not a missing episode: wait as long as it asks, then go on.
    for _ in 0..3 {
        let Err(ApiError { status: Some(StatusCode::TOO_MANY_REQUESTS), retry_after, .. }) = &result else { break };
        tokio::time::sleep(Duration::from_secs(retry_after.unwrap_or(10).clamp(2, 20))).await;
        result = api.get_with_deadline(&path, wait).await;
    }
    match result {
        Ok(data) => Ok(ResolvedStream { data, audio: kind.into() }),
        Err(error) if kind == "dub" && error.status == Some(StatusCode::NOT_FOUND) => {
            Box::pin(resolve_stream(api, anime_id, episode, "sub", request)).await
        }
        Err(error) => Err(error),
    }
}

fn media_url(stream: &Value) -> Option<&str> {
    ["hlsProxyUrl", "mp4ProxyUrl", "streamUrl"].into_iter()
        .find_map(|key| stream.get(key)?.as_str().filter(|url| !url.is_empty()))
}

fn build_watch_data(raw: &Value, schedule: &[Value], source: &Value, audio: Option<AudioCounts>) -> WatchData {
    let media = media_from_value(raw).unwrap_or_default();
    let episodes = episode_index(raw, &media, schedule, source);
    let recommendations = raw
        .pointer("/recommendations/nodes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|node| node.get("mediaRecommendation"))
        .filter_map(media_from_value)
        .take(18)
        .collect();
    let trailer = raw
        .get("trailer")
        .filter(|trailer| trailer.get("site").and_then(Value::as_str) == Some("youtube"))
        .and_then(|trailer| trailer.get("id"))
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let sequel=raw.pointer("/relations/edges").and_then(Value::as_array).into_iter().flatten()
        .filter(|e|e["relationType"]=="SEQUEL" && e["node"]["type"]=="ANIME")
        .filter_map(|edge|media_from_value(&edge["node"]))
        .filter(|m|m.id!=media.id && matches!(m.status.as_deref(),Some("FINISHED"|"RELEASING")))
        .min_by_key(|m|!matches!(m.format.as_deref(),Some("TV"|"ONA"|"TV_SHORT")));
    WatchData { media, episodes, recommendations, audio, trailer, sequel }
}

async fn load_audio_counts(api: &ApiClient, anime_id: i64) -> Option<AudioCounts> {
    api.get(&format!("/api/audio?ids={anime_id}"))
        .await
        .ok()
        .and_then(|value| {
            let counts = value.get("counts")?.get(anime_id.to_string())?;
            Some(AudioCounts {
                sub: counts.get("sub").and_then(Value::as_u64).unwrap_or(0) as u32,
                dub: counts.get("dub").and_then(Value::as_u64).unwrap_or(0) as u32,
            })
        })
}

pub(crate) fn episode_index(raw: &Value, media: &Media, schedule: &[Value], source: &Value) -> Vec<Episode> {
    let mut named = BTreeMap::<u32, (String, Option<String>)>::new();
    for (index, episode) in raw
        .get("streamingEpisodes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .enumerate()
    {
        let original = episode.get("title").and_then(Value::as_str).unwrap_or("");
        let number = episode_number(original).unwrap_or(index as u32 + 1);
        named.entry(number).or_insert_with(|| {
            (
                real_title(original),
                episode
                    .get("thumbnail")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
            )
        });
    }
    let dates = schedule
        .iter()
        .filter_map(|entry| {
            Some((
                entry.get("episode")?.as_u64()? as u32,
                entry.get("airingAt")?.as_i64()?,
            ))
        })
        .collect::<BTreeMap<_, _>>();
    let sources = source
        .get("episodes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            let number = entry.get("num")?.as_u64()? as u32;
            Some((
                number,
                (
                    real_title(entry.get("title").and_then(Value::as_str).unwrap_or("")),
                    entry
                        .get("thumb")
                        .or_else(|| entry.get("thumbnail"))
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    entry["dub"] == true,
                ),
            ))
        })
        .collect::<BTreeMap<_, _>>();
    let offset = source.get("offset").and_then(Value::as_u64).unwrap_or(0) as u32;
    let declared = media.episodes.unwrap_or(0);
    let cap = media
        .next_airing_episode
        .as_ref()
        .map(|next| next.episode.saturating_sub(1))
        .unwrap_or(0)
        // AniList numbers some later seasons on from the last one: 25-48 for 24 episodes.
        .max(declared);
    let highest = named
        .keys()
        .chain(sources.keys())
        .chain(dates.keys())
        .copied()
        .max()
        .unwrap_or(0);
    let total = declared
        .max(if cap > 0 { highest.min(cap) } else { highest })
        .max(
            media
                .next_airing_episode
                .as_ref()
                .map(|next| next.episode)
                .unwrap_or(0),
        )
        .max(if matches!(media.format.as_deref(), Some("MOVIE" | "SPECIAL" | "OVA" | "ONA")) {
            1
        } else {
            0
        })
        .min(3000);
    let aired = media
        .next_airing_episode
        .as_ref()
        .map(|next| next.episode.saturating_sub(1))
        .unwrap_or_else(|| {
            if media.status.as_deref() == Some("NOT_YET_RELEASED") {
                0
            } else {
                u32::MAX
            }
        });
    (1..=total)
        .map(|number| {
            let named_entry = named.get(&(number + offset));
            let source_entry = sources.get(&number);
            let title = source_entry
                .map(|entry| entry.0.clone())
                .filter(|title| !title.is_empty())
                .or_else(|| {
                    named_entry
                        .map(|entry| entry.0.clone())
                        .filter(|title| !title.is_empty())
                })
                .unwrap_or_else(|| {
                    if media.format.as_deref() == Some("MOVIE") && total == 1 {
                        "Feature".into()
                    } else {
                        String::new()
                    }
                });
            Episode {
                n: number,
                title,
                thumb: source_entry
                    .and_then(|entry| entry.1.clone())
                    .or_else(|| named_entry.and_then(|entry| entry.1.clone())),
                at: dates.get(&number).copied(),
                later: number > aired,
                dub: source_entry.is_some_and(|entry| entry.2),
            }
        })
        .collect()
}

fn episode_number(title: &str) -> Option<u32> {
    let lower = title.to_ascii_lowercase();
    let rest = lower.strip_prefix("episode ")?;
    let digits = rest
        .chars()
        .take_while(char::is_ascii_digit)
        .collect::<String>();
    digits.parse().ok()
}

fn real_title(title: &str) -> String {
    let trimmed = title.trim();
    if trimmed.to_ascii_lowercase().starts_with("episode ") {
        if let Some(split) = trimmed.find(['-', ':', '–']) {
            let candidate = trimmed[split + 1..].trim();
            if !candidate.is_empty()
                && !candidate.to_ascii_lowercase().starts_with("episode ")
                && candidate != "Untitled"
            {
                return candidate.into();
            }
        }
    }
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("untitled")
        || episode_number(trimmed)
            .is_some_and(|number| trimmed.eq_ignore_ascii_case(&format!("Episode {number}")))
    {
        String::new()
    } else {
        trimmed.into()
    }
}

fn format_air_date(timestamp: i64) -> String {
    chrono::DateTime::from_timestamp(timestamp, 0)
        .map(|date| {
            date.with_timezone(&chrono::Local)
                .format("%b %d, %Y")
                .to_string()
        })
        .unwrap_or_default()
}

fn speed_label(rate: f64) -> String {
    if rate == 1.0 {
        "Normal".into()
    } else {
        format!("{rate}×")
    }
}

pub(super) fn format_time(seconds: f64) -> String {
    if !seconds.is_finite() {
        return "0:00".into();
    }
    let seconds = seconds.max(0.0).round() as u64;
    let hours = seconds / 3600;
    let minutes = seconds % 3600 / 60;
    let seconds = seconds % 60;
    if hours > 0 {
        format!("{hours}:{minutes:02}:{seconds:02}")
    } else {
        format!("{minutes}:{seconds:02}")
    }
}

#[cfg(test)]
mod tests {
    use crate::state::LibraryEntry;
    use super::*;

    #[test]
    fn upcoming_or_unrelated_titles_never_autoplay() {
        let mut media=json!({"id":1,"relations":{"edges":[
            {"relationType":"SEQUEL","node":{"type":"ANIME","id":2,"status":"NOT_YET_RELEASED"}},
            {"relationType":"SIDE_STORY","node":{"type":"ANIME","id":3,"status":"FINISHED"}}
        ]}});
        assert!(build_watch_data(&media,&[],&Value::Null,None).sequel.is_none());
        media["relations"]["edges"][0]["node"]["status"]=json!("RELEASING");
        assert_eq!(build_watch_data(&media,&[],&Value::Null,None).sequel.unwrap().id,2);
    }

    #[test]
    fn player_time_matches_the_electron_format() {
        assert_eq!(format_time(0.0), "0:00");
        assert_eq!(format_time(65.0), "1:05");
        assert_eq!(format_time(3661.0), "1:01:01");
        assert_eq!(format_time(f64::NAN), "0:00");
    }

    #[test]
    fn watched_episodes_remain_exact_when_one_is_unmarked() {
        let mut saved = PersistentState::default();
        saved.library.insert(
            7,
            LibraryEntry {
                progress: 3,
                ..LibraryEntry::default()
            },
        );
        update_watched(&mut saved, 7, 2, false);
        assert_eq!(
            saved
                .watched
                .get(&7)
                .unwrap()
                .iter()
                .copied()
                .collect::<Vec<_>>(),
            vec![1, 3]
        );
        assert_eq!(saved.library.get(&7).unwrap().progress, 2);
        update_watched(&mut saved, 7, 2, true);
        assert_eq!(saved.watched.get(&7).unwrap().len(), 3);
    }

    #[test]
    fn resume_retries_a_cold_server_with_the_same_episode_and_fresh_link() {
        use std::io::{BufRead, BufReader, Write};
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let api = ApiClient::new(format!("http://{}", server.local_addr().unwrap()));
        let worker = std::thread::spawn(move || {
            // The prepared link first; only a retry asks for a new one.
            for (status, fresh) in [("503 Service Unavailable", ""), ("200 OK", "&fresh=1")] {
                let (mut socket, _) = server.accept().unwrap();
                let mut lines = BufReader::new(&socket).lines().map_while(Result::ok);
                let request = lines.next().unwrap();
                assert!(request.contains(&format!("anilistId=42&ep=7&type=sub{fresh} ")));
                for line in lines { if line.is_empty() { break; } }
                let body = r#"{"hlsProxyUrl":"/fixture.m3u8"}"#;
                write!(socket, "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        let stream = tokio::runtime::Builder::new_current_thread()
            .enable_all().build().unwrap()
            .block_on(resolve_stream(&api, 42, 7, "sub", StreamRequest::Resume)).unwrap();
        worker.join().unwrap();
        assert_eq!(stream.data["hlsProxyUrl"], "/fixture.m3u8");
    }

    #[test]
    fn startup_recovery_keeps_episode_and_dub_and_avoids_the_failed_server() {
        use std::io::{BufRead, BufReader, Write};
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let api = ApiClient::new(format!("http://{}", server.local_addr().unwrap()));
        let worker = std::thread::spawn(move || {
            let (mut socket, _) = server.accept().unwrap();
            let mut lines = BufReader::new(&socket).lines().map_while(Result::ok);
            let request = lines.next().unwrap();
            assert!(request.contains("anilistId=159042&ep=6&type=dub&dubLang=es&fresh=1&avoidServer=Xanime "));
            for line in lines { if line.is_empty() { break; } }
            write!(socket, "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 2\r\n\r\n{{}}").unwrap();
        });
        let result = tokio::runtime::Builder::new_current_thread()
            .enable_all().build().unwrap()
            .block_on(resolve_stream(&api, 159042, 6, "dub-es", StreamRequest::Recover("Xanime".into())));
        worker.join().unwrap();
        assert_eq!(result.unwrap().audio, "dub");
    }

    #[test]
    fn autoplay_skips_filler_and_the_sleep_timer_stops_it() {
        let episodes = (1..=5).map(|n| Episode { n, later: n == 5, ..Episode::default() }).collect::<Vec<_>>();
        let filler = |n| n == 2 || n == 3;
        assert_eq!(next_playable(&episodes, 0, |_| false), Some(2));
        assert_eq!(next_playable(&episodes, 0, filler), Some(4));
        assert_eq!(next_playable(&episodes, 3, filler), None);
        assert_eq!(next_playable(&episodes, 4, filler), None);
        assert!(!sleep_stops(0, None) && !sleep_stops(3, Some(3)));
        assert!(sleep_stops(3, Some(4)) && sleep_stops(2, Some(4)) && sleep_stops(5, None));
    }

    #[test]
    fn resume_only_honors_an_explicit_timestamp() {
        assert_eq!(resume_position(None), 0.0);
        assert_eq!(resume_position(Some(20)), 0.0);
        assert_eq!(resume_position(Some(80)), 80.0);
    }

    #[test]
    fn a_season_numbered_on_from_the_last_one_keeps_its_own_length() {
        let raw = json!({ "streamingEpisodes": [{ "title": "Episode 48 - The Beginning" }] });
        let media = Media { episodes: Some(24), ..Media::default() };
        assert_eq!(episode_index(&raw, &media, &[], &json!({})).len(), 24);
    }

    #[test]
    fn source_episode_titles_replace_empty_anilist_titles() {
        let raw = json!({ "streamingEpisodes": [{ "title": "Episode 1 - Untitled" }] });
        let media = Media {
            episodes: Some(1),
            ..Media::default()
        };
        let source =
            json!({ "episodes": [{ "num": 1, "title": "The Beginning", "thumb": "/thumb.jpg", "dub": true }] });
        let episodes = episode_index(&raw, &media, &[], &source);
        assert_eq!(episodes.len(), 1);
        assert_eq!(episodes[0].display_title(), "The Beginning");
        assert_eq!(episodes[0].thumb.as_deref(), Some("/thumb.jpg"));
        assert!(episodes[0].dub);
    }
}
