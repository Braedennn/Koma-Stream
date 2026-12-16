# Security

Koma runs its servers on loopback only and does not expose a listening socket to
the LAN except during temporary TV pairing and Watch Together rooms.

## Reporting

Open a private security advisory on the repository, or contact the maintainer
through GitHub. Please do not open a public issue for a vulnerability that
includes working exploit details.

## Secrets

The repository must not contain:

- AniList or MyAnimeList client secrets
- OpenSubtitles application keys
- Android signing keystores or passwords
- OAuth access or refresh tokens

Private release configuration belongs in `.data/` (gitignored). Packaged apps
receive only public OAuth client IDs and the HTTPS exchange URL.

The AniVault API key is a loopback gate, not a distributed secret: every app
generates a fresh per-process key at launch.

## Supported versions

Only the latest published release receives fixes. The apps verify GitHub
release digests before installing an update.
