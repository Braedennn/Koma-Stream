use crate::app::AppContext;
use dioxus::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Clone, Default, Serialize, Deserialize)]
struct Credentials {
    key: String,
    username: String,
    token: String,
}

impl Credentials {
    #[cfg(windows)]
    fn path() -> std::path::PathBuf {
        crate::state::Storage::default_location()
            .path()
            .with_extension("subtitles.dpapi")
    }
    fn load() -> Self {
        #[cfg(windows)]
        if let Ok(mut encrypted) = std::fs::read(Self::path())
            && let Ok(bytes) = crate::account::vault::protect(&mut encrypted, false)
            && let Ok(data) = serde_json::from_slice(&bytes)
        {
            return data;
        }
        Self::default()
    }
    fn save(&self) -> Result<(), String> {
        #[cfg(windows)]
        {
            let path = Self::path();
            let tmp = path.with_extension("tmp");
            let encrypted =
                crate::account::vault::protect(&mut serde_json::to_vec(self).unwrap(), true)?;
            return std::fs::create_dir_all(path.parent().unwrap())
                .and_then(|_| std::fs::write(&tmp, encrypted))
                .and_then(|_| std::fs::rename(tmp, path))
                .map_err(|_| "Could not save subtitle preferences.".into());
        }
        #[cfg(not(windows))]
        Err("Use the Android app for OpenSubtitles on this platform.".into())
    }
    async fn request(&self, path: &str, body: Option<Value>) -> Result<Value, String> {
        if self.key.is_empty() {
            return Err("Save your OpenSubtitles API key in Settings → Account first.".into());
        }
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(35))
            .build()
            .map_err(|e| e.to_string())?;
        let url = format!(
            "{}/api/subtitles/{path}",
            crate::api::ApiClient::from_environment().base()
        );
        let mut request = match body {
            Some(value) => client.post(url).json(&value),
            None => client.get(url),
        };
        if !self.token.is_empty() {
            request = request.header("x-opensubtitles-token", &self.token);
        }
        let response = request
            .header("x-opensubtitles-key", &self.key)
            .send()
            .await
            .map_err(|_| "Could not reach Koma's subtitle service.")?;
        let status = response.status();
        let data = response
            .json::<Value>()
            .await
            .map_err(|_| "Invalid subtitle response.")?;
        if !status.is_success() {
            return Err(data["error"]
                .as_str()
                .unwrap_or("OpenSubtitles request failed.")
                .into());
        }
        Ok(data)
    }
}

#[component]
pub(super) fn SubtitleAccount() -> Element {
    let mut credentials = use_signal(Credentials::load);
    let mut key = use_signal(|| credentials.peek().key.clone());
    let mut username = use_signal(|| credentials.peek().username.clone());
    let mut password = use_signal(String::new);
    let mut busy = use_signal(|| false);
    let mut message = use_signal(String::new);
    let connected = !credentials.read().token.is_empty();
    let mut save = move |data: Credentials| match data.save() {
        Ok(()) => {
            credentials.set(data);
            password.set(String::new());
            message.set(String::new());
        }
        Err(e) => message.set(e),
    };
    rsx! {div {class:"os-credentials",
        label {"API key" input {r#type:"password",value:key(),autocomplete:"off",disabled:busy(),oninput:move |e|key.set(e.value())}}
        if key()!=credentials.read().key {button {class:"btn btn-ghost btn-sm",disabled:busy(),onclick:move |_|{let old=credentials();save(Credentials{key:key().trim().into(),..old})},"Save key"}}
        if !connected {div {class:"os-credentials-row",
            label {"Username (optional)" input {value:username(),autocomplete:"username",disabled:busy(),oninput:move |e|username.set(e.value())}}
            label {"Password (optional)" input {r#type:"password",value:password(),autocomplete:"current-password",disabled:busy(),oninput:move |e|password.set(e.value())}}
        }}
        div {class:"os-account-line",
            span {role:"status",if !message.read().is_empty(){"{message}"}else if connected{"Connected as {credentials.read().username}"}else if !credentials.read().key.is_empty(){"Key saved · anonymous downloads"}else{"Not connected"}}
            if connected {button {class:"btn btn-ghost btn-sm",onclick:move |_|{
                let old=credentials();key.set(old.key.clone());username.set(String::new());save(Credentials{key:old.key,..Default::default()});
            },"Sign out"}}else{button {class:"btn btn-ghost btn-sm",disabled:busy(),onclick:move |_|async move{
                let mut data=Credentials{key:key().trim().into(),username:username().trim().into(),token:String::new()};
                if data.username.is_empty()||password.read().is_empty(){message.set("Enter your username and password.".into());return;}
                busy.set(true);message.set("Connecting…".into());
                let result=data.request("login",Some(json!({"username":data.username,"password":password()}))).await;
                password.set(String::new());busy.set(false);
                match result {
                    Ok(reply)=>if let Some(token)=reply["token"].as_str().filter(|s|!s.is_empty()){data.token=token.into();save(data);}else{message.set("Sign-in failed.".into())},
                    Err(e)=>message.set(e),
                }
            },"Sign in"}}
        }
    }}
}

#[component]
pub(super) fn SubtitleSearch(
    title: String,
    episode: u32,
    movie: bool,
    year: Option<i32>,
    on_add: EventHandler<Value>,
    on_close: EventHandler<()>,
) -> Element {
    let context = use_context::<AppContext>();
    let mut query = use_signal(|| title);
    let mut lang = use_signal(|| {
        let l = context
            .state
            .peek()
            .saved
            .settings
            .subtitle_language
            .clone();
        if l.is_empty() { "en".into() } else { l }
    });
    let mut ep = use_signal(|| episode.to_string());
    let mut season = use_signal(String::new);
    let mut year = use_signal(|| year.map(|n| n.to_string()).unwrap_or_default());
    let mut results = use_signal(Vec::<Value>::new);
    let mut status = use_signal(String::new);
    let mut busy = use_signal(|| false);
    rsx! {dialog {class:"modal",id:"subtitle-search",aria_label:"Find subtitles",onmounted:move |_|{document::eval("document.querySelector('#subtitle-search')?.showModal()");},oncancel:move |_|on_close.call(()),
        div {class:"modal-body",
            h2 {"Find subtitles"}
            form {class:"subtitle-search-grid",onsubmit:move |e|{
                e.prevent_default();if busy(){return;}
                let mut params=url::form_urlencoded::Serializer::new(String::new());
                params.append_pair("query",query().trim()).append_pair("language",lang().trim()).append_pair("year",&year()).append_pair("type",if movie{"movie"}else{"episode"});
                if !movie {params.append_pair("episode",&ep()).append_pair("season",&season());}
                let path=format!("search?{}",params.finish());
                busy.set(true);status.set("Searching…".into());results.write().clear();
                spawn(async move {
                    match Credentials::load().request(&path,None).await {
                        Ok(data)=>{results.set(data["results"].as_array().cloned().unwrap_or_default());status.set(if results.read().is_empty(){"No matches. Try another title or clear the year.".into()}else{String::new()});},
                        Err(e)=>status.set(e),
                    }
                    busy.set(false);
                });
            },
                label {"Title" input {required:true,value:query(),oninput:move |e|query.set(e.value())}}
                label {"Language code" input {value:lang(),oninput:move |e|lang.set(e.value())}}
                label {"Year" input {r#type:"number",value:year(),oninput:move |e|year.set(e.value())}}
                if !movie {label {"Season" input {r#type:"number",value:season(),oninput:move |e|season.set(e.value())}}label {"Episode" input {r#type:"number",value:ep(),oninput:move |e|ep.set(e.value())}}}
                button {class:"btn btn-primary btn-sm",r#type:"submit",disabled:busy(),"Search"}
            }
            p {role:"status","{status}"}
            div {class:"subtitle-results",style:"max-height:40vh;overflow:auto",
                for item in results(){
                    article {class:"subtitle-result",b {{item["release"].as_str().filter(|s|!s.is_empty()).or(item["fileName"].as_str()).unwrap_or("Subtitle").to_owned()}}
                        button {class:"btn btn-ghost btn-sm",disabled:busy(),onclick:move |_|{
                            let body=json!({"fileId":item["fileId"],"language":item["language"],"releaseName":item["release"]});
                            busy.set(true);status.set("Downloading…".into());
                            spawn(async move{
                                match Credentials::load().request("download",Some(body)).await {
                                    Ok(data) if data["track"]["url"].is_string()=>on_add.call(data["track"].clone()),
                                    Ok(_)=>status.set("No subtitle file was returned.".into()),Err(e)=>status.set(e),
                                }
                                busy.set(false);
                            });
                        },"Add"}
                    }
                }
            }
            button {class:"btn btn-ghost btn-sm",onclick:move |_|on_close.call(()),"Close"}
        }
    }}
}
