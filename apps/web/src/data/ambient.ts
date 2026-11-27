// Ambient display preferences, per device (desktop second monitor or an always-on tablet).
// Stored in localStorage["hours.ambient"], never synced. Settings › Ambient display edits these;
// the Android shell reads startOnCharge / startOnLaunch.

import { useSyncExternalStore } from "react";
import {
  inQuietHours, longitudeFromOffset, minutesOf, nowMinutes, sunTimesLocal, toDateStr,
  type Settings, type TimeStr,
} from "@hours/shared";

export type DimMode = "off" | "schedule" | "sunset";

export interface AmbientPrefs {
  /** Android: show Hours as the screen saver while docked or charging (DreamService). */
  startOnCharge: boolean;
  /** Open straight into ambient mode when the app launches (dedicated displays). */
  startOnLaunch: boolean;
  dimSchedule: {
    mode: DimMode;
    /** Used when mode is "schedule". */
    start: TimeStr;
    end: TimeStr;
    /** Theme while dimmed. Applies only inside ambient mode, never to the device theme. */
    theme: "ink" | "study";
    /** 0.1 – 1. Screen brightness while dimmed, drawn as a dark overlay. */
    brightness: number;
  };
  /** During Settings quiet hours, show only the time and the next item, almost dark. */
  almostOffInQuietHours: boolean;
  /** Soft chime when a reminder appears. Off by default. */
  chime: boolean;
  elements: {
    sentence: boolean;
    dayLine: boolean;
    next: boolean;
    habits: boolean;
    reminders: boolean;
    addBar: boolean;
  };
  /** Rough position for sunset dimming. Null: guessed from the time zone. */
  location: { lat: number; lon: number } | null;
}

export const DEFAULT_AMBIENT: AmbientPrefs = {
  startOnCharge: false,
  startOnLaunch: false,
  dimSchedule: { mode: "off", start: "21:00", end: "07:00", theme: "ink", brightness: 0.5 },
  almostOffInQuietHours: false,
  chime: false,
  elements: { sentence: true, dayLine: true, next: true, habits: true, reminders: true, addBar: false },
  location: null,
};

const KEY = "hours.ambient";
const listeners = new Set<() => void>();
let cached: AmbientPrefs | null = null;

function read(): AmbientPrefs {
  if (cached) return cached;
  let stored: Partial<AmbientPrefs> = {};
  try {
    stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<AmbientPrefs>;
  } catch {
    /* missing or unreadable: defaults */
  }
  cached = {
    ...DEFAULT_AMBIENT,
    ...stored,
    dimSchedule: { ...DEFAULT_AMBIENT.dimSchedule, ...stored.dimSchedule },
    elements: { ...DEFAULT_AMBIENT.elements, ...stored.elements },
  };
  return cached;
}

export function ambientPrefs(): AmbientPrefs {
  return read();
}

/** Merge a change into the preferences. Nested groups merge one level deep. */
export function setAmbientPrefs(patch: Partial<Omit<AmbientPrefs, "dimSchedule" | "elements">> & {
  dimSchedule?: Partial<AmbientPrefs["dimSchedule"]>;
  elements?: Partial<AmbientPrefs["elements"]>;
}) {
  const cur = read();
  cached = {
    ...cur,
    ...patch,
    dimSchedule: { ...cur.dimSchedule, ...patch.dimSchedule },
    elements: { ...cur.elements, ...patch.elements },
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(cached));
  } catch {
    /* storage unavailable: kept for this session */
  }
  for (const l of listeners) l();
}

export function resetAmbientPrefs() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  cached = null;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      cached = null;
      l();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

/** Live ambient preferences plus setters. */
export function useAmbientPrefs(): { prefs: AmbientPrefs; set: typeof setAmbientPrefs; reset: typeof resetAmbientPrefs } {
  const prefs = useSyncExternalStore(subscribe, read);
  return { prefs, set: setAmbientPrefs, reset: resetAmbientPrefs };
}

/** True when the current (or given) path is the ambient screen. */
export function isAmbientRoute(path: string = typeof location !== "undefined" ? location.pathname : ""): boolean {
  return path === "/ambient" || path.startsWith("/ambient/");
}

export interface NightState {
  /** Dimming is active now. */
  dim: boolean;
  /** Theme to use inside ambient mode now, or null to follow the device theme. */
  theme: "ink" | "study" | null;
  /** Overlay strength, 0 (none) to 0.9. */
  overlay: number;
  /** Almost-off: only the time and the next item. */
  almostOff: boolean;
}

function inRange(m: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? m >= start && m < end : m >= start || m < end;
}

/** Whether the display should be dimmed, and how, at a moment. */
export function nightState(prefs: AmbientPrefs, now: Date, quietHours: Settings["quiet_hours"]): NightState {
  const m = nowMinutes(now);
  let dim = false;
  const s = prefs.dimSchedule;
  if (s.mode === "schedule") {
    dim = inRange(m, minutesOf(s.start), minutesOf(s.end));
  } else if (s.mode === "sunset") {
    const lat = prefs.location?.lat ?? 45;
    const lon = prefs.location?.lon ?? longitudeFromOffset(now);
    const sun = sunTimesLocal(toDateStr(now), lat, lon);
    // Polar day or night: fall back to the plain schedule.
    dim = sun ? m >= sun.sunset || m < sun.sunrise : inRange(m, minutesOf(s.start), minutesOf(s.end));
  }
  const almostOff = prefs.almostOffInQuietHours && inQuietHours(now.getTime(), quietHours);
  const brightness = Math.min(1, Math.max(0.1, s.brightness));
  return {
    dim: dim || almostOff,
    theme: dim || almostOff ? s.theme : null,
    overlay: almostOff ? 0.85 : dim ? Math.min(0.9, 1 - brightness) : 0,
    almostOff,
  };
}
