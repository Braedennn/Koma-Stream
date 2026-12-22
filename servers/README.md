# Koma streaming servers

Koma resolves playback and catalogue metadata through two local services. They
are vendored here with small patches so every app can ship the same runtime.

| Folder | Stack | Port | Role |
| --- | --- | --- | --- |
| `anivault-scraper` | Node + TypeScript + Express | 3000 | Streaming API: sub/dub streams, HLS/MP4 proxying, metadata |
| `allanime-api` | Python + FastAPI | 8000 | Catalogue search and sub/dub episode counts |

These are preferred ports. The desktop and PowerShell launchers advance to
the next free port when one is busy. For browser development, start the
helpers before starting the site so it reads the selected ports from
`servers/logs/ports.json`. Restart the site if the backend ports change.

Both bind to loopback only. The Koma server proxies to them, so the browser
never talks to either service directly.

## Additional playback sources

Desktop, phone and TV use the Xanime adapter in
`server/stream-providers.js` for automatic episode playback. There are no
additional services to start. The standalone `xanime-api` and `anigato-api`
directories, dependencies and credentials are unnecessary for builds.

AniVault gets a 1.5-second head start. A slow or failed sub lookup starts Xanime.
Xanime never serves dubs: some of its dub entries hold Japanese audio.
Anigato is disabled pending approval for automated access. Xanime requests can
also happen during episode prefetch. Xanime receives the series title and
episode lookup.
Providers and media hosts see the device's public IP. Koma sends no account
tokens or browser cookies to these adapters.

The adapters support HLS. Koma checks the playlist and first segment before
using a result. The player receives temporary local paths. If a provider
changes CDN domains, review the new destinations before changing the host
rules in `server/provider-media.js`. Run `node --test server/stream-providers.test.js`
for offline checks.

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
