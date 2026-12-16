# Tools

Small build and release helpers.

| File | Purpose |
| --- | --- |
| `stage-runtime.mjs` | Compiles AniVault, prepares portable Python and stages the shared runtime under `runtime/` |
| `public-auth.mjs` | Writes or verifies the public OAuth configuration used by packaged apps |
| `anilist-signin.test.mjs` | Integration test for the AniList code flow and exchange service |
| `test.mjs` | Runs all Node tests with one command |

`stage-runtime.mjs` is used by `rust/build-installer.ps1` and as the preferred
dependency source for `android/sync-assets.mjs`. Its output is disposable.
