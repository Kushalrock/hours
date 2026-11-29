// Travel and time zones.
//
// - Tasks and habits keep wall-clock times: "gym at 6" is 6 pm wherever you are, meds at 9 is 9 am local.
//   Reminders are planned on each device's own clock, so they follow you automatically.
// - Google meetings are fixed instants. This device shows them in its current zone (store transform).
// - The device you are actively using records its zone in settings, so the server writes tasks to
//   Google in that zone and they move with you. Only real interaction counts, so a desktop left
//   running at home doesn't pull everything back while you travel.

import { useEffect, useSyncExternalStore } from "react";
import { SETTINGS_ID, deviceTimeZone, localizeEvent, localizeTask, sameZone, type CalendarEvent, type Task } from "@hours/shared";
import { store } from "./store.ts";
import { followDefaultCalendar } from "./tasks.ts";

const HOME_KEY = "hours.homeZone";
const CHECK_MS = 60_000;
const RECORD_EVERY_MS = 60_000;

let current = deviceTimeZone();
const listeners = new Set<() => void>();

function readHome(): string {
  try {
    const h = localStorage.getItem(HOME_KEY);
    if (h) return h;
    localStorage.setItem(HOME_KEY, current);
  } catch {
    /* storage unavailable */
  }
  return current;
}

/** The zone this device usually lives in (first zone it saw; changeable in Settings). */
export function homeZone(): string {
  return readHome();
}

export function setHomeZone(tz: string) {
  try {
    localStorage.setItem(HOME_KEY, tz);
  } catch {
    /* storage unavailable */
  }
  for (const l of listeners) l();
}

export function currentZone(): string {
  return current;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Current zone and whether it differs from home, for a quiet "Tokyo time" hint. */
export function useZone(): { zone: string; away: boolean } {
  const zone = useSyncExternalStore(subscribe, () => current);
  const home = useSyncExternalStore(subscribe, readHome);
  return { zone, away: !sameZone(zone, home) };
}

const WHEN = ["date", "start_time", "due_time"] as const;

/**
 * Keep a task's wall-clock fields and its zone together. The app shows tasks converted to this
 * device's zone, so any edit to the date or times is written as "these values, in this zone".
 * New timed tasks get this device's zone. An explicit `time_zone` in the edit (the zone picker,
 * or choosing floating) is written as given.
 */
function taskWriteHook(raw: Record<string, unknown> | undefined, view: Record<string, unknown> | undefined, input: Record<string, unknown>) {
  const fields = followDefaultCalendar(raw, input);
  if ("time_zone" in fields) return fields;
  const touchesWhen = WHEN.some((k) => k in fields);
  if (!raw) {
    // Created: timed tasks belong to the zone they were made in.
    return (fields.start_time || fields.due_time) && fields.date ? { ...fields, time_zone: current } : fields;
  }
  if (!touchesWhen) return fields;
  const zone = raw.time_zone as string | null | undefined;
  if (zone === null) return fields; // floating by choice
  const out = { ...fields };
  // Fill the untouched wall-clock fields from what the app shows, so all three are in the new zone.
  for (const k of WHEN) if (!(k in out) && view) out[k] = view[k];
  // Untimed now: leave the zone as it was (it has no effect until a time is set again).
  if ((out.start_time || out.due_time) && out.date) out.time_zone = current;
  return out;
}

/** Show meetings and zoned tasks in this device's zone. Re-derived whenever the zone changes. */
function installEventTransform() {
  store.setTransform("event", (r) => localizeEvent(r as unknown as CalendarEvent) as unknown as typeof r);
  store.setTransform("task", (r) => localizeTask(r as unknown as Task, current) as unknown as typeof r);
  store.setWriteHook("task", taskWriteHook);
}

function checkZone() {
  const z = deviceTimeZone();
  if (sameZone(z, current)) return;
  current = z;
  store.invalidate("event");
  store.invalidate("task");
  for (const l of listeners) l();
}

let lastRecorded = 0;
/** On real interaction: tell the other devices and the server which zone you're in now. */
function recordZone() {
  const now = Date.now();
  if (now - lastRecorded < RECORD_EVERY_MS || !store.loaded) return;
  lastRecorded = now;
  checkZone();
  const s = store.get("settings", SETTINGS_ID);
  if (s && !(s.time_zone && sameZone(s.time_zone, current))) store.update("settings", SETTINGS_ID, { time_zone: current });
}

/** Mount once while signed in. */
export function useZoneWatch() {
  useEffect(() => {
    installEventTransform();
    const timer = setInterval(checkZone, CHECK_MS);
    const onWake = () => document.visibilityState !== "hidden" && checkZone();
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("pointerdown", recordZone, { passive: true });
    window.addEventListener("keydown", recordZone);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("pointerdown", recordZone);
      window.removeEventListener("keydown", recordZone);
      store.setTransform("event", null);
      store.setTransform("task", null);
      store.setWriteHook("task", null);
    };
  }, []);
}
