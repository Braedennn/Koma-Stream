//! Saving episodes as video files on this computer, one after another.
use crate::{app::AppContext, icons::Icon};
use dioxus::prelude::*;
use std::collections::BTreeSet;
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
    let kind = if offer.kind.starts_with("dub") { "dub" } else { "sub" };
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
        let (mut saved, mut row, mut missed, mut last, mut place) = (0, 0, Vec::new(), String::new(), String::new());
        for (at, episode) in list.iter().copied().enumerate() {
            if *STOP.peek() {
                break;
            }
            if at > 0 {
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
            *JOB.write() = Some((list.clone(), at, "Finding the video…".into()));
            match save(context, &offer, episode, folder.as_deref()).await {
                Ok(Some(path)) => {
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
        let text = if stopped {
            if saved > 0 { format!("Stopped. {saved} of {} episodes were saved in {place}.", list.len()) } else { "Stopped. Nothing was saved.".into() }
        } else if missed.is_empty() {
            if list.len() == 1 { format!("Saved {place}") } else { format!("All {saved} episodes are saved in {place}.") }
        } else {
            let missed = missed.iter().map(u32::to_string).collect::<Vec<_>>().join(", ");
            let some = if saved > 0 { format!("{saved} of {} episodes were saved. ", list.len()) } else { String::new() };
            format!("{some}Not saved: episode {missed}. {last}")
        };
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

/// Where the episode was saved, or nothing when the viewer changed their mind.
#[cfg(windows)]
async fn save(context: AppContext, offer: &Offer, episode: u32, folder: Option<&Path>) -> Result<Option<String>, Failure> {
    let query = format!("anilistId={}&ep={episode}&type={}", offer.anime_id, offer.kind.replace('-', "&dubLang="));
    let info = context.api.get(&format!("/api/download/info?{query}")).await?;
    let name = info["name"].as_str().ok_or("The video has no name.")?;
    let target = match folder {
        Some(folder) => folder.join(name),
        None => match rfd::AsyncFileDialog::new().set_file_name(name).save_file().await {
            Some(file) => file.path().to_owned(),
            None => return Ok(None),
        },
    };
    // A season that was stopped goes on where it was; only whole files carry this name.
    if (folder.is_none() || !target.exists()) && !fetch(context, "video", &query, &target).await? {
        return Ok(None);
    }
    // Players load subtitles by themselves when they carry the video's name. The video is good without them.
    let mut files = vec![target.clone()];
    if info["subtitles"].is_string() {
        let subtitles = target.with_extension("srt");
        if fetch(context, "subtitles", &query, &subtitles).await.is_ok_and(|done| done) {
            files.push(subtitles);
        }
    }
    // Puts it on the Downloads page. The file is good without it.
    let mut entry = info["saved"].clone();
    entry["files"] = files.iter().map(|file| file.display().to_string()).collect::<Vec<_>>().into();
    let _ = context.api.post("/api/downloads", &entry).await;
    Ok(Some(target.display().to_string()))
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
    fn free_space_is_read_for_real_folders_only() {
        let here = super::free_space(&std::env::temp_dir());
        assert!(here > 0 && here < u64::MAX);
        assert_eq!(super::free_space(std::path::Path::new("Q:\\no such folder\\")), u64::MAX);
    }
}
