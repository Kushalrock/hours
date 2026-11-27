// First-run setup tracking. Completion is stored per user id in localStorage["hours.onboarded"]
// (a map of user id to the time setup was finished or skipped), so it is per device and per person.

import { useEffect, useSyncExternalStore } from "react";
import { useAuth } from "../app/auth.tsx";
import { useAll } from "./store.ts";

const KEY = "hours.onboarded";
const listeners = new Set<() => void>();

function read(): Record<string, string> {
  try {
    const raw = localStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === "object" ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

// Cached snapshot so useSyncExternalStore sees a stable value between changes.
let snapshot = typeof localStorage === "undefined" ? "{}" : (localStorage.getItem(KEY) ?? "{}");

function refresh() {
  try {
    snapshot = localStorage.getItem(KEY) ?? "{}";
  } catch {
    snapshot = "{}";
  }
  for (const l of listeners) l();
}

if (typeof window !== "undefined") window.addEventListener("storage", (e) => e.key === KEY && refresh());

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function isOnboarded(userId: string): boolean {
  return !!read()[userId];
}

/** Record that this person finished or skipped setup. */
export function markOnboarded(userId: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [userId]: new Date().toISOString() }));
  } catch {
    /* storage unavailable: setup may show again next time */
  }
  refresh();
}

/**
 * True when the signed-in person should see onboarding: the first pull has finished, they have not
 * finished or skipped setup on this device, and the account looks new (no tasks yet). An existing
 * account signing in on a new device is marked as onboarded straight away instead.
 */
export function useNeedsOnboarding(): boolean {
  const { session, status, firstSyncDone } = useAuth();
  const done = useSyncExternalStore(subscribe, () => snapshot);
  const tasks = useAll("task");
  const habits = useAll("habit");
  let map: Record<string, string> = {};
  try {
    map = JSON.parse(done) as Record<string, string>;
  } catch {
    /* corrupt value: treat as not onboarded */
  }
  const ready = status === "ready" && !!session && firstSyncDone;
  const marked = !!session && !!map[session.userId];
  const existing = tasks.length > 0 || habits.length > 0;

  // Existing account on a new device: never interrupt it with first-run setup.
  useEffect(() => {
    if (ready && !marked && existing && session) markOnboarded(session.userId);
  }, [ready, marked, existing, session]);

  return ready && !marked && !existing;
}
