//! Discord Rich Presence.
//!
//! The Node sidecar owns the IPC pipe to the Discord client; the app only
//! says what should be on the profile. Everything here is fire-and-forget:
//! presence is a courtesy and must never hold up playback or navigation.
use crate::api::ApiClient;
use serde_json::{json, Value};

pub fn watching(
    title: &str,
    episode: u32,
    episode_title: &str,
    cover: &str,
    dubbed: bool,
    paused: bool,
    time: f64,
    duration: f64,
) -> Value {
    let details = if episode_title.is_empty() {
        format!("Episode {episode}")
    } else {
        format!("Episode {episode} · {episode_title}")
    };
    let mut activity = json!({
        // 3 = Watching, so Discord shows the rich card with the elapsed/total
        // progress bar rather than a plain "Playing" line.
        "type": 3,
        "details": details,
        "state": title,
        "largeImage": cover,
        "largeText": title,
        "smallImage": if paused { "pause" } else { "play" },
        "smallText": if dubbed { "Dubbed" } else { "Subbed" },
    });
    // Discord renders the progress bar itself from start/end timestamps, so
    // the timestamps are anchored to the playhead whenever playback (re)starts,
    // pauses or the viewer seeks. Keep the timeline visible while paused too.
    if duration.is_finite() && duration > 0.0 && time.is_finite() && time >= 0.0 {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|elapsed| elapsed.as_millis() as f64)
            .unwrap_or(0.0);
        let start = now - time * 1000.0;
        activity["startTimestamp"] = json!(start);
        activity["endTimestamp"] = json!(start + duration * 1000.0);
    }
    activity
}

pub fn browsing(label: &str) -> Value {
    json!({ "details": label, "state": "Koma" })
}

pub async fn push(api: &ApiClient, activity: Value) {
    let _ = api.post("/api/presence/activity", &activity).await;
}

pub async fn clear(api: &ApiClient) {
    let _ = api.post("/api/presence/activity", &Value::Null).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn playing_activity_anchors_timestamps_to_the_playhead() {
        let activity = watching("Some Show", 3, "The Title", "https://example.test/cover.jpg", false, false, 60.0, 120.0);
        assert_eq!(activity["type"], 3);
        assert_eq!(activity["details"], "Episode 3 · The Title");
        assert_eq!(activity["state"], "Some Show");
        assert_eq!(activity["smallImage"], "play");
        assert_eq!(activity["smallText"], "Subbed");
        let start = activity["startTimestamp"].as_f64().unwrap();
        let end = activity["endTimestamp"].as_f64().unwrap();
        assert!((end - start - 120_000.0).abs() < 1.0);
    }

    #[test]
    fn paused_activity_keeps_the_timeline() {
        let activity = watching("Some Show", 1, "", "cover", true, true, 5.0, 100.0);
        assert_eq!(activity["details"], "Episode 1");
        assert_eq!(activity["smallImage"], "pause");
        assert_eq!(activity["smallText"], "Dubbed");
        let start = activity["startTimestamp"].as_f64().unwrap();
        let end = activity["endTimestamp"].as_f64().unwrap();
        assert!((end - start - 100_000.0).abs() < 1.0);
    }
}
