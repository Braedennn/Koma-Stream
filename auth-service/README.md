# AniList code exchange

Koma signs in with the OAuth authorization-code flow. The browser or app
receives a short-lived code, then posts it to this small HTTPS service, which
adds the AniList application secret and exchanges the code for a token. The
secret never ships in an APK or installer.

The deployed endpoint is:

```
https://koma-anilist-auth.vercel.app/api/anilist
```

`GET` reports the configured client ID and callback so a release preflight can
verify the deployment. `POST` accepts the same form body Koma sends:
`grant_type`, `client_id`, `redirect_uri` and `code`.

## Deploy on Vercel

1. Import this folder as a Vercel project.
2. Set the environment variables:
   - `KOMA_ANILIST_CLIENT_ID` — the public AniList client ID
   - `KOMA_ANILIST_CLIENT_SECRET` — the private application secret
3. Deploy. The only route is `/api/anilist`.

`server.mjs` is a loopback test server with the same handler:

```powershell
$env:KOMA_ANILIST_CLIENT_ID = "..."
$env:KOMA_ANILIST_CLIENT_SECRET = "..."
node auth-service/server.mjs
```

The registered callback is always `http://localhost:4000/auth/anilist`; the
pairing flow on phones and TVs bridges that loopback callback back into the app.

## Release verification

`tools/public-auth.mjs` writes the packaged configuration and checks the live
endpoint:

```powershell
node tools/public-auth.mjs write rust/target/auth.json
node tools/public-auth.mjs verify rust/target/auth.json
```

The packaged file contains only client IDs and the exchange URL.
