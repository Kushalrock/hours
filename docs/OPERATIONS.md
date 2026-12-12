# Running Hours

Everyday operations for the server owner: accounts, data, deploys and app builds.
For a new installation, start with [Self-hosting](SELF_HOSTING.md). To connect an external application, see the [MCP guide](MCP.md).

All commands run from the repo root unless noted.

## Secrets kept outside the repo (back these up)

| File | What it is |
| --- | --- |
| `~/.hours-admin.json` | Server URL + admin token for the account tool. Anyone with it can manage accounts. |
| `~/.hours-deploy/state.json` | Dokploy ids, database password, `SECRET_KEY` (encrypts Google tokens and AI keys), admin token. Losing `SECRET_KEY` means everyone reconnects Google and re-enters AI keys. |
| `~/.hours-signing/updater.key` + `updater.env` | Desktop update signing key and its password. Losing it means installed desktop apps stop accepting updates (reinstall by hand once with a new key). |
| `~/.hours-signing/hours-release.jks` + `keystore.env` | Android release signing key and its password. Losing it means existing Android installs can't be updated. |

`~` is `C:\Users\<you>` on Windows.

## Accounts

```sh
bun scripts/hours-admin.ts list
bun scripts/hours-admin.ts add friend@example.com             # prints a starting password
bun scripts/hours-admin.ts reset-password friend@example.com  # new starting password, signs out everywhere
bun scripts/hours-admin.ts wipe-data friend@example.com       # deletes all their data, keeps the account
bun scripts/hours-admin.ts remove friend@example.com          # deletes the account and all data
```

- Starting passwords must be changed at the next sign-in; Hours asks for a new one straight away.
- `wipe-data` and `remove` ask you to type the email to confirm (add `--yes` to skip in scripts).
- `wipe-data` deletes tasks, projects, categories, habits and logs, reminders, time entries, settings, the Google
  connection, the AI key and that user's nightly backups. Deletions sync to their devices, which clear on the next
  sync. To run first-time setup again on a device: Settings › Appearance › Start device setup.
- Without the tool: Dokploy › Hours › hours app › Terminal, then `hours user add friend@example.com` (same for
  `reset-password`, `list`, `remove`).

The tool needs `HOURS_ADMIN_TOKEN` set on the server and `~/.hours-admin.json` locally:

```json
{ "server": "https://hours.example.com", "token": "<HOURS_ADMIN_TOKEN>" }
```

## Deploying a new server version

Set YOUR_DOKPLOY_TOKEN in your shell and commit the revision to deploy. The deployment script uploads committed code.

```sh
DOKPLOY_URL=https://dokploy.example.com \
DOKPLOY_TOKEN="$YOUR_DOKPLOY_TOKEN" \
HOURS_DOMAIN=hours.example.com \
GOOGLE_CLIENT_JSON="/path/to/oauth-client.json" \
bun scripts/deploy-dokploy.ts
```

Dokploy then builds `deploy/Dockerfile` on the server (about a minute) and restarts the app. Check:
https://hours.example.com/api/health should say `{"ok":true}`. Migrations run on start.
Optional: `HOURS_CONTACT_EMAIL=you@example.com` shows a contact address on /privacy and /terms.

Public pages for Google's OAuth branding: `/about`, `/privacy`, `/terms`.

## Building the apps

### Local Windows and Android builds

Set the server the apps fill in at sign-in, build the web app, then each shell:

```sh
# Windows installer (.exe and .msi)
cd apps/desktop
VITE_DEFAULT_SERVER=https://hours.example.com bunx tauri build
# → apps/desktop/src-tauri/target/release/bundle/nsis/Hours_<version>_x64-setup.exe
# → apps/desktop/src-tauri/target/release/bundle/msi/Hours_<version>_x64_en-US.msi

# Android release APK (needs JDK 21)
cd apps/web && VITE_DEFAULT_SERVER=https://hours.example.com bunx vite build
cd ../android && bunx cap sync android
cd android
set -a; . ~/.hours-signing/keystore.env; set +a
./gradlew --no-daemon --max-workers=2 assembleRelease
# → apps/android/android/app/build/outputs/apk/release/app-release.apk
```

For desktop auto-update, build Windows with the updater key in the environment (otherwise the
build has no `.sig` and can't be published as an update):

```sh
set -a; . ~/.hours-signing/updater.env; set +a
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.hours-signing/updater.key)"
```

### Desktop auto-update

Installed desktop apps ask the Hours server for updates 20 seconds after start and every 6 hours,
then show "Hours x.y.z is ready · Restart to update". After a signed Windows build:

```sh
bun scripts/publish-update.ts --notes "What changed"
```

It uploads the installer and `desktop.json` to the server (admin token from `~/.hours-admin.json`;
files land in `/backups/app-updates` on the volume). Every update needs a higher version than the
installed one, so bump the version for each build you publish. Android updates are still by hand (install the new APK).

Copy finished files into `releases/<version>/` (ignored by git). Bump the version first in
`apps/desktop/src-tauri/tauri.conf.json` (`version`) and `apps/android/android/app/build.gradle`
(`versionName`, and increase `versionCode` by 1 — Android refuses updates with the same code).

Make sure `apps/android/capacitor.config.json` has no `server.url` (that is only for testing against a dev server).

### With GitHub Actions (Windows, macOS, Android)

`.github/workflows/release.yml` builds Windows x64 EXE and MSI installers, a universal macOS DMG, and a signed Android APK. It publishes the four files and their SHA-256 checksums after all builds succeed. Users enter their own Hours server URL at sign-in.

1. In **Settings → Secrets and variables → Actions**, configure `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD`. Set `ANDROID_KEY_ALIAS` if the alias differs from `hours` and `ANDROID_KEY_PASSWORD` if the key has a separate password. Keep the same Android signing key across releases so Android accepts upgrades.
2. Commit the version changes on `main`. Create and push a matching version tag, or use **Actions → Release builds → Run workflow** on `main` and enter an existing tag to build that revision again.
3. Check the release assets. If a release for the tag already exists, the workflow adds the installers to it and preserves the release notes.

Windows and macOS installers ship without platform signing and notarization. Windows SmartScreen may show a warning. On macOS, use the Open Anyway option in Privacy & Security if Gatekeeper blocks the first launch.

## Testing on the tablet against a local server

```sh
bun run db:up && bun run dev:server            # API on :8787
adb reverse tcp:8787 tcp:8787
```

Temporarily set `"server": { "url": "http://localhost:8787", "cleartext": true }` in
`apps/android/capacitor.config.json`, `bunx cap sync android`, `./gradlew installDebug`, and revert the config
before committing. Inspect the app at `chrome://inspect`. Reminder logs: `adb logcat -s HoursAlarm`.
OnePlus/ColorOS delays alarms unless Settings › Apps › Hours › Battery is set to Unrestricted.
