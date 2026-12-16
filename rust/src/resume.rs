use crate::{app::Route, state::Storage};
use serde::{Deserialize, Serialize};
use std::sync::{LazyLock, Mutex};

// Keep frequent player checkpoints separate from the library and account vault.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Resume {
    pub route: Option<Route>,
    pub maximized: bool,
    pub size: Option<(u32, u32)>,
    pub fullscreen: bool,
    pub paused: Option<bool>,
}

fn file() -> Storage {
    Storage::new(Storage::default_location().path().with_extension("resume.json"))
}

static CURRENT: LazyLock<Mutex<Resume>> = LazyLock::new(|| {
    let loaded = std::fs::read(file().path()).ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
    Mutex::new(loaded)
});

pub fn current() -> Resume {
    CURRENT.lock().unwrap().clone()
}

pub fn update(change: impl FnOnce(&mut Resume)) {
    let mut state = CURRENT.lock().unwrap();
    let before = state.clone();
    change(&mut state);
    if *state != before {
        if let Err(error) = file().save_json(&*state) {
            eprintln!("Could not save window state: {error}");
        }
    }
}

pub fn navigate(route: &Route) {
    update(|state| {
        state.route = Some(route.clone());
        state.fullscreen = false;
        state.paused = None;
    });
}

pub fn checkpoint(id: i64, number: u32, seconds: f64, paused: Option<bool>) {
    update(|state| {
        if let Some(Route::Watch { anime_id, episode, at }) = &mut state.route {
            if *anime_id != id { return; }
            *episode = number;
            *at = Some(seconds as u32);
            if paused.is_some() { state.paused = paused; }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resume_round_trip() {
        let state = Resume {
            route: Some(Route::Watch { anime_id: 100, episode: 12, at: Some(80) }),
            maximized: true,
            size: Some((1200, 900)),
            fullscreen: true,
            paused: Some(true),
        };
        let encoded = serde_json::to_vec(&state).unwrap();
        assert_eq!(serde_json::from_slice::<Resume>(&encoded).unwrap(), state);
        assert_eq!(serde_json::from_str::<Resume>("{}").unwrap(), Resume::default());
    }
}
