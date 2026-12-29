use serde_json::{Value, json};
use std::collections::BTreeMap;

fn number(v: &Value) -> Option<u32> {
    v.as_u64()
        .and_then(|x| x.try_into().ok())
        .or_else(|| v.as_str()?.parse().ok())
}

fn title(v: &Value) -> &str {
    let text = v["title"].as_str().unwrap_or_default().trim();
    let lower = text.to_ascii_lowercase();
    let stripped = if let Some(rest) = lower.strip_prefix("episode") {
        let rest = rest.trim_start();
        let tail = rest.trim_start_matches(|c: char| c.is_ascii_digit());
        if tail.len() < rest.len() {
            let suffix = text[text.len() - tail.len()..].trim();
            if suffix.is_empty() {
                return "";
            }
            suffix
                .strip_prefix(['-', ':', '–'])
                .map(str::trim)
                .unwrap_or(text)
        } else {
            text
        }
    } else {
        text
    };
    if stripped.eq_ignore_ascii_case("untitled") {
        ""
    } else {
        stripped
    }
}

fn entries(v: &Value) -> impl Iterator<Item = &Value> {
    v.as_array().into_iter().flatten()
}

pub fn index(data: &Value) -> Option<Value> {
    let show = data.get("show")?;
    let offset = number(&data["offset"]).unwrap_or_default();
    let mut names = BTreeMap::new();
    for (i, entry) in entries(&show["streamingEpisodes"]).enumerate() {
        let n = entry["title"]
            .as_str()
            .and_then(|s| {
                let s = s.to_ascii_lowercase();
                let (_, rest) = s.split_once("episode")?;
                rest.trim_start()
                    .split(|c: char| !c.is_ascii_digit())
                    .next()?
                    .parse()
                    .ok()
            })
            .unwrap_or(i as u32 + 1);
        names.entry(n).or_insert(entry);
    }
    let sources: BTreeMap<_, _> = entries(&data["source"])
        .filter_map(|e| Some((number(&e["num"])?, e)))
        .collect();
    let dates: BTreeMap<_, _> = entries(&data["schedule"])
        .filter_map(|e| Some((number(&e["episode"])?, &e["airingAt"])))
        .collect();
    let numbers = names.keys().chain(sources.keys()).chain(dates.keys());
    let description = show["description"]
        .as_str()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let format = show["format"].as_str().unwrap_or_default();
    let one_off = matches!(format, "MOVIE" | "SPECIAL" | "OVA" | "ONA");
    let includes_zero = !one_off
        && numbers.clone().any(|n| *n == 0)
        && description
            .split_whitespace()
            .collect::<Vec<_>>()
            .windows(3)
            .any(|w| {
                matches!(w[0], "include" | "includes" | "including")
                    && matches!(w[1], "episode" | "ep" | "ep.")
                    && w[2].trim_end_matches(|c: char| !c.is_ascii_alphanumeric()) == "0"
            });
    let declared = number(&show["episodes"])
        .unwrap_or_default()
        .saturating_sub(includes_zero as u32);
    let next = number(&show["nextAiringEpisode"]["episode"]);
    let cap = declared.max(next.unwrap_or_default().saturating_sub(1));
    let highest = numbers.copied().max().unwrap_or_default();
    let movie = format == "MOVIE";
    let total = declared
        .max(if cap > 0 { highest.min(cap) } else { highest })
        .max(next.unwrap_or_default())
        .max(one_off as u32)
        .min(3000);
    let aired =
        next.map(|n| n.saturating_sub(1))
            .unwrap_or(if show["status"] == "NOT_YET_RELEASED" {
                0
            } else {
                u32::MAX
            });
    let rows = (1..=total).map(|n|{
        let s = names.get(&n.saturating_add(offset)).copied().unwrap_or(&Value::Null);
        let x = sources.get(&n).copied().unwrap_or(&Value::Null);
        let label = [title(x),title(s)].into_iter().find(|s|!s.is_empty())
            .unwrap_or(if movie && total==1 {"Feature"}else{""});
        let thumb = x["thumb"].as_str().filter(|t|!t.is_empty()).or_else(||s["thumbnail"].as_str());
        json!({"n":n,"title":label,"thumb":thumb,"url":s["url"],"site":s["site"],"at":dates.get(&n),"later":n>aired,"dub":x["dub"]==true})
    }).collect();
    Some(Value::Array(rows))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn merged_season_keeps_offset_and_limit() {
        let rows=index(&json!({"show":{"episodes":2,"streamingEpisodes":[{"title":"Episode 13 - Start"},{"title":"Episode 14: End"}]},"source":[{"num":1,"title":"Untitled"},{"num":2,"title":"Finale","dub":true}],"offset":12})).unwrap();
        assert_eq!(rows.as_array().unwrap().len(), 2);
        assert_eq!(rows[0]["title"], "Start");
        assert_eq!(rows[1]["title"], "Finale");
        assert_eq!((&rows[0]["dub"], &rows[1]["dub"]), (&json!(false), &json!(true)));
    }
    #[test]
    fn specials_and_airing_dates() {
        let rows=index(&json!({"show":{"episodes":13,"description":"Includes episode 0.","nextAiringEpisode":{"episode":3}},"source":[{"num":0}],"schedule":[{"episode":2,"airingAt":400}]})).unwrap();
        assert_eq!(rows.as_array().unwrap().len(), 12);
        assert_eq!(rows[1]["at"], 400);
        assert_eq!(rows[2]["later"], true);
    }
}
