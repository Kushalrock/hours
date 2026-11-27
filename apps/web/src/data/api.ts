// HTTP client for the Hours server. The web build talks to its own origin; desktop and Android
// shells talk to the server URL the person entered at sign-in.

export interface SessionInfo {
  server: string;
  token: string;
  userId: string;
  email: string;
  mustChangePassword: boolean;
}

const KEY = "hours.session";

export function loadSession(): SessionInfo | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as SessionInfo) : null;
  } catch {
    return null;
  }
}

export function saveSession(s: SessionInfo | null) {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}

/** True when running inside a native shell, where the server is not this page's origin. */
export function isNativeShell(): boolean {
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown; Capacitor?: { isNativePlatform?: () => boolean } };
  return !!w.__TAURI_INTERNALS__ || !!w.Capacitor?.isNativePlatform?.();
}

export function normaliseServer(input: string): string {
  let s = input.trim().replace(/\/+$/, "");
  if (!s) return "";
  if (!/^https?:\/\//.test(s)) s = `https://${s}`;
  return s;
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public body: Record<string, unknown> = {}) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; session?: SessionInfo | null; server?: string } = {}): Promise<T> {
  const s = init.session === undefined ? loadSession() : init.session;
  const base = init.server ?? s?.server ?? "";
  let res: Response;
  try {
    res = await fetch(`${base}/api${path}`, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      headers: {
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(s?.token ? { authorization: `Bearer ${s.token}` } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError("Can’t reach the server.", 0);
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(String(json.error ?? `Request failed (${res.status})`), res.status, json);
  return json as T;
}

export function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Device";
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown; Capacitor?: unknown };
  const shell = w.__TAURI_INTERNALS__ ? "desktop app" : w.Capacitor ? "app" : "browser";
  return `${os} ${shell}`;
}

export function platform(): string {
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown; Capacitor?: unknown };
  if (w.Capacitor) return "android";
  if (w.__TAURI_INTERNALS__) return /Mac/.test(navigator.userAgent) ? "macos" : "windows";
  return "web";
}
