// Per-device notification pause. Hours runs on several devices with the same data, so each device
// can be told to stay silent while another one does the reminding. Stored locally, never synced.
//
// While paused, this device shows no system notifications, no in-app reminder lines (except the
// quiet line on the ambient screen, which is a display, not a pop-up), and schedules no Android alarms.

import { useSyncExternalStore } from "react";

const KEY = "hours.notifications.pausedUntil";
/** Paused until turned back on. */
export const FOREVER = "forever";

type Listener = () => void;
const listeners = new Set<Listener>();
let expiryTimer: ReturnType<typeof setTimeout> | null = null;

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function write(v: string | null) {
  try {
    if (v) localStorage.setItem(KEY, v);
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: the pause lasts for this session only */
  }
  emit();
}

function emit() {
  scheduleExpiry();
  for (const l of listeners) l();
}

/** Re-render listeners the moment a timed pause runs out. */
function scheduleExpiry() {
  if (expiryTimer) clearTimeout(expiryTimer);
  expiryTimer = null;
  const v = read();
  if (!v || v === FOREVER) return;
  const ms = new Date(v).getTime() - Date.now();
  if (ms > 0) expiryTimer = setTimeout(emit, Math.min(ms + 500, 2 ** 31 - 1));
}

/** The raw pause value: null (not paused), "forever", or an ISO time it ends. Expired pauses read as null. */
export function pausedUntil(): string | null {
  const v = read();
  if (!v) return null;
  if (v === FOREVER) return v;
  return new Date(v).getTime() > Date.now() ? v : null;
}

export function notificationsPaused(): boolean {
  return pausedUntil() !== null;
}

/** Pause notifications on this device: for some minutes, until a time, or until turned back on. */
export function pauseNotifications(until: { minutes: number } | { at: Date } | "forever") {
  if (until === "forever") write(FOREVER);
  else if ("minutes" in until) write(new Date(Date.now() + until.minutes * 60_000).toISOString());
  else write(until.at.toISOString());
}

export function resumeNotifications() {
  write(null);
}

export function subscribePause(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** The pause value for rendering; updates when it changes or runs out. */
export function usePausedUntil(): string | null {
  return useSyncExternalStore(subscribePause, pausedUntil);
}

/** Tomorrow at a given hour, local time (for "Until tomorrow morning"). */
export function tomorrowAt(hour: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, 0, 0, 0);
  return d;
}

// Another tab on this device changed the pause.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) emit();
  });
  scheduleExpiry();
}
