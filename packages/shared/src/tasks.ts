// Task states, ordering, carry-over and calendar resolution.

import { isTaskPaused } from "./breaks.ts";
import type { Calendar, Category, DateStr, Project, Settings, Task } from "./types.ts";
import { minutesOf, mondayOf } from "./time.ts";

export type TaskState =
  | "inbox"
  | "someday"
  | "this_week"
  | "today_anytime"
  | "today_by"
  | "scheduled";

/**
 * Derive the state from date and time fields. `scheduled` covers any dated task with a start time;
 * dated tasks without a start time on a day other than `day` are reported as `today_anytime` / `today_by`
 * relative to their own date (callers filter by date).
 */
export function taskState(t: Pick<Task, "date" | "start_time" | "due_time" | "week" | "someday">): TaskState {
  if (t.date) {
    if (t.start_time) return "scheduled";
    if (t.due_time) return "today_by";
    return "today_anytime";
  }
  if (t.week) return "this_week";
  if (t.someday) return "someday";
  return "inbox";
}

export function isDone(t: Task): boolean {
  return !!t.completed_at;
}

const PRIORITY_RANK = { high: 0, medium: 1, low: 2, none: 3 } as const;

/** Today ordering: scheduled by time, then "by" tasks by deadline, then anytime by priority, then manual order. */
export function compareToday(a: Task, b: Task): number {
  const rank = (t: Task) => (t.start_time ? 0 : t.due_time ? 1 : 2);
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return minutesOf(a.start_time!) - minutesOf(b.start_time!);
  if (ra === 1) return minutesOf(a.due_time!) - minutesOf(b.due_time!);
  const pa = PRIORITY_RANK[a.priority];
  const pb = PRIORITY_RANK[b.priority];
  if (pa !== pb) return pa - pb;
  return a.order - b.order;
}

/** Tasks that show on `day`'s Today page (excluding carry-over, see carryOver). */
export function tasksForDay(tasks: Task[], day: DateStr): Task[] {
  return tasks.filter((t) => !t.deleted && t.date === day).sort(compareToday);
}

export function tasksThisWeek(tasks: Task[], day: DateStr): Task[] {
  const monday = mondayOf(day);
  return tasks.filter((t) => !t.deleted && !t.date && t.week === monday && !t.completed_at);
}

export function inboxTasks(tasks: Task[]): Task[] {
  return tasks.filter((t) => !t.deleted && !t.completed_at && taskState(t) === "inbox").sort((a, b) => a.order - b.order);
}

export function somedayTasks(tasks: Task[]): Task[] {
  return tasks.filter((t) => !t.deleted && !t.completed_at && taskState(t) === "someday").sort((a, b) => a.order - b.order);
}

/**
 * Unfinished tasks from before `day` that were Today or Scheduled. They move to `day` under a quiet
 * "carried over" line. Returns field patches to apply.
 */
export function carryOver(tasks: Task[], day: DateStr): { id: string; fields: Partial<Task> }[] {
  return tasks
    .filter((t) => !t.deleted && !t.completed_at && t.date && t.date < day && !t.recurrence)
    .map((t) => ({ id: t.id, fields: { date: day, carried_over_from: t.carried_over_from ?? t.date } }));
}

type SyncCtx = {
  projects: Map<string, Project>;
  categories: Map<string, Category>;
  calendars: Map<string, Calendar>;
  settings: Settings;
};

/** Should this task sync to Google? Task → project → category → user setting. Only timed tasks. */
export function shouldSync(t: Task, ctx: SyncCtx): boolean {
  if (!t.date || !t.start_time || isTaskPaused(t)) return false;
  if (t.sync_to_calendar !== "inherit") return t.sync_to_calendar === "on";
  const p = t.project ? ctx.projects.get(t.project) : undefined;
  if (p && p.sync_tasks !== "inherit") return p.sync_tasks === "on";
  const catId = t.category ?? p?.category ?? null;
  const c = catId ? ctx.categories.get(catId) : undefined;
  if (c && c.sync_tasks !== "inherit") return c.sync_tasks === "on";
  return ctx.settings.sync_new_tasks;
}

export function canReceiveTasks(c: Calendar | undefined): boolean {
  return !!c && (c.sync_mode === "two_way" || c.sync_mode === "to_google");
}

/** Which calendar? Task → project override → category default → a calendar the category owns → user default. */
export function targetCalendar(t: Task, ctx: SyncCtx): string | null {
  const p = t.project ? ctx.projects.get(t.project) : undefined;
  const catId = t.category ?? p?.category ?? null;
  const c = catId ? ctx.categories.get(catId) : undefined;
  const candidates = [t.calendar, p?.calendar_override, c?.default_calendar];
  for (const id of candidates) if (id && canReceiveTasks(ctx.calendars.get(id))) return id;
  // A category without a chosen default still owns calendars: use the first one that takes tasks,
  // so a task in that category never falls through to the global default while its own calendar exists.
  if (catId) {
    const owned = [...ctx.calendars.values()]
      .filter((cal) => cal.category === catId && !cal.deleted && canReceiveTasks(cal))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    if (owned[0]) return owned[0].id;
  }
  const fallback = ctx.settings.default_calendar;
  return fallback && canReceiveTasks(ctx.calendars.get(fallback)) ? fallback : null;
}

/** Category of a task: its own, else its project's. */
export function taskCategory(t: Task, projects: Map<string, Project>): string | null {
  if (t.category) return t.category;
  const p = t.project ? projects.get(t.project) : undefined;
  return p?.category ?? null;
}
