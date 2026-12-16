use crate::{
    account::Account,
    app::{AppContext, Route},
    state::{Storage, TvProfiles},
};
use dioxus::prelude::*;

#[component]
pub(super) fn ProfileControls() -> Element {
    let mut context = use_context::<AppContext>();
    let account = use_context::<Account>();
    let mut profiles = use_signal(TvProfiles::load);
    let mut mode = use_signal(|| "");
    let mut name = use_signal(String::new);
    let mut error = use_signal(String::new);
    let data = match profiles() {
        Ok(p) => p,
        Err(e) => return rsx! {p{role:"alert","{e}"}},
    };
    let current = data.current;
    let label = data.names[&current].clone();
    let mut change = move |id: u64, remove: bool| {
        let result = (|| -> Result<(), String> {
            let mut next = profiles()?;
            let old = next.path();
            if remove && next.current != 0 {
                next.names.remove(&next.current);
            }
            if !next.names.contains_key(&id) {
                return Err("Profile not found".into());
            }
            next.current = id;
            let storage = Storage::new(next.path());
            let state = storage.load()?;
            next.save()?;
            context.storage.set(storage);
            context.navigate(Route::Home);
            crate::resume::update(|r| *r = Default::default());
            account.reload_profile();
            let mut app = context.state.write();
            app.saved = state;
            app.history.clear();
            app.settings_open = false;
            app.manga_search.clear();
            app.notice = Some(format!("Using {}", next.names[&id]));
            if remove {
                for file in [
                    old.with_extension("account.dpapi"),
                    old.with_extension("subtitles.dpapi"),
                    old.with_extension("resume.json"),
                    old,
                ] {
                    if file.exists() && std::fs::remove_file(file).is_err() {
                        app.notice = Some("Could not remove all profile files.".into());
                    }
                }
            }
            Ok(())
        })();
        if let Err(e) = result {
            error.set(e);
        }
    };
    rsx! {
        div {class:"settings-account-line",span {"data-tv-profile-name":true,"{label}"}
            span {class:"settings-account-actions",
                button {class:"btn btn-ghost btn-sm",onclick:move |_|{mode.set("edit");name.set(label.clone());},"Edit profile"}
                button {class:"btn btn-ghost btn-sm",onclick:move |_|mode.set("switch"),"Switch profile"}
                if current!=0 {button {class:"btn btn-ghost btn-sm danger",onclick:move |_|mode.set("delete"),"Delete profile"}}
            }
        }
        if mode()=="switch" {
            for (&id,title) in &data.names {button {class:"btn btn-ghost btn-sm",disabled:id==current,onclick:move |_|change(id,false),"{title}"}}
            if data.names.len()<8 {button {class:"btn btn-primary btn-sm",onclick:move |_|{name.set(String::new());mode.set("new");},"Add profile"}}
        }else if mode()=="delete"{
            p {"Remove this profile’s local library, progress and sign-ins?"}
            button {class:"btn btn-primary btn-sm",onclick:move |_|change(0,true),"Confirm deletion"}
        }else if !mode().is_empty(){
            input {aria_label:"Profile name",maxlength:32,value:name(),oninput:move |e|name.set(e.value())}
            button {class:"btn btn-primary btn-sm",disabled:name.read().trim().is_empty(),onclick:move |_|{
                let Ok(mut p)=profiles() else{return};
                let id=if mode()=="new"{chrono::Utc::now().timestamp_millis() as u64}else{current};
                let value=name().trim().to_owned();
                if p.names.iter().any(|(&k,v)|k!=id&&v.eq_ignore_ascii_case(&value)){error.set("Choose a different name".into());return;}
                p.names.insert(id,value);
                if let Err(e)=p.save(){error.set(e);return;}
                profiles.set(Ok(p));mode.set("");error.set(String::new());
                if id!=current {change(id,false);}
            },"Save"}
        }
        if !mode().is_empty(){button {class:"btn btn-ghost btn-sm",onclick:move |_|{mode.set("");error.set(String::new());},"Cancel"}}
        p {role:"status","{error}"}
    }
}
