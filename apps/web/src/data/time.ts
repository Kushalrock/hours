// Time tracking on the device: builds the day's plan from the store, reads planned vs actual blocks
// and totals, and writes review answers, added work and day closes. The daily review, the task
// panel and the meeting sheet all answer through the functions here, so there is one record per
// block (planEntryId) whichever screen wrote it.
// The pure rules live in packages/shared/src/time-entries.ts.

import { useMemo } from "react";
import {
  actualBlocks, addDays, buildPlans, datesBetween, happenedSpan, isoAt, newId, newTask, newTimeEntry, nowMinutes, plannedBlocks,
  planEntryId, sumMinutes, taskCategory, timeFromMinutes, toDateStr, totals, unconfirmedBlocks,
  type DateStr, type DayTimeInput, type GroupBy, type ParsedAddedWork, type TimeBlock, type TimeEntry, type TimePlan, type TotalRow,
} from "@hours/shared";
import { store, useStoreVersion } from "./store.ts";
import { settings, toggleDone } from "./actions.ts";

/** Plans for each date in a range: scheduled tasks and timed meetings on visible calendars (not declined). */
export function plansByDate(from: DateStr, to: DateStr): Map<DateStr, TimePlan[]> {
  return buildPlans({
    tasks: store.all("task"),
    events: store.all("event"),
    projects: store.map("project"),
    categories: store.map("category"),
    calendars: store.map("calendar"),
    links: store.all("meeting_link"),
    hidden: settings(),
  }, from, to);
}

/** How much of `day` has happened: null for past days, minutes for today, -1 for future days. */
export function untilFor(day: DateStr, now = new Date()): number | null {
  const t = toDateStr(now);
  if (day < t) return null;
  if (day > t) return -1;
  return nowMinutes(now);
}

/**
 * Time entries with their project and category filled in from their task (and the project's
 * category) when the entry has none of its own. Work logged in the review and then turned into a
 * task keeps those on the task, so changing the task's project moves its hours too.
 */
function resolvedEntries(): TimeEntry[] {
  const projects = store.map("project");
  const tasks = store.map("task");
  return store.all("time_entry").map((e) => {
    if (e.category) return e;
    const t = e.task ? tasks.get(e.task) : undefined;
    const project = e.project ?? t?.project ?? null;
    const category = (project ? projects.get(project)?.category : null) ?? (t ? taskCategory(t, projects) : null);
    return project === e.project && !category ? e : { ...e, project, category };
  });
}

export function dayInput(day: DateStr, now = new Date(), plans?: TimePlan[], entries?: TimeEntry[]): DayTimeInput {
  return {
    date: day,
    plans: plans ?? plansByDate(day, day).get(day) ?? [],
    entries: entries ?? resolvedEntries(),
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

export function unconfirmedBlocksForDay(day: DateStr, now = new Date()): TimeBlock[] {
  return unconfirmedBlocks(dayInput(day, now));
}

export interface RangeTime {
  days: { date: DateStr; planned: TimeBlock[]; plannedSoFar: TimeBlock[]; actual: TimeBlock[]; unconfirmed: TimeBlock[] }[];
  planned: TimeBlock[];
  /** Planned time that has already happened (for "so far" comparisons). */
  plannedSoFar: TimeBlock[];
  actual: TimeBlock[];
  /** Past timed tasks nobody has confirmed: shown, never counted. */
  unconfirmed: TimeBlock[];
}

export function rangeTime(from: DateStr, to: DateStr, now = new Date()): RangeTime {
  const plans = plansByDate(from, to);
  const entries = resolvedEntries();
  const days = datesBetween(from, to).map((date) => {
    const input = dayInput(date, now, plans.get(date) ?? [], entries);
    return {
      date, planned: plannedBlocks(input), plannedSoFar: plannedBlocks(input, true), actual: actualBlocks(input), unconfirmed: unconfirmedBlocks(input),
    };
  });
  return {
    days,
    planned: days.flatMap((d) => d.planned),
    plannedSoFar: days.flatMap((d) => d.plannedSoFar),
    actual: days.flatMap((d) => d.actual),
    unconfirmed: days.flatMap((d) => d.unconfirmed),
  };
}

// Recent ranges, so screens that ask for several weeks (and every project on Projects) count once.
const rangeCache = new Map<string, RangeTime>();

/** rangeTime, reused while the store and the minute stay the same. */
export function cachedRangeTime(from: DateStr, to: DateStr, now = new Date()): RangeTime {
  const key = `${from}|${to}|${store.version}|${Math.floor(now.getTime() / 60000)}`;
  const hit = rangeCache.get(key);
  if (hit) return hit;
  if (rangeCache.size > 40) rangeCache.clear();
  const r = rangeTime(from, to, now);
  rangeCache.set(key, r);
  return r;
}

/** A project or a category, for its own hours. */
export type TimeScope = { project: string } | { category: string };

const inScope = (scope: TimeScope) => (b: TimeBlock) => ("project" in scope ? b.project === scope.project : b.category === scope.category);

export interface ScopeTotals {
  /** What happened: done tasks, meetings, review answers, timers and added work. */
  actual: number;
  /** The whole plan for the range. */
  planned: number;
  /** The part of the plan that has already happened, to compare with `actual`. */
  plannedSoFar: number;
}

/** Hours of a project or category over a range, counted exactly like Review. */
export function scopeTotals(scope: TimeScope, from: DateStr, to: DateStr, now = new Date()): ScopeTotals {
  const r = cachedRangeTime(from, to, now);
  const keep = inScope(scope);
  return {
    actual: sumMinutes(r.actual.filter(keep)),
    planned: sumMinutes(r.planned.filter(keep)),
    plannedSoFar: sumMinutes(r.plannedSoFar.filter(keep)),
  };
}

/** Actual minutes of a project or category per project over a range (null for no project). */
export function scopeByProject(scope: TimeScope, from: DateStr, to: DateStr, now = new Date()): Map<string | null, number> {
  const out = new Map<string | null, number>();
  for (const b of cachedRangeTime(from, to, now).actual.filter(inScope(scope))) {
    if (b.skipped) continue;
    out.set(b.project, (out.get(b.project) ?? 0) + sumMinutes([b]));
  }
  return out;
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

/** Plans, planned, actual and unconfirmed blocks for a day, live. */
export function useDayTime(day: DateStr, now: Date) {
  const v = useStoreVersion();
  const minute = Math.floor(now.getTime() / 60000);
  return useMemo(() => {
    const input = dayInput(day, now);
    return { plans: input.plans, planned: plannedBlocks(input), actual: actualBlocks(input), unconfirmed: unconfirmedBlocks(input) };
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

type PlanLike = Pick<TimeBlock, "date" | "task" | "project" | "category" | "title"> & { ref: string | null };

/** Write (or update) the stored correction for a plan-derived block. */
function writeCorrection(plan: PlanLike, fields: { start: number; end: number; skipped: boolean }) {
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

// ---------- Review answers ----------

/** The plan for one task or meeting on a day (null when it is not on that day any more). */
export function planFor(day: DateStr, ref: string): TimePlan | null {
  return (plansByDate(day, day).get(day) ?? []).find((p) => p.ref === ref) ?? null;
}

/**
 * Attended / Done ("yes") or Didn't happen / Didn't attend ("no"). Saying Done for a task also
 * completes it (at its planned end on an earlier day).
 */
export function answerPlan(plan: TimePlan, answer: "yes" | "no") {
  if (answer === "yes" && plan.kind === "task" && plan.task) {
    const t = store.get("task", plan.task);
    if (t && !t.completed_at) {
      toggleDone(t);
      if (plan.date < toDateStr(new Date())) store.update("task", t.id, { completed_at: isoAt(plan.date, plan.end) });
    }
  }
  writeCorrection(plan, { start: plan.start, end: plan.end, skipped: answer === "no" });
}

/**
 * It happened at a different time. The corrected time is always stored. For a task, when
 * Settings.review_updates_calendar is on (the default), the task itself moves too, so the usual
 * calendar sync moves its event on calendars Hours can write to. Meetings Hours did not create
 * are never edited: their correction lives only in Hours.
 */
export function retimePlan(plan: TimePlan, start: number, end: number) {
  const s = Math.max(0, Math.round(start));
  const e = Math.max(s + 5, Math.round(end));
  store.batch(() => {
    writeCorrection(plan, { start: s, end: e, skipped: false });
    if (plan.kind === "task" && plan.task && settings().review_updates_calendar !== false && s < 24 * 60) {
      const t = store.get("task", plan.task);
      if (t && t.date === plan.date) store.update("task", t.id, { start_time: timeFromMinutes(s), duration: e - s });
    }
  });
}

/**
 * Timed agenda items as they really went, for the day line: "Didn't attend" and "Didn't happen" are
 * left out, and "Different time" moves, lengthens or shortens the block. The calendar is not touched.
 */
export function asItHappened<T extends { id: string; kind: "task" | "event"; start: number | null; end: number | null; logged?: boolean }>(items: T[], day: DateStr): T[] {
  // With this on, "Different time" already moved the task itself, which may have moved again since.
  const taskMoves = settings().review_updates_calendar !== false;
  return items.flatMap((i) => {
    if (i.logged || i.start == null || i.end == null) return [i];
    // Meetings running over several days use "<id>@<date>" after their first day.
    const entry = store.get("time_entry", planEntryId(day, i.id)) ?? store.get("time_entry", planEntryId(day, `${i.id}@${day}`));
    if (i.kind === "task" && taskMoves && !entry?.skipped) return [i];
    const span = happenedSpan({ date: day, start: i.start, end: i.end }, entry);
    return span ? [{ ...i, ...span }] : [];
  });
}

/** Forget an answer, so the block goes back to its default. */
export function clearAnswer(plan: Pick<TimePlan, "date" | "ref">) {
  const id = planEntryId(plan.date, plan.ref);
  if (store.get("time_entry", id)) store.remove("time_entry", id);
}

/**
 * How long a task without a time took ("How long?" in the review). Stored as an added entry ending
 * when the task was completed. `minutes` null removes it.
 */
export function setUntimedMinutes(taskId: string, day: DateStr, minutes: number | null) {
  const id = planEntryId(day, taskId);
  if (minutes == null) {
    if (store.get("time_entry", id)) store.remove("time_entry", id);
    return;
  }
  const t = store.get("task", taskId);
  if (!t) return;
  const done = t.completed_at ? new Date(t.completed_at) : null;
  const endMin = done && toDateStr(done) === day ? nowMinutes(done) : 18 * 60;
  const startMin = Math.max(0, endMin - minutes);
  const data = { start: isoAt(day, startMin), end: isoAt(day, startMin + minutes), reviewed: true, skipped: false };
  if (store.get("time_entry", id)) store.update("time_entry", id, data);
  else {
    store.create("time_entry", newTimeEntry({
      id, source: "added", task: t.id, project: t.project, category: taskCategory(t, store.map("project")), label: t.title, ...data,
    }));
  }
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

/**
 * Turn work logged after the fact (the review's "something else you did") into a finished task on
 * the same day, at the same time and length, so it can take a project, notes and so on. The time
 * entry stays, now linked to the task, so its minutes count toward it. Returns the task id.
 */
export function taskFromEntry(entryId: string): string | null {
  const e = store.get("time_entry", entryId);
  if (!e) return null;
  if (e.task) return e.task;
  const start = new Date(e.start);
  const end = e.end ? new Date(e.end) : start;
  const id = newId();
  store.batch(() => {
    store.create("task", newTask({
      id,
      title: e.label || "Work",
      date: toDateStr(start),
      start_time: timeFromMinutes(nowMinutes(start)),
      duration: Math.max(5, Math.round((end.getTime() - start.getTime()) / 60000)),
      project: e.project,
      category: e.project ? null : e.category,
      completed_at: end.toISOString(),
    }));
    // The entry follows the task from now on (project and category changes included).
    store.update("time_entry", e.id, { task: id, project: null, category: null });
  });
  return id;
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

/** Opening logged work turns it into a task first, so the task panel can give it a project. */
export function openLogged(entryId: string, openTask: (id: string) => void) {
  const id = taskFromEntry(entryId);
  if (id) openTask(id);
}
