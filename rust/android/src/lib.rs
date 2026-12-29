//! Koma's Android application core. Android supplies a WebView for the shared
//! views and its media decoder. Only service and media requests need Node.
use include_dir::{Dir, include_dir};
use jni::{
    JNIEnv,
    objects::{JClass, JString, JValue},
    sys::{jboolean, jint, jobject, jstring},
};
use std::{borrow::Cow, io::Read, ptr, sync::LazyLock, time::Duration};
use url::Url;

mod episodes;
mod views;
static UI: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../../public");
static API: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(1))
        .build()
});

struct Response {
    status: u16,
    mime: &'static str,
    bytes: Cow<'static, [u8]>,
}

fn page(path: &str) -> bool {
    match path
        .trim_matches('/')
        .split('/')
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["" | "browse" | "manga" | "schedule" | "list" | "join" | "stats" | "latest" | "downloads"] => true,
        ["anime" | "watch", id] => id.parse::<u64>().is_ok(),
        ["read" | "manga", id] => {
            !id.is_empty()
                && id.len() <= 80
                && id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
        }
        ["auth", "anilist" | "myanimelist"] => true,
        _ => false,
    }
}

fn valid_port(port: i32) -> bool {
    (4180..=4370).contains(&port) && port % 10 == 0
}

fn ready(port: i32) -> bool {
    if !valid_port(port) {
        return false;
    }
    let url = format!("http://127.0.0.1:{port}/api/koma");
    API.get(&url)
        .timeout(Duration::from_millis(850))
        .call()
        .ok()
        .and_then(|r| r.into_string().ok())
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .is_some_and(|body| body["app"] == "koma")
}

fn with_defaults(mut url: Url) -> Option<Url> {
    let mut args: std::collections::BTreeMap<String, String> =
        url.query_pairs().into_owned().collect();
    for key in ["anilistId", "ep"] {
        args.get(key)?.parse::<u32>().ok()?;
    }
    if args.get("source").is_some_and(|s| s == "anikoto") {
        args.insert("fallback".into(), "animeheaven".into());
    }
    if args.get("type").is_some_and(|s| s == "dub") {
        args.entry("dubLang".into()).or_insert_with(|| "en".into());
    }
    url.query_pairs_mut().clear().extend_pairs(args);
    Some(url)
}

// Resolve once with both providers inside one deadline. The service validates
// the season, audio, manifest and first segment before returning a link.
fn watch(url: Url) -> Option<Response> {
    let url = with_defaults(url)?;
    let res = match API
        .get(url.as_str())
        .set("x-koma-deadline", "60000")
        .timeout(Duration::from_secs(59))
        .call()
    {
        Ok(res) | Err(ureq::Error::Status(_, res)) => res,
        Err(_) => {
            return Some(Response {
                status: 503,
                mime: "application/json",
                bytes: Cow::Borrowed(br#"{"error":"The streaming service did not answer."}"#),
            });
        }
    };
    let status = res.status();
    let mut bytes = Vec::new();
    res.into_reader()
        .take(2_097_152)
        .read_to_end(&mut bytes)
        .ok()?;
    Some(Response {
        status,
        mime: "application/json",
        bytes: Cow::Owned(bytes),
    })
}

fn route(raw: &str, port: i32, tv: bool) -> Option<Response> {
    let url = Url::parse(raw).ok()?;
    if !valid_port(port)
        || url.scheme() != "http"
        || url.host_str()? != "127.0.0.1"
        || url.port()? != port as u16
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    if url.path() == "/api/stream/watch" {
        return watch(url);
    }
    if page(url.path()) || url.path() == "/index.html" {
        let html = UI.get_file("index.html")?.contents_utf8()?;
        let classes = if tv { "android tv" } else { "android" };
        return Some(Response {
            status: 200,
            mime: "text/html",
            bytes: Cow::Owned(
                html.replacen(
                    "<html lang=\"en\">",
                    &format!("<html lang=\"en\" class=\"{classes}\">"),
                    1,
                )
                .into_bytes(),
            ),
        });
    }
    let file = UI.get_file(url.path().strip_prefix('/')?)?;
    let mime = match file.path().extension()?.to_str()? {
        "js" => "text/javascript",
        "css" => "text/css",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "webmanifest" => "application/manifest+json",
        _ => return None,
    };
    Some(Response {
        status: 200,
        mime,
        bytes: Cow::Borrowed(file.contents()),
    })
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_koma_app_KomaCore_ready(
    _: JNIEnv,
    _: JClass,
    port: jint,
) -> jboolean {
    ready(port).into()
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_koma_app_KomaCore_request(
    mut env: JNIEnv,
    class: JClass,
    raw: JString,
    port: jint,
    tv: jboolean,
) -> jobject {
    let result = (|| {
        let address: String = env.get_string(&raw).ok()?.into();
        let res = route(&address, port, tv != 0)?;
        let mime = env.new_string(res.mime).ok()?;
        let data = env.byte_array_from_slice(&res.bytes).ok()?;
        let obj = env
            .new_object(
                class,
                "(ILjava/lang/String;[B)V",
                &[
                    JValue::Int(res.status.into()),
                    JValue::Object(&mime),
                    JValue::Object(&data),
                ],
            )
            .ok()?;
        Some(obj.into_raw())
    })();
    result.unwrap_or(ptr::null_mut())
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_koma_app_KomaCore_episodeIndex(
    mut env: JNIEnv,
    _: JClass,
    input: JString,
) -> jstring {
    let result = (|| {
        let data: String = env.get_string(&input).ok()?.into();
        let rows = episodes::index(&serde_json::from_str(&data).ok()?)?;
        Some(env.new_string(rows.to_string()).ok()?.into_raw())
    })();
    result.unwrap_or(ptr::null_mut())
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_koma_app_KomaCore_render(
    mut env: JNIEnv,
    _: JClass,
    input: JString,
    tv: jboolean,
) -> jstring {
    let result = (|| {
        let data: String = env.get_string(&input).ok()?.into();
        let html = views::render(&serde_json::from_str(&data).ok()?, tv != 0)?;
        Some(env.new_string(html).ok()?.into_raw())
    })();
    result.unwrap_or(ptr::null_mut())
}

fn remote(code: i32, editing: bool) -> Option<&'static str> {
    // Android KeyEvent constants. Keep Enter available to the on-screen keyboard.
    match code {
        19 => Some("up"),
        20 => Some("down"),
        21 => Some("left"),
        22 => Some("right"),
        66 | 160 if editing => None,
        23 | 66 | 160 | 96 => Some("center"),
        4 => Some("back"),
        82 | 259 => Some("menu"),
        126 => Some("play"),
        127 => Some("pause"),
        85 => Some("playpause"),
        87 => Some("next"),
        _ => None,
    }
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_koma_app_KomaCore_remote(
    env: JNIEnv,
    _: JClass,
    code: jint,
    editing: jboolean,
) -> jstring {
    remote(code, editing != 0)
        .and_then(|key| env.new_string(key).ok())
        .map(|s| s.into_raw())
        .unwrap_or(ptr::null_mut())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn android_views() {
        for (path, tv) in [
            ("watch/42", true),
            ("manga", false),
            ("downloads", false),
            ("auth/anilist", true),
            ("", false),
        ] {
            let response = route(&format!("http://127.0.0.1:4190/{path}"), 4190, tv).unwrap();
            let body = std::str::from_utf8(&response.bytes).unwrap();
            assert_eq!(body.contains("class=\"android tv\""), tv);
            assert!(body.contains("/js/bootstrap.js"));
        }
        for path in [
            "js/player.js",
            "css/koma.css",
            "css/tv.css",
            "js/views/watch.js",
        ] {
            assert!(route(&format!("http://127.0.0.1:4180/{path}"), 4180, true).is_some());
        }
    }
    #[test]
    fn keep_media_and_other_apps_outside_router() {
        for address in [
            "http://127.0.0.1:4190/",
            "https://example.org:4180/",
            "http://127.0.0.1:4180/api/proxy/hls",
        ] {
            assert!(route(address, 4180, false).is_none());
        }
    }
    #[test]
    fn chosen_dub_language_is_kept() {
        let ask = |query: &str| {
            let url = format!("http://127.0.0.1:4180/api/stream/watch?anilistId=1&ep=2&{query}");
            with_defaults(Url::parse(&url).unwrap()).unwrap().to_string()
        };
        assert!(ask("type=dub&dubLang=hi").contains("dubLang=hi"));
        assert!(ask("type=dub").contains("dubLang=en"));
        assert!(!ask("type=sub").contains("dubLang"));
    }
    #[test]
    fn tv_keyboard() {
        assert_eq!(remote(66, true), None);
        assert_eq!(remote(23, true), Some("center"));
        assert_eq!(remote(22, false), Some("right"));
        assert_eq!(remote(85, false), Some("playpause"));
    }
}
