# Sign-in code exchange

Koma signs in with the OAuth authorization-code flow. The browser or app
receives a short-lived code, then posts it to this small HTTPS service, which
adds the provider's application secret and exchanges the code for a token. The
secrets never ship in an APK or installer.

The deployed endpoints are:

```
https://koma-anilist-auth.vercel.app/api/anilist
https://koma-anilist-auth.vercel.app/api/myanimelist
https://koma-anilist-auth.vercel.app/api/report
https://koma-anilist-auth.vercel.app/api/discord
```

`GET` reports the configured client ID and callback so a release preflight can
verify the deployment. `POST` accepts the same form body Koma sends:
`grant_type`, `client_id`, `redirect_uri` and `code`. MyAnimeList also takes the
PKCE `code_verifier`, and `grant_type=refresh_token` to renew a session.

`/api/report` takes the app's problem reports and posts them to a Discord channel.
The webhook address stays on the server, because anyone who has it can post to the
channel. `GET` says whether it is set up.

`/api/discord` answers the `/announce` and `/announce-clear` commands in Discord. It
saves the message in the `Koma-Announcements` repository, where the apps read it. The
commands are registered when Discord first checks the address. `GET` says which
settings are filled in.

## Deploy on Vercel

1. Import this folder as a Vercel project.
2. Set the environment variables:
   - `KOMA_ANILIST_CLIENT_ID` — the public AniList client ID
   - `KOMA_ANILIST_CLIENT_SECRET` — the private application secret
   - `KOMA_MAL_CLIENT_ID` and `KOMA_MAL_CLIENT_SECRET` — the same for MyAnimeList
   - `KOMA_DISCORD_WEBHOOK` — the webhook of the channel problem reports go to
   - `KOMA_DISCORD_PUBLIC_KEY` and `KOMA_DISCORD_BOT_TOKEN` — of the Discord application
   - `KOMA_DISCORD_ADMINS` — the Discord user IDs that may send announcements
   - `KOMA_GITHUB_TOKEN` — a fine-grained token with write access to the contents of
     `Koma-Announcements` and nothing else
3. Deploy. The routes are `/api/anilist`, `/api/myanimelist`, `/api/report` and
   `/api/discord`.
4. For the commands, set the Discord application's Interactions Endpoint URL to `/api/discord`.

`server.mjs` is a loopback test server with the same handler:

```powershell
$env:KOMA_ANILIST_CLIENT_ID = "..."
$env:KOMA_ANILIST_CLIENT_SECRET = "..."
node auth-service/server.mjs
```

The registered callbacks are always `http://localhost:4000/auth/anilist` and
`http://localhost:4000/auth/myanimelist`; the
pairing flow on phones and TVs bridges that loopback callback back into the app.

## Release verification

`tools/public-auth.mjs` writes the packaged configuration and checks the live
endpoints:

```powershell
node tools/public-auth.mjs write rust/target/auth.json
node tools/public-auth.mjs verify rust/target/auth.json
```

The packaged file contains only client IDs and the exchange URLs.
