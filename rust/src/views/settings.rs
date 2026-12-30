use crate::{app::AppContext, icons::Icon};
use dioxus::prelude::*;
use crate::state::PersistentState;
use std::collections::BTreeMap;

const SKIP_SECONDS: [u32; 5] = [5, 10, 15, 30, 60];

#[component]
pub fn SettingsDialog() -> Element {
    let context = use_context::<AppContext>();
    let mut category = use_signal(|| "playback");
    // Custom was picked, even if its number is also a chip.
    let mut custom_skip = use_signal(|| false);
    let settings = context.state.read().saved.settings.clone();
    let skip = settings.skip_seconds;
    let custom = custom_skip() || !SKIP_SECONDS.contains(&skip);
    let set_skip = move |seconds: u32| context.update_saved(|saved| saved.settings.skip_seconds = seconds.clamp(1, 600));
    rsx! {
        dialog { class: "modal settings-modal", id: "settings", aria_labelledby: "settings-title",
            onmounted: move |_| { document::eval("document.getElementById('settings')?.showModal()"); },
            oncancel: move |_| context.close_settings(),
            div { class: "modal-body settings-body",
                header { class: "settings-head",
                    div { class: "settings-head-top",
                        h2 { id: "settings-title", "Settings" }
                        button { class: "icon-btn", r#type: "button", "data-close": true, aria_label: "Close settings", onclick: move |_| context.close_settings(), Icon { name: "x" } }
                    }
                    nav { class: "settings-categories", role: "tablist", aria_label: "Settings categories",
                        for (id, label) in [("playback", "Playback"), ("subtitles", "Subtitles"), ("appearance", "Appearance"), ("account", "Account"), ("system", "System")] {
                            button { id: "settings-tab-{id}", r#type: "button", role: "tab", "data-settings-tab": id, aria_controls: "settings-pane-{id}", aria_selected: category() == id, tabindex: if category() == id { "0" } else { "-1" }, onclick: move |_| category.set(id), "{label}" }
                        }
                    }
                }
                div { class: "settings-pane", id: "settings-pane-subtitles", role: "tabpanel", aria_labelledby: "settings-tab-subtitles", "data-settings-pane": "subtitles", hidden: category() != "subtitles",
                    section { class: "settings-group",
                        h3 { "Subtitles" }
                        p { class: "settings-note", "Koma opens every anime with English subtitles — Automatic always means English. Pick another language and Koma uses it whenever the source has it." }
                        div { class: "lang-list", role: "radiogroup", aria_label: "Preferred subtitles",
                            for (code, label) in [("", "Automatic"), ("en", "English"), ("ja", "Japanese"), ("es", "Spanish"), ("pt", "Portuguese"), ("fr", "French"), ("de", "German"), ("it", "Italian"), ("ru", "Russian"), ("ar", "Arabic"), ("hi", "Hindi"), ("zh", "Chinese"), ("tr", "Turkish"), ("pl", "Polish"), ("id", "Indonesian"), ("th", "Thai")] {
                                button { r#type: "button", role: "radio", "data-set-subs": code, aria_checked: settings.subtitle_language == code, onclick: move |_| context.update_saved(|saved| saved.settings.subtitle_language = code.into()), "{label}" }
                            }
                        }
                        h4 { class: "settings-subhead", "Subtitle appearance" }
                        p { class: "settings-note", "Start with a preset, then adjust any advanced control below." }
                        CaptionControls {}
                        div { class: "cc-preview-title", "Preview" }
                        div { class: "cc-preview", "data-cc-preview": true, "data-position": if settings.caption_style.get("ccPosition").is_some_and(|p|p=="top") {"top"} else {"bottom"}, aria_label: "Subtitle appearance preview", span { "Subtitles" } }
                    }
                }
                div { class: "settings-pane", id: "settings-pane-account", role: "tabpanel", aria_labelledby: "settings-tab-account", "data-settings-pane": "account", hidden: category() != "account",
                    section { class: "settings-group", "data-tv-profile-only": true, hidden: !context.television,
                        h3 { "TV profile" }
                        p { class: "settings-note", "This profile owns its lists, progress, searches, settings, and provider sign-ins on this TV." }
                        if context.television { super::profiles::ProfileControls {} }
                    }
                    section { class: "settings-group",
                        h3 { "Anime list & progress" }
                        p { class: "settings-note", "Your provider’s list and progress appear alongside your local library. Changes in Koma stay on this device." }
                        crate::account::AccountSettings {}
                    }
                    section { class: "settings-group", "data-os-settings": true,
                        h3 { "OpenSubtitles" }
                        p { class: "settings-note", "data-os-note": true, "Search for another subtitle release from the player’s gear menu. Your own API key is required; an account is optional and provides a higher download allowance than anonymous access. Create a key in your OpenSubtitles profile under API Consumers." }
                        super::subtitles::SubtitleAccount {}
                    }
                }
                div { class: "settings-pane", id: "settings-pane-playback", role: "tabpanel", aria_labelledby: "settings-tab-playback", "data-settings-pane": "playback", hidden: category() != "playback",
                    section { class: "settings-group",
                        h3 { "Preferred audio" }
                        p { class: "settings-note", "Choose Japanese audio with subtitles or dubbed audio. If an episode has no dub, Koma falls back to subtitles for that episode." }
                        div { class: "seg-ctl", role: "radiogroup", aria_label: "Preferred audio",
                            button { r#type: "button", role: "radio", "data-set-audio": "sub", aria_checked: settings.preferred_audio == "sub", onclick: move |_| context.update_saved(|saved| saved.settings.preferred_audio = "sub".into()), Icon { name: "cc" }, "Subtitles" }
                            button { r#type: "button", role: "radio", "data-set-audio": "dub", aria_checked: settings.preferred_audio == "dub", onclick: move |_| context.update_saved(|saved| saved.settings.preferred_audio = "dub".into()), Icon { name: "mic" }, "Dub" }
                        }
                    }
                    section { class: "settings-group",
                        h3 { "Dub language" }
                        p { class: "settings-note", "When you pick Dub, Koma plays this language if the episode has it and English if not. Most shows only have an English dub." }
                        div { class: "lang-list", role: "radiogroup", aria_label: "Dub language",
                            for (code, label) in crate::state::DUB_LANGUAGES {
                                button { r#type: "button", role: "radio", "data-set-dub": code, aria_checked: settings.dub_language == code, onclick: move |_| context.update_saved(|saved| saved.settings.dub_language = code.into()), "{label}" }
                            }
                        }
                    }
                    section { class: "settings-group",
                        h3 { "Picture" }
                        p { class: "settings-note", "In full screen the picture is fitted onto the whole screen, whatever shape the television is: the black bands of the file are cut away, and if the show is squarer than the screen it is widened a little rather than cut into. Turn this off to keep the frame exactly as it was made, with the artwork of the show around it." }
                        div { class: "seg-ctl", role: "radiogroup", aria_label: "Picture in full screen",
                            button { r#type: "button", role: "radio", "data-set-picture": "fill", aria_checked: settings.picture == "fill", onclick: move |_| context.update_saved(|saved| saved.settings.picture = "fill".into()), "Fit to the screen" }
                            button { r#type: "button", role: "radio", "data-set-picture": "whole", aria_checked: settings.picture == "whole", onclick: move |_| context.update_saved(|saved| saved.settings.picture = "whole".into()), "The whole frame" }
                        }
                    }
                    section { class: "settings-group",
                        h3 { "Skip forward and back" }
                        p { class: "settings-note", "How far the left and right arrow keys move the video." }
                        div { class: "lang-list", role: "radiogroup", aria_label: "Skip forward and back",
                            for seconds in SKIP_SECONDS {
                                button { r#type: "button", role: "radio", aria_checked: !custom && skip == seconds, onclick: move |_| { custom_skip.set(false); set_skip(seconds); }, "{seconds} s" }
                            }
                            button { r#type: "button", role: "radio", aria_checked: custom, onclick: move |_| custom_skip.set(true), "Custom" }
                        }
                        if custom {
                            div { class: "skip-custom",
                                button { class: "btn btn-ghost btn-sm", r#type: "button", aria_label: "One second less", onclick: move |_| { custom_skip.set(true); set_skip(skip.saturating_sub(1)); }, "−" }
                                input { r#type: "number", min: "1", max: "600", aria_label: "Seconds to skip", value: "{skip}", oninput: move |event| {
                                    custom_skip.set(true);
                                    if let Ok(seconds @ 1..=600) = event.value().parse() { set_skip(seconds); }
                                } }
                                button { class: "btn btn-ghost btn-sm", r#type: "button", aria_label: "One second more", onclick: move |_| { custom_skip.set(true); set_skip(skip.saturating_add(1)); }, "+" }
                                span { "seconds" }
                            }
                        }
                    }
                    section { class: "settings-group",
                        h3 { "Playback" }
                        SettingsToggle { label: "Autoplay the next episode", checked: settings.auto_next, on_change: move |checked| context.update_saved(|saved| saved.settings.auto_next = checked) }
                        SettingsToggle { label: "Automatically continue to the next season or movie", checked: settings.auto_season, on_change: move |checked| context.update_saved(|saved| saved.settings.auto_season = checked) }
                        p { class: "settings-note", "At a season’s final episode, Koma offers the next related season or movie without leaving full screen. Turn this on to continue after the countdown instead of choosing Yes." }
                        SettingsToggle { label: "Skip the opening", checked: settings.skip_intro, on_change: move |checked| context.update_saved(|saved| saved.settings.skip_intro = checked) }
                        SettingsToggle { label: "Skip the ending", checked: settings.skip_outro, on_change: move |checked| context.update_saved(|saved| saved.settings.skip_outro = checked) }
                        SettingsToggle { label: "Skip filler episodes", checked: settings.skip_filler, on_change: move |checked| context.update_saved(|saved| saved.settings.skip_filler = checked) }
                        p { class: "settings-note", "Koma goes straight to the next story episode. Filler stays in the list with a label, so you can still pick it. The labels come from MyAnimeList." }
                        SettingsToggle { label: "Night mode sound", checked: settings.night_mode, on_change: move |checked| context.update_saved(|saved| saved.settings.night_mode = checked) }
                        p { class: "settings-note", "Loud parts get quieter and everything else keeps its level, so you can watch late without reaching for the volume." }
                        SettingsToggle { label: "Autoplay when you open an episode", checked: settings.autoplay, on_change: move |checked| context.update_saved(|saved| saved.settings.autoplay = checked) }
                        SettingsToggle { label: "Play a preview when you point at a card", checked: settings.previews && !settings.reduce_motion, disabled: settings.reduce_motion, on_change: move |checked| context.update_saved(|saved| saved.settings.previews = checked) }
                        p { class: "settings-note", "A card plays its trailer while you point at it — with the pointer on a computer, with the focus on a television — and an episode in the list plays itself. The previews are silent." }
                    }
                }
                div { class: "settings-pane", id: "settings-pane-appearance", role: "tabpanel", aria_labelledby: "settings-tab-appearance", "data-settings-pane": "appearance", hidden: category() != "appearance",
                    section { class: "settings-group",
                        h3 { "Appearance" }
                        div { class: "seg-ctl", role: "radiogroup", aria_label: "Theme",
                            button { r#type: "button", role: "radio", "data-set-theme": "light", aria_checked: settings.theme == "light", onclick: move |_| context.update_saved(|saved| saved.settings.theme = "light".into()), Icon { name: "sun" }, "Light" }
                            button { r#type: "button", role: "radio", "data-set-theme": "dark", aria_checked: settings.theme == "dark", onclick: move |_| context.update_saved(|saved| saved.settings.theme = "dark".into()), Icon { name: "moon" }, "Dark" }
                        }
                        SettingsToggle { label: "Interface motion", checked: !settings.reduce_motion, on_change: move |checked: bool| context.update_saved(|saved| saved.settings.reduce_motion = !checked) }
                        p { class: "settings-note", "Turn this off for a lighter, still interface on older phones, computers and televisions. It removes transitions, smooth scrolling, blur effects, spotlight autoplay and ambient video previews; playback controls keep working." }
                    }
                }
                div { class: "settings-pane", id: "settings-pane-system", role: "tabpanel", aria_labelledby: "settings-tab-system", "data-settings-pane": "system", hidden: category() != "system",
                    section { class: "settings-group", "data-app-only": true,
                        h3 { "App" }
                        if !cfg!(target_os = "android") { SettingsToggle { label: "Keep playing in the tray when the window closes", checked: settings.close_to_tray, on_change: move |checked| context.update_saved(|saved| saved.settings.close_to_tray = checked) } }
                        if !cfg!(target_os = "android") { p { class: "settings-note", "data-desktop-only": true, "The X hides the window instead of quitting — the stream keeps going, and the tray icon brings it back or quits properly." } }
                        if !cfg!(target_os = "android") { SettingsToggle { label: "Discord Rich Presence", checked: settings.discord_presence, on_change: move |checked: bool| context.update_saved(|saved| saved.settings.discord_presence = checked) } }
                        if !cfg!(target_os = "android") { p { class: "settings-note", "data-desktop-only": true, "Shows what you are watching on your Discord profile while Koma is open. Requires the Discord desktop app." } }
                        Diagnostics {}
                    }
                    section { class: "settings-group",
                        h3 { "Help" }
                        div { class: "settings-row", span { "Tell Koma’s developer about a problem" }
                            button { class: "btn btn-ghost btn-sm", r#type: "button", onclick: move |_| crate::integrations::open_report(serde_json::json!({})), "Report" }
                        }
                    }
                    if cfg!(windows) {
                        section { class: "settings-group",
                            h3 { "Updates" }
                            div { class: "settings-row", {crate::components::update_controls()} }
                        }
                    }
                    section { class: "settings-group", "data-data-section": true, hidden: context.television,
                        h3 { "Data" }
                        DataControls {}
                    }
                    p { class: "settings-foot", "Koma " span { id: "settings-version", {env!("CARGO_PKG_VERSION")} }, " · " a { href: "https://github.com/Braedennn/Koma-Stream", target: "_blank", rel: "noopener", "Source" } }
                }
            }
        }
    }
}

type Style = BTreeMap<String,String>;
type Choices = &'static [(&'static str,&'static str)];
const CAPTIONS: &[(&str,&str,Choices)] = &[
    ("ccSize","Text size",&[("medium","Medium"),("small","Small"),("large","Large"),("huge","Extra large")]),
    ("ccFont","Font",&[("sans","System sans"),("arial","Arial"),("verdana","Verdana"),("tahoma","Tahoma"),("trebuchet","Trebuchet MS"),("serif","Georgia"),("times","Times New Roman"),("mono","Monospace"),("courier","Courier New"),("custom","Custom font…")]),
    ("ccColor","Text color",&[("white","White"),("yellow","Yellow"),("cyan","Cyan"),("green","Green"),("black","Black")]),
    ("ccBackground","Background",&[("dim","Dim"),("none","None"),("solid","Solid black")]),
    ("ccEdge","Edge",&[("shadow","Shadow"),("none","None"),("outline","Outline")]),
    ("ccWeight","Weight",&[("500","Normal"),("700","Bold")]),
    ("ccPosition","Position",&[("bottom","Bottom"),("top","Top")]),
];
fn preset(name:&str) -> Style {
    let mut style:Style=CAPTIONS.iter().map(|(k,_,opts)|(k.to_string(),opts[0].0.to_owned())).collect();
    if name!="default" { style.insert("ccSize".into(),"large".into()); style.insert("ccWeight".into(),"700".into()); }
    if name=="contrast" {style.insert("ccBackground".into(),"solid".into());style.insert("ccEdge".into(),"outline".into());}
    style
}

#[component]
fn CaptionControls()->Element {
    let context=use_context::<AppContext>();
    let prefs=caption_look(&context.state.read().saved.settings.caption_style);
    rsx!{
        div { class:"seg-ctl cc-preset-options",role:"radiogroup",aria_label:"Subtitle appearance preset",
            for (key,label) in [("default","Default"),("large","Large"),("contrast","High contrast")] {
                button {r#type:"button",role:"radio","data-cc-preset":key,aria_checked:preset(key).iter().all(|(k,v)|prefs.get(k)==Some(v)),onclick:move |_|context.update_saved(|s|s.settings.caption_style=preset(key)),"{label}"}
            }
        }
        h4 {class:"settings-subhead","Advanced controls"}
        CaptionGrid { prefs, on_change: move |(key,value)|context.update_saved(|s|{s.settings.caption_style.insert(key,value);}) }
    }
}

/// Every choice of a look, with the usual one where nothing was picked.
pub fn caption_look(picked:&Style)->Style {
    let mut look=preset("default");
    look.extend(picked.clone());
    look
}

#[component]
pub fn CaptionGrid(prefs:Style,on_change:EventHandler<(String,String)>)->Element {
    rsx!{
        div {class:"cc-settings-grid",
            for &(key,label,options) in CAPTIONS {
                label {"{label}" select {"data-cc-pref":key,value:prefs[key].clone(),onchange:move |e|on_change.call((key.into(),e.value())),
                    for &(value,label) in options {option {value,selected:prefs[key]==value,"{label}"}}
                }}
            }
            if prefs["ccFont"]=="custom" {
                label {"Installed font name" input {maxlength:"80",value:prefs.get("ccCustomFont").cloned().unwrap_or_default(),oninput:move |e|on_change.call(("ccCustomFont".into(),e.value()))}}
            }
        }
    }
}

#[component]
fn Diagnostics()->Element {
    let context=use_context::<AppContext>();
    let mut running=use_signal(||false);
    let mut rows=use_signal(Vec::<(String,bool,String)>::new);
    rsx!{
        div {class:"settings-row",span {"Find out what is not working"}
            button {class:"btn btn-ghost btn-sm",disabled:running(),"data-diagnose":true,onclick:move |_|{
                rows.write().clear();running.set(true);
                spawn(async move {
                    for (name,path,key) in [("Koma","/api/koma","app"),("Streaming","/api/stream-status","ok"),("AniList catalogue","/api/home","season"),("Subtitles","/api/subtitles/status","builtIn")] {
                        let result=context.api.get_with_deadline(path,std::time::Duration::from_secs(10)).await;
                        let (ok,message)=match result {Ok(value) if value.get(key).is_some()=>(true,"Available".into()),Ok(_)=>(false,"Unexpected response".into()),Err(e)=>(false,e.to_string())};
                        rows.write().push((name.into(),ok,message));
                    }
                    running.set(false);
                });
            },if running(){"Checking…"}else{"Check"}}
        }
        div {class:"diag",hidden:rows.read().is_empty(),"data-diagnose-out":true,
            for (name,ok,detail) in rows() {div {class:if ok {"diag-row ok"}else{"diag-row bad"},span{class:"diag-dot"}span{b{"{name}"}em{"{detail}"}}}}
        }
    }
}

fn read_backup(bytes:&[u8])->Result<PersistentState,String>{
    let data:serde_json::Value=serde_json::from_slice(bytes).map_err(|_|"Invalid JSON file")?;
    if data["version"]!=1 || !data["library"].is_object() || !data["settings"].is_object() || !data["reading"].is_object(){return Err("Choose a Koma desktop backup file.".into())}
    let state:PersistentState=serde_json::from_value(data).map_err(|_|"The backup is damaged.")?;
    if !(0.0..=1.0).contains(&state.settings.volume)||!(0.25..=4.0).contains(&state.settings.speed)||state.library.values().any(|v|v.progress>100000) {return Err("Invalid values in backup.".into())}
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restore_keeps_local_data_and_rejects_unrelated_json() {
        let mut original=PersistentState::default();
        original.settings.caption_style=preset("contrast");
        original.watched.insert(8,[1,4].into_iter().collect());
        original.toggle_list(8);
        let bytes=serde_json::to_vec(&original).unwrap();
        assert_eq!(read_backup(&bytes).unwrap(),original);
        assert!(read_backup(br#"{}"#).is_err());
        assert!(read_backup(br#"{"version":2,"settings":{},"library":{},"reading":{}}"#).is_err());
    }
}

#[cfg(not(target_os="android"))]
#[component]
fn DataControls()->Element {
    let mut context=use_context::<AppContext>();
    let mut message=use_signal(String::new);
    let mut pending=use_signal(||None::<PersistentState>);
    let mut confirm_reset=use_signal(||false);
    rsx!{
        div {class:"settings-row",span{"Save my progress, settings and lists to a file"}
            button {class:"btn btn-ghost btn-sm","data-backup":true,onclick:move |_|async move{
                let Some(file)=rfd::AsyncFileDialog::new().set_file_name("Koma-backup.json").add_filter("Koma backup", &["json"]).save_file().await else{return};
                let backup=context.state.peek().saved.clone();
                let result=crate::state::Storage::new(file.path()).save(&backup);
                message.set(result.err().unwrap_or_else(||"Backup saved.".into()));
            },"Export"}
        }
        div {class:"settings-row",span{"Restore from a backup file"}
            button {class:"btn btn-ghost btn-sm","data-restore":true,onclick:move |_|async move{
                let Some(file)=rfd::AsyncFileDialog::new().add_filter("Koma backup", &["json"]).pick_file().await else{return};
                confirm_reset.set(false);pending.set(None);
                match read_backup(&file.read().await){Ok(data)=>{message.set("Replace this device’s saved progress, lists and settings with the backup?".into());pending.set(Some(data));},Err(e)=>message.set(e)}
            },"Import"}
        }
        p {class:"settings-note","Account sign-ins stay on this device and are not included in backup files."}
        div {class:"settings-row",span{"Clear my local progress and list"}
            button {class:"btn btn-ghost btn-sm","data-reset":true,onclick:move |_|{pending.set(None);confirm_reset.set(true);message.set("Clear local anime and manga history, lists and progress? Your online account and settings will stay intact.".into());},"Reset"}
        }
        p {role:"status",class:"settings-note","{message}"}
        if confirm_reset() || pending.read().is_some(){
            div {class:"modal-actions",
                button {class:"btn btn-ghost btn-sm",onclick:move |_|{pending.set(None);confirm_reset.set(false);message.set(String::new());},"Cancel"}
                button {class:"btn btn-primary btn-sm",onclick:move |_|{
                    let replacement=if confirm_reset(){PersistentState{settings:context.state.peek().saved.settings.clone(),..Default::default()}}else if let Some(data)=pending(){data}else{return};
                    match context.storage.peek().save(&replacement){
                        Ok(())=>{context.state.write().saved=replacement;context.navigate(crate::app::Route::Home);crate::resume::navigate(&crate::app::Route::Home);context.state.write().history.clear();message.set(if confirm_reset(){"Local data cleared."}else{"Backup restored."}.into());},
                        Err(error)=>message.set(error),
                    }
                    pending.set(None);confirm_reset.set(false);
                },if confirm_reset(){"Clear local data"}else{"Restore backup"}}
            }
        }
    }
}

#[cfg(target_os="android")]
#[component]
fn DataControls()->Element {rsx!{}}

#[component]
fn SettingsToggle(
    label: String,
    checked: bool,
    on_change: EventHandler<bool>,
    #[props(default)] disabled: bool,
) -> Element {
    rsx! {
        label { class: "settings-row",
            span { "{label}" }
            span { class: "switch", input { r#type: "checkbox", checked, disabled, onchange: move |event| on_change.call(event.checked()) }, span { class: "knob" } }
        }
    }
}
