# Koma streaming servers

Koma resolves playback and catalogue metadata through two local services. They
are vendored here with small patches so every app can ship the same runtime.

| Folder | Stack | Port | Role |
| --- | --- | --- | --- |
| `anivault-scraper` | Node + TypeScript + Express | 3000 | Streaming API: sub/dub streams, HLS/MP4 proxying, metadata |
| `allanime-api` | Python + FastAPI | 8000 | Catalogue search and sub/dub episode counts |

Both bind to loopback only. The Koma server proxies to them, so the browser
never talks to either service directly.

## Development

AniVault:

```powershell
cd servers/anivault-scraper
npm ci
Copy-Item env.example .env
# set ANIVAULT_API_KEY in .env
npm run dev
```

AllAnime:

```powershell
cd servers/allanime-api
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
```

Or run all local services together:

```powershell
.\servers\start-servers.ps1
```

`start-servers.ps1` reads the key from `anivault-scraper/.env` and writes logs
under `servers/logs/`. `stop-servers.ps1` stops the recorded processes and
anything else listening on ports 3000 and 8000.

## Packaging

`tools/stage-runtime.mjs` compiles AniVault, installs its production
dependencies and prepares a portable Python for AllAnime. The Windows installer
and the Android asset sync both build from that staged tree. `.env` files and
private configuration are never packaged; each app generates a per-process API
key at launch.

## Authentication

Every `/api/*` call to AniVault needs `x-anivault-api-key`. The three browser
media proxy routes (`/api/proxy/hls`, `/api/proxy/video`, `/api/proxy/subtitle`)
are keyless but Origin-gated. Leaving `ANIVAULT_API_KEY` empty disables the key
check for a private deployment.

## Credits

- [AniVault-Scraper](https://github.com/SH0MIK/Anivault-Scraper) — streaming API
- [AllManga.to-API](https://github.com/walterwhite-69/AllManga.to-API) — catalogue API

The vendored trees keep their upstream licenses. Local patches are limited to
dotenv loading, loopback CORS, browser-proxy URL handling and small upstream
compatibility fixes.
