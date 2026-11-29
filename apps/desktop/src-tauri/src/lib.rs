//! Hours desktop shell. The whole interface is the web app in apps/web; this crate adds the
//! things a browser tab cannot do: a tray icon, a global shortcut, launch at startup, native
//! notifications and the OS keychain for the session token.

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_updater::UpdaterExt;
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

/// Service name under which secrets are stored in the OS keychain.
const KEYCHAIN_SERVICE: &str = "com.hours.app";
/// Argument passed by the autostart entry so the app starts quietly in the tray.
const MINIMIZED_ARG: &str = "--minimized";
/// The global shortcut that brings Hours forward and opens the command bar.
const COMMAND_BAR_SHORTCUT: &str = "CommandOrControl+K";

/// Window state flags we restore. Visibility is left out so the app can start hidden.
fn state_flags() -> StateFlags {
    StateFlags::all() & !StateFlags::VISIBLE
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Move the web app to another route. wouter listens to history.pushState, so no hook-up is needed.
fn navigate(app: &AppHandle, path: &str) {
    show_main(app);
    if let Some(w) = app.get_webview_window("main") {
        let path = serde_json::to_string(path).unwrap_or_else(|_| "\"/\"".into());
        let js = format!(
            "if (location.pathname !== {p}) {{ history.pushState(null, '', {p}); dispatchEvent(new PopStateEvent('popstate')); }}",
            p = path
        );
        let _ = w.eval(&js);
    }
}

fn keychain_entry(key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, key).map_err(|e| e.to_string())
}

/// Read a secret from the OS keychain. Returns null when nothing is stored.
#[tauri::command]
fn secure_get(key: String) -> Result<Option<String>, String> {
    match keychain_entry(&key)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn secure_set(key: String, value: String) -> Result<(), String> {
    keychain_entry(&key)?.set_password(&value).map_err(|e| e.to_string())
}

#[tauri::command]
fn secure_remove(key: String) -> Result<(), String> {
    match keychain_entry(&key)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn get_launch_at_startup(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
fn set_launch_at_startup(app: AppHandle, enabled: bool) -> Result<(), String> {
    let launcher = app.autolaunch();
    let result = if enabled { launcher.enable() } else { launcher.disable() };
    result.map_err(|e| e.to_string())
}

/// Holds the keep-awake guard while the ambient screen wants the display on.
#[derive(Default)]
struct KeepAwakeState(Mutex<Option<keepawake::KeepAwake>>);

/// Ambient display: fill the screen without window chrome.
#[tauri::command]
fn set_fullscreen(window: WebviewWindow, on: bool) -> Result<(), String> {
    window.set_fullscreen(on).map_err(|e| e.to_string())
}

/// Ambient display: stop the display from sleeping while `on` is true.
#[tauri::command]
fn set_keep_awake(state: State<'_, KeepAwakeState>, on: bool) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if on {
        if guard.is_none() {
            let awake = keepawake::Builder::default()
                .display(true)
                .idle(true)
                .reason("Hours ambient screen is showing")
                .app_name("Hours")
                .app_reverse_domain("com.hours.app")
                .create()
                .map_err(|e| e.to_string())?;
            *guard = Some(awake);
        }
    } else {
        // Dropping the guard releases the request.
        *guard = None;
    }
    Ok(())
}

/// Where this app asks for updates: the Hours server the person signed in to.
/// The server answers in the Tauri updater format (apps/server/src/updates.ts).
fn update_endpoint(server: &str) -> Result<tauri::Url, String> {
    let base = server.trim().trim_end_matches('/');
    if !(base.starts_with("https://") || base.starts_with("http://localhost") || base.starts_with("http://127.0.0.1")) {
        return Err("Updates need an https server.".into());
    }
    format!("{base}/api/updates/desktop/{{{{target}}}}-{{{{arch}}}}/{{{{current_version}}}}")
        .parse()
        .map_err(|e: url::ParseError| e.to_string())
}

#[derive(serde::Serialize)]
struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

/// Ask the server whether a newer Hours is available. Null when up to date.
#[tauri::command]
async fn check_update(app: AppHandle, server: String) -> Result<Option<UpdateInfo>, String> {
    let updater = app
        .updater_builder()
        .endpoints(vec![update_endpoint(&server)?])
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| e.to_string())?;
    Ok(update.map(|u| UpdateInfo { version: u.version.clone(), notes: u.body.clone() }))
}

/// Download, verify (signature) and install the update, then restart into it.
#[tauri::command]
async fn install_update(app: AppHandle, server: String) -> Result<(), String> {
    let updater = app
        .updater_builder()
        .endpoints(vec![update_endpoint(&server)?])
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Ok(());
    };
    let _ = app.save_window_state(state_flags());
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    // Windows exits into the installer before this point; macOS and Linux restart here.
    app.restart();
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let today = MenuItem::with_id(app, "today", "Show Today", true, None::<&str>)?;
    let ambient = MenuItem::with_id(app, "ambient", "Ambient mode", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Hours", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&today, &ambient, &separator, &quit])?;

    let mut tray = TrayIconBuilder::with_id("hours-tray")
        .tooltip("Hours")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "today" => navigate(app, "/"),
            "ambient" => navigate(app, "/ambient"),
            "quit" => {
                let _ = app.save_window_state(state_flags());
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

pub fn run() {
    let app = tauri::Builder::default()
        // Must be first: a second launch focuses the running window instead of opening another.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| show_main(app)))
        .plugin(tauri_plugin_window_state::Builder::default().with_state_flags(state_flags()).build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Off by default; the person turns it on from Settings through the bridge.
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![MINIMIZED_ARG])))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        show_main(app);
                        // The web bridge (onOpenCommandBar) listens for this.
                        let _ = app.emit("open-command-bar", ());
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            secure_get,
            secure_set,
            secure_remove,
            get_launch_at_startup,
            set_launch_at_startup,
            set_fullscreen,
            set_keep_awake,
            check_update,
            install_update
        ])
        .manage(KeepAwakeState::default())
        .setup(|app| {
            let handle = app.handle();
            build_tray(handle)?;

            // Another app may already own the shortcut; Hours still works without it.
            if let Err(e) = handle.global_shortcut().register(COMMAND_BAR_SHORTCUT) {
                eprintln!("Could not register {COMMAND_BAR_SHORTCUT}: {e}");
            }

            if std::env::args().any(|a| a == MINIMIZED_ARG) {
                if let Some(w) = handle.get_webview_window("main") {
                    let _ = w.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps Hours in the tray so reminders and the shortcut keep working.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.app_handle().save_window_state(state_flags());
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Hours");

    app.run(|app, event| {
        // macOS: clicking the Dock icon brings the hidden window back.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            show_main(app);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app, event);
    });
}
