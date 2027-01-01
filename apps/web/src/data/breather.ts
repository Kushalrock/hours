// Breathers: pause habits and recurring tasks, or ask less of them, for a while. Also single pauses
// on one habit or task, and bringing paused recurring tasks back once a pause is over.
// The rules are in packages/shared/src/breaks.ts.

import { useEffect, useSyncExternalStore } from "react";
import {
  SETTINGS_ID, breakOn, currentBreather, defaultSettings, endBreaks, isPausedOn, newId, resumeTaskFields, setBreatherBreak, toDateStr, today,
  type Break, type BreakChoice, type DateStr, type Habit, type Settings, type Task,
} from "@hours/shared";
import { settings } from "./actions.ts";
import { store, useAll } from "./store.ts";
import { sync } from "./sync.ts";

export type Target = { type: "habit" | "task"; id: string };

const KEEP: BreakChoice = { mode: "keep" };

/** Habits a breather can change, in habit order. */
export function breatherHabits(): Habit[] {
  return store.all("habit").filter((h) => !h.archived).sort((a, b) => a.order - b.order);
}

/** The open occurrence of each recurring task that has a day. */
export function breatherTasks(): Task[] {
  return store.all("task").filter((t) => t.recurrence && t.date && !t.completed_at).sort((a, b) => a.title.localeCompare(b.title));
}

function saveBreather(breather: Settings["breather"]) {
  if (store.get("settings", SETTINGS_ID)) store.update("settings", SETTINGS_ID, { breather });
  else store.create("settings", { ...defaultSettings(), breather });
}

export function breatherNow(day = today()) {
  return currentBreather(settings(), day);
}

/** What the running breather asks of an item, or what the last one did. */
export function choiceFor(x: Habit | Task, breather: string | null, day = today()): BreakChoice {
  if (!breather) return x.breather_choice ?? KEEP;
  const b = (x.breaks ?? []).find((b) => b.breather === breather && (b.to == null || b.to >= day));
  return b ? { mode: b.mode, target: b.target, slots: b.slots, schedule: b.schedule } : KEEP;
}

/** Drop unset fields, so choices compare and sync cleanly. */
function clean(c: BreakChoice): BreakChoice {
  return Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) as unknown as BreakChoice;
}

function toBreak(c: BreakChoice, from: DateStr, to: DateStr | null, breather: string | null): Break | null {
  if (c.mode === "keep") return null;
  return { ...clean(c), id: newId(), mode: c.mode, from, to, breather };
}

/** The fields that differ from the record, or null. Keeps untouched items out of sync. */
function changed(x: Habit | Task, next: { breaks: Break[]; breather_choice: BreakChoice }): Partial<typeof next> | null {
  const out: Partial<typeof next> = {};
  if (JSON.stringify(next.breaks) !== JSON.stringify(x.breaks ?? [])) out.breaks = next.breaks;
  if (JSON.stringify(next.breather_choice) !== JSON.stringify(x.breather_choice ?? KEEP)) out.breather_choice = next.breather_choice;
  return Object.keys(out).length ? out : null;
}

/**
 * Start a breather, or change the one under way. Either date may be in the past: streaks are worked
 * out from the breaks, so they come back by themselves. `choices` is keyed by habit or task id;
 * missing means keep.
 */
export function startBreather(from: DateStr, to: DateStr | null, choices: Record<string, BreakChoice>, day = today()) {
  const id = breatherNow(day)?.id ?? newId();
  const next = (x: Habit | Task) => {
    const c = clean(choices[x.id] ?? KEEP);
    return changed(x, { breaks: setBreatherBreak(x.breaks, toBreak(c, from, to, id), id, from, to, day), breather_choice: c });
  };
  store.batch(() => {
    saveBreather({ id, from, to });
    for (const h of breatherHabits()) {
      const f = next(h);
      if (f) store.update("habit", h.id, f);
    }
    for (const t of breatherTasks()) {
      const f = next(t);
      if (!f) continue;
      store.update("task", t.id, f);
      resume(t.id, day);
    }
  });
}

function resume(id: string, day: DateStr) {
  const t = store.get("task", id);
  const fields = t && resumeTaskFields(t, day);
  if (fields) store.update("task", id, fields);
}

/** "I'm back": today is an ordinary day again for everything in the breather. */
export function endBreather(day = today()) {
  const cur = breatherNow(day);
  if (!cur) return;
  const mine = (b: Break) => b.breather === cur.id;
  store.batch(() => {
    saveBreather(null);
    for (const h of store.all("habit")) if (h.breaks?.some(mine)) store.update("habit", h.id, { breaks: endBreaks(h.breaks, day, mine) });
    for (const t of store.all("task")) {
      if (t.completed_at || !t.breaks?.some(mine)) continue;
      endTaskBreaks(t, day, mine);
    }
  });
}

function endTaskBreaks(t: Task, day: DateStr, which: (b: Break) => boolean) {
  const breaks = endBreaks(t.breaks, day, which);
  store.update("task", t.id, { breaks, ...resumeTaskFields({ ...t, breaks }, day) });
}

/** Pause or lighten one habit or task on its own, apart from any breather. */
export function startBreak(x: Target, c: BreakChoice, from: DateStr, to: DateStr | null, day = today()) {
  const rec = store.get(x.type, x.id) as Habit | Task | undefined;
  const b = toBreak(c, from, to, null);
  if (!rec || !b) return;
  store.batch(() => {
    store.update(x.type, x.id, { breaks: [...(rec.breaks ?? []), b] });
    if (x.type === "task") resume(x.id, day);
  });
}

/** Take back a break that is already over, so its days count as usual again. */
export function removeHabitBreak(habit: string, id: string) {
  const h = store.get("habit", habit);
  if (h) store.update("habit", habit, { breaks: (h.breaks ?? []).filter((b) => b.id !== id) });
}

/** End whatever is on for one habit or task today, and any single pause still to come. */
export function resumeItem(x: Target, day = today()) {
  const which = (b: Break) => b.from <= day || b.breather == null;
  store.batch(() => {
    if (x.type === "habit") {
      const h = store.get("habit", x.id);
      if (h) store.update("habit", h.id, { breaks: endBreaks(h.breaks, day, which) });
    } else {
      const t = store.get("task", x.id);
      if (t) endTaskBreaks(t, day, which);
    }
  });
}

/** The break on now, or else the next single one planned. */
export function breakFor(x: Habit | Task, day = today()): Break | null {
  return breakOn(x, day) ?? (x.breaks ?? []).filter((b) => b.from > day && b.breather == null).sort((a, b) => a.from.localeCompare(b.from))[0] ?? null;
}

export function pausedTasks(day = today()): Task[] {
  return breatherTasks().filter((t) => isPausedOn(t, day));
}

/**
 * Brings recurring tasks back once their pause has ended. Waits for a sync today, because another
 * device may have made the pause longer.
 */
export function useResumeTasks(day: DateStr) {
  const tasks = useAll("task");
  const synced = useSyncExternalStore(sync.subscribe, () => !!sync.lastSynced && toDateStr(sync.lastSynced) === day);
  useEffect(() => {
    if (!synced) return;
    const due = tasks.filter((t) => t.breaks?.length && resumeTaskFields(t, day));
    if (due.length) store.batch(() => due.forEach((t) => resume(t.id, day)));
  }, [tasks, synced, day]);
}

// ---------- The sheet ----------

/** "breather" opens the whole list; a target opens the sheet for that one item. */
type Sheet = "breather" | Target | null;
let sheet: Sheet = null;
const listeners = new Set<() => void>();

export function openBreather(s: Sheet = "breather") {
  sheet = s;
  listeners.forEach((l) => l());
}

export function useBreatherSheet(): Sheet {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => sheet,
    () => null,
  );
}
