# Koma

A local-first anime and manga app for Windows, Linux, Android phones and Android TV.
Koma pairs an AniList/MangaDex catalogue and tracking with its own sub/dub
player, and runs its streaming servers inside the app. One installer per
platform, no runtime dependencies, no console windows.

[Download the latest release](../../releases/latest) · [MIT licensed](LICENSE)

| Windows | Android TV |
| --- | --- |
| ![Koma home](screenshots/HomePage.png) | ![Koma TV home](screenshots/TV-Home.png) |

| Player | Manga |
| --- | --- |
| ![Koma player](screenshots/StreamingPage.png) | ![Koma TV manga](screenshots/TV-Manga.png) |

## What you get

- Live AniList catalogue: trending, seasonal, top 10, genres, search and
  suggestions
- MangaDex catalogue with paged or continuous reading and local resume points,
  and a chapter source switch: MangaDex, WeebCentral or Atsumaru
- Episode downloads as MP4 on computers and phones: one episode, a few or a whole
  season, with subtitles where the source has them: as a file or, on Windows, in the picture
- A Downloads page that plays saved episodes without internet
- Casting from the phone to a TV with Google Cast
- New dub alerts, and dub markers in the episode list
- A Report a problem button that sends the error to the developer
- Announcements from the developer that pop up once in every app
- Weekly airing schedule in your timezone
- Local library, progress and preferences, with optional two-way AniList or
  MyAnimeList sync
- Sub and dub episode counts on every card
- Dub language preference: Spanish, Portuguese, French, German, Italian, Russian
  Hindi, Tamil or Telugu where an episode has it, English where it does not
- A custom hls.js player with quality, speed, captions, picture-in-picture,
  keyboard shortcuts, auto-skip and autoplay next
- Latest releases: new episodes from the past week, newest first
- Filler and recap labels from MyAnimeList, with an option to skip filler
- A sleep timer that stops after the episode you pick
- Night mode sound: turns loud parts down and leaves the rest alone
- Watch Together rooms, TV QR pairing and in-app update checks

Everything binds to loopback. The AniList application secret never ships in an
installer or APK; sign-in uses an authorization code and a small exchange
service.

### Upscaler

Open the gear in the video player and choose **Upscaler**.
The setting starts off and is saved on the device. **Auto** uses the source
resolution and available hardware information to choose a starting preset.
During playback it checks GPU timing, pending frames and dropped frames.
It can lower the preset or return to original video if playback falls behind.

**Light** runs the smaller 2× model. **Balanced** adds denoising and
**High** restores detail before upscaling. These modes run locally on WebGL2
for sources up to 1080p. They do not change the stream bitrate. External
embedded players and picture-in-picture use the original video.

## Apps

| Platform | Package | Source |
| --- | --- | --- |
| Windows 10/11 x64 | `Koma-Setup.exe` | [`rust/`](rust/README.md) |
| Linux x64 | `Koma-<version>-linux.AppImage` for any distribution, or `.deb` for Debian, Ubuntu and Mint | [`linux/`](linux/build.sh) |
| Android phone/tablet | `Koma-<version>-phone.apk` | [`android/`](android/README.md) |
| Android TV | `Koma-<version>-tv.apk` | [`android/`](android/README.md) |
| iPhone | `Koma-<version>.ipa`, installed with AltStore or Sideloadly | [`ios/`](ios/build.sh) |

The current release is **1.16.2**. The Windows and Android apps check GitHub's
latest release, verify the `sha256:` digest, and ask before installing. The Linux
app says when there is a new version and opens its download page.

## Architecture

```
Windows                              Android phone / TV
┌──────────────────────────┐         ┌──────────────────────────┐
│ Rust shell (Dioxus)      │         │ MainActivity + WebView   │
│  └─ WebView2             │         │  └─ Koma site            │
│      └─ Koma site        │         │ Rust JNI core            │
│ Node runtime             │         │ Node runtime             │
│  ├─ Koma server          │         │  ├─ Koma server          │
│  └─ AniVault             │         │  └─ AniVault             │
└──────────────────────────┘         └──────────────────────────┘
```

The site and local server are shared by every app. The Rust core provides the
native window, remote-key routing, episode indexing, update verification and
platform integration.

## Repository layout

| Path | What it is |
| --- | --- |
| `public/`, `server/`, `server.js` | Shared Koma site and local API |
| `rust/` | Windows app and shared Rust/JNI core |
| `linux/` | Linux window (Electron), built by the "Linux app" workflow |
| `android/` | Android phone and TV shells |
| `ios/` | iPhone shell, built by the "iPhone app" workflow |
| `servers/anivault-scraper` | Vendored streaming API |
| `servers/allanime-api` | Vendored catalogue API |
| `auth-service/` | AniList authorization-code exchange |
| `assets/` | Shared icons and boot splash |
| `tools/` | Build, staging and test helpers |
| `screenshots/` | Store and README images |

## Build from source

Requirements vary by target; each component README has the exact toolchain.

```powershell
# Shared runtime (compiles AniVault, fetches portable Python)
node tools/stage-runtime.mjs

# Windows installer (Rust + NSIS + WebView2). tools/build-ffmpeg.sh, run on Ubuntu,
# makes ffmpeg.exe and its license file; put both in rust/target first.
./rust/build-installer.ps1

# Android phone + TV (JDK 17/21, SDK 34, NDK 26.1.10909125, Gradle 8.7)
node android/sync-assets.mjs
gradle -p android assemblePhoneRelease assembleTvRelease

# Linux AppImage + deb (on Linux, Node 22)
bash linux/build.sh
```

For a browser-only development session:

```powershell
npm ci --prefix servers/anivault-scraper
npm start
# open http://localhost:4000
```

Playback and sub/dub badges need `servers/anivault-scraper` and
`servers/allanime-api` running; see [`servers/README.md`](servers/README.md).

## Private configuration

The repository contains no production secrets. A release build needs local
configuration under `.data/`:

- `.data/auth/oauth.json` — AniList and MyAnimeList client IDs/secrets, plus the
  AniList exchange URL
- `.data/auth/opensubtitles.json` — the TV OpenSubtitles application key
- `.data/android/release-signing.properties` and the keystore

`.data/` is gitignored. Packaged apps receive only public client IDs and the
exchange URL. See [`auth-service/README.md`](auth-service/README.md) for the
exchange service and [`android/README.md`](android/README.md) for signing.

## Tests

```powershell
npm test
cargo test --manifest-path rust/Cargo.toml --locked
```

## Credits

- [AniList](https://anilist.co) — anime catalogue, schedules and tracking
- [MangaDex](https://mangadex.org) — manga catalogue and hosted chapters
- [WeebCentral](https://weebcentral.com) — exact-title chapter fallback
- [Atsumaru](https://atsu.moe) — more manga chapters
- [AniVault-Scraper](https://github.com/SH0MIK/Anivault-Scraper) — streaming API
- [AllManga.to-API](https://github.com/walterwhite-69/AllManga.to-API) — catalogue API
- [hls.js](https://github.com/video-dev/hls.js) — HLS playback
- [FFmpeg](https://ffmpeg.org), [x264](https://www.videolan.org/developers/x264.html) and
  [libass](https://github.com/libass/libass) — drawing subtitles into saved videos on Windows (GPL v3,
  a separate program next to Koma)

Site typography uses Sora and Inter under the SIL Open Font License.

## License

MIT. Vendored servers retain their upstream licenses.
