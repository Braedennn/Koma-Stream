//! Saving episodes as video files on this computer, one after another.
use crate::{app::AppContext, icons::Icon, state::Settings, views::{CaptionGrid, caption_look}};
use dioxus::prelude::*;
use std::collections::{BTreeMap, BTreeSet};
#[cfg(windows)]
use crate::draw;
#[cfg(windows)]
use std::{io::Write, os::windows::ffi::OsStrExt, path::Path, time::Duration};

/// What the popup offers to save.
#[derive(Clone, PartialEq)]
pub struct Offer {
    pub anime_id: i64,
    /// "sub", or "dub-" and the language.
    pub kind: String,
    pub episode: u32,
    pub episodes: Vec<u32>,
}

// Global, so a download goes on while other pages are open.
static OFFER: GlobalSignal<Option<Offer>> = Signal::global(|| None);
static PICKED: GlobalSignal<BTreeSet<u32>> = Signal::global(BTreeSet::new);
static OPEN: GlobalSignal<bool> = Signal::global(|| false);
/// What is being saved: the episodes, how many are dealt with, and the current one's progress.
static JOB: GlobalSignal<Option<(Vec<u32>, usize, String)>> = Signal::global(|| None);
static STOP: GlobalSignal<bool> = Signal::global(|| false);
static OUTCOME: GlobalSignal<String> = Signal::global(String::new);
/// The audio a saved episode opens with, whatever the viewer usually prefers.
pub static PLAY_AS: GlobalSignal<Option<String>> = Signal::global(|| None);

const QUALITIES: [(&str, &str); 4] = [("", "Best"), ("720", "720p"), ("480", "480p"), ("360", "360p")];
const SUBTITLES: [(&str, &str); 4] = [("none", "No subtitles"), ("srt", "Plain"), ("mine", "My Koma look"), ("own", "Custom look")];

fn chosen<'a>(settings: &'a Settings, key: &str, usual: &'a str) -> &'a str {
    settings.download.get(key).map_or(usual, String::as_str)
}

/// Most people don't want subtitles with a dub, so that is a choice of its own.
fn subs_key(dub: bool) -> &'static str {
    if dub { "dubSubs" } else { "subs" }
}

fn subtitles(settings: &Settings, dub: bool) -> &str {
    chosen(settings, subs_key(dub), if dub { "none" } else { "srt" })
}

/// How the subtitles are to look: as in Koma, with the changes made in the popup.
fn look(settings: &Settings, dub: bool) -> BTreeMap<String, String> {
    let mut look = caption_look(&settings.caption_style);
    if subtitles(settings, dub) == "own" {
        look.extend(settings.download.iter().filter(|(key, _)| key.starts_with("cc")).map(|(key, value)| (key.clone(), value.clone())));
    }
    look
}

/// The part of the server's address that says what was chosen.
#[cfg_attr(not(windows), allow(dead_code))]
fn choices(settings: &Settings, dub: bool) -> String {
    let mut query = url::form_urlencoded::Serializer::new(String::new());
    let quality = chosen(settings, "quality", "");
    if !quality.is_empty() {
        query.append_pair("quality", quality);
    }
    match subtitles(settings, dub) {
        "mine" | "own" => {
            query.append_pair("subs", "ass").extend_pairs(look(settings, dub));
        }
        plain => {
            query.append_pair("subs", plain);
        }
    }
    query.finish()
}

/// What the Download button says.
pub fn label() -> String {
    match &*JOB.read() {
        None => "Download".into(),
        Some((list, _, note)) if list.len() == 1 => note.clone(),
        Some((list, at, note)) => format!("{}/{} · {note}", at + 1, list.len()),
    }
}

/// Asks which episodes to save, or shows how the current ones are doing.
pub fn open(offer: Offer) {
    if JOB.peek().is_none() {
        *PICKED.write() = [offer.episode].into();
        *OFFER.write() = Some(offer);
    }
    *OPEN.write() = true;
}

fn close() {
    *OPEN.write() = false;
    if JOB.peek().is_none() {
        OUTCOME.write().clear();
    }
}

#[component]
pub fn DownloadDialog() -> Element {
    let context = use_context::<AppContext>();
    if !OPEN() {
        return rsx! {};
    }
    let Some(offer) = OFFER() else { return rsx! {} };
    let (first, all) = (offer.episode, offer.episodes.clone());
    let (rest, every) = (all.clone(), all.clone());
    let picked = PICKED();
    let settings = context.state.read().saved.settings.clone();
    let quality = chosen(&settings, "quality", "").to_owned();
    let dub = offer.kind.starts_with("dub");
    let kind = if dub { "dub" } else { "sub" };
    let subs = subtitles(&settings, dub).to_owned();
    let styled = matches!(subs.as_str(), "mine" | "own");
    #[cfg(windows)]
    let draws = draw::converter().is_some();
    #[cfg(not(windows))]
    let draws = false;
    let look = look(&settings, dub);
    let shown = serde_json::json!(look);
    let set = move |key: String, value: String| context.update_saved(|saved| { saved.settings.download.insert(key, value); });
    rsx! {
        dialog { class: "modal", id: "downloads", aria_labelledby: "downloads-title",
            onmounted: move |_| { document::eval("document.getElementById('downloads')?.showModal()"); },
            oncancel: move |_| close(),
            div { class: "modal-body",
                header { class: "settings-head-top",
                    h2 { id: "downloads-title", "Download episodes" }
                    button { class: "icon-btn", r#type: "button", aria_label: "Close", onclick: move |_| close(), Icon { name: "x" } }
                }
                if let Some((list, at, note)) = JOB() {
                    p { role: "status", "Episode {list[at]}" if list.len() > 1 { " ({at + 1} of {list.len()})" } ": {note}" }
                    p { class: "fine", "You can keep watching or browsing, but keep Koma open." }
                    div { class: "modal-actions",
                        button { class: "btn btn-ghost", r#type: "button", disabled: STOP(), onclick: move |_| *STOP.write() = true, if STOP() { "Stopping…" } else { "Stop downloading" } }
                    }
                } else {
                    if !OUTCOME.read().is_empty() { p { role: "status", b { {OUTCOME()} } } }
                    div { class: "dl-quick",
                        button { class: "btn btn-ghost btn-sm", r#type: "button", onclick: move |_| *PICKED.write() = [first].into(), "Only episode {first}" }
                        button { class: "btn btn-ghost btn-sm", r#type: "button", onclick: move |_| *PICKED.write() = rest.iter().copied().filter(|n| *n >= first).collect(), "From here on" }
                        button { class: "btn btn-ghost btn-sm", r#type: "button", onclick: move |_| *PICKED.write() = every.iter().copied().collect(), "All {all.len()}" }
                    }
                    div { class: "dl-eps", role: "group", aria_label: "Episodes",
                        for n in all.clone() {
                            button { key: "{n}", r#type: "button", aria_label: "Episode {n}", aria_pressed: picked.contains(&n), onclick: move |_| {
                                let mut picked = PICKED.write();
                                if !picked.remove(&n) { picked.insert(n); }
                            }, "{n}" }
                        }
                    }
                    div { class: "dl-pick", role: "radiogroup", aria_label: "Quality", b { "Quality" }
                        div { class: "seg-ctl",
                            for (value, text) in QUALITIES {
                                button { key: "{value}", r#type: "button", role: "radio", "data-dl-quality": value, aria_checked: quality == value, onclick: move |_| set("quality".into(), value.into()), "{text}" }
                            }
                        }
                    }
                    p { class: "fine", "Not every video comes in every quality. Koma then saves the closest one." }
                    div { class: "dl-pick", role: "radiogroup", aria_label: "Subtitles", b { "Subtitles" }
                        div { class: "seg-ctl",
                            for (value, text) in SUBTITLES {
                                button { key: "{value}", r#type: "button", role: "radio", "data-dl-subs": value, aria_checked: subs == value, onclick: move |_| set(subs_key(dub).into(), value.into()), "{text}" }
                            }
                        }
                    }
                    if styled {
                        div {
                            if subs == "own" { CaptionGrid { prefs: look, on_change: move |(key, value)| set(key, value) } }
                            // A list, as only there a new key draws it anew: it has to follow every change.
                            for shown in [shown] {
                                div { key: "{shown}", class: "cc-preview", onmounted: move |_| { document::eval(&format!("window.komaFeatures?.look({shown})")); }, span { "Subtitles" } }
                            }
                        }
                    }
                    p { class: "fine",
                        match subs.as_str() {
                            "none" => "Some videos have subtitles built into the picture. Those stay.",
                            "srt" => "A small .srt file next to the video. Works in almost every player, which decides how it looks.",
                            _ if draws => "Drawn into the picture in this look, so every player shows them. Takes a few more minutes per episode, and they can’t be turned off later.",
                            _ => "A small .ass file next to the video that keeps this look. If your player doesn’t follow it, pick Plain.",
                        }
                        if dub && subs != "none" { " With a dub, some episodes only have subtitles for signs and songs." }
                        if subs != "none" && !(styled && draws) { " Koma’s Downloads page, VLC and mpv show it by themselves. In Windows Media Player, open the subtitles menu and pick “Choose subtitle file”." }
                    }
                    p { class: "fine", "Saved as {kind}, one after another. An episode is often 100 to 500 MB." }
                    div { class: "modal-actions",
                        button { class: "btn btn-primary", r#type: "button", disabled: picked.is_empty(), onclick: move |_| start(context, offer.clone()),
                            if picked.len() == 1 { "Download episode {picked.first().unwrap()}" } else { "Download {picked.len()} episodes" }
                        }
                    }
                }
            }
        }
    }
}

#[cfg(not(windows))]
fn start(_: AppContext, _: Offer) {}

/// What became of an episode's subtitles.
#[cfg(windows)]
#[derive(Clone, Copy, PartialEq)]
enum Subtitles {
    /// The source has none apart from the picture.
    None,
    Lost,
    Beside,
    Drawn,
    /// They should have been drawn in, but are in a file next to the video.
    NotDrawn,
}

/// Why an episode wasn't saved, and whether trying the next one makes sense.
#[cfg(windows)]
struct Failure {
    why: String,
    last: bool,
}
#[cfg(windows)]
impl From<&str> for Failure {
    fn from(why: &str) -> Self {
        Self { why: why.into(), last: false }
    }
}
#[cfg(windows)]
impl From<crate::api::ApiError> for Failure {
    fn from(error: crate::api::ApiError) -> Self {
        Self { why: error.to_string(), last: false }
    }
}
#[cfg(windows)]
impl From<std::io::Error> for Failure {
    fn from(error: std::io::Error) -> Self {
        let why = if error.kind() == std::io::ErrorKind::StorageFull { FULL.into() } else { format!("Windows couldn’t write the file: {error}") };
        Self { why, last: true }
    }
}
#[cfg(windows)]
const FULL: &str = "There isn’t enough free space on that drive.";

#[cfg(windows)]
fn say(text: String) {
    if let Some(job) = JOB.write().as_mut() {
        job.2 = text;
    }
}

#[cfg(windows)]
fn start(mut context: AppContext, offer: Offer) {
    if JOB.peek().is_some() || PICKED.peek().is_empty() {
        return;
    }
    let list: Vec<u32> = PICKED.peek().iter().copied().collect();
    // As it is now: a change made while this runs is for the next time.
    let extra = choices(&context.state.peek().saved.settings, offer.kind.starts_with("dub"));
    let quality = chosen(&context.state.peek().saved.settings, "quality", "").to_owned();
    *STOP.write() = false;
    OUTCOME.write().clear();
    *JOB.write() = Some((list.clone(), 0, "Finding the video…".into()));
    dioxus::core::spawn_forever(async move {
        // One file gets a name of the viewer's choice, several get a folder.
        let folder = if list.len() > 1 {
            match rfd::AsyncFileDialog::new().set_title("Choose a folder for the episodes").pick_folder().await {
                Some(folder) => Some(folder.path().to_owned()),
                None => return *JOB.write() = None,
            }
        } else {
            None
        };
        let (mut saved, mut row, mut missed, mut last, mut place, mut other) = (0, 0, Vec::new(), String::new(), String::new(), Vec::new());
        let mut became = Vec::new();
        for (at, episode) in list.iter().copied().enumerate() {
            if *STOP.peek() {
                break;
            }
            if at > 0 {
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
            *JOB.write() = Some((list.clone(), at, "Finding the video…".into()));
            match save(context, &offer, episode, &extra, folder.as_deref()).await {
                Ok(Some((path, height, subtitles))) => {
                    if quality.parse::<f64>().is_ok_and(|wanted| (height - wanted).abs() > wanted * 0.05) {
                        other.push(episode.to_string());
                    }
                    became.push((episode, subtitles));
                    saved += 1;
                    PICKED.write().remove(&episode); // what stays picked is still to do
                    row = 0;
                    place = path;
                }
                Ok(None) => {
                    if folder.is_none() {
                        return *JOB.write() = None;
                    }
                }
                Err(failure) => {
                    missed.push(episode);
                    last = failure.why;
                    row += 1;
                    // Three in a row is not bad luck with one episode; asking on would only annoy the source.
                    if failure.last || row == 3 {
                        missed.extend(&list[at + 1..]);
                        break;
                    }
                }
            }
        }
        let place = folder.map_or(place, |folder| folder.display().to_string());
        let stopped = *STOP.peek();
        let mut text = if stopped {
            if saved > 0 { format!("Stopped. {saved} of {} episodes were saved in {place}.", list.len()) } else { "Stopped. Nothing was saved.".into() }
        } else if missed.is_empty() {
            if list.len() == 1 { format!("Saved {place}.") } else { format!("All {saved} episodes are saved in {place}.") }
        } else {
            let missed = missed.iter().map(u32::to_string).collect::<Vec<_>>().join(", ");
            let some = if saved > 0 { format!("{saved} of {} episodes were saved. ", list.len()) } else { String::new() };
            format!("{some}Not saved: episode {missed}. {last}")
        };
        if !other.is_empty() {
            text += &format!(" Episode {} didn’t come in {quality}p, so you got the closest quality.", other.join(", "));
        }
        let which = |kind| became.iter().filter(|(_, became)| *became == kind).map(|(episode, _)| episode.to_string()).collect::<Vec<_>>().join(", ");
        if !which(Subtitles::Beside).is_empty() {
            text += " The subtitles are in a small file next to the video.";
        }
        let (plain, bare, lost) = (which(Subtitles::NotDrawn), which(Subtitles::None), which(Subtitles::Lost));
        if !plain.is_empty() {
            text += &format!(" The subtitles couldn’t be drawn into episode {plain}, so they are in a small file next to it.");
        }
        if !bare.is_empty() && !extra.contains("subs=none") {
            let picture = if offer.kind == "sub" { " They are usually in the picture already." } else { "" };
            text += &format!(" Episode {bare} has no separate subtitles.{picture}");
        }
        if !lost.is_empty() {
            text += &format!(" The subtitles of episode {lost} couldn’t be saved.");
        }
        *JOB.write() = None;
        // Something that went wrong has to be readable for longer than a passing note.
        if *OPEN.peek() || !(stopped || missed.is_empty()) {
            *OUTCOME.write() = text;
            *OPEN.write() = true;
        } else {
            context.state.write().notice = Some(text);
        }
    });
}

/// Where the episode was saved, how tall its picture is and what became of its subtitles, or nothing when the viewer changed their mind.
#[cfg(windows)]
async fn save(context: AppContext, offer: &Offer, episode: u32, extra: &str, folder: Option<&Path>) -> Result<Option<(String, f64, Subtitles)>, Failure> {
    let query = format!("anilistId={}&ep={episode}&type={}&{extra}", offer.anime_id, offer.kind.replace('-', "&dubLang="));
    let info = context.api.get(&format!("/api/download/info?{query}")).await?;
    let name = info["name"].as_str().ok_or("The video has no name.")?;
    let subtitles = info["subtitles"].as_str().and_then(|name| Path::new(name).extension());
    // A look of one's own is drawn into the picture. Such a video has a name of its own, so both kinds can be kept.
    let drawn = name.strip_suffix(").mp4").filter(|_| subtitles.is_some_and(|kind| kind == "ass") && draw::converter().is_some()).map(|name| format!("{name}, with subtitles).mp4"));
    let suggested = drawn.as_deref().unwrap_or(name);
    let mut target = match folder {
        Some(folder) => folder.join(suggested),
        None => match rfd::AsyncFileDialog::new().set_file_name(suggested).save_file().await {
            Some(file) => file.path().to_owned(),
            None => return Ok(None),
        },
    };
    // A season that was stopped goes on where it was; only whole files carry this name.
    let there = folder.is_some() && target.exists();
    let mut became = if drawn.is_some() { Subtitles::Drawn } else { Subtitles::None };
    if !there && drawn.is_some() {
        let beside = target.parent().ok_or("That folder can’t be used.")?;
        let video = tempfile::NamedTempFile::new_in(beside)?.into_temp_path();
        if !fetch(context, "video", &query, &video).await? {
            return Ok(None);
        }
        match draw_in(context, &query, &video, &target).await? {
            Some(true) => {}
            Some(false) => {
                became = Subtitles::NotDrawn;
                if let Some(folder) = folder {
                    target = folder.join(name);
                }
                video.persist(&target).map_err(|error| error.error)?;
            }
            None => return Ok(None),
        }
    } else if !there && !fetch(context, "video", &query, &target).await? {
        return Ok(None);
    }
    // Players load subtitles by themselves when they carry the video's name. The video is good without them.
    let mut files = vec![target.clone()];
    if let Some(kind) = subtitles.filter(|_| became != Subtitles::Drawn) {
        let subtitles = target.with_extension(kind);
        if fetch(context, "subtitles", &query, &subtitles).await.is_ok_and(|done| done) {
            files.push(subtitles);
            if became == Subtitles::None {
                became = Subtitles::Beside;
            }
        } else {
            became = Subtitles::Lost;
        }
    }
    // Puts it on the Downloads page. The file is good without it.
    let mut entry = info["saved"].clone();
    entry["files"] = files.iter().map(|file| file.display().to_string()).collect::<Vec<_>>().into();
    let _ = context.api.post("/api/downloads", &entry).await;
    Ok(Some((target.display().to_string(), info["height"].as_f64().unwrap_or(0.0), became)))
}

/// Makes `target` from the video, with its subtitles in the picture. False when that can't be done,
/// nothing when the viewer stopped it.
#[cfg(windows)]
async fn draw_in(context: AppContext, query: &str, video: &Path, target: &Path) -> Result<Option<bool>, Failure> {
    let (folder, beside) = (tempfile::tempdir()?, target.parent().ok_or("That folder can’t be used.")?);
    if !fetch(context, "subtitles", query, &folder.path().join("s.ass")).await.unwrap_or(false) {
        return Ok(if *STOP.peek() { None } else { Some(false) });
    }
    // The new video is about as large as the first, which goes away only once this one is whole.
    if free_space(beside) < std::fs::metadata(video)?.len() * 3 / 2 {
        return Err(Failure { why: FULL.into(), last: true });
    }
    let out = tempfile::NamedTempFile::new_in(beside)?.into_temp_path();
    if draw::start(video, folder.path(), "s.ass", &out).is_err() {
        return Ok(Some(false));
    }
    let done = loop {
        if *STOP.peek() {
            draw::stop();
            return Ok(None);
        }
        if let Some(done) = draw::ended() {
            break done;
        }
        say(format!("Adding the subtitles… {}%", draw::percent()));
        tokio::time::sleep(Duration::from_millis(500)).await;
    };
    if done {
        out.persist(target).map_err(|error| error.error)?;
    }
    Ok(Some(done))
}

#[cfg(windows)]
fn free_space(folder: &Path) -> u64 {
    let path: Vec<u16> = folder.as_os_str().encode_wide().chain([0]).collect();
    let mut free = 0;
    // SAFETY: the path ends in a zero and `free` outlives the call.
    let known = unsafe { windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(path.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()) };
    if known == 0 { u64::MAX } else { free }
}

/// Writes beside the target first, so a stopped download never looks finished.
/// False when the viewer stopped it.
#[cfg(windows)]
async fn fetch(context: AppContext, part: &str, query: &str, target: &Path) -> Result<bool, Failure> {
    let mut response = context.api.download(&format!("/api/download/{part}?{query}")).await?;
    let folder = target.parent().ok_or("That folder can’t be used.")?;
    let mut file = tempfile::NamedTempFile::new_in(folder)?;
    let (mut total, mut told) = (0_u64, 0);
    while let Some(chunk) = response.chunk().await.map_err(|_| "The video stopped arriving.")? {
        if *STOP.peek() {
            return Ok(false);
        }
        file.write_all(&chunk)?;
        total += chunk.len() as u64;
        if total / 5_000_000 != told {
            told = total / 5_000_000;
            let whole = context.api.get(&format!("/api/download/progress?{query}")).await.ok().and_then(|value| value["total"].as_u64());
            let saved = total / 1_000_000;
            say(match whole {
                Some(whole) if whole.saturating_sub(total) > free_space(folder) => return Err(Failure { why: FULL.into(), last: true }),
                Some(whole) => format!("{saved}/{} MB", saved.max((whole + 500_000) / 1_000_000)),
                None => format!("{saved} MB"),
            });
        }
    }
    file.persist(target).map_err(|error| error.error)?;
    Ok(true)
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn the_choices_reach_the_server() {
        let mut settings = crate::state::Settings::default();
        assert_eq!(super::choices(&settings, false), "subs=srt");
        settings.caption_style.insert("ccSize".into(), "large".into());
        settings.download = [("quality", "720"), ("subs", "mine"), ("ccSize", "huge"), ("ccCustomFont", "A&B")].map(|(key, value)| (key.into(), value.into())).into();
        assert_eq!(super::choices(&settings, true), "quality=720&subs=none");
        assert!(super::choices(&settings, false).contains("ccSize=large"));
        settings.download.insert("subs".into(), "own".into());
        let own = super::choices(&settings, false);
        assert!(own.starts_with("quality=720&subs=ass&") && own.contains("ccSize=huge") && own.contains("ccCustomFont=A%26B"));
    }

    #[test]
    fn free_space_is_read_for_real_folders_only() {
        let here = super::free_space(&std::env::temp_dir());
        assert!(here > 0 && here < u64::MAX);
        assert_eq!(super::free_space(std::path::Path::new("Q:\\no such folder\\")), u64::MAX);
    }
}
