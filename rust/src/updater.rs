use dioxus::prelude::*;
use semver::Version;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, Instant},
};

const FEED: &str = "https://api.github.com/repos/Braedennn/Koma-Stream/releases/latest";
/// Redirects to the newest release. Unlike the API, it has no limit of 60 requests an hour.
const LATEST_PAGE: &str = "https://github.com/Braedennn/Koma-Stream/releases/latest";
const CHECK_EVERY: Duration = Duration::from_secs(300);
/// How long a release that could not be fetched waits before the API is asked again.
const RETRY_AFTER: Duration = Duration::from_secs(600);
const SETUP: &str = "Koma-Setup.exe";
const INSTALLED: &str = env!("CARGO_PKG_VERSION");
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    prerelease: bool,
    draft: bool,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    size: u64,
    digest: Option<String>,
}

#[derive(Clone)]
struct Installer {
    version: Version,
    url: String,
    size: u64,
    checksum: String,
    path: PathBuf,
}

impl Release {
    fn select(self, installed: &str, dir: &Path) -> Result<Option<Installer>> {
        let tag = self.tag_name;
        let version = Version::parse(tag.strip_prefix('v').unwrap_or(&tag))?;
        if self.draft
            || self.prerelease
            || !version.pre.is_empty()
            || !version.build.is_empty()
            || version <= Version::parse(installed)?
        {
            return Ok(None);
        }
        let asset = self
            .assets
            .into_iter()
            .find(|a| a.name == SETUP)
            .ok_or("Missing Windows installer")?;
        let url =
            format!("https://github.com/Braedennn/Koma-Stream/releases/download/{tag}/{SETUP}");
        let hash = asset
            .digest
            .as_deref()
            .and_then(|s| s.strip_prefix("sha256:"))
            .ok_or("Missing checksum")?;
        if asset.browser_download_url != url
            || !(1..=512 * 1024 * 1024).contains(&asset.size)
            || hash.len() != 64
            || !hash.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err("Invalid installer metadata".into());
        }
        Ok(Some(Installer {
            version,
            url,
            size: asset.size,
            checksum: hash.to_ascii_lowercase(),
            path: dir.join(SETUP),
        }))
    }
}

impl Installer {
    fn verified(&self) -> bool {
        let Ok(mut file) = File::open(&self.path) else {
            return false;
        };
        if !file.metadata().is_ok_and(|m| m.len() == self.size) {
            return false;
        }
        let mut hash = Sha256::new();
        io::copy(&mut file, &mut hash).is_ok() && format!("{:x}", hash.finalize()) == self.checksum
    }

    async fn prepare(&self, client: &reqwest::Client) -> Result<()> {
        let cached = self.clone();
        if tokio::task::spawn_blocking(move || cached.verified()).await? {
            return Ok(());
        }
        let dir = self.path.parent().ok_or("Missing download directory")?;
        fs::create_dir_all(dir)?;
        let mut file = tempfile::NamedTempFile::new_in(dir)?;
        let mut response = client
            .get(&self.url)
            .timeout(Duration::from_secs(600))
            .send()
            .await?
            .error_for_status()?;
        let mut hash = Sha256::new();
        let mut received = 0;
        while let Some(chunk) = response.chunk().await? {
            received += chunk.len() as u64;
            if received > self.size {
                return Err("Oversized installer".into());
            }
            file.write_all(&chunk)?;
            hash.update(&chunk);
        }
        if received != self.size || format!("{:x}", hash.finalize()) != self.checksum {
            return Err("Installer verification failed".into());
        }
        file.persist(&self.path)?;
        Ok(())
    }

    /// "Later" was chosen for this version within the last day.
    fn deferred(&self) -> bool {
        let later = self.path.with_extension("later");
        fs::read_to_string(&later).is_ok_and(|v| v == self.version.to_string())
            && fs::metadata(later)
                .and_then(|m| m.modified())
                .is_ok_and(|t| t.elapsed().is_ok_and(|d| d.as_secs() < 86400))
    }

    fn launch(self) -> Result<()> {
        if !self.verified() {
            return Err("Installer changed".into());
        }
        Command::new(self.path)
            .arg(format!("/WAITPID={}", std::process::id()))
            .spawn()?;
        Ok(())
    }
}

fn directory() -> Result<PathBuf> {
    Ok(
        PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("No local data directory")?)
            .join("Koma/Updates"),
    )
}

fn client(installed: &str) -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .https_only(true)
        .user_agent(format!("Koma-Windows/{installed}"))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(30))
}

fn version_in(location: &str) -> Option<Version> {
    let tag = location.rsplit('/').next()?;
    Version::parse(tag.strip_prefix('v').unwrap_or(tag)).ok()
}

async fn latest_version() -> Result<Version> {
    let response = client(INSTALLED)
        .redirect(reqwest::redirect::Policy::none())
        .build()?
        .head(LATEST_PAGE)
        .send()
        .await?;
    let location = response.headers().get(reqwest::header::LOCATION);
    location
        .and_then(|l| l.to_str().ok())
        .and_then(version_in)
        .ok_or_else(|| format!("GitHub returned HTTP {}", response.status()).into())
}

async fn latest(installed: &str, dir: &Path) -> Result<(reqwest::Client, Option<Installer>)> {
    let client = client(installed).build()?;
    let release: Release = client
        .get(FEED)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok((client, release.select(installed, dir)?))
}

#[derive(Clone)]
enum Status {
    Checking,
    Current,
    Downloading,
    Ready(Installer),
    Installing,
    Failed(&'static str),
}

#[derive(Clone, Copy)]
struct Updates {
    status: Signal<Status>,
    prompt: Signal<bool>,
    manual: Signal<u32>,
}

impl Updates {
    fn later(mut self) {
        if let Status::Ready(setup) = &*self.status.peek() {
            let _ = fs::write(
                setup.path.with_extension("later"),
                setup.version.to_string(),
            );
        }
        self.prompt.set(false);
    }

    async fn check(mut self, manual: bool) -> Result<()> {
        self.status.set(Status::Checking);
        let dir = directory()?;
        let (client, setup) = latest(INSTALLED, &dir).await?;
        let Some(setup) = setup else {
            self.status.set(Status::Current);
            let _ = fs::remove_file(dir.join(SETUP));
            return Ok(());
        };
        self.status.set(Status::Downloading);
        setup.prepare(&client).await?;
        let deferred = setup.deferred();
        self.status.set(Status::Ready(setup));
        self.prompt.set(manual || !deferred);
        Ok(())
    }

    /// The regular check: silent unless there is a release this app does not have yet.
    async fn new_release_out(mut self, asked: &mut Option<(Version, Instant)>) -> Result<bool> {
        let version = match latest_version().await {
            Ok(version) => version,
            // One missed check is only worth showing when there is nothing better to show.
            Err(error) if matches!(*self.status.peek(), Status::Checking) => return Err(error),
            Err(_) => return Ok(false),
        };
        if version <= Version::parse(INSTALLED)? {
            if !matches!(*self.status.peek(), Status::Current) {
                self.status.set(Status::Current);
                let _ = fs::remove_file(directory()?.join(SETUP));
            }
            return Ok(false);
        }
        let ready = match &*self.status.peek() {
            Status::Ready(setup) if setup.version == version => Some(setup.deferred()),
            _ => None,
        };
        if let Some(deferred) = ready {
            if !deferred {
                self.prompt.set(true);
            }
            return Ok(false);
        }
        if asked.as_ref().is_some_and(|(v, at)| *v == version && at.elapsed() < RETRY_AFTER) {
            return Ok(false);
        }
        *asked = Some((version, Instant::now()));
        Ok(true)
    }
}

pub fn use_updates() {
    let mut updates = use_context_provider(|| Updates {
        status: Signal::new(Status::Checking),
        prompt: Signal::new(false),
        manual: Signal::new(0),
    });
    use_resource(move || {
        let mut manual = (updates.manual)() > 0;
        async move {
            let mut asked = None;
            loop {
                if !*updates.prompt.peek() && !matches!(*updates.status.peek(), Status::Installing)
                {
                    let due = if manual { Ok(true) } else { updates.new_release_out(&mut asked).await };
                    let result = match due {
                        Ok(true) => updates.check(manual).await,
                        other => other.map(|_| ()),
                    };
                    if let Err(error) = result {
                        eprintln!("Koma update: {error}");
                        let download = matches!(*updates.status.peek(), Status::Downloading);
                        updates.status.set(Status::Failed(if download {
                            "Download or verification failed"
                        } else {
                            "Couldn’t check for updates"
                        }));
                    }
                }
                manual = false;
                tokio::time::sleep(CHECK_EVERY).await;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release() -> Release {
        Release { tag_name: "v1.11.10".into(), prerelease: false, draft: false, assets: vec![Asset {
            name: SETUP.into(), size: 3, digest: Some(format!("sha256:{:x}",Sha256::digest(b"abc"))),
            browser_download_url: "https://github.com/Braedennn/Koma-Stream/releases/download/v1.11.10/Koma-Setup.exe".into(),
        }] }
    }

    #[test]
    fn accepts_only_newer_stable_windows_release() {
        let dir = tempfile::tempdir().unwrap();
        let select = |r: Release| r.select("1.11.9", dir.path());
        assert!(select(release()).unwrap().is_some());
        for installed in ["1.11.10", "1.12.0"] {
            assert!(release().select(installed, dir.path()).unwrap().is_none());
        }
        let mut r = release();
        r.prerelease = true;
        assert!(select(r).unwrap().is_none());
        let mut r = release();
        r.assets[0].digest = None;
        assert!(select(r).is_err());
        let mut r = release();
        r.assets[0].name = "Koma-1.11.10-tv.apk".into();
        assert!(select(r).is_err());
        let mut r = release();
        r.assets[0].browser_download_url = "https://example.org/Koma-Setup.exe".into();
        assert!(select(r).is_err());
    }

    #[test]
    fn reads_the_version_from_the_latest_release_link() {
        let base = "https://github.com/Braedennn/Koma-Stream/releases";
        assert_eq!(version_in(&format!("{base}/tag/v1.14.0")), Some(Version::new(1, 14, 0)));
        // Where GitHub sends you when there is no release at all.
        assert_eq!(version_in(base), None);
    }

    #[test]
    fn verified_update_shows_version_and_two_actions() {
        let mut dom = VirtualDom::new(|| {
            let setup = release().select("1.11.0", Path::new(".")).unwrap().unwrap();
            use_context_provider(|| Updates {
                status: Signal::new(Status::Ready(setup)),
                prompt: Signal::new(true),
                manual: Signal::new(0),
            });
            rsx! { UpdateDialog {} }
        });
        // The renderer emits the version text and event bindings as mutations.
        let edits = dom.rebuild_to_vec().edits;
        use dioxus::dioxus_core::Mutation;
        assert!(edits.iter().any(|m| matches!(m, Mutation::CreateTextNode { value, .. } if value.contains("1.11.10"))), "{edits:?}");
        assert_eq!(edits.iter().filter(|m| matches!(m, Mutation::NewEventListener { name, .. } if *name == "click")).count(), 2, "{edits:?}");
    }

    #[test]
    fn refuses_truncated_or_modified_setup() {
        let dir = tempfile::tempdir().unwrap();
        let setup = release().select("1.0.0", dir.path()).unwrap().unwrap();
        for (data, valid) in [("abc", true), ("ab", false), ("abd", false)] {
            fs::write(&setup.path, data).unwrap();
            assert_eq!(setup.verified(), valid);
        }
    }

    #[test]
    #[ignore = "downloads the latest public Windows release from GitHub"]
    fn live_github_update() -> Result<()> {
        let dir = tempfile::tempdir()?;
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()?
            .block_on(async {
                let (client, setup) = latest("1.10.2", dir.path()).await?;
                let setup = setup.ok_or("Missing update")?;
                assert_eq!(latest_version().await?, setup.version);
                setup.prepare(&client).await?;
                assert!(setup.verified());
                println!("Verified Koma {} ({} bytes)", setup.version, setup.size);
                Ok(())
            })
    }
}

#[component]
pub fn UpdateControls() -> Element {
    let mut updates = use_context::<Updates>();
    let (class, label, action) = match &*updates.status.read() {
        Status::Checking => ("checking", "Checking for updates…".into(), ""),
        Status::Current => ("current", "Up to date".into(), "Check for updates"),
        Status::Downloading => ("checking", "Downloading update…".into(), ""),
        Status::Ready(setup) => ("outdated", format!("{} ready", setup.version), "Update now"),
        Status::Installing => ("checking", "Opening Setup…".into(), ""),
        Status::Failed(error) => ("unknown", error.to_string(), "Retry"),
    };
    rsx! {
        span { class: "fv-state {class}", role: "status", "{label}" }
        if !action.is_empty() {
            button { class: "fv-update", r#type: "button", onclick: move |_| {
                if matches!(*updates.status.peek(), Status::Ready(_)) { updates.prompt.set(true); }
                else { updates.manual += 1; }
            }, "{action}" }
        }
    }
}

#[component]
pub fn UpdateDialog() -> Element {
    let mut updates = use_context::<Updates>();
    if !(updates.prompt)() {
        return rsx! {};
    }
    let Status::Ready(setup) = (updates.status)() else {
        return rsx! {};
    };
    let version = setup.version.to_string();
    rsx! {
        dialog { class: "modal", id: "koma-update", aria_labelledby: "update-title",
            onmounted: move |_| { document::eval("document.getElementById('koma-update')?.showModal()"); },
            oncancel: move |_| updates.later(),
            div { class: "modal-body",
                h2 { id: "update-title", "Koma {version} is ready" }
                p { "The update has been downloaded and verified. Close Koma and open Setup to upgrade from {INSTALLED}?" }
                div { style: "display:flex;justify-content:flex-end;gap:12px",
                    button { class: "btn btn-ghost", onclick: move |_| updates.later(), "Later" }
                    button { class: "btn btn-primary", onclick: move |_| {
                        let setup = setup.clone();
                        updates.prompt.set(false);
                        updates.status.set(Status::Installing);
                        spawn(async move {
                            if matches!(tokio::task::spawn_blocking(move || setup.launch()).await, Ok(Ok(()))) {
                                crate::app::quit();
                            } else {
                                updates.status.set(Status::Failed("Couldn’t open Setup"));
                            }
                        });
                    }, "Upgrade now" }
                }
            }
        }
    }
}
