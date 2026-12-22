#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

use koma_rust::app::App;

#[cfg(target_os = "android")]
fn main() {
    dioxus::launch(App);
}

#[cfg(not(target_os = "android"))]
fn main() {
    use dioxus::desktop::{
        Config, LogicalSize, WindowBuilder,
        tao::{event::Event, window::Icon},
    };
    #[cfg(windows)]
    if std::env::var_os("KOMA_API_BASE").is_none() && !koma_rust::app::claim_instance() {
        return;
    }
    let mut servers = start_servers();
    let resume = koma_rust::resume::current();
    let (width, height) = resume.size.unwrap_or((1440, 900));
    let icon = image::load_from_memory(include_bytes!("../../assets/icon-256.png"))
        .ok()
        .and_then(|img| Icon::from_rgba(img.to_rgba8().into_raw(), img.width(), img.height()).ok());
    let window = WindowBuilder::new()
        .with_title("Koma")
        .with_window_icon(icon)
        .with_inner_size(LogicalSize::new(width.clamp(900, 16384), height.clamp(600, 16384)))
        .with_maximized(resume.maximized)
        .with_min_inner_size(LogicalSize::new(900., 600.))
        .with_decorations(cfg!(feature = "tv") || std::env::var("KOMA_TV").as_deref() == Ok("1"));
    let config = Config::new()
        .with_window(window)
        .with_menu(None)
        .with_tray_icon_show_window_on_click(true)
        .with_disable_context_menu(true)
        .with_disable_drag_drop_handler(true)
        .with_background_color((0, 0, 0, 255))
        .with_custom_event_handler(move |event, _| {
            if matches!(event, Event::LoopDestroyed) {
                for mut child in servers.drain(..) {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        });
    dioxus::LaunchBuilder::desktop()
        .with_cfg(config)
        .launch(App);
}

#[cfg(not(target_os = "android"))]
fn available_port(first: u16) -> u16 {
    use std::net::{Ipv4Addr, TcpListener};
    (first..=u16::MAX)
        .find(|&port| port != 4000 && TcpListener::bind((Ipv4Addr::LOCALHOST, port)).is_ok())
        .expect("No free Koma backend port")
}

#[cfg(all(test, not(target_os = "android")))]
#[test]
fn skips_busy_backend_ports() {
    use std::net::{Ipv4Addr, TcpListener};
    let first = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let port = first.local_addr().unwrap().port();
    let next = available_port(port);
    assert!(next > port);
    let second = TcpListener::bind((Ipv4Addr::LOCALHOST, next)).unwrap();
    assert!(available_port(port) > second.local_addr().unwrap().port());
    assert!(available_port(4000) > 4000);
}

#[cfg(not(target_os = "android"))]
fn start_servers() -> Vec<std::process::Child> {
    use std::{net::TcpStream, process::Command, time::Duration};
    let mut servers = Vec::new();
    if std::env::var_os("KOMA_API_BASE").is_some() {
        return servers;
    }
    let bundled = std::env::current_exe().unwrap().with_file_name("runtime");
    let packaged = bundled.join("node.exe").is_file();
    let root = if packaged {
        bundled.as_path()
    } else {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap()
    };
    let node = if packaged { root.join("node.exe") } else { "node".into() };
    #[cfg(windows)]
    let key = packaged.then(|| {
        use windows_sys::Win32::Security::Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG};
        let mut bytes = [0u8; 32];
        let result = unsafe { BCryptGenRandom(std::ptr::null_mut(), bytes.as_mut_ptr(), 32, BCRYPT_USE_SYSTEM_PREFERRED_RNG) };
        assert_eq!(result, 0);
        bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
    });
    let helpers = root.join("servers");
    let stream = helpers.join("anivault-scraper");
    let audio = helpers.join("allanime-api");
    let ready = |port| {
        TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(100))
            .is_ok()
    };
    let mut launch = |command: &mut Command, port: u16| {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        command
            .env("HOST", "127.0.0.1")
            .env("PORT", port.to_string())
            .env_remove("OPEN");
        if let Ok(child) = command.spawn() {
            servers.push(child)
        }
    };
    if ready(4000) {
        return servers;
    }
    let stream_port = available_port(3000);
    if stream.join("dist/server.js").is_file() {
        let mut cmd = Command::new(&node);
        cmd.current_dir(&stream).arg("dist/server.js");
        #[cfg(windows)]
        if let Some(key) = &key { cmd.env("ANIVAULT_API_KEY", key); }
        launch(&mut cmd, stream_port);
    }
    let python = audio.join(if packaged {
        "py/python.exe"
    } else if cfg!(windows) {
        ".venv/Scripts/python.exe"
    } else {
        ".venv/bin/python"
    });
    let audio_port = available_port(8000.max(stream_port.saturating_add(1)));
    if python.is_file() {
        launch(
            Command::new(python)
                .current_dir(audio)
                .env("PYTHONDONTWRITEBYTECODE", "1")
                .args([
                    "-m",
                    "uvicorn",
                    "main:app",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    &audio_port.to_string(),
                ]),
            audio_port,
        );
    }
    if root.join("server.js").is_file() {
        let mut cmd = Command::new(&node);
        cmd.env("KOMA_ANIVAULT_URL", format!("http://127.0.0.1:{stream_port}"))
            .env("KOMA_ALLANIME_URL", format!("http://127.0.0.1:{audio_port}"));
        cmd.current_dir(root).arg("server.js").env("KOMA_VERSION", env!("CARGO_PKG_VERSION")).env("KOMA_PRESENCE", "1");
        #[cfg(windows)]
        if let Some(key) = &key {
            cmd.env("KOMA_ANIVAULT_KEY", key).env("KOMA_DESKTOP_BUNDLE", "1");
        }
        launch(&mut cmd, 4000);
        for _ in 0..30 {
            std::thread::sleep(Duration::from_millis(50));
            if ready(4000) {
                break;
            }
        }
    }
    servers
}
