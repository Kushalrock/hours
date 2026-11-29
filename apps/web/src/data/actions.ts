// Domain actions. Screens call these instead of writing records directly.

import {
  SETTINGS_ID, applyDefaults, carryOver, defaultSettings, habitEntryId, isoAt, minutesOf, newCategory, newId, newTask, newTimeEntry,
  nextTaskFields, nowMinutes, parseQuickAdd, placeHabitMinutes, reviewTimeOf, today, toDateStr,
  type DateStr, type EntryPoint, type Habit, type Settings, type Task,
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
    store.batch(() => {
      store.update("task", t.id, { completed_at: null });
      // A Find time block for a "takes time" habit: un-completing takes its minutes back.
      for (const l of store.all("habit_log").filter((l) => l.task === t.id)) removeHabitLog(l.id);
    });
    return;
  }
  store.batch(() => {
    store.update("task", t.id, { completed_at: new Date().toISOString() });
    const habit = t.habit ? store.get("habit", t.habit) : undefined;
    if (habit && habit.kind === "duration" && !store.all("habit_log").some((l) => l.task === t.id)) {
      // The task's planned block already counts as time, so this log has no time entry of its own.
      store.create("habit_log", {
        id: newId(), deleted: false, habit: habit.id, logged_at: new Date().toISOString(), date: t.date ?? today(),
        count: 1, slot: null, minutes: t.duration ?? 30, task: t.id,
      });
    }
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
  if (last) removeHabitLog(last.id);
}

// ---------- "Takes time" habits ----------

/** Remove a habit log and the time entry that goes with it, if any. */
export function removeHabitLog(id: string) {
  store.batch(() => {
    store.remove("habit_log", id);
    const entry = habitEntryId(id);
    if (store.get("time_entry", entry)) store.remove("time_entry", entry);
  });
}

/**
 * Minutes past midnight a habit's time ends at: now for today, the review time for an earlier day
 * (when it is logged from the daily review or a correction later).
 */
function habitEndMinute(day: DateStr, now = new Date()): number {
  return day === toDateStr(now) ? nowMinutes(now) : day < toDateStr(now) ? minutesOf(reviewTimeOf(settings())) : 12 * 60;
}

/**
 * Log minutes for a "takes time" habit. Also stores an "added" time entry with id
 * habit-<log id>, the habit's name and category, ending at the log time, so the time shows in
 * Review. Returns the log id.
 */
export function logHabitMinutes(h: Habit, minutes: number, day = today(), endMin?: number): string {
  const m = Math.max(1, Math.round(minutes));
  const id = newId();
  const span = placeHabitMinutes(endMin ?? habitEndMinute(day), m);
  store.batch(() => {
    store.create("habit_log", { id, deleted: false, habit: h.id, logged_at: new Date().toISOString(), date: day, count: 1, slot: null, minutes: m });
    store.create("time_entry", newTimeEntry({
      id: habitEntryId(id), source: "added", reviewed: day < today(), task: null, project: null, category: h.category,
      label: h.name, start: isoAt(day, span.start), end: isoAt(day, span.end),
    }));
  });
  return id;
}

/**
 * Set the day's total minutes for a "takes time" habit (the daily review's "how long?"). Logs made
 * by completing a Find time task stay; the rest are replaced by one log for the difference.
 * `minutes` 0 or null clears them.
 */
export function setHabitMinutes(h: Habit, day: DateStr, minutes: number | null) {
  const logs = store.all("habit_log").filter((l) => l.habit === h.id && l.date === day);
  const fromTasks = logs.filter((l) => l.task).reduce((n, l) => n + (l.minutes ?? 0), 0);
  store.batch(() => {
    for (const l of logs) if (!l.task) removeHabitLog(l.id);
    const rest = (minutes ?? 0) - fromTasks;
    if (rest > 0) logHabitMinutes(h, rest, day);
  });
}

/** One session of a "takes time" habit: its log, minutes and when it ran (minutes past midnight). */
export interface HabitSession {
  id: string;
  minutes: number;
  /** Null when the time isn't known (a log without its own time entry). */
  start: number | null;
  end: number | null;
  /** Logged by completing a planned block; change it through that block's task instead. */
  fromTask: boolean;
}

/** The day's sessions for a "takes time" habit, earliest first. */
export function habitSessions(habitId: string, day: DateStr): HabitSession[] {
  return store
    .all("habit_log")
    .filter((l) => l.habit === habitId && l.date === day && (l.minutes ?? 0) > 0)
    .map((l) => {
      const e = store.get("time_entry", habitEntryId(l.id));
      const start = e ? nowMinutes(new Date(e.start)) : null;
      const end = e && e.end ? nowMinutes(new Date(e.end)) : null;
      return { id: l.id, minutes: l.minutes ?? 0, start, end, fromTask: !!l.task, at: l.logged_at };
    })
    .sort((a, b) => (a.start ?? 9999) - (b.start ?? 9999) || (a.at < b.at ? -1 : 1))
    .map(({ at: _at, ...s }) => s);
}

/** Change a session's length and (optionally) when it started. Its time entry moves with it. */
export function updateHabitSession(h: Habit, logId: string, day: DateStr, minutes: number, startMin: number | null) {
  const log = store.get("habit_log", logId);
  if (!log || log.task) return;
  const m = Math.max(1, Math.round(minutes));
  const entryId = habitEntryId(logId);
  const entry = store.get("time_entry", entryId);
  const keepStart = entry ? nowMinutes(new Date(entry.start)) : null;
  const start = startMin ?? keepStart ?? placeHabitMinutes(habitEndMinute(day), m).start;
  const span = { start: Math.max(0, Math.min(start, 24 * 60 - m)), end: 0 };
  span.end = span.start + m;
  store.batch(() => {
    store.update("habit_log", logId, { minutes: m });
    const fields = { start: isoAt(day, span.start), end: isoAt(day, span.end) };
    if (entry) store.update("time_entry", entryId, fields);
    else {
      store.create("time_entry", newTimeEntry({
        id: entryId, source: "added", reviewed: day < today(), task: null, project: null, category: h.category, label: h.name, ...fields,
      }));
    }
  });
}
