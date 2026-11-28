// Timer for "takes time" habits. One habit timer runs at a time. Its start is kept in this
// device's localStorage, so it survives reloads; stopping it logs the elapsed minutes (with the
// matching time entry) through logHabitMinutes. Also the small "log minutes" sheet state, so any
// screen can open the same "How long?" picker.

import { useSyncExternalStore } from "react";
import type { Habit } from "@hours/shared";
import { logHabitMinutes } from "./actions.ts";
import { store } from "./store.ts";

const KEY = "hours.habitTimer";

export interface HabitTimer {
  habit: string;
  /** Epoch ms. */
  start: number;
}

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function read(): HabitTimer | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<HabitTimer>;
    return typeof v.habit === "string" && typeof v.start === "number" ? { habit: v.habit, start: v.start } : null;
  } catch {
    return null;
  }
}

let current: HabitTimer | null = read();

function write(v: HabitTimer | null) {
  current = v;
  try {
    if (v) localStorage.setItem(KEY, JSON.stringify(v));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: the timer still works until the page is closed.
  }
  emit();
}

if (typeof window !== "undefined") {
  // Another tab started or stopped a timer.
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) {
      current = read();
      emit();
    }
  });
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useHabitTimer(): HabitTimer | null {
  return useSyncExternalStore(subscribe, () => current, () => null);
}

export function runningTimer(): HabitTimer | null {
  return current;
}

/** Whole minutes since the timer started. */
export function elapsedMinutes(t: HabitTimer, now = Date.now()): number {
  return Math.max(0, Math.floor((now - t.start) / 60000));
}

/** Start a timer for a habit. A timer already running for another habit is stopped and logged first. */
export function startHabitTimer(h: Habit) {
  if (current && current.habit !== h.id) stopHabitTimer();
  if (current?.habit === h.id) return;
  write({ habit: h.id, start: Date.now() });
}

/** Stop the running timer and log its minutes. Under a minute logs nothing. Returns the minutes logged. */
export function stopHabitTimer(): number {
  const t = current;
  if (!t) return 0;
  write(null);
  const minutes = elapsedMinutes(t);
  const h = store.get("habit", t.habit);
  if (!h || h.deleted || minutes < 1) return 0;
  logHabitMinutes(h, minutes);
  return minutes;
}

/** Throw the running timer away without logging. */
export function cancelHabitTimer() {
  write(null);
}

// ---------- The "How long?" sheet ----------

let sheet: string | null = null;
const sheetListeners = new Set<() => void>();

/** Open the minutes picker for a habit (rendered once by DurationLogHost). */
export function openDurationLog(h: Pick<Habit, "id">) {
  sheet = h.id;
  sheetListeners.forEach((l) => l());
}

export function closeDurationLog() {
  sheet = null;
  sheetListeners.forEach((l) => l());
}

export function useDurationSheet(): string | null {
  return useSyncExternalStore(
    (l) => {
      sheetListeners.add(l);
      return () => sheetListeners.delete(l);
    },
    () => sheet,
    () => null,
  );
}
