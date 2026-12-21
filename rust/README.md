# Koma for Windows

The Windows app is a Rust desktop shell around the same Koma site the other
apps use. Dioxus draws the native chrome; a private WebView2 bridge runs the
shared player, captions, room and integration controllers.

The crate also builds the `koma_rust` library that the Android app loads through
JNI (`rust/android`).

## Run from source

Requirements: Rust 1.88+, Node.js 20+ and the MSVC build tools.

```powershell
cargo run --manifest-path rust/Cargo.toml
```

On launch the shell starts:

- `servers/anivault-scraper` on the first free loopback port starting at 3000
- `servers/allanime-api` on the first free loopback port starting at 8000 when its Python environment exists
- the Koma site on `127.0.0.1:4000`

The desktop launcher supplies its selected ports to the Koma site. For a browser-only session,
run `npm start` in the repository root and open <http://localhost:4000>; the
streaming and catalogue servers still need to be running for playback and
sub/dub badges.

## Build the installer

```powershell
./rust/build-installer.ps1
```

The script:

1. compiles `koma.exe`;
2. stages the shared runtime with `tools/stage-runtime.mjs` (portable Python is
   downloaded and cached under `runtime/`);
3. writes the public OAuth configuration from `.data/auth/oauth.json`;
4. downloads and verifies Microsoft's WebView2 bootstrapper;
5. builds `rust/dist/Koma-Setup-x64.exe` with NSIS.

Install NSIS once, and make sure `makensis.exe` is at
`C:\Program Files (x86)\NSIS\makensis.exe`.

The installer is per-user, adds desktop and Start-menu shortcuts and installs
the runtime under `%LOCALAPPDATA%\Programs\Koma Rust`. It upgrades in place and
keeps local progress, library and sign-in state.

## Layout

| Path | Purpose |
| --- | --- |
| `src/main.rs` | Windows entry point, server supervision, window setup |
| `src/app.rs` | Dioxus routes and shared app shell |
| `src/views/` | Home, browse, watch, manga, schedule, library, settings |
| `src/account.rs` | account menu, session vault, sign-out |
| `src/updater.rs` | GitHub release check, SHA-256 verification, installer handoff |
| `src/integrations.rs` | WebView controller bridge |
| `assets/` | shell CSS, HLS bridge, room/preview adapters |
| `android/` | JNI crate used by the Android app |
| `installer.nsi` | installer definition |
| `build-installer.ps1` | release build |

## Versioning

The version is duplicated in `Cargo.toml`, `koma.rc` and `installer.nsi` because
Cargo, the Windows resource and NSIS each need it at build time. Keep all three
in step with `android/release-identity.properties`.
