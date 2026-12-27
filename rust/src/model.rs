use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Title {
    pub romaji: Option<String>,
    pub english: Option<String>,
    pub native: Option<String>,
}

impl Title {
    pub fn display(&self) -> &str {
        self.english
            .as_deref()
            .filter(|s| !s.is_empty())
            .or(self.romaji.as_deref().filter(|s| !s.is_empty()))
            .or(self.native.as_deref())
            .unwrap_or("Untitled")
    }
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverImage {
    pub extra_large: Option<String>,
    pub large: Option<String>,
    pub medium: Option<String>,
    pub color: Option<String>,
}

impl CoverImage {
    pub fn url(&self) -> Option<&str> {
        self.extra_large
            .as_deref()
            .or(self.large.as_deref())
            .or(self.medium.as_deref())
    }
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NextAiringEpisode {
    pub episode: u32,
    pub time_until_airing: Option<i64>,
}

/// The newest episode that is out, on the Latest releases list only.
#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatestEpisode {
    pub episode: u32,
    pub airing_at: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
pub struct Studio {
    pub name: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
pub struct Studios {
    #[serde(default)]
    pub nodes: Vec<Studio>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
pub struct Trailer {
    pub id: Option<String>,
    pub site: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Media {
    pub id: i64,
    #[serde(default)]
    pub title: Title,
    #[serde(default)]
    pub cover_image: CoverImage,
    pub banner_image: Option<String>,
    pub description: Option<String>,
    pub episodes: Option<u32>,
    pub duration: Option<u32>,
    pub season: Option<String>,
    pub season_year: Option<i32>,
    pub format: Option<String>,
    pub status: Option<String>,
    pub average_score: Option<u32>,
    #[serde(default)]
    pub genres: Vec<String>,
    pub next_airing_episode: Option<NextAiringEpisode>,
    pub studios: Option<Studios>,
    pub trailer: Option<Trailer>,
    pub latest: Option<LatestEpisode>,
}

impl Media {
    pub fn name(&self) -> &str {
        self.title.display()
    }

    pub fn meta(&self) -> String {
        let mut parts = Vec::new();
        if let Some(year) = self.season_year {
            parts.push(year.to_string());
        }
        if let Some(episodes) = self.episodes.filter(|episodes| *episodes > 0) {
            parts.push(format!(
                "{episodes} {}",
                if episodes == 1 { "ep" } else { "eps" }
            ));
        }
        parts.join(" · ")
    }

    pub fn image(&self) -> Option<&str> {
        self.cover_image.url()
    }

    pub fn score(&self) -> Option<String> {
        self.average_score
            .filter(|score| *score > 0)
            .map(|score| format!("{:.1}", score as f32 / 10.0))
    }

    pub fn episode_label(&self) -> Option<String> {
        self.episodes
            .filter(|episodes| *episodes > 0)
            .map(|episodes| format!("{episodes} {}", if episodes == 1 { "ep" } else { "eps" }))
    }

    pub fn aired_count(&self) -> u32 {
        if let Some(next) = &self.next_airing_episode {
            next.episode.saturating_sub(1)
        } else if self.status.as_deref() == Some("NOT_YET_RELEASED") {
            0
        } else {
            self.episodes.unwrap_or(0)
        }
    }

    pub fn studio(&self) -> Option<&str> {
        self.studios.as_ref()?.nodes.first()?.name.as_deref()
    }

    pub fn youtube_trailer(&self) -> Option<&str> {
        let trailer = self.trailer.as_ref()?;
        (trailer.site.as_deref() == Some("youtube"))
            .then_some(trailer.id.as_deref())
            .flatten()
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct MangaCard {
    pub id: String,
    pub title: String,
    pub cover: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub year: Option<i64>,
    pub latest_chapter: Option<String>,
}

impl MangaCard {
    pub fn from_value(value: &Value, api_base: &str) -> Self {
        let id = string_at(value, &["id"]).unwrap_or_default();
        let attributes = value.get("attributes").unwrap_or(value);
        let title = attributes
            .get("title")
            .and_then(|titles| {
                if let Some(title) = titles.as_str() {
                    return Some(title);
                }
                titles
                    .get("en")
                    .and_then(Value::as_str)
                    .or_else(|| titles.as_object()?.values().find_map(Value::as_str))
            })
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| "Untitled manga".into());
        let cover = string_at(value, &["cover"])
            .or_else(|| string_at(value, &["coverUrl"]))
            .or_else(|| string_at(attributes, &["cover"]))
            .map(|cover| {
                if cover.starts_with("http") || cover.starts_with('/') {
                    cover
                } else {
                    format!("{api_base}/api/manga/cover/{id}")
                }
            });
        Self {
            id,
            title,
            cover,
            description: string_at(attributes, &["description", "en"])
                .or_else(|| string_at(value, &["description"])),
            status: string_at(attributes, &["status"]),
            year: attributes.get("year").and_then(Value::as_i64),
            latest_chapter: string_at(value, &["latestChapter"])
                .or_else(|| string_at(attributes, &["lastChapter"])),
        }
    }
}

pub fn media_from_value(value: &Value) -> Option<Media> {
    serde_json::from_value(value.clone()).ok()
}

pub fn media_list(value: &Value, key: &str) -> Vec<Media> {
    value
        .get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(media_from_value)
        .collect()
}

/// Text at a path. The server sends "" for what it doesn't know, so that counts as nothing.
pub fn string_at(value: &Value, path: &[&str]) -> Option<String> {
    let mut current = value;
    for segment in path {
        current = current.get(*segment)?;
    }
    current.as_str().filter(|text| !text.is_empty()).map(ToOwned::to_owned)
}

pub fn pretty(value: &str) -> String {
    match value {
        "TV" | "OVA" | "ONA" => return value.into(),
        "TV_SHORT" => return "TV Short".into(),
        _ => {}
    }
    value
        .to_ascii_lowercase()
        .split('_')
        .map(|part| {
            let mut chars = part.chars();
            chars
                .next()
                .map(|first| first.to_uppercase().collect::<String>() + chars.as_str())
                .unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn strip_html(value: &str) -> String {
    let mut output = String::with_capacity(value.len());
    let mut tag = String::new();
    let mut inside = false;
    for character in value.chars() {
        match character {
            '<' => {
                inside = true;
                tag.clear();
            }
            '>' if inside => {
                if tag.trim_start().to_ascii_lowercase().starts_with("br") {
                    output.push('\n');
                }
                inside = false;
            }
            _ if inside => tag.push(character),
            _ => output.push(character),
        }
    }
    let decoded = decode_entities(&output);
    let mut lines = decoded.lines();
    let mut cleaned = String::new();
    let mut blank = false;
    while let Some(line) = lines.next() {
        if line.trim().is_empty() {
            if !blank && !cleaned.is_empty() {
                cleaned.push('\n');
            }
            blank = true;
        } else {
            if !cleaned.is_empty() && !cleaned.ends_with('\n') {
                cleaned.push('\n');
            }
            cleaned.push_str(line.trim_end());
            blank = false;
        }
    }
    cleaned.trim().into()
}

fn decode_entities(value: &str) -> String {
    let mut output = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(start) = rest.find('&') {
        output.push_str(&rest[..start]);
        let entity = &rest[start..];
        let Some(end) = entity.find(';') else {
            output.push_str(entity);
            return output;
        };
        let name = &entity[1..end];
        let decoded = match name {
            "amp" => Some('&'),
            "quot" => Some('"'),
            "apos" | "#39" | "#039" => Some('\''),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "nbsp" => Some(' '),
            "rsquo" | "#8217" => Some('’'),
            "lsquo" | "#8216" => Some('‘'),
            "rdquo" | "#8221" => Some('”'),
            "ldquo" | "#8220" => Some('“'),
            "mdash" | "#8212" => Some('—'),
            "ndash" | "#8211" => Some('–'),
            "hellip" | "#8230" => Some('…'),
            _ => name
                .strip_prefix("#x")
                .or_else(|| name.strip_prefix("#X"))
                .and_then(|hex| u32::from_str_radix(hex, 16).ok())
                .and_then(char::from_u32)
                .or_else(|| {
                    name.strip_prefix('#')
                        .and_then(|number| number.parse::<u32>().ok())
                        .and_then(char::from_u32)
                }),
        };
        if let Some(character) = decoded {
            output.push(character);
            rest = &entity[end + 1..];
        } else {
            output.push('&');
            rest = &entity[1..];
        }
    }
    output.push_str(rest);
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_manga_without_a_last_chapter_shows_no_chapter() {
        let card = MangaCard::from_value(&serde_json::json!({ "id": "a", "title": "T", "lastChapter": "", "cover": "" }), "");
        assert_eq!((card.latest_chapter, card.cover), (None, None));
    }

    #[test]
    fn display_title_prefers_english_then_romaji() {
        let title = Title {
            romaji: Some("Romaji".into()),
            english: Some("English".into()),
            native: None,
        };
        assert_eq!(title.display(), "English");
        assert_eq!(
            Title {
                english: None,
                ..title
            }
            .display(),
            "Romaji"
        );
    }

    #[test]
    fn media_metadata_is_compact_and_stable() {
        let media = Media {
            format: Some("TV_SHORT".into()),
            season_year: Some(2026),
            episodes: Some(12),
            ..Media::default()
        };
        assert_eq!(media.meta(), "2026 · 12 eps");
        assert_eq!(pretty(&media.format.unwrap()), "TV Short");
    }

    #[test]
    fn strips_markup_without_touching_text() {
        assert_eq!(
            strip_html("<p>One &amp; two<br>three</p>"),
            "One & two\nthree"
        );
    }
}
