use crate::{api::ApiClient, icons::Icon};
use dioxus::prelude::*;
use std::{
    collections::{BTreeMap, BTreeSet},
    time::Duration,
};
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct AudioBadge {
    pub sub: u32,
    pub dub: u32,
}

#[component]
pub(crate) fn AudioBadgeView(counts: AudioBadge) -> Element {
    rsx! {
        if counts.sub > 0 && counts.sub == counts.dub {
            span { class: "aud both", title: "{counts.sub} episodes · sub & dub",
                Icon { name: "cc" }, Icon { name: "mic" }, b { "{counts.sub}" }
            }
        } else {
            if counts.sub > 0 {
                span { class: "aud sub", title: "{counts.sub} episodes with subtitles",
                    Icon { name: "cc" }, b { "{counts.sub}" }
                }
            }
            if counts.dub > 0 {
                span { class: "aud dub", title: "{counts.dub} episodes dubbed",
                    Icon { name: "mic" }, b { "{counts.dub}" }
                }
            }
        }
    }
}

#[derive(Clone, Copy)]
struct Badges {
    queue: Signal<BTreeSet<i64>>,
    counts: Signal<BTreeMap<i64, AudioBadge>>,
}

pub fn use_badges(api: &'static ApiClient) {
    let mut queue = use_signal(BTreeSet::<i64>::new);
    let mut counts = use_signal(BTreeMap::new);
    use_context_provider(|| Badges { queue, counts });
    use_effect(move || {
        if queue.read().is_empty() {
            return;
        }
        spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let ids = std::mem::take(&mut *queue.write())
                .into_iter()
                .collect::<Vec<_>>();
            for batch in ids.chunks(60) {
                let ids = batch
                    .iter()
                    .map(i64::to_string)
                    .collect::<Vec<_>>()
                    .join(",");
                let path = format!("/api/audio?ids={ids}");
                for delay in [0, 8, 16, 30] {
                    if delay > 0 {
                        tokio::time::sleep(Duration::from_secs(delay)).await
                    }
                    let Ok(data) = api.get(&path).await else {
                        break;
                    };
                    if let Some(entries) = data["counts"].as_object() {
                        counts.write().extend(entries.iter().filter_map(|(id, c)| {
                            Some((
                                id.parse::<i64>().ok()?,
                                AudioBadge {
                                    sub: c["sub"].as_u64().unwrap_or_default() as u32,
                                    dub: c["dub"].as_u64().unwrap_or_default() as u32,
                                },
                            ))
                        }));
                    }
                    if data["pending"].as_u64().unwrap_or_default() == 0 {
                        break;
                    }
                }
            }
        });
    });
}

#[component]
pub fn Badge(id: i64) -> Element {
    let Badges { mut queue, counts } = use_context();
    use_effect(move || {
        if !counts.peek().contains_key(&id) {
            queue.write().insert(id);
        }
    });
    let entry = counts.read().get(&id).cloned();
    rsx! {if let Some(counts)=entry { AudioBadgeView { counts } }}
}
