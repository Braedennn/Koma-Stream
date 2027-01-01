use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistentState {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub library: BTreeMap<i64, LibraryEntry>,
    #[serde(default)]
    pub reading: BTreeMap<String, ReadingProgress>,
    #[serde(default)]
    pub settings: Settings,
    #[serde(default)]
    pub continue_hidden: BTreeSet<i64>,
    /// Shows that never appear on Home.
    #[serde(default)]
    pub hidden: BTreeSet<i64>,
    #[serde(default)]
    pub journal: Vec<EpisodeEvent>,
    #[serde(default)]
    pub watched: BTreeMap<i64, BTreeSet<u32>>,
    #[serde(default)]
    pub marked_unwatched: BTreeMap<i64, BTreeSet<u32>>,
    #[serde(default)]
    pub playback: BTreeMap<i64, PlaybackProgress>,
}

impl Default for PersistentState {
    fn default() -> Self {
        Self {
            version: 1,
            library: BTreeMap::new(),
            reading: BTreeMap::new(),
            settings: Settings::default(),
            continue_hidden: BTreeSet::new(),
            hidden: BTreeSet::new(),
            journal: Vec::new(),
            watched: BTreeMap::new(),
            marked_unwatched: BTreeMap::new(),
            playback: BTreeMap::new(),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpisodeEvent {
    pub id: i64,
    pub ep: u32,
    /// Milliseconds since the Unix epoch, matching the original Koma journal.
    pub at: i64,
    pub dur: Option<f64>,
    #[serde(rename = "type", default = "default_audio")]
    pub audio: String,
}

fn default_audio() -> String {
    "sub".into()
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackProgress {
    pub ep: u32,
    pub t: f64,
    pub dur: f64,
    pub at: i64,
}

impl PlaybackProgress {
    /// Is there something of the episode to come back to?
    pub fn resumable(&self) -> bool {
        self.ep > 0 && self.t > 20. && self.dur - self.t > 30.
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryEntry {
    #[serde(default = "default_listed")]
    pub listed: bool,
    pub status: String,
    pub progress: u32,
    pub score: Option<u8>,
    pub notes: Option<String>,
    pub updated_at: i64,
    #[serde(default)]
    pub rewatch: u32,
    #[serde(default)]
    pub tags: Vec<String>,
}

fn default_listed() -> bool {
    true
}

fn default_true() -> bool {
    true
}

impl LibraryEntry {
    pub fn listed() -> Self {
        Self {
            listed: true,
            ..Self::default()
        }
    }

    pub fn in_library(&self) -> bool {
        self.listed || !self.status.is_empty() || self.progress > 0
    }
}

impl PersistentState {
    pub fn in_list(&self, id: i64) -> bool {
        self.library.get(&id).is_some_and(|entry| entry.listed)
    }

    pub fn in_library(&self, id: i64) -> bool {
        self.library.get(&id).is_some_and(LibraryEntry::in_library) || self.started(id)
    }

    /// In the middle of an episode, and not taken out of Continue watching.
    pub fn started(&self, id: i64) -> bool {
        self.playback.contains_key(&id) && !self.continue_hidden.contains(&id)
    }

    pub fn watched_episodes(&self, id: i64) -> BTreeSet<u32> {
        if let Some(watched) = self.watched.get(&id) {
            return watched.clone();
        }
        let progress = self.library.get(&id).map(|entry| entry.progress).unwrap_or(0);
        (1..=progress).collect()
    }

    pub fn library_ids(&self) -> Vec<i64> {
        self.library
            .keys()
            .chain(self.playback.keys())
            .copied()
            .filter(|&id| self.in_library(id))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    }

    pub fn toggle_list(&mut self, id: i64) -> bool {
        let entry = self.library.entry(id).or_default();
        entry.listed = !entry.listed;
        entry.updated_at = chrono::Local::now().timestamp();
        entry.listed
    }
}

impl Default for LibraryEntry {
    fn default() -> Self {
        Self {
            listed: false,
            status: String::new(),
            progress: 0,
            score: None,
            notes: None,
            updated_at: 0,
            rewatch: 0,
            tags: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingProgress {
    pub manga_id: String,
    pub title: String,
    /// Empty in progress saved by 1.13.1 and older.
    #[serde(default)]
    pub cover: String,
    pub chapter_id: String,
    pub chapter: String,
    pub page: u32,
    pub completed: bool,
    pub updated_at: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub manga_mode: ReaderMode,
    pub manga_fit: ReaderFit,
    pub tv_manga_fit: ReaderFit,
    /// The chapter source of titles moved away from the automatic one.
    pub manga_sources: BTreeMap<String, String>,
    pub reduce_motion: bool,
    pub theme: String,
    pub preferred_audio: String,
    pub dub_language: String,
    pub picture: String,
    pub subtitle_language: String,
    pub caption_style: BTreeMap<String, String>,
    /// What to save besides the episodes: "quality", "subs", "dubSubs", and a look (cc…) of its own.
    pub download: BTreeMap<String, String>,
    pub auto_next: bool,
    pub auto_season: bool,
    /// Seconds one press of an arrow key moves.
    pub skip_seconds: u32,
    pub skip_intro: bool,
    pub skip_outro: bool,
    pub skip_filler: bool,
    pub night_mode: bool,
    pub autoplay: bool,
    pub previews: bool,
    pub close_to_tray: bool,
    #[serde(default = "default_true")]
    pub discord_presence: bool,
    pub air_notifications: bool,
    pub volume: f64,
    pub muted: bool,
    pub speed: f64,
    pub quality: Option<u32>,
    pub upscale: String,
    pub captions: bool,
}

/// The dub languages the settings offer. The player's menu lists what an episode really has.
pub const DUB_LANGUAGES: [(&str, &str); 10] = [
    ("en", "English"), ("es", "Spanish"), ("pt", "Portuguese"), ("fr", "French"),
    ("de", "German"), ("it", "Italian"), ("ru", "Russian"), ("hi", "Hindi"),
    ("ta", "Tamil"), ("te", "Telugu"),
];

pub fn dub_language_name(code: &str) -> &str {
    DUB_LANGUAGES.iter().find(|(known, _)| *known == code).map_or(code, |(_, name)| name)
}

impl Settings {
    /// The audio to ask for: "sub", or "dub-" and the language.
    pub fn audio(&self) -> String {
        if self.preferred_audio == "dub" { format!("dub-{}", self.dub_language) } else { "sub".into() }
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            manga_mode: ReaderMode::Paged,
            manga_fit: ReaderFit::Screen,
            tv_manga_fit: ReaderFit::Screen,
            manga_sources: BTreeMap::new(),
            reduce_motion: false,
            theme: "dark".into(),
            preferred_audio: "sub".into(),
            dub_language: "en".into(),
            picture: "fill".into(),
            subtitle_language: String::new(),
            caption_style: BTreeMap::new(),
            download: BTreeMap::new(),
            auto_next: true,
            auto_season: false,
            skip_seconds: 5,
            skip_intro: false,
            skip_outro: false,
            skip_filler: false,
            night_mode: false,
            autoplay: true,
            previews: true,
            close_to_tray: true,
            discord_presence: true,
            air_notifications: false,
            volume: 1.0,
            muted: false,
            speed: 1.0,
            quality: None,
            upscale: "off".into(),
            captions: true,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReaderMode {
    #[default]
    Paged,
    Continuous,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReaderFit {
    #[default]
    Screen,
    Width,
}

#[derive(Clone, Debug)]
pub struct Storage {
    path: PathBuf,
}

impl Storage {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }

    pub fn default_location() -> Self {
        let path=default_state_path();
        if cfg!(feature="tv") || std::env::var("KOMA_TV").is_ok_and(|v|v=="1") {
            Self::new(TvProfiles::load().map(|p|p.path()).unwrap_or(path))
        }else{Self::new(path)}
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn load(&self) -> Result<PersistentState, String> {
        if !self.path.exists() {
            return Ok(PersistentState::default());
        }
        let raw = fs::read_to_string(&self.path)
            .map_err(|error| format!("Could not read Koma's saved state: {error}"))?;
        serde_json::from_str(&raw)
            .map_err(|error| format!("Koma's saved state is invalid: {error}"))
    }

    pub fn save(&self, state: &PersistentState) -> Result<(), String> {
        self.save_json(state)
    }

    pub(crate) fn save_json(&self, state: &impl Serialize) -> Result<(), String> {
        let parent = self
            .path
            .parent()
            .ok_or("The state path has no parent directory.")?;
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create Koma's data directory: {error}"))?;
        let temporary = self.path.with_extension("json.tmp");
        let bytes = serde_json::to_vec_pretty(state).map_err(|error| error.to_string())?;
        fs::write(&temporary, bytes)
            .map_err(|error| format!("Could not save Koma's state: {error}"))?;
        replace_file(&temporary, &self.path)
            .map_err(|error| format!("Could not replace Koma's saved state: {error}"))?;
        Ok(())
    }
}

// The optional desktop TV layout has its own profile directory. Android TV
// uses the existing WebView profile picker before its modules load.
#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct TvProfiles {
    pub current:u64,
    pub names:BTreeMap<u64,String>,
}
impl TvProfiles {
    fn registry()->Storage {Storage::new(default_state_path().with_extension("tv-profiles.json"))}
    pub fn path(&self)->PathBuf {
        if self.current==0 {default_state_path()} else {default_state_path().with_extension(format!("tv-{}.json",self.current))}
    }
    pub fn load()->Result<Self,String>{
        let file=Self::registry();
        if !file.path.exists(){return Ok(Self{current:0,names:BTreeMap::from([(0,"Default".into())])});}
        let data=fs::read(file.path).map_err(|e|e.to_string())?;
        let p:Self=serde_json::from_slice(&data).map_err(|e|e.to_string())?;
        if !p.names.contains_key(&p.current)||!p.names.contains_key(&0){return Err("Invalid profile directory".into())}
        Ok(p)
    }
    pub fn save(&self)->Result<(),String>{Self::registry().save_json(self)}
}

fn default_version() -> u32 {
    1
}

fn replace_file(temporary: &Path, destination: &Path) -> std::io::Result<()> {
    #[cfg(not(target_os = "windows"))]
    return fs::rename(temporary, destination);
    #[cfg(target_os = "windows")]
    {
        if !destination.exists() {
            return fs::rename(temporary, destination);
        }
        let backup = destination.with_extension("json.backup");
        if backup.exists() {
            fs::remove_file(&backup)?;
        }
        fs::rename(destination, &backup)?;
        match fs::rename(temporary, destination) {
            Ok(()) => {
                fs::remove_file(backup)?;
                Ok(())
            }
            Err(error) => {
                let _ = fs::rename(backup, destination);
                Err(error)
            }
        }
    }
}

fn default_state_path() -> PathBuf {
    if let Ok(path) = std::env::var("KOMA_RUST_STATE") {
        return PathBuf::from(path);
    }
    #[cfg(target_os = "windows")]
    {
        let root = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."));
        return root.join("Koma").join("rust-state.json");
    }
    #[cfg(target_os = "android")]
    {
        let package = if cfg!(feature = "tv") {
            "app.koma.stream.tv"
        } else {
            "app.koma.stream"
        };
        return PathBuf::from(format!("/data/user/0/{package}/files/rust-state.json"));
    }
    #[cfg(not(any(target_os = "windows", target_os = "android")))]
    {
        std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."))
            .join(".koma")
            .join("rust-state.json")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn state_round_trips_atomically() {
        let path = std::env::temp_dir().join(format!("koma-rust-test-{}.json", std::process::id()));
        let storage = Storage::new(&path);
        let mut state = PersistentState::default();
        state.library.insert(
            42,
            LibraryEntry {
                progress: 7,
                ..LibraryEntry::default()
            },
        );
        state.reading.insert(
            "manga".into(),
            ReadingProgress {
                manga_id: "manga".into(),
                title: "Title".into(),
                cover: String::new(),
                chapter_id: "chapter".into(),
                chapter: "1".into(),
                page: 3,
                completed: false,
                updated_at: 10,
            },
        );
        storage.save(&state).unwrap();
        state.settings.reduce_motion = true;
        storage.save(&state).unwrap();
        assert_eq!(state.version, 1);
        assert_eq!(storage.load().unwrap(), state);
        let _ = fs::remove_file(path);
    }

    #[test]
    fn missing_state_uses_safe_reader_defaults() {
        let state = PersistentState::default();
        assert_eq!(state.settings.manga_fit, ReaderFit::Screen);
        assert_eq!(state.settings.tv_manga_fit, ReaderFit::Screen);
        assert_eq!(state.settings.manga_mode, ReaderMode::Paged);
    }
}
