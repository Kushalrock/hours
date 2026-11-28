// Planning actions for Week and Inbox: moving tasks between days, the week tray and someday,
// and the rule-based planner that proposes slots for undated tasks.

import {
  addDays, eventDays, meetingCounts, minutesOf, nowMinutes, planInto, taskCategory, timeFromMinutes, toDateStr,
  type BusyBlock, type DateRange, type DateStr, type Placement, type Task,
} from "@hours/shared";
import { store } from "./store.ts";
import { settings } from "./actions.ts";

/** Put a task on a day. A timed task keeps its time; the week tray and someday flags are cleared. */
export function moveToDay(id: string, date: DateStr) {
  store.update("task", id, { date, week: null, someday: false, carried_over_from: null });
}

/** Back to "this week, no day yet" for the week starting `monday`. */
export function moveToWeek(id: string, monday: DateStr) {
  store.update("task", id, { date: null, start_time: null, due_time: null, week: monday, someday: false, carried_over_from: null });
}

export function moveToSomeday(id: string) {
  store.update("task", id, { date: null, start_time: null, due_time: null, week: null, someday: true, carried_over_from: null });
}

/** Back to the Inbox: no date, no week, not parked. */
export function moveToInbox(id: string) {
  store.update("task", id, { date: null, start_time: null, due_time: null, week: null, someday: false, carried_over_from: null });
}

/** Everything already taking time between two dates: timed tasks and visible timed events. */
export function busyBlocks(range: DateRange, exclude: Set<string> = new Set()): BusyBlock[] {
  const out: BusyBlock[] = [];
  const dflt = settings().default_duration || 30;
  for (const t of store.all("task")) {
    if (exclude.has(t.id) || !t.date || !t.start_time || t.date < range.from || t.date > range.to) continue;
    const s = minutesOf(t.start_time);
    out.push({ date: t.date, start: s, end: s + (t.duration ?? dflt) });
  }
  const calendars = store.map("calendar");
  for (const e of store.all("event")) {
    if (e.all_day || !e.start_time || !meetingCounts(e.response_status)) continue;
    const cal = calendars.get(e.calendar);
    if (cal && !cal.visible) continue;
    for (const { date, span } of eventDays(e, range.from, range.to)) if (span) out.push({ date, start: span.start, end: span.end });
  }
  return out;
}

export function taskDuration(t: Task): number {
  return t.duration ?? (settings().default_duration || 30);
}

/**
 * Rule-based planner: place tasks in the earliest free gaps from now through `range.to`,
 * respecting each task's category working hours and quiet weekends. Nothing is written.
 */
export function proposeSlots(tasks: Task[], range: DateRange, now = new Date()): { placed: Placement[]; unplaced: string[] } {
  const projects = store.map("project");
  const categories = store.map("category");
  const day = toDateStr(now);
  const from = range.from < day ? day : range.from;
  const items = tasks.map((t) => {
    const c = categories.get(taskCategory(t, projects) ?? "");
    return { id: t.id, duration: taskDuration(t), workingHours: c?.working_hours ?? null, quietWeekends: c?.quiet_weekends ?? false };
  });
  const ids = new Set(tasks.map((t) => t.id));
  return planInto(items, { from, to: range.to }, busyBlocks({ from, to: range.to }, ids), {
    earliest: { date: day, minute: nowMinutes(now) },
  });
}

/** The coming seven days, starting today. */
export function comingWeek(now = new Date()): DateRange {
  const d = toDateStr(now);
  return { from: d, to: addDays(d, 6) };
}

/** Apply confirmed proposals: each task becomes Scheduled at its proposed time. */
export function applyPlacements(placements: Placement[]) {
  store.batch(() => {
    for (const p of placements) {
      const t = store.get("task", p.id);
      if (!t) continue;
      store.update("task", p.id, {
        date: p.date,
        start_time: timeFromMinutes(p.start),
        duration: p.end - p.start,
        week: null,
        someday: false,
        carried_over_from: null,
      });
    }
  });
}
