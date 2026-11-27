// Domain actions. Screens call these instead of writing records directly.

import {
  SETTINGS_ID, applyDefaults, carryOver, defaultSettings, newCategory, newId, newTask, nextTaskFields,
  parseQuickAdd, today, type DateStr, type EntryPoint, type Habit, type Settings, type Task,
} from "@hours/shared";
import { store } from "./store.ts";

export function settings(): Settings {
  return store.get("settings", SETTINGS_ID) ?? ({ ...defaultSettings(), updated_at: "" } as Settings);
}

/** First run on this account: settings plus Work and Personal. Call only after the first pull. */
export function ensureSetup() {
  if (store.get("settings", SETTINGS_ID)) return;
  store.batch(() => {
    store.create("settings", defaultSettings());
    if (!store.all("category").length) {
      store.create("category", newCategory({ name: "Work", colour: "work", order: 1, working_hours: { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" } }));
      store.create("category", newCategory({ name: "Personal", colour: "personal", order: 2 }));
    }
  });
}

export interface AddPlace {
  project?: string;
  category?: string;
  date?: DateStr;
}

export function previewLine(line: string, entry: EntryPoint, place?: AddPlace) {
  const parsed = parseQuickAdd(line, { projects: store.all("project") });
  const withDefaults = applyDefaults(parsed, {
    settings: settings(),
    place,
    entry,
    projects: store.map("project"),
    categories: store.map("category"),
  });
  return { parsed, ...withDefaults };
}

/** Add a task from one line of text. Returns the new task, or null when the line has no title. */
export function addFromLine(line: string, entry: EntryPoint, place?: AddPlace): Task | null {
  const { parsed, fields, reminder } = previewLine(line, entry, place);
  if (!parsed.title) return null;
  let task: Task | null = null;
  store.batch(() => {
    task = store.create("task", newTask({ ...fields, title: parsed.title }));
    if (reminder != null && fields.start_time) {
      store.create("reminder", {
        id: newId(), deleted: false, target_type: "task", target: task.id, kind: "relative", offset: reminder,
        time: null, window_start: null, window_end: null, repeat_until_done: false, quiet_in_meetings: false,
      });
    }
  });
  return task;
}

export function toggleDone(t: Task) {
  if (t.completed_at) {
    store.update("task", t.id, { completed_at: null });
    return;
  }
  store.batch(() => {
    store.update("task", t.id, { completed_at: new Date().toISOString() });
    const next = nextTaskFields(t, today());
    if (next) {
      const created = store.create("task", newTask({ ...next, title: t.title }));
      for (const s of store.all("subtask").filter((s) => s.task === t.id)) {
        store.create("subtask", { id: newId(), deleted: false, task: created.id, title: s.title, done: false, order: s.order });
      }
    }
  });
}

/** Skip one occurrence of a recurring task: mark this one skipped (deleted) and create the next. */
export function skipOccurrence(t: Task) {
  store.batch(() => {
    const next = nextTaskFields(t, t.date ?? today());
    if (next) store.create("task", newTask({ ...next, title: t.title }));
    store.remove("task", t.id);
  });
}

/** Move unfinished tasks from earlier days to today. Safe to call repeatedly. */
export function runCarryOver(day = today()) {
  const patches = carryOver(store.all("task"), day);
  if (!patches.length) return;
  store.batch(() => {
    for (const p of patches) store.update("task", p.id, p.fields);
  });
}

export function updateTask(id: string, fields: Partial<Task>) {
  store.update("task", id, fields);
}

export function deleteTask(id: string) {
  store.batch(() => {
    store.remove("task", id);
    for (const s of store.all("subtask").filter((s) => s.task === id)) store.remove("subtask", s.id);
    for (const r of store.all("reminder").filter((r) => r.target === id)) store.remove("reminder", r.id);
  });
}

export function logHabit(h: Habit, slot: string | null = null, day = today()) {
  store.create("habit_log", { id: newId(), deleted: false, habit: h.id, logged_at: new Date().toISOString(), date: day, count: 1, slot });
}

/** Undo the most recent log for a habit on a day (or a specific slot). */
export function unlogHabit(h: Habit, slot: string | null = null, day = today()) {
  const logs = store.all("habit_log").filter((l) => l.habit === h.id && l.date === day && (slot ? l.slot === slot : true));
  const last = logs.sort((a, b) => (a.logged_at < b.logged_at ? 1 : -1))[0];
  if (last) store.remove("habit_log", last.id);
}
