# Hours for Android (Capacitor 8 + Kotlin)

Phones, tablets and foldables, any orientation, split screen and free-form windows. The interface is the web app in `apps/web`; it switches to desktop layouts above 720 px wide. Native Kotlin in `android/app/src/main/java/com/hours/app` adds:

| Piece | File | Notes |
| --- | --- | --- |
| `HoursNative` Capacitor plugin | `HoursNativePlugin.kt` | Everything below is reached through it; the web side is `apps/web/src/native/bridge.ts` |
| Exact-alarm reminders | `reminders/` | `setExactAndAllowWhileIdle`; `SCHEDULE_EXACT_ALARM` (Android 12) / `USE_EXACT_ALARM` (13+); falls back to inexact alarms if not allowed; restored after reboot and update |
| Background reminder refresh | `reminders/BackgroundReminders.kt` | WorkManager job (every 15 min with a network connection, after boot, and 30 s after the app leaves the screen) that calls `GET /api/reminders/upcoming` with the session mirrored by `setBackgroundSession()` and replaces the alarms, so reminders added on another device ring while Hours is closed. Skipped while the app is on screen (it schedules from local data) and while notifications are paused on this device (`setNotificationsPaused()`) |
| Notification buttons | `reminders/AlarmReceiver.kt`, `ActionReceiver.kt` | +1, Took it, Done, Snooze 30 min (at most three per reminder). Snooze is rescheduled natively; every action is queued for the web layer (`onNativeAction`) |
| Widgets (Jetpack Glance) | `widget/` | Agenda with + (wider two-column layout on tablets), Next up, Habits, Add bar, and Today (tablet: sentence, next, day line, habits). Paper parchment colours in light mode, Study in dark mode. Data comes from `updateWidgets(snapshot)` |
| Speech | `Speech.kt` | `SpeechRecognizer`, on-device when available, prefer-offline otherwise |
| Secure storage | `SecureStore.kt` | AES-256-GCM key in the Android Keystore; ciphertext in SharedPreferences |
| Ambient display | `Ambient.kt`, `MainActivity.kt` | Immersive mode, keep screen on, brightness; open `/ambient` on launch or when charging starts |
| Screen saver | `AmbientDream.kt` | "Hours ambient" in Settings, Display, Screen saver. Shows `/ambient` from the bundled app |
| Deep links | `MainActivity.kt` | `hours://add` sets `location.hash = "#add"`; `hours://add?voice=1` sets `#add-voice`. Used by widgets and the launcher long-press shortcut "Add a task" |

## Requirements

- Bun 1.3, JDK 21 (Capacitor 8 compiles for Java 21), Android SDK with platform 36.
- `android/local.properties` with `sdk.dir=...` (Android Studio writes it; or set `ANDROID_HOME`).

On this repo's Windows machine: `JAVA_HOME=%LOCALAPPDATA%\mise\installs\java\temurin-21`.

## Develop

```sh
bun install                                  # repo root
bun run --cwd apps/android sync              # builds apps/web and copies it into the Android project
bun run --cwd apps/android open              # opens Android Studio; press Run
```

Or from the command line with a device or emulator attached (`adb devices`):

```sh
cd apps/android/android
./gradlew --no-daemon --max-workers=2 installDebug
adb shell am start -n com.hours.app/.MainActivity
```

To load the web app live from Vite instead of the bundle, temporarily add `"server": { "url": "http://<your-pc-ip>:5173", "cleartext": true }` to `capacitor.config.json`, run `npx cap copy android`, and do not commit it.

Debug the WebView with Chrome at `chrome://inspect` (debug builds only).

## Build

```sh
bun run --cwd apps/android sync
cd apps/android/android
./gradlew --no-daemon --max-workers=2 assembleDebug     # app/build/outputs/apk/debug/app-debug.apk
./gradlew --no-daemon --max-workers=2 assembleRelease   # needs a signing config, see below
```

Install a built APK: `adb install -r app/build/outputs/apk/debug/app-debug.apk`.

Release signing: create a keystore (`keytool -genkey -v -keystore hours.jks -alias hours -keyalg RSA -keysize 2048 -validity 10000`), keep it out of git, and add a `signingConfigs.release` block in `android/app/build.gradle` that reads the passwords from `~/.gradle/gradle.properties`.

## Reminders: permissions

- Notifications (Android 13+): call `requestNotificationPermission()` from the bridge.
- Exact alarms: Android 13+ grants `USE_EXACT_ALARM` at install. On Android 12 the person may need to allow "Alarms and reminders"; `exactAlarmsAllowed()` tells you and `openExactAlarmSettings()` opens the page.
- Some phone makers stop background alarms for apps not on the battery allow-list; tell the person to set Hours to "Unrestricted" if reminders are late.

## Tablet ambient display

The web app controls it through the bridge: `setImmersive(true)`, `setKeepAwake(true)`, `setBrightness(0.2)` at night (`-1` returns to the system), and `setAmbientPrefs({ startOnLaunch, startOnCharge })`. Charging only switches to ambient while Hours is open; for a docked tablet with Hours closed, pick "Hours ambient" as the screen saver.

The screen saver serves the bundled app from the same `https://localhost` origin as the app, so it shares the signed-in session and local data. It has no Capacitor bridge: `shell()` returns `"dream"` and `secureStore.get` reads through `window.HoursDream`.

## Icons

Adaptive icon: `@color/ic_launcher_background` (#F3F0E8) plus a vector of the mark (`drawable/ic_launcher_foreground.xml`), with a themed monochrome layer from the notification glyph. Legacy PNGs in `mipmap-*` are resized from `design/logo/png/hours-app-icon-paper-512.png` and `hours-android-round-paper-512.png`. The notification icon is `drawable/ic_stat_hours.xml`.

## Regenerating the native project

`android/` was created with `bunx cap add android` and then edited (Kotlin, Glance, manifest, resources). Do not delete and re-add it. After changing `capacitor.config.json` or adding Capacitor plugins, run `bunx cap sync android`.
