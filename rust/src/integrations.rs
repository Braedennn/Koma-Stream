use crate::{
    account::Account,
    app::{AppContext, Route},
};
use dioxus::prelude::*;
use serde_json::{Value, json};

// The shared WebView controllers run in a private scope with the Rust shell's
// navigation, media and preferences adapters instead of the site's router.
fn controller(source: &str) -> String {
    source
        .lines()
        .filter(|line| !line.starts_with("import "))
        .map(|line| line.strip_prefix("export ").unwrap_or(line))
        .collect::<Vec<_>>()
        .join("\n")
}

fn bridge(base: &str) -> String {
    let html = include_str!("../../public/index.html");
    let room = html
        .split_once("<dialog class=\"modal\" id=\"room\"")
        .unwrap()
        .1
        .split_once("</dialog>")
        .unwrap()
        .0;
    let room = format!("<dialog class=\"modal\" id=\"room\"{room}</dialog>");
    let player = include_str!("../../public/js/player.js");
    let style = player
        .split_once("const CC_STYLE =")
        .unwrap()
        .1
        .split_once("/**")
        .unwrap()
        .0;
    include_str!("../assets/integrations.js")
        .replace(
            "/* ROOM */",
            &controller(include_str!("../../public/js/room.js")),
        )
        .replace(
            "/* ICONS */",
            &controller(include_str!("../../public/js/icons.js")),
        )
        .replace(
            "/* PREVIEWS */",
            &controller(include_str!("../../public/js/preview.js")),
        )
        .replace(
            "/* REPORT */",
            &controller(include_str!("../../public/js/report.js")),
        )
        .replace(
            "/* DUBS */",
            &controller(include_str!("../../public/js/dub-alerts.js")),
        )
        .replace(
            "/* ANNOUNCEMENT */",
            &controller(include_str!("../../public/js/announcement.js")),
        )
        .replace(
            "/* CAPTIONS */",
            &controller(&format!("const CC_STYLE ={style}")),
        )
        .replace("ROOM_HTML", &json!(room).to_string())
        .replace("API_BASE", &json!(base).to_string())
}

pub(crate) fn open_report(about: Value) {
    document::eval(&format!("window.komaFeatures?.report({about})"));
}

pub(crate) fn use_integrations() {
    let mut context = use_context::<AppContext>();
    let account = use_context::<Account>();
    let mut ready = use_signal(|| false);
    use_future(move || async move {
        document::eval(include_str!("../assets/hls-bridge.js"));
        let mut events = document::eval(&bridge(context.api.base()));
        while let Ok(msg) = events.recv::<Value>().await {
            let id = msg["id"].as_i64().filter(|id| *id > 0);
            match msg["event"].as_str() {
                Some("ready") => ready.set(true),
                Some("notice") => {
                    context.state.write().notice = msg["text"].as_str().map(str::to_owned)
                }
                Some("anime") if id.is_some() => context.navigate(Route::Anime(id.unwrap())),
                Some("watch") if id.is_some() => {
                    let episode = msg["episode"].as_u64().unwrap_or(0).min(3000) as u32;
                    context.navigate(Route::Watch {
                        anime_id: id.unwrap(),
                        episode,
                        at: None,
                    });
                }
                Some("report") => {
                    let serial = msg["serial"].as_u64().unwrap_or_default();
                    let mut report = msg["report"].clone();
                    report["app"] = "Windows".into();
                    spawn(async move {
                        let error = context.api.post("/api/report", &report).await.err().map(|error| error.to_string());
                        document::eval(&format!("window.komaFeatures?.preview({serial},{})", json!(error)));
                    });
                }
                Some("preview") if id.is_some() => {
                    let n = msg["episode"].as_u64().unwrap_or(0).min(3000);
                    let serial = msg["serial"].as_u64().unwrap_or_default();
                    let audio = if msg["audio"] == "dub" { format!("dub&dubLang={}", context.state.peek().saved.settings.dub_language) } else { "sub".into() };
                    spawn(async move {
                        let path = format!(
                            "/api/stream/watch?anilistId={}&ep={n}&type={audio}&source=anikoto&fallback=animeheaven",
                            id.unwrap()
                        );
                        let data = context.api.get(&path).await.unwrap_or_default();
                        let src = ["hlsProxyUrl", "mp4ProxyUrl", "streamUrl"]
                            .into_iter()
                            .find_map(|k| data[k].as_str())
                            .map(|s| context.api.absolute(s));
                        let result = json!({"streamUrl":src,"playbackMode":data["playbackMode"]});
                        document::eval(&format!("window.komaFeatures?.preview({serial},{result})"));
                    });
                }
                _ => {}
            }
        }
    });
    let prefs = use_memo(move || {
        let state = context.state.read();
        let s = &state.saved.settings;
        let anime = match state.route {
            Route::Anime(id) | Route::AnimeTab(id, _) | Route::Watch { anime_id: id, .. } => id,
            _ => 0,
        };
        json!({"anime":anime,"previews":s.previews&&!s.reduce_motion,"audio":s.preferred_audio,"style":s.caption_style,"language":s.subtitle_language,"name":account.name()})
    });
    use_effect(move || {
        if ready() {
            document::eval(&format!("window.komaFeatures?.configure({})", prefs()));
        }
    });
    let alerts = use_memo(move || context.state.read().saved.settings.air_notifications);
    use_resource(move || {
        let enabled = alerts() && ready();
        async move {
            if !enabled {
                return;
            }
            loop {
                let now = chrono::Utc::now().timestamp();
                if context.state.peek().saved.settings.preferred_audio == "dub" {
                    let ids = json!(account.library.peek().library_ids());
                    document::eval(&format!("window.komaFeatures?.dubs({ids})"));
                }
                if let Ok(data) = context
                    .api
                    .get(&format!("/api/schedule?from={}&to={now}", now - 1500))
                    .await
                {
                    for entry in data["schedules"].as_array().into_iter().flatten() {
                        let Some(media) = crate::model::media_from_value(&entry["media"]) else {
                            continue;
                        };
                        if !account.library.peek().in_library(media.id) {
                            continue;
                        }
                        let args =
                            json!([media.id, media.name(), entry["episode"], entry["airingAt"]]);
                        document::eval(&format!("window.komaFeatures?.alert(...{args})"));
                    }
                }
                tokio::time::sleep(std::time::Duration::from_secs(300)).await;
            }
        }
    });
}
