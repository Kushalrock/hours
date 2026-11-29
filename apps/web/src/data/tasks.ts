// Task detail actions: when, steps, reminders, timer, calendar sync, recurrence presets,
// and adding several parsed lines at once (quick add sheet, voice).

import {
  addDays, fmtChipDate, fmtChipTime, mondayOf, newId, newSubtask, newTask, newTimeEntry, nextTaskFields,
  shouldSync, targetCalendar, taskCategory, today, type DateStr, type EntryPoint, type Reminder, type Subtask,
  type Task, type TimeEntry, type TriState,
} from "@hours/shared";
import { previewLine, settings, type AddPlace } from "./actions.ts";
import { store } from "./store.ts";

// ---------- When ----------

export type WhenChoice = "inbox" | "today" | "tomorrow" | "this_week" | "someday" | "date";

/** Field patch for a state choice. Undated states clear times, since a time needs a day. */
export function whenFields(choice: WhenChoice, date?: DateStr): Partial<Task> {
  const undated = { date: null, start_time: null, due_time: null, carried_over_from: null };
  switch (choice) {
    case "inbox":
      return { ...undated, week: null, someday: false };
    case "someday":
      return { ...undated, week: null, someday: true };
    case "this_week":
      return { ...undated, week: mondayOf(today()), someday: false };
    case "today":
      return { date: today(), week: null, someday: false };
    case "tomorrow":
      return { date: addDays(today(), 1), week: null, someday: false };
    case "date":
      return { date: date ?? today(), week: null, someday: false };
  }
}

/** Which state choice a task is in, for highlighting the right pill. */
export function whenChoice(t: Pick<Task, "date" | "week" | "someday">): WhenChoice {
  if (t.date) {
    if (t.date === today()) return "today";
    if (t.date === addDays(today(), 1)) return "tomorrow";
    return "date";
  }
  if (t.week) return "this_week";
  if (t.someday) return "someday";
  return "inbox";
}

/** `Today · 4:30 pm`, `Tomorrow · by 6 pm`, `This week`, `Someday`, `Inbox`. */
export function whenLabel(t: Pick<Task, "date" | "week" | "someday" | "start_time" | "due_time">, now = new Date()): string {
  if (t.date) {
    const parts = [fmtChipDate(t.date, now)];
    if (t.start_time) parts.push(fmtChipTime(t.start_time));
    if (t.due_time) parts.push(`by ${fmtChipTime(t.due_time)}`);
    return parts.join(" · ");
  }
  if (t.week) return t.week === mondayOf(today(now)) ? "This week" : `Week of ${fmtChipDate(t.week, now)}`;
  if (t.someday) return "Someday";
  return "Inbox";
}

export function moveToTomorrow(t: Task) {
  store.update("task", t.id, whenFields("tomorrow"));
}

/** Set a start or due time. A time with no day lands on today. */
export function setTime(t: Task, field: "start_time" | "due_time", value: string | null) {
  const patch: Partial<Task> = { [field]: value || null };
  if (value && !t.date) Object.assign(patch, whenFields("today"));
  store.update("task", t.id, patch);
}

// ---------- Recurrence ----------

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

export interface RecurrencePreset {
  label: string;
  rule: string | null;
}

export function recurrencePresets(t: Pick<Task, "date">): RecurrencePreset[] {
  const d = new Date(`${t.date ?? today()}T12:00:00`);
  const day = DAY_CODES[d.getDay()]!;
  const dayName = d.toLocaleDateString("en-GB", { weekday: "long" });
  return [
    { label: "Does not repeat", rule: null },
    { label: "Every day", rule: "FREQ=DAILY" },
    { label: "Every weekday", rule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" },
    { label: `Every ${dayName}`, rule: `FREQ=WEEKLY;BYDAY=${day}` },
    { label: "Every 2 weeks", rule: "FREQ=WEEKLY;INTERVAL=2" },
    { label: "Every month", rule: "FREQ=MONTHLY" },
    { label: "Every year", rule: "FREQ=YEARLY" },
  ];
}

export function afterDoneRule(days: number): string {
  return `FREQ=DAILY;INTERVAL=${Math.max(1, Math.round(days))};X-AFTER-DONE=1`;
}

/** Skip this occurrence: the next one is created and this one removed. Returns the new task's id. */
export function skipToNext(t: Task): string | null {
  const next = nextTaskFields(t, t.date ?? today());
  let id: string | null = null;
  store.batch(() => {
    if (next) {
      const created = store.create("task", newTask({ ...next, title: t.title }));
      id = created.id;
      for (const s of subtasksOf(t.id)) {
        store.create("subtask", newSubtask({ task: created.id, title: s.title, order: s.order }));
      }
      for (const r of remindersOf(t.id)) {
        store.create("reminder", { ...r, id: newId(), target: created.id } as Omit<Reminder, "updated_at">);
      }
    }
    store.remove("task", t.id);
  });
  return id;
}

// ---------- Steps ----------

export function subtasksOf(taskId: string, all: Subtask[] = store.all("subtask")): Subtask[] {
  return all.filter((s) => s.task === taskId).sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
}

export function addStep(taskId: string, title: string) {
  const t = title.trim();
  if (!t) return;
  const last = subtasksOf(taskId).at(-1);
  store.create("subtask", newSubtask({ task: taskId, title: t, order: (last?.order ?? 0) + 1 }));
}

export function toggleStep(s: Subtask) {
  store.update("subtask", s.id, { done: !s.done });
}

export function renameStep(s: Subtask, title: string) {
  const t = title.trim();
  if (!t) store.remove("subtask", s.id);
  else if (t !== s.title) store.update("subtask", s.id, { title: t });
}

export function deleteStep(s: Subtask) {
  store.remove("subtask", s.id);
}

/** Move a step up (-1) or down (+1). Orders are renumbered so ties never block a move. */
export function moveStep(s: Subtask, dir: -1 | 1) {
  const list = subtasksOf(s.task);
  const i = list.findIndex((x) => x.id === s.id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  const next = [...list];
  [next[i], next[j]] = [next[j]!, next[i]!];
  store.batch(() => {
    next.forEach((x, k) => {
      if (x.order !== k + 1) store.update("subtask", x.id, { order: k + 1 });
    });
  });
}

// ---------- Reminders ----------

export function remindersOf(taskId: string, all: Reminder[] = store.all("reminder")): Reminder[] {
  return all.filter((r) => r.target_type === "task" && r.target === taskId);
}

function baseReminder(taskId: string): Omit<Reminder, "updated_at"> {
  return {
    id: newId(), deleted: false, target_type: "task", target: taskId, kind: "relative", offset: null, time: null,
    window_start: null, window_end: null, repeat_until_done: false, quiet_in_meetings: false,
  };
}

/** Minutes before the start time. */
export function addRelativeReminder(taskId: string, minutes: number, repeatUntilDone = false) {
  store.create("reminder", { ...baseReminder(taskId), kind: "relative", offset: minutes, repeat_until_done: repeatUntilDone });
}

/** At a fixed moment; `local` is a `YYYY-MM-DDTHH:MM` value from a datetime input. */
export function addAbsoluteReminder(taskId: string, local: string, repeatUntilDone = false) {
  const d = new Date(local);
  if (Number.isNaN(d.getTime())) return;
  store.create("reminder", { ...baseReminder(taskId), kind: "absolute", time: d.toISOString(), repeat_until_done: repeatUntilDone });
}

export function removeReminder(r: Reminder) {
  store.remove("reminder", r.id);
}

export function setRepeatUntilDone(r: Reminder, on: boolean) {
  store.update("reminder", r.id, { repeat_until_done: on });
}

export function offsetLabel(min: number): string {
  if (min === 0) return "At the start";
  if (min >= 60 && min % 60 === 0) return `${min / 60} h before`;
  return `${min} min before`;
}

export function reminderLabel(r: Reminder, now = new Date()): string {
  if (r.kind === "relative") return offsetLabel(r.offset ?? 0);
  if (r.kind === "absolute" && r.time) {
    const d = new Date(r.time);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    return `${fmtChipDate(date, now)} · ${fmtChipTime(time)}`;
  }
  if (r.kind === "interval") return `Every ${r.offset ?? 0} min`;
  if (r.kind === "daily") return `Daily at ${fmtChipTime(r.window_start ?? "19:00")}`;
  return `${r.offset ?? 0} min after`;
}

// ---------- Timer ----------

export function runningTimer(entries: TimeEntry[] = store.all("time_entry")): TimeEntry | undefined {
  return entries.find((e) => e.source === "timer" && !e.end);
}

/** Start a timer on a task. Any other running timer stops first: one clock at a time. */
export function startTimer(t: Task) {
  const now = new Date().toISOString();
  store.batch(() => {
    for (const e of store.all("time_entry")) {
      if (e.source === "timer" && !e.end) store.update("time_entry", e.id, { end: now });
    }
    store.create("time_entry", newTimeEntry({
      start: now, task: t.id, project: t.project, category: taskCategory(t, store.map("project")), source: "timer",
    }));
  });
}

export function stopTimer(e: TimeEntry) {
  store.update("time_entry", e.id, { end: new Date().toISOString() });
}

/** Minutes tracked on a task from finished entries. */
export function trackedMinutes(taskId: string, entries: TimeEntry[] = store.all("time_entry")): number {
  let ms = 0;
  for (const e of entries) {
    if (e.task !== taskId || !e.end || e.skipped) continue;
    ms += new Date(e.end).getTime() - new Date(e.start).getTime();
  }
  return Math.round(ms / 60000);
}

/** `4:05` or `1:04:05` from milliseconds. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

// ---------- Calendar sync ----------

function syncCtx() {
  return {
    projects: store.map("project"),
    categories: store.map("category"),
    calendars: store.map("calendar"),
    settings: settings(),
  };
}

/** Where the sync answer comes from, in words. */
function syncSource(t: Pick<Task, "sync_to_calendar" | "project" | "category">, ctx: ReturnType<typeof syncCtx>): string {
  if (t.sync_to_calendar !== "inherit") return "set on this task";
  const p = t.project ? ctx.projects.get(t.project) : undefined;
  if (p && p.sync_tasks !== "inherit") return `from the ${p.name} project`;
  const catId = t.category ?? p?.category ?? null;
  const c = catId ? ctx.categories.get(catId) : undefined;
  if (c && c.sync_tasks !== "inherit") return `from the ${c.name} category`;
  return "from your settings";
}

export interface CalendarStatus {
  /** Resolved answer: will it be on the calendar. */
  on: boolean;
  /** Quiet line under "Show on calendar". */
  line: string;
  /** The calendar the task gets when it follows the default (project, then category, then Settings). */
  defaultCalendar?: { id: string; name: string; from: string } | null;
  /** Calendars this task could go to. */
  calendars: { id: string; name: string }[];
}

export function calendarStatus(t: Task): CalendarStatus {
  const ctx = syncCtx();
  const calendars = [...ctx.calendars.values()]
    .filter((c) => c.sync_mode === "two_way" || c.sync_mode === "to_google")
    .map((c) => ({ id: c.id, name: c.name }));
  const source = syncSource(t, ctx);
  // What "the default" means for this task right now; recalculated whenever project or category change.
  const defId = targetCalendar({ ...t, calendar: null, date: t.date ?? today(), start_time: t.start_time ?? "09:00" }, ctx);
  const proj = t.project ? ctx.projects.get(t.project) : undefined;
  const catId = t.category ?? proj?.category ?? null;
  const cat = catId ? ctx.categories.get(catId) : undefined;
  const from =
    defId && proj?.calendar_override === defId ? `from the ${proj.name} project`
    : defId && cat && (cat.default_calendar === defId || ctx.calendars.get(defId)?.category === cat.id) ? `from the ${cat.name} category`
    : "your default in Settings";
  const defaultCalendar = defId ? { id: defId, name: ctx.calendars.get(defId)?.name ?? "Calendar", from } : null;
  if (!t.date || !t.start_time) {
    // Resolve as if it were timed, so the line can say what would happen.
    const wouldSync = shouldSync({ ...t, date: t.date ?? today(), start_time: "09:00" }, ctx);
    return {
      on: false,
      line: wouldSync ? "Not on your calendar yet · it goes there once it has a start time" : `Not on your calendar · ${source}`,
      calendars,
      defaultCalendar,
    };
  }
  if (!shouldSync(t, ctx)) return { on: false, line: `Not on your calendar · ${source}`, calendars, defaultCalendar };
  const cal = targetCalendar(t, ctx);
  if (!cal) return { on: true, line: "No calendar can take tasks yet · connect one in Settings", calendars, defaultCalendar };
  const chosen = t.calendar && t.calendar === cal;
  return {
    on: true,
    line: `${ctx.calendars.get(cal)?.name ?? "Calendar"} · ${chosen ? "chosen for this task" : defaultCalendar?.from ?? source}`,
    calendars,
    defaultCalendar,
  };
}

/**
 * A task whose stored calendar is just what its project or category already pointed to is following
 * the default, even if that id was written on it. When its project or category changes, drop that
 * id so the task moves to the new default. A calendar chosen on purpose (a different one) stays.
 */
export function followDefaultCalendar(raw: Record<string, unknown> | undefined, fields: Record<string, unknown>): Record<string, unknown> {
  if (!raw || !raw.calendar || "calendar" in fields || !("project" in fields || "category" in fields)) return fields;
  const before = raw as unknown as Task;
  const oldDefault = targetCalendar({ ...before, calendar: null }, syncCtx());
  return before.calendar === oldDefault ? { ...fields, calendar: null } : fields;
}

export function setCalendarSync(t: Task, v: TriState) {
  store.update("task", t.id, { sync_to_calendar: v });
}

// ---------- Adding parsed lines with changes ----------

export interface LineEdits {
  /** Fields chosen from chip pickers; they win over what was parsed. */
  fields?: Partial<Task>;
  /** Minutes before start; undefined keeps the parsed or default reminder, null removes it. */
  reminder?: number | null;
}

/** Preview of one line with picker edits applied. */
export function previewWithEdits(line: string, entry: EntryPoint, edits: LineEdits = {}, place?: AddPlace) {
  const p = previewLine(line, entry, place);
  const fields = { ...p.fields, ...(edits.fields ?? {}) };
  const reminder = edits.reminder !== undefined ? edits.reminder : p.reminder;
  return { ...p, fields, reminder };
}

/** Add several lines in one go. Returns the tasks created. */
export function addLines(lines: { line: string; edits?: LineEdits }[], entry: EntryPoint, place?: AddPlace): Task[] {
  const created: Task[] = [];
  store.batch(() => {
    for (const { line, edits } of lines) {
      const p = previewWithEdits(line, entry, edits, place);
      if (!p.parsed.title) continue;
      const task = store.create("task", newTask({ ...p.fields, title: p.parsed.title }));
      created.push(task);
      if (p.reminder != null && p.fields.start_time) addRelativeReminder(task.id, p.reminder);
    }
  });
  return created;
}
