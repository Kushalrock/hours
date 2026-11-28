// Time tracking on the device: builds the day's plan from the store, reads planned vs actual blocks
// and totals, and writes corrections, added work and day closes.
// The pure rules live in packages/shared/src/time-entries.ts.

import { useMemo } from "react";
import {
  actualBlocks, addDays, datesBetween, eventDays, isoAt, minutesOf, newId, newTimeEntry, nowMinutes, plannedBlocks,
  planEntryId, sumMinutes, taskCategory, toDateStr, totals,
  type DateStr, type DayTimeInput, type GroupBy, type ParsedAddedWork, type TimeBlock, type TimePlan, type TotalRow,
} from "@hours/shared";
import { store, useStoreVersion } from "./store.ts";
import { eventCategory } from "./day.ts";

/** Plans for each date in a range: scheduled tasks and timed meetings on visible calendars. */
export function plansByDate(from: DateStr, to: DateStr): Map<DateStr, TimePlan[]> {
  const out = new Map<DateStr, TimePlan[]>();
  const push = (p: TimePlan) => (out.get(p.date) ?? out.set(p.date, []).get(p.date)!).push(p);
  const projects = store.map("project");
  const calendars = store.map("calendar");
  const tasks = store.all("task").filter((t) => t.date && t.date >= from && t.date <= to && t.start_time);
  const hoursEvents = new Set(tasks.map((t) => t.google_event_id).filter(Boolean));
  for (const t of tasks) {
    const start = minutesOf(t.start_time!);
    push({
      ref: t.id, kind: "task", title: t.title, date: t.date!, start, end: start + (t.duration ?? 30),
      task: t.id, project: t.project, category: taskCategory(t, projects), tags: t.tags ?? [],
    });
  }
  const links = new Map(store.all("meeting_link").map((l) => [l.google_event_id, l]));
  for (const e of store.all("event")) {
    if (e.all_day || !e.start_time) continue;
    const cal = calendars.get(e.calendar);
    if (cal && !cal.visible) continue;
    // Events Hours created for a task are counted as the task.
    if (e.owned_by_hours && hoursEvents.has(e.google_event_id)) continue;
    const link = links.get(e.google_event_id);
    // An event running past midnight counts on each day it covers.
    for (const { date, span } of eventDays(e, from, to)) {
      if (!span) continue;
      push({
        ref: date === e.date ? e.id : `${e.id}@${date}`, kind: "event", title: e.title, date, start: span.start, end: span.end,
        task: null, project: link && store.get("project", link.project) ? link.project : null, category: eventCategory(e), tags: [],
      });
    }
  }
  return out;
}

/** How much of `day` has happened: null for past days, minutes for today, -1 for future days. */
export function untilFor(day: DateStr, now = new Date()): number | null {
  const t = toDateStr(now);
  if (day < t) return null;
  if (day > t) return -1;
  return nowMinutes(now);
}

export function dayInput(day: DateStr, now = new Date(), plans?: TimePlan[]): DayTimeInput {
  return {
    date: day,
    plans: plans ?? plansByDate(day, day).get(day) ?? [],
    entries: store.all("time_entry"),
    until: untilFor(day, now),
    now,
  };
}

export function plannedBlocksForDay(day: DateStr, now = new Date()): TimeBlock[] {
  return plannedBlocks(dayInput(day, now));
}

export function actualBlocksForDay(day: DateStr, now = new Date()): TimeBlock[] {
  return actualBlocks(dayInput(day, now));
}

export interface RangeTime {
  days: { date: DateStr; planned: TimeBlock[]; plannedSoFar: TimeBlock[]; actual: TimeBlock[] }[];
  planned: TimeBlock[];
  /** Planned time that has already happened (for "so far" comparisons). */
  plannedSoFar: TimeBlock[];
  actual: TimeBlock[];
}

export function rangeTime(from: DateStr, to: DateStr, now = new Date()): RangeTime {
  const plans = plansByDate(from, to);
  const days = datesBetween(from, to).map((date) => {
    const input = dayInput(date, now, plans.get(date) ?? []);
    return { date, planned: plannedBlocks(input), plannedSoFar: plannedBlocks(input, true), actual: actualBlocks(input) };
  });
  return {
    days,
    planned: days.flatMap((d) => d.planned),
    plannedSoFar: days.flatMap((d) => d.plannedSoFar),
    actual: days.flatMap((d) => d.actual),
  };
}

/** Planned vs actual minutes over a range, grouped. Planned counts only what has already happened. */
export function totalsForRange(from: DateStr, to: DateStr, groupBy: GroupBy, childBy?: GroupBy, now = new Date()) {
  const r = rangeTime(from, to, now);
  return {
    rows: totals(r.plannedSoFar, r.actual, groupBy, childBy),
    planned: sumMinutes(r.plannedSoFar),
    actual: sumMinutes(r.actual),
  };
}

/** Planned and actual blocks for a day, live. */
export function useDayTime(day: DateStr, now: Date) {
  const v = useStoreVersion();
  const minute = Math.floor(now.getTime() / 60000);
  return useMemo(() => {
    const input = dayInput(day, now);
    return { planned: plannedBlocks(input), actual: actualBlocks(input) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, v, minute]);
}

export function useRangeTime(from: DateStr, to: DateStr, now: Date): RangeTime {
  const v = useStoreVersion();
  const minute = Math.floor(now.getTime() / 60000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => rangeTime(from, to, now), [from, to, v, minute]);
}

// ---------- Close the day ----------

export function dayCloseId(day: DateStr): string {
  return `close-${day}`;
}

export function isDayClosed(day: DateStr): boolean {
  return !!store.get("day_close", dayCloseId(day));
}

/** Write (or update) the stored correction for a plan-derived block. */
function writeCorrection(plan: TimeBlock, fields: { start: number; end: number; skipped: boolean }) {
  const id = planEntryId(plan.date, plan.ref!);
  const data = {
    start: isoAt(plan.date, fields.start),
    end: isoAt(plan.date, fields.end),
    skipped: fields.skipped,
    reviewed: true,
  };
  if (store.get("time_entry", id)) {
    store.update("time_entry", id, data);
  } else {
    store.create("time_entry", newTimeEntry({
      id, source: "planned", task: plan.task, project: plan.project, category: plan.category, label: plan.title, ...data,
    }));
  }
}

/** Change when a block ended. `plan` is the planned block (for plan-derived rows). */
export function setBlockEnd(block: TimeBlock, end: number, plan?: TimeBlock) {
  const e = Math.max(block.start + 5, Math.round(end));
  if (block.source === "planned") writeCorrection(plan ?? block, { start: block.start, end: e, skipped: false });
  else store.update("time_entry", block.id, { end: isoAt(block.date, e), reviewed: true });
}

/** Mark a planned block as not happened, or undo that. */
export function setBlockSkipped(plan: TimeBlock, skipped: boolean) {
  const existing = store.get("time_entry", planEntryId(plan.date, plan.ref!));
  if (!skipped && existing) {
    // Back to the plan; keep a dragged end if there was one.
    store.update("time_entry", existing.id, { skipped: false });
    return;
  }
  // A skipped correction keeps the planned extent so the plan still shows if the task moves away.
  writeCorrection(plan, { start: plan.start, end: plan.end, skipped });
}

/** Move an unfinished task to the next day at the same time. */
export function moveTaskToTomorrow(taskId: string, day: DateStr) {
  store.update("task", taskId, { date: addDays(day, 1), carried_over_from: null });
}

/** Store unplanned work from Close the day. */
export function addWork(p: ParsedAddedWork, day: DateStr): string {
  const e = store.create("time_entry", newTimeEntry({
    id: newId(), source: "added", reviewed: true, label: p.title, project: p.project, category: p.category,
    start: isoAt(day, p.start), end: isoAt(day, p.end),
  }));
  return e.id;
}

export function removeEntry(id: string) {
  store.remove("time_entry", id);
}

/** Mark the day as reviewed. Timer and added entries on that day are marked reviewed too. */
export function closeDay(day: DateStr) {
  store.batch(() => {
    for (const b of actualBlocks(dayInput(day))) {
      if (b.entry && b.source !== "planned" && !b.reviewed && !b.running) store.update("time_entry", b.entry, { reviewed: true });
    }
    const id = dayCloseId(day);
    const closed_at = new Date().toISOString();
    if (store.get("day_close", id)) store.update("day_close", id, { closed_at });
    else store.create("day_close", { id, deleted: false, date: day, closed_at });
  });
}

export type { GroupBy, TotalRow, TimeBlock };
