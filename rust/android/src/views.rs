//! Render the same DOM for the TV focus manager and phone touch handlers.
//! SVGs and nested controls come from the shared icon and library components.
use serde_json::Value;

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

pub fn render(v: &Value, tv: bool) -> Option<String> {
    let icon = |key: &str| text(&v["icons"][key]);
    match v["kind"].as_str()? {
        "nav" if tv => {
            let mut links = String::new();
            for item in v["items"].as_array()? {
                let href = esc(item["href"].as_str()?);
                links.push_str(&format!(r#"<a class="tv-rail-item" href="{href}" data-tv-href="{href}">{}<span>{}</span></a>"#, icon(item["icon"].as_str()?), esc(text(&item["label"]))));
            }
            Some(format!(
                r#"
    <div class="tv-rail-logo" aria-hidden="true">
      <span class="tv-rail-mark"><img class="tv-rail-art" src="/icon-mark.svg" alt=""></span>
      <span class="tv-rail-word">Koma TV</span>
    </div>
    <button class="tv-rail-item" type="button" data-tv-search>{}<span>Search</span></button>
    {links}
    <span class="tv-rail-gap"></span>
    <button class="tv-rail-item" type="button" data-tv-surprise>{}<span>Surprise</span></button>
    <button class="tv-rail-item" type="button" data-tv-settings>{}<span>Settings</span></button>"#,
                icon("search"),
                icon("dice"),
                icon("gear")
            ))
        }
        "row" => {
            let attr = if text(&v["id"]).is_empty() {
                String::new()
            } else {
                format!(r#" id="{}""#, esc(text(&v["id"])))
            };
            let sub = if text(&v["sub"]).is_empty() {
                String::new()
            } else {
                format!("<span>{}</span>", esc(text(&v["sub"])))
            };
            let link = if text(&v["link"]).is_empty() {
                String::new()
            } else {
                format!(
                    r#"<a class="link-btn" href="{}">{}{}</a>"#,
                    text(&v["link"]),
                    text(&v["linkLabel"]),
                    icon("right")
                )
            };
            let wide = if v["wide"] == true { " wide" } else { "" };
            Some(format!(
                r#"
  <section class="row"{attr}>
    <div class="row-head"><h2 class="section-title">{}{sub}</h2>{link}</div>
    <div class="rail{wide}">
      <button class="rail-btn prev" type="button" aria-label="Scroll left" disabled><span>{}</span></button>
      <div class="track">{}</div>
      <button class="rail-btn next" type="button" aria-label="Scroll right"><span>{}</span></button>
    </div>
  </section>"#,
                text(&v["title"]),
                icon("left"),
                text(&v["body"]),
                icon("right")
            ))
        }
        "hero" => {
            let slides = v["slides"].as_array()?;
            let count = slides.len();
            let mut body = String::new();
            let mut dots = String::new();
            for (i, slide) in slides.iter().enumerate() {
                let n = i + 1;
                let id = slide["id"].as_u64()?;
                let (on, hidden, load) = if i == 0 {
                    (" on", "", r#"fetchpriority="high""#)
                } else {
                    ("", r#" aria-hidden="true" inert"#, r#"loading="lazy""#)
                };
                let action = if slide["seen"] == true {
                    "Continue watching"
                } else if slide["single"] == true {
                    "Watch now"
                } else {
                    "Watch Episode 1"
                };
                let (src, kind, cover, image) =
                    if let Some(url) = slide["banner"].as_str().filter(|s| !s.is_empty()) {
                        let src = esc(url);
                        let image = format!(r#"<img src="{src}" alt="" {load} decoding="async">"#);
                        (src, "banner", "", image)
                    } else {
                        let src = esc(text(&slide["cover"]));
                        let image = format!(
                            r#"<img class="blur" src="{src}" alt="" aria-hidden="true">
               <img class="shot" src="{src}" alt="" {load} decoding="async">"#
                        );
                        (src, "cover", " cover", image)
                    };
                dots.push_str(&format!(r#"<button class="dot{on}" type="button" aria-label="Show slide {n}"><i></i></button>"#));
                body.push_str(&format!(r#"<article class="slide{on}" aria-roledescription="slide" aria-label="{n} of {count}"{hidden}>
        <div class="hero-backdrop has-{kind}">
          <img src="{src}" alt="" {load} decoding="async">
        </div>
        <div class="hero-body">
          <span class="hero-badge">{}Spotlight {n} of {count}{}</span>
          <h1 class="hero-title">{}</h1>
          <div class="hero-meta">{}</div>
          <p class="hero-sub">{}</p>
          <div class="hero-actions">
            <a class="btn btn-primary" href="/watch/{id}">{}{action}</a>
            {}
          </div>
        </div>
        <div class="hero-figure{cover}">
          {image}
        </div>
      </article>"#,icon("spark"),icon("right"),esc(text(&slide["title"])),text(&slide["meta"]),esc(text(&slide["description"])),icon("play"),text(&slide["button"])));
            }
            let controls = if count > 1 {
                format!(
                    r#"<div class="hero-ctrl">
        <button class="icon-btn" type="button" data-step="-1" aria-label="Previous slide">{}</button>
        <div class="dots">{dots}</div>
        <button class="icon-btn" type="button" data-step="1" aria-label="Next slide">{}</button>
      </div>"#,
                    icon("left"),
                    icon("right")
                )
            } else {
                String::new()
            };
            Some(format!(
                r#"<section class="hero" aria-roledescription="carousel" aria-label="Spotlight">
    <div class="hero-inner">
      {body}
      {controls}
    </div>
  </section>"#
            ))
        }
        "card" => {
            let id = v["id"].as_u64()?;
            let progress = v["progress"] == true;
            let route = if progress && !tv { "watch" } else { "anime" };
            let href = format!("/{route}/{id}");
            let title = esc(text(&v["title"]));
            let mut heading = format!(r#"<a class="card-title" href="{href}">{title}</a>"#);
            if tv && let Some(lines) = v["details"].as_array().filter(|a| !a.is_empty()) {
                let detail: String = lines
                    .iter()
                    .take(2)
                    .map(|s| format!("<span>{}</span>", esc(text(s))))
                    .collect();
                heading = format!(
                    r#"<div class="card-tv-info">{heading}<div class="card-tv-detail">{detail}</div></div>"#
                );
            }
            let mut badge = String::new();
            let mut hover = String::new();
            if !text(&v["score"]).is_empty() {
                let rating = format!("{}{}", icon("star"), esc(text(&v["score"])));
                badge = format!(r#"<span class="badge score">{rating}</span>"#);
                hover = format!("<b>{rating}</b>");
            } else if v["soon"] == true {
                badge = r#"<span class="badge new">Soon</span>"#.into();
            }
            let optional = |key: &str, wrap: fn(String) -> String| {
                v[key]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(|s| wrap(esc(s)))
                    .unwrap_or_default()
            };
            let trailer = optional("trailer", |s| format!(r#" data-trailer="{s}""#));
            let fmt = optional("format", |s| {
                format!(r#"<span class="badge fmt">{s}</span>"#)
            });
            let bar = optional("percent", |s| {
                format!(r#"<span class="bar"><i style="width:{s}%"></i></span>"#)
            });
            let dismiss = if v["dismiss"] == true {
                format!(
                    r#"<button class="card-x" type="button" data-continue-remove="{id}" aria-label="Take {title} out of Continue watching" title="Take out of Continue watching">{}</button>"#,
                    icon("x")
                )
            } else {
                String::new()
            };
            Some(format!(
                r#"<article class="card"{trailer}>
    <div class="poster-wrap">
      <a class="poster" href="{href}" tabindex="-1" aria-hidden="true">
        {}
        {badge}
        {fmt}
        <span class="play-hint">{}</span>
        {bar}
      </a>
      <div class="aud-row" data-audio-badge="{id}" aria-hidden="true"></div>
      {}
      {dismiss}
      <div class="card-hover">{hover}<span>{}</span></div>
    </div>
    {heading}
    <p class="card-meta">{}</p>
  </article>"#,
                text(&v["image"]),
                icon("play"),
                text(&v["quick"]),
                esc(text(&v["meta"])),
                esc(text(&v["line"]))
            ))
        }
        _ => None,
    }
}
