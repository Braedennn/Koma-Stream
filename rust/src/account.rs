use crate::{
    app::AppContext,
    icons::Icon,
    state::{LibraryEntry, PersistentState},
};
use dioxus::core::spawn_forever;
use dioxus::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::BTreeMap, time::Duration};
use url::Url;

const LOCAL: &str = "http://127.0.0.1:4000";
const ANILIST: &str = "https://graphql.anilist.co";
const MAL: &str = "https://api.myanimelist.net/v2/users/@me";

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
enum Provider {
    AniList,
    MyAnimeList,
}

impl Provider {
    fn label(self) -> &'static str {
        match self {
            Self::AniList => "AniList",
            Self::MyAnimeList => "MyAnimeList",
        }
    }
    fn key(self) -> &'static str {
        match self {
            Self::AniList => "anilist",
            Self::MyAnimeList => "myanimelist",
        }
    }
    fn authorize(self, value: &str) -> Result<Url, String> {
        let url = Url::parse(value).map_err(|_| "Invalid sign-in address.")?;
        let expected = match self {
            Self::AniList => "https://anilist.co/api/v2/oauth/authorize",
            Self::MyAnimeList => "https://myanimelist.net/v1/oauth2/authorize",
        };
        if &url[..url::Position::AfterPath] != expected
            || !url.query_pairs().any(|(k, v)| {
                k == "redirect_uri" && v == format!("http://localhost:4000/auth/{}", self.key())
            })
        {
            return Err("Koma received an unexpected sign-in address.".into());
        }
        Ok(url)
    }
}

#[derive(Serialize, Deserialize, Clone)]
struct Session {
    provider: Provider,
    id: i64,
    name: String,
    avatar: String,
    access: String,
    refresh: String,
    expires: i64,
}

impl Session {
    fn set_tokens(&mut self, data: &Value) -> Result<(), String> {
        self.access = data["accessToken"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("No access token was returned.")?
            .into();
        if let Some(refresh) = data["refreshToken"].as_str().filter(|s| !s.is_empty()) {
            self.refresh = refresh.into()
        }
        self.expires = chrono::Utc::now().timestamp()
            + data["expiresIn"]
                .as_i64()
                .unwrap_or(3600)
                .clamp(1, 366 * 86400);
        Ok(())
    }
    async fn verify(&mut self) -> Result<(), String> {
        let user = match self.provider {
            Provider::AniList => self
                .graph("query{Viewer{id name avatar{medium}}}", json!({}))
                .await?["Viewer"]
                .take(),
            Provider::MyAnimeList => {
                request(
                    client()
                        .get(format!("{MAL}?fields=id,name,picture"))
                        .bearer_auth(&self.access),
                )
                .await?
            }
        };
        let id = user["id"]
            .as_i64()
            .filter(|n| *n > 0)
            .ok_or("Could not verify the account.")?;
        if self.id != 0 && id != self.id {
            return Err("This session belongs to another account.".into());
        }
        self.id = id;
        self.name = user["name"]
            .as_str()
            .filter(|n| !n.is_empty())
            .ok_or("The account has no name.")?
            .into();
        self.avatar = user["avatar"]["medium"]
            .as_str()
            .or(user["picture"].as_str())
            .filter(|s| s.starts_with("https://"))
            .unwrap_or_default()
            .into();
        Ok(())
    }
    async fn graph(&self, query: &str, variables: Value) -> Result<Value, String> {
        let mut result = request(
            client()
                .post(ANILIST)
                .bearer_auth(&self.access)
                .json(&json!({"query":query,"variables":variables})),
        )
        .await?;
        if result["data"].is_null() || result["errors"].is_array() {
            return Err("AniList could not load the account. Try signing in again.".into());
        }
        Ok(result["data"].take())
    }
}

fn client() -> &'static reqwest::Client {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(35))
            .user_agent(concat!("Koma/", env!("CARGO_PKG_VERSION")))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap()
    })
}

async fn request(builder: reqwest::RequestBuilder) -> Result<Value, String> {
    let response = builder
        .send()
        .await
        .map_err(|_| "Could not reach the account service. Check your connection and try again.")?;
    let status = response.status();
    if status.as_u16() == 401 {
        return Err("Session expired. Sign in again.".into());
    }
    if !status.is_success() {
        return Err(format!(
            "Account request failed ({status}). Please try again."
        ));
    }
    response
        .json()
        .await
        .map_err(|_| "Invalid response from the account service.".into())
}

async fn auth(path: &str, body: Value) -> Result<Value, String> {
    request(
        client()
            .post(format!("{LOCAL}/api/auth/{path}"))
            .json(&body),
    )
    .await
}

async fn sign_in(
    provider: Provider,
    mut ticket: Signal<String>,
    mut message: Signal<String>,
) -> Result<Session, String> {
    let start = auth("desktop/start", json!({"provider":provider.key()}))
        .await
        .map_err(|e| {
            if e.contains("404") {
                "Close any older Koma server and restart the Rust app to enable browser sign-in."
                    .to_owned()
            } else {
                e
            }
        })?;
    let id = start["id"]
        .as_str()
        .ok_or("Restart Koma to update its local sign-in service.")?;
    ticket.set(id.into());
    let url = provider.authorize(start["url"].as_str().unwrap_or_default())?;
    webbrowser::open(url.as_str()).map_err(|_| "Could not open your default browser.")?;
    message.set(format!(
        "Finish signing in to {} in your browser, then return to Koma.",
        provider.label()
    ));
    loop {
        tokio::time::sleep(Duration::from_millis(1200)).await;
        let mut result = auth("desktop/status", json!({"id":id})).await?;
        match result["status"].as_str() {
            Some("waiting") => continue,
            Some("cancelled") => {
                return Err("Authorization cancelled. Choose a provider to try again.".into());
            }
            Some("complete") => {}
            _ => return Err("Sign-in expired. Please try again.".into()),
        }
        ticket.set(String::new());
        message.set("Verifying your account…".into());
        let mut session = Session {
            provider,
            id: 0,
            name: String::new(),
            avatar: String::new(),
            access: String::new(),
            refresh: String::new(),
            expires: 0,
        };
        session.set_tokens(&result["session"].take())?;
        session.verify().await?;
        return Ok(session);
    }
}

fn cancel(mut ticket: Signal<String>) {
    let id = std::mem::take(&mut *ticket.write());
    if !id.is_empty() {
        spawn_forever(async move {
            let _ = auth("desktop/cancel", json!({"id":id})).await;
        });
    }
}

#[cfg(windows)]
pub(crate) mod vault {
    use super::Session;
    use std::{
        fs,
        path::PathBuf,
        ptr::{null, null_mut},
    };
    use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};
    fn path() -> PathBuf {
        crate::state::Storage::default_location()
            .path()
            .with_extension("account.dpapi")
    }
    pub(crate) fn protect(input: &mut [u8], encrypt: bool) -> Result<Vec<u8>, String> {
        let input = CRYPT_INTEGER_BLOB {
            cbData: input
                .len()
                .try_into()
                .map_err(|_| "Invalid session size.")?,
            pbData: input.as_mut_ptr(),
        };
        let mut output = CRYPT_INTEGER_BLOB::default();
        // DPAPI allocates the output for the current Windows user. Copy it before LocalFree.
        unsafe {
            let ok = if encrypt {
                CryptProtectData(
                    &input,
                    null(),
                    null(),
                    null(),
                    null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut output,
                )
            } else {
                CryptUnprotectData(
                    &input,
                    null_mut(),
                    null(),
                    null(),
                    null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut output,
                )
            };
            if ok == 0 {
                return Err("Windows could not access the saved Koma session.".into());
            }
            let data = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
            LocalFree(output.pbData.cast());
            Ok(data)
        }
    }
    pub(super) fn save(sessions: &[Session]) -> Result<(), String> {
        if sessions.is_empty() {
            return clear();
        }
        let bytes = protect(
            &mut serde_json::to_vec(sessions).map_err(|_| "Invalid account data.")?,
            true,
        )?;
        let file = path();
        let tmp = file.with_extension("tmp");
        fs::create_dir_all(file.parent().unwrap())
            .and_then(|_| fs::write(&tmp, bytes))
            .and_then(|_| fs::rename(tmp, file))
            .map_err(|_| "Windows could not save this sign-in.".into())
    }
    pub(super) fn load() -> Result<Vec<Session>, String> {
        let mut bytes = match fs::read(path()) {
            Ok(v) => v,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(_) => return Err("Could not read the saved account.".into()),
        };
        super::parse(&protect(&mut bytes, false)?)
    }
    pub(super) fn clear() -> Result<(), String> {
        match fs::remove_file(path()) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err("Could not remove your saved sign-in.".into()),
        }
    }
    #[test]
    fn windows_round_trip() {
        let mut encrypted = protect(&mut b"temporary test session".to_vec(), true).unwrap();
        assert_ne!(encrypted, b"temporary test session");
        assert_eq!(
            protect(&mut encrypted, false).unwrap(),
            b"temporary test session"
        );
    }
}

#[cfg(not(windows))]
mod vault {
    use super::Session;
    pub(super) fn save(_: &[Session]) -> Result<(), String> {
        Ok(())
    }
    pub(super) fn load() -> Result<Vec<Session>, String> {
        Ok(Vec::new())
    }
    pub(super) fn clear() -> Result<(), String> {
        Ok(())
    }
}

// Koma 1.14.1 and older saved a single session instead of a list.
fn parse(bytes: &[u8]) -> Result<Vec<Session>, String> {
    serde_json::from_slice(bytes)
        .or_else(|_| serde_json::from_slice(bytes).map(|session| vec![session]))
        .map_err(|_| "Please reconnect your account.".into())
}

// One sign-in per provider. The first is the one in use.
fn put_first(sessions: &mut Vec<Session>, session: Session) {
    sessions.retain(|saved| saved.provider != session.provider);
    sessions.insert(0, session);
}

type List = BTreeMap<i64, LibraryEntry>;

fn entry(status: &str, progress: &Value, at: i64) -> Option<LibraryEntry> {
    let status = match status {
        "CURRENT" | "REPEATING" | "watching" => "Watching",
        "COMPLETED" | "completed" => "Completed",
        "PLANNING" | "plan_to_watch" => "Planning",
        "PAUSED" | "on_hold" => "On hold",
        "DROPPED" | "dropped" => "Dropped",
        _ => return None,
    };
    Some(LibraryEntry {
        status: status.into(),
        progress: progress.as_u64().unwrap_or(0).min(100_000) as u32,
        updated_at: at,
        ..LibraryEntry::default()
    })
}

impl Session {
    async fn list(&self) -> Result<List, String> {
        let mut list = List::new();
        if self.provider == Provider::AniList {
            let data=self.graph("query($u:Int){MediaListCollection(userId:$u,type:ANIME){lists{entries{mediaId status progress updatedAt}}}}",json!({"u":self.id})).await?;
            for group in data["MediaListCollection"]["lists"]
                .as_array()
                .ok_or("AniList did not return a list.")?
            {
                for row in group["entries"].as_array().into_iter().flatten() {
                    if let (Some(id), Some(item)) = (
                        row["mediaId"].as_i64(),
                        entry(
                            row["status"].as_str().unwrap_or_default(),
                            &row["progress"],
                            row["updatedAt"].as_i64().unwrap_or_default(),
                        ),
                    ) {
                        list.insert(id, item);
                    }
                }
            }
        } else {
            let mut mal = List::new();
            for offset in (0..10000).step_by(1000) {
                let data = request(
                    client()
                        .get(format!(
                            "{MAL}/animelist?fields=list_status&limit=1000&offset={offset}"
                        ))
                        .bearer_auth(&self.access),
                )
                .await?;
                let rows = data["data"]
                    .as_array()
                    .ok_or("MyAnimeList did not return a list.")?;
                for row in rows {
                    let s = &row["list_status"];
                    let status = if s["is_rewatching"] == true {
                        "watching"
                    } else {
                        s["status"].as_str().unwrap_or_default()
                    };
                    let time = s["updated_at"]
                        .as_str()
                        .and_then(|v| chrono::DateTime::parse_from_rfc3339(v).ok())
                        .map_or(0, |v| v.timestamp());
                    if let (Some(id), Some(item)) = (
                        row["node"]["id"].as_i64(),
                        entry(status, &s["num_episodes_watched"], time),
                    ) {
                        mal.insert(id, item);
                    }
                }
                if rows.len() < 1000 {
                    break;
                }
            }
            let ids = mal.keys().map(i64::to_string).collect::<Vec<_>>();
            for batch in ids.chunks(500) {
                let data =
                    request(client().get(format!("{LOCAL}/api/media/mal?ids={}", batch.join(","))))
                        .await?;
                for m in data["media"].as_array().into_iter().flatten() {
                    if let (Some(id), Some(item)) = (
                        m["id"].as_i64(),
                        m["idMal"].as_i64().and_then(|n| mal.remove(&n)),
                    ) {
                        list.insert(id, item);
                    }
                }
            }
        }
        Ok(list)
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Account {
    pub(crate) library: Memo<PersistentState>,
    sessions: Signal<Vec<Session>>,
    remote: Signal<List>,
    status: Signal<String>,
    revision: Signal<u64>,
}

pub(crate) fn init(state: Signal<crate::app::AppState>) {
    let sessions = use_signal(Vec::new);
    let remote = use_signal(List::new);
    let status = use_signal(String::new);
    let revision = use_signal(|| 0);
    // Keep provider data out of local saves, including after switching accounts.
    let library = use_memo(move || merge(&state.read().saved, &remote.read()));
    let account = use_context_provider(|| Account {
        library,
        sessions,
        remote,
        status,
        revision,
    });
    use_hook(move || account.reload_profile());
}

impl Account {
    pub(crate) fn reload_profile(mut self) {
        self.revision += 1;
        self.remote.set(List::new());
        self.sessions.set(Vec::new());
        self.status.set(String::new());
        match vault::load() {
            Ok(saved) => {self.sessions.set(saved);self.sync();},
            Err(error) => self.status.set(error),
        }
    }
    pub(crate) fn name(&self) -> String {
        self.sessions.read().first().map(|s|s.name.clone()).unwrap_or_default()
    }
    fn install(mut self, session: Session) -> Result<(), String> {
        let mut sessions = self.sessions.peek().clone();
        put_first(&mut sessions, session);
        vault::save(&sessions)?;
        self.sessions.set(sessions);
        self.remote.set(List::new());
        self.sync();
        Ok(())
    }
    // Moves to a sign-in that is already saved, without opening the browser.
    fn switch(self, provider: Provider, mut context: AppContext) {
        let saved = self.sessions.peek().iter().find(|s| s.provider == provider).cloned();
        let Some(session) = saved else { return };
        let notice = format!("Now using {} as {}", provider.label(), session.name);
        context.state.write().notice = Some(self.install(session).err().unwrap_or(notice));
    }

    // Signs out of the account in use. The other one stays, and takes over.
    fn logout(mut self, mut context: AppContext) {
        let rest = self.sessions.peek().iter().skip(1).cloned().collect::<Vec<_>>();
        if let Err(error) = vault::save(&rest) {
            self.status.set(error.clone());
            context.state.write().notice = Some(error);
            return;
        }
        self.revision += 1;
        self.remote.set(List::new());
        self.status.set("Signed out".into());
        context.state.write().notice = Some(match rest.first() {
            Some(next) => format!("Signed out. Now using {}.", next.provider.label()),
            None => "Signed out. Your local library is unchanged.".into(),
        });
        self.sessions.set(rest);
        self.sync();
    }

    fn sync(mut self) {
        let Some(mut session) = self.sessions.peek().first().cloned() else {
            return;
        };
        self.revision += 1;
        let revision = *self.revision.peek();
        self.status.set("Loading your list…".into());
        spawn_forever(async move {
            let result = async {
                if session.expires <= chrono::Utc::now().timestamp() + 60 {
                    if session.provider != Provider::MyAnimeList || session.refresh.is_empty() {
                        return Err("Session expired. Sign in again.".to_owned());
                    }
                    let tokens = auth(
                        "myanimelist/refresh",
                        json!({"refreshToken":session.refresh}),
                    )
                    .await?;
                    let old = session.access.clone();
                    session.set_tokens(&tokens)?;
                    // The old token no longer works, so the new one is kept even
                    // when the viewer moved to the other account meanwhile.
                    let mut sessions = self.sessions.peek().clone();
                    if let Some(saved) = sessions.iter_mut().find(|s| s.access == old) {
                        *saved = session.clone();
                        vault::save(&sessions)?;
                        self.sessions.set(sessions);
                    }
                    if *self.revision.peek() != revision {
                        return Ok(());
                    }
                }
                let list = session.list().await?;
                if *self.revision.peek() == revision {
                    self.status.set(format!("{} titles loaded", list.len()));
                    self.remote.set(list);
                }
                Ok(())
            }
            .await;
            if let Err(e) = result {
                if *self.revision.peek() == revision {
                    self.status.set(e);
                }
            }
        });
    }
}

fn merge(local: &PersistentState, remote: &List) -> PersistentState {
    let mut merged = local.clone();
    for (&id, item) in remote {
        let current = merged.library.entry(id).or_default();
        if current.status.is_empty() {
            current.status = item.status.clone();
        }
        current.updated_at = current.updated_at.max(item.updated_at);
        current.progress = current.progress.max(item.progress);
        if local.watched.contains_key(&id) || local.marked_unwatched.contains_key(&id) {
            let seen = merged.watched.entry(id).or_insert_with(||local.watched_episodes(id));
            seen.extend(1..=item.progress);
            if let Some(hidden)=local.marked_unwatched.get(&id) {seen.retain(|n|!hidden.contains(n));}
            current.progress=seen.len() as u32;
        }
    }
    merged
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn provider_and_callback_must_match() {
        for (provider, base) in [
            (
                Provider::AniList,
                "https://anilist.co/api/v2/oauth/authorize",
            ),
            (
                Provider::MyAnimeList,
                "https://myanimelist.net/v1/oauth2/authorize",
            ),
        ] {
            let url = format!(
                "{base}?redirect_uri=http%3A%2F%2Flocalhost%3A4000%2Fauth%2F{}",
                provider.key()
            );
            assert!(provider.authorize(&url).is_ok());
            assert!(provider.authorize(&url.replace("4000", "4100")).is_err());
            assert!(
                provider
                    .authorize(&url.replace("https://", "https://example.org/"))
                    .is_err()
            );
        }
    }

    #[test]
    fn both_accounts_are_kept_and_old_saves_still_load() {
        let session = |provider, name: &str| Session {
            provider, id: 1, name: name.into(), avatar: String::new(),
            access: name.into(), refresh: String::new(), expires: 0,
        };
        let names = |list: &[Session]| list.iter().map(|s| s.name.clone()).collect::<Vec<_>>();
        let old = serde_json::to_vec(&session(Provider::AniList, "a")).unwrap();
        let mut saved = parse(&old).unwrap();
        assert_eq!(names(&saved), ["a"]);
        put_first(&mut saved, session(Provider::MyAnimeList, "m"));
        assert_eq!(names(&saved), ["m", "a"]);
        put_first(&mut saved, session(Provider::AniList, "b"));
        assert_eq!(names(&saved), ["b", "m"]);
        assert_eq!(names(&parse(&serde_json::to_vec(&saved).unwrap()).unwrap()), ["b", "m"]);
        assert!(parse(b"nonsense").is_err());
    }

    #[test]
    fn remote_progress_is_visible_only_while_connected() {
        let mut local = PersistentState::default();
        local.watched.insert(1, [5].into_iter().collect());
        let remote = List::from([
            (1, entry("CURRENT", &json!(3), 1).unwrap()),
            (2, entry("plan_to_watch", &json!(0), 2).unwrap()),
        ]);
        let combined = merge(&local, &remote);
        assert_eq!(
            combined.watched_episodes(1).into_iter().collect::<Vec<_>>(),
            [1, 2, 3, 5]
        );
        assert_eq!(combined.library[&2].status, "Planning");
        local.marked_unwatched.insert(1,[2].into_iter().collect());
        assert_eq!(merge(&local,&remote).watched_episodes(1).into_iter().collect::<Vec<_>>(),[1,3,5]);
        assert_eq!(merge(&local, &List::new()), local);
        assert!(local.library.is_empty());
    }
}

#[component]
pub(crate) fn AccountButton() -> Element {
    let mut context = use_context::<AppContext>();
    let account = use_context::<Account>();
    let mut open = use_signal(|| false);
    let sessions = account.sessions.read();
    let viewer = sessions.first();
    rsx! {
        div { class:"acct",id:"acct",
            if let Some(user)=viewer{
                button {class:"acct-btn",r#type:"button",aria_haspopup:"menu",aria_expanded:open(),title:"{user.name}",aria_label:"{user.name}",
                    onclick:move |_|open.toggle(),
                    if user.avatar.is_empty(){span {"{user.name.chars().next().unwrap_or('?')}"}}
                    else {img{src:"{user.avatar}",alt:""}}
                }
                if open(){
                    div {class:"acct-menu",role:"menu",
                        onmounted:move |_|{
                            spawn(async move{
                                let mut event=document::eval(r#"
                                const menu=document.querySelector('#acct .acct-menu');
                                if(!menu)return;
                                const root=menu.closest('#acct');
                                const controller=new AbortController();
                                const close=action=>{observer.disconnect();controller.abort();dioxus.send(action)};
                                const observer=new MutationObserver(()=>{if(!menu.isConnected)close(false)});
                                observer.observe(root,{childList:true});
                                addEventListener('pointerdown',e=>{if(!root.contains(e.target))close(true)},{signal:controller.signal});
                                addEventListener('keydown',e=>{if(e.key==='Escape')close(true)},{signal:controller.signal});
                                "#);
                                if let Ok(true)=event.recv::<bool>().await{open.set(false)}
                            });
                        },
                        p {"Signed in to {user.provider.label()} as" b {"{user.name}"}}
                        p {class:"sync-pending",role:"status","{account.status}"}
                        button {role:"menuitem",onclick:move |_|{account.sync();open.set(false);},Icon{name:"reload"} "Refresh list"}
                        if let Some(other)=sessions.get(1).map(|s|s.provider){
                            button {role:"menuitem",onclick:move |_|{account.switch(other,context);open.set(false);},Icon{name:"users"} "Switch to {other.label()}"}
                        } else {
                            button {role:"menuitem",onclick:move |_|{context.state.write().account_open=true;open.set(false);},Icon{name:"users"}
                                if user.provider==Provider::AniList {"Add MyAnimeList"} else {"Add AniList"}
                            }
                        }
                        button {role:"menuitem",onclick:move |_|{account.logout(context);open.set(false);},Icon{name:"x"} "Sign out"}
                    }
                }
            } else {
                button {class:"btn btn-ghost btn-sm acct-in",r#type:"button",onclick:move |_|context.state.write().account_open=true,"Sign in"}
            }
        }
    }
}

#[component]
pub(crate) fn AccountSettings() -> Element {
    let mut context = use_context::<AppContext>();
    let account = use_context::<Account>();
    let sessions = account.sessions.read();
    let viewer = sessions.first();
    rsx! {
        div {class:"settings-account-line",
            span {"data-settings-account-status":true,
                if let Some(user)=viewer{"{user.provider.label()} · {user.name}"}else{"Not connected"}
            }
            span {class:"settings-account-actions",
                if let Some(other)=sessions.get(1).map(|s|s.provider){
                    button {class:"btn btn-ghost btn-sm",r#type:"button",onclick:move |_|account.switch(other,context),"Switch to {other.label()}"}
                } else {
                    button {class:"btn btn-ghost btn-sm",r#type:"button",onclick:move |_|{context.close_settings();context.state.write().account_open=true;},
                        match viewer.map(|user|user.provider){
                            Some(Provider::AniList)=>"Add MyAnimeList",
                            Some(Provider::MyAnimeList)=>"Add AniList",
                            None=>"Connect account",
                        }
                    }
                }
                if viewer.is_some(){button {class:"btn btn-ghost btn-sm",r#type:"button",onclick:move |_|account.logout(context),"Sign out"}}
                else if !account.status.read().is_empty() && account.status.read().as_str() != "Signed out" {
                    button {class:"btn btn-ghost btn-sm",r#type:"button",onclick:move |_|account.logout(context),"Clear saved sign-in"}
                }
            }
        }
        if !account.status.read().is_empty(){p {class:"settings-note",role:"status","{account.status}"}}
    }
}

#[component]
pub(crate) fn AccountDialog() -> Element {
    let mut context = use_context::<AppContext>();
    let account = use_context::<Account>();
    let mut busy = use_signal(|| false);
    let mut message = use_signal(String::new);
    let ticket = use_signal(String::new);
    let close = move || {
        cancel(ticket);
        context.state.write().account_open = false;
    };
    let mut dismiss = close;
    let mut escape = close;
    rsx! {
        dialog { class:"modal",id:"account-setup",aria_labelledby:"account-setup-title",
            onmounted: move |_| { document::eval("document.getElementById('account-setup').showModal()"); },
            oncancel:move |_|escape(),
            div {class:"modal-body",
                h2 {id:"account-setup-title","Connect your account"}
                if !busy(){
                    p {"Choose a provider to open its sign-in page in your browser."}
                    div {class:"provider-choices",
                        for (provider,mark,class) in [(Provider::AniList,"AL","provider-anilist"),(Provider::MyAnimeList,"MAL","provider-mal")]{
                            button {class:"provider-choice",r#type:"button",onclick:move |_|{
                                if *busy.peek(){return}
                                if account.sessions.peek().iter().skip(1).any(|s|s.provider==provider){
                                    context.state.write().account_open=false;
                                    account.switch(provider,context);
                                    return;
                                }
                                busy.set(true);
                                message.set("Opening your browser…".into());
                                spawn(async move{
                                    match sign_in(provider,ticket,message).await.and_then(|user|account.install(user)){
                                        Ok(())=>{
                                            let mut state=context.state.write();
                                            state.account_open=false;
                                            state.notice=Some(format!("Signed in to {}",provider.label()));
                                        }
                                        Err(e)=>{cancel(ticket);busy.set(false);message.set(e);}
                                    }
                                });
                            },
                            span {class:"provider-mark {class}",aria_hidden:"true","{mark}"}
                            span {b {"{provider.label()}"} small {
                                match account.sessions.read().iter().position(|s|s.provider==provider){
                                    Some(0)=>format!("Using {} · select to sign in as someone else",account.sessions.read()[0].name),
                                    Some(n)=>format!("Signed in as {} · select to switch",account.sessions.read()[n].name),
                                    None=>"Load your anime list and watch progress".into(),
                                }
                            }}
                            }
                        }
                    }
                }
                if !message.read().is_empty(){p {class:if busy(){""}else{"modal-err"},role:"status","{message}"}}
                div {class:"modal-actions",button {class:"btn btn-ghost btn-sm",onclick:move |_|dismiss(),"Cancel"}}
            }
        }
    }
}
