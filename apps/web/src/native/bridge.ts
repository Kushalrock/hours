// Thin bridge between the web app and the native shells.
//
// - Desktop (Tauri, apps/desktop): window.__TAURI__ is present (withGlobalTauri).
// - Android (Capacitor, apps/android): window.Capacitor is present; the HoursNative plugin is
//   called through Capacitor's injected native bridge, so @capacitor/core is not needed here.
// - Android screen saver ("Hours ambient"): no Capacitor; window.HoursDream offers read-only secrets.
// - Browser: every call is a safe no-op or uses a web fallback.
//
// Nothing here imports a native package, so the web build never depends on a shell.

import type { AmbientPrefs, NativeAction, NativeReminder, NativeShell, SpeechResult, WidgetSnapshot } from "./types.ts";

export type * from "./types.ts";

type Unlisten = () => void;

interface TauriGlobal {
  core: { invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> };
  event: { listen<T>(event: string, handler: (e: { payload: T }) => void): Promise<Unlisten> };
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  nativePromise?: <T>(plugin: string, method: string, options?: unknown) => Promise<T>;
  nativeCallback?: (plugin: string, method: string, options: unknown, cb: (data: unknown, err?: unknown) => void) => string;
}

interface DreamGlobal {
  secureGet(key: string): string | null;
}

interface ShellWindow {
  __TAURI__?: TauriGlobal;
  __TAURI_INTERNALS__?: unknown;
  Capacitor?: CapacitorGlobal;
  HoursDream?: DreamGlobal;
}

const w = (): ShellWindow => (typeof window === "undefined" ? {} : (window as unknown as ShellWindow));

/** Which shell this page runs in. */
export function shell(): NativeShell {
  const g = w();
  if (g.__TAURI_INTERNALS__) return "tauri";
  if (g.Capacitor?.isNativePlatform?.() && g.Capacitor.getPlatform?.() === "android") return "android";
  if (g.HoursDream) return "dream";
  return "web";
}

const tauri = (): TauriGlobal | null => w().__TAURI__ ?? null;

function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const t = tauri();
  if (!t) return Promise.reject(new Error("Tauri API not available"));
  return t.core.invoke<T>(cmd, args);
}

const PLUGIN = "HoursNative";

function android<T = void>(method: string, options: Record<string, unknown> = {}): Promise<T> {
  const cap = w().Capacitor;
  if (!cap?.nativePromise) return Promise.reject(new Error("Capacitor bridge not available"));
  return cap.nativePromise<T>(PLUGIN, method, options);
}

/** Adds a listener on the HoursNative plugin; returns a function that removes it. */
function androidListen(eventName: string, cb: () => void): Unlisten {
  const cap = w().Capacitor;
  if (!cap?.nativeCallback) return () => {};
  const callbackId = cap.nativeCallback(PLUGIN, "addListener", { eventName }, () => cb());
  return () => {
    void cap.nativePromise?.(PLUGIN, "removeListener", { eventName, callbackId }).catch(() => {});
  };
}

// Secure storage ---------------------------------------------------------------------------

const LOCAL_PREFIX = "hours.secure.";

/**
 * Secret storage: OS keychain on desktop (Windows Credential Manager, macOS Keychain),
 * Android Keystore on Android, localStorage in a browser (no better place exists there).
 */
export const secureStore = {
  async get(key: string): Promise<string | null> {
    switch (shell()) {
      case "tauri":
        return tauriInvoke<string | null>("secure_get", { key });
      case "android":
        return (await android<{ value: string | null }>("secureGet", { key })).value ?? null;
      case "dream":
        return w().HoursDream?.secureGet(key) ?? null;
      default:
        try {
          return localStorage.getItem(LOCAL_PREFIX + key);
        } catch {
          return null;
        }
    }
  },
  async set(key: string, value: string): Promise<void> {
    switch (shell()) {
      case "tauri":
        return tauriInvoke("secure_set", { key, value });
      case "android":
        return android("secureSet", { key, value });
      case "dream":
        return; // read-only
      default:
        try {
          localStorage.setItem(LOCAL_PREFIX + key, value);
        } catch {
          /* storage unavailable */
        }
    }
  },
  async remove(key: string): Promise<void> {
    switch (shell()) {
      case "tauri":
        return tauriInvoke("secure_remove", { key });
      case "android":
        return android("secureRemove", { key });
      case "dream":
        return;
      default:
        try {
          localStorage.removeItem(LOCAL_PREFIX + key);
        } catch {
          /* storage unavailable */
        }
    }
  },
};

// Reminders --------------------------------------------------------------------------------

/**
 * Replaces every reminder scheduled on this device (Android exact alarms). Returns null where
 * there is no native scheduler (desktop and web keep using in-app timers and Notification).
 */
export async function scheduleNativeReminders(list: NativeReminder[]): Promise<{ scheduled: number; exact: boolean } | null> {
  if (shell() !== "android") return null;
  return android<{ scheduled: number; exact: boolean }>("schedule", { reminders: list });
}

export async function cancelNativeReminders(): Promise<void> {
  if (shell() === "android") await android("cancelAll");
}

/**
 * Android: hands the session to the native background worker, which fetches upcoming reminders
 * from the server while the app is closed (so a reminder added on another device still rings).
 * Pass the current session on every change; null, or a session that must still change its
 * starting password, stops the worker. The token is stored with the Android Keystore.
 * No-op elsewhere; never throws.
 */
export async function setBackgroundSession(session: { server: string; token: string; mustChangePassword?: boolean } | null): Promise<void> {
  if (shell() !== "android") return;
  const usable = session && session.server && session.token && !session.mustChangePassword;
  try {
    await android("setBackgroundSession", usable ? { server: session.server, token: session.token } : {});
  } catch (e) {
    console.error("Could not hand the session to background reminders", e);
  }
}

/**
 * Android: mirrors this device's notification pause (devicePrefs.ts) to the native side, so the
 * background worker and the alarms respect it while the app is closed. Pass "forever", the ISO
 * time the pause ends, or null when not paused. No-op elsewhere; never throws.
 */
export async function setNotificationsPaused(until: string | null): Promise<void> {
  if (shell() !== "android") return;
  try {
    await android("setNotificationsPaused", until ? { until } : {});
  } catch (e) {
    console.error("Could not mirror the notification pause", e);
  }
}

/** Android 12+: false when exact alarms are not allowed, so reminders may come a few minutes late. */
export async function exactAlarmsAllowed(): Promise<boolean> {
  if (shell() !== "android") return true;
  return (await android<{ granted: boolean }>("exactAlarmStatus")).granted;
}

/** Opens the Android settings page for exact alarms. */
export async function openExactAlarmSettings(): Promise<void> {
  if (shell() === "android") await android("openExactAlarmSettings");
}

/** Asks for permission to post notifications. Returns whether notifications are allowed. */
export async function requestNotificationPermission(): Promise<boolean> {
  if (shell() === "android") return (await android<{ granted: boolean }>("requestNotificationPermission")).granted;
  if (typeof Notification === "undefined") return false;
  if (Notification.permission === "granted") return true;
  return (await Notification.requestPermission()) === "granted";
}

/**
 * Calls cb for every action taken in a notification or widget. Actions that happened while the
 * app was closed are delivered straight away, then new ones as they arrive. Returns an unsubscribe.
 * Register once, near the top of the app; each action is delivered only once.
 */
export function onNativeAction(cb: (action: NativeAction) => void): Unlisten {
  if (shell() !== "android") return () => {};
  let active = true;
  let draining = false;
  const drain = async () => {
    if (draining || !active) return;
    draining = true;
    try {
      const { actions } = await android<{ actions: NativeAction[] }>("takePendingActions");
      for (const a of actions ?? []) {
        try {
          cb(a);
        } catch (e) {
          console.error("Native action handler failed", e);
        }
      }
    } catch (e) {
      console.error("Could not read native actions", e);
    } finally {
      draining = false;
    }
  };
  const off = androidListen("actionsPending", () => void drain());
  const onVisible = () => {
    if (document.visibilityState === "visible") void drain();
  };
  document.addEventListener("visibilitychange", onVisible);
  void drain();
  return () => {
    active = false;
    off();
    document.removeEventListener("visibilitychange", onVisible);
  };
}

// Widgets ----------------------------------------------------------------------------------

/** Sends today's data to the Android home-screen widgets. No-op elsewhere. */
export async function updateWidgets(snapshot: WidgetSnapshot): Promise<void> {
  if (shell() === "android") await android("updateWidgets", { snapshot });
}

// Desktop ----------------------------------------------------------------------------------

/** Desktop: a newer Hours on the server, or null when up to date (or not the desktop app). */
export async function checkDesktopUpdate(server: string): Promise<{ version: string; notes?: string | null } | null> {
  if (shell() !== "tauri") return null;
  return tauriInvoke<{ version: string; notes?: string | null } | null>("check_update", { server });
}

/** Desktop: download, verify and install the update, then restart into it. */
export async function installDesktopUpdate(server: string): Promise<void> {
  if (shell() === "tauri") await tauriInvoke("install_update", { server });
}

/** Launch at startup (desktop only, off by default). Returns null where not supported. */
export async function getLaunchAtStartup(): Promise<boolean | null> {
  if (shell() !== "tauri") return null;
  return tauriInvoke<boolean>("get_launch_at_startup");
}

export async function setLaunchAtStartup(enabled: boolean): Promise<void> {
  if (shell() === "tauri") await tauriInvoke("set_launch_at_startup", { enabled });
}

/**
 * Desktop global shortcut (Ctrl/Cmd+K from any app): Hours comes forward and cb runs.
 * Open the command bar in cb. While Hours is focused the OS shortcut takes the key press,
 * so the in-page keydown handler does not see Ctrl/Cmd+K on desktop.
 */
export function onOpenCommandBar(cb: () => void): Unlisten {
  const t = shell() === "tauri" ? tauri() : null;
  if (!t) return () => {};
  let off: Unlisten | null = null;
  let cancelled = false;
  void t.event.listen("open-command-bar", () => cb()).then((u) => {
    if (cancelled) u();
    else off = u;
  });
  return () => {
    cancelled = true;
    off?.();
  };
}

// Speech -----------------------------------------------------------------------------------

interface WebSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

function webSpeechCtor(): (new () => WebSpeechRecognition) | null {
  const g = window as unknown as { SpeechRecognition?: new () => WebSpeechRecognition; webkitSpeechRecognition?: new () => WebSpeechRecognition };
  return g.SpeechRecognition ?? g.webkitSpeechRecognition ?? null;
}

/** True when listen() can work here. On Android this is the on-device recognizer. */
export async function speechSupported(): Promise<boolean> {
  if (shell() === "android") return (await android<{ available: boolean }>("speechAvailable")).available;
  return webSpeechCtor() !== null;
}

let webRecognition: WebSpeechRecognition | null = null;

/**
 * Listens for one sentence and returns the text. Android uses its speech recognizer (on-device
 * when available, which is more reliable than the WebView's Web Speech API); elsewhere the
 * browser's Web Speech API. An empty text means nothing was heard.
 */
export async function listen(options: { language?: string } = {}): Promise<SpeechResult> {
  if (shell() === "android") return android<SpeechResult>("listen", { language: options.language });
  const Ctor = webSpeechCtor();
  if (!Ctor) throw new Error("Speech recognition is not available here.");
  return new Promise<SpeechResult>((resolve, reject) => {
    const rec = new Ctor();
    webRecognition = rec;
    rec.lang = options.language ?? navigator.language;
    rec.interimResults = false;
    rec.maxAlternatives = 5;
    let done = false;
    rec.onresult = (e) => {
      const first = e.results[0];
      const alternatives = first ? Array.from(first, (a) => a.transcript) : [];
      done = true;
      resolve({ text: alternatives[0] ?? "", alternatives });
    };
    rec.onerror = (e) => {
      done = true;
      if (e.error === "no-speech" || e.error === "aborted") resolve({ text: "", alternatives: [] });
      else reject(new Error(`Speech recognition failed (${e.error}).`));
    };
    rec.onend = () => {
      webRecognition = null;
      if (!done) resolve({ text: "", alternatives: [] });
    };
    rec.start();
  });
}

/** Stops listening early; listen() then resolves with what was heard. */
export async function stopListening(): Promise<void> {
  if (shell() === "android") await android("stopListening");
  else webRecognition?.stop();
}

// Ambient display --------------------------------------------------------------------------

let wakeLock: { release(): Promise<void> } | null = null;

/** Hides system bars (Android) or goes full screen (desktop, browser). */
export async function setImmersive(on: boolean): Promise<void> {
  switch (shell()) {
    case "android":
      return android("setImmersive", { on });
    case "tauri":
      return tauriInvoke("set_fullscreen", { on });
    case "dream":
      return;
    default:
      try {
        if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen();
        else if (!on && document.fullscreenElement) await document.exitFullscreen();
      } catch {
        /* needs a user gesture in browsers */
      }
  }
}

/** Keeps the screen on while the ambient screen shows. */
export async function setKeepAwake(on: boolean): Promise<void> {
  switch (shell()) {
    case "android":
      return android("setKeepAwake", { on });
    case "tauri":
      return tauriInvoke("set_keep_awake", { on });
    case "dream":
      return; // the screen saver keeps the screen on by itself
    default: {
      const nav = navigator as unknown as { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } };
      try {
        if (on && !wakeLock && nav.wakeLock) wakeLock = await nav.wakeLock.request("screen");
        else if (!on && wakeLock) {
          await wakeLock.release();
          wakeLock = null;
        }
      } catch {
        /* not allowed or not supported */
      }
    }
  }
}

/**
 * Screen brightness for night dimming, 0..1, or -1 to return to the system setting.
 * Android only; elsewhere dim with a CSS overlay instead.
 */
export async function setBrightness(level: number): Promise<void> {
  if (shell() === "android") await android("setBrightness", { level });
}

/** Android: open /ambient when the app launches and/or when the tablet starts charging. */
export async function setAmbientPrefs(prefs: AmbientPrefs): Promise<void> {
  if (shell() === "android") await android("setAmbientPrefs", { ...prefs });
}

export async function getAmbientPrefs(): Promise<AmbientPrefs | null> {
  if (shell() !== "android") return null;
  return android<AmbientPrefs>("getAmbientPrefs");
}
