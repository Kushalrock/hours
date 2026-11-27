# Hours desktop (Tauri 2)

The macOS and Windows app. It wraps the web app in `apps/web` and adds what a browser tab cannot do:

- Tray icon (menu bar on macOS): Show Today, Ambient mode (opens `/ambient`), Quit Hours. Closing the window keeps Hours in the tray.
- Global shortcut Ctrl+K (Cmd+K on macOS) from any app: brings Hours forward and emits `open-command-bar`, which the web app receives through `onOpenCommandBar()` in `apps/web/src/native/bridge.ts`. The OS shortcut takes Ctrl/Cmd+K everywhere while Hours runs; if another app already owns it, Hours logs a line and carries on without it.
- Native notifications (`tauri-plugin-notification`; the web `Notification` API is routed to it).
- Launch at startup, off by default. The web app turns it on with `setLaunchAtStartup(true)`. The autostart entry passes `--minimized`, so Hours starts quietly in the tray.
- Session token in the OS keychain (Windows Credential Manager, macOS Keychain) through `secureStore` in the bridge (commands `secure_get`, `secure_set`, `secure_remove`; service name `com.hours.app`).
- Ambient display helpers: `setImmersive(on)` (full screen) and `setKeepAwake(on)` (stops the display sleeping).
- Single instance, window size and position remembered, small release binary (LTO, `opt-level = "s"`, stripped).

The app loads the built web app from `apps/web/dist` and talks to the server URL the person enters at sign-in. The CSP allows `connect-src` to any `https:`/`http:` origin for that reason; the server already accepts the Tauri origins (`tauri://localhost`, `http://tauri.localhost`) in CORS.

## Requirements

- Bun 1.3, Rust (stable) with Cargo.
- Windows: WebView2 (preinstalled on Windows 10/11) and the MSVC build tools.
- macOS: Xcode command line tools.

## Develop

From the repo root, after `bun install`:

```sh
bun run --cwd apps/desktop dev
```

This starts Vite on http://localhost:5173 (`beforeDevCommand`) and opens the app pointed at it. Run the API too (`bun run dev:server`) and enter `http://localhost:8787` as the server at sign-in.

Quick compile check without bundling:

```sh
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml
```

## Build and install

```sh
bun run --cwd apps/desktop build
```

This builds the web app, then the release binary and installers in `apps/desktop/src-tauri/target/release/bundle/`:

- Windows: `msi/Hours_0.1.0_x64_en-US.msi` and `nsis/Hours_0.1.0_x64-setup.exe`. Run either to install.
- macOS: `dmg/Hours_0.1.0_*.dmg` and `macos/Hours.app`. Drag Hours to Applications. Unsigned builds need right-click, Open the first time.

## Icons

Generated from `design/logo/png/hours-app-icon-paper-1024.png`:

```sh
bun run --cwd apps/desktop icons
```

Delete the generated `icons/android` and `icons/ios` folders afterwards; Android icons live in `apps/android`.
