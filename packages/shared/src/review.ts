// The daily review ("Close the day"): pure helpers for what to ask and how answers are read back.
//
// Answers are stored as time_entry records with predictable ids (planEntryId(date, ref)), so the
// daily review, the task panel and the meeting sheet all write and read the same record:
// - Attended / Done: a correction with the planned start and end.
// - Didn't happen / Didn't attend: the same, with skipped true.
// - Different time: a correction with the new start and end.
// Work done on a task without a time gets an "added" entry with the same kind of id.

import { habitOn } from "./breaks.ts";
import type { DateStr, Habit, HabitLog, Reminder, Task, TimeEntry, TimeStr } from "./types.ts";
import { countOn, dayMet, isScheduledOn, minutesOn, minutesTarget, slotsLogged } from "./habits.ts";
import { minutesOf, toDateStr } from "./time.ts";
import { localPoint, planEntryId, type TimePlan } from "./time-entries.ts";

/** "yes" = attended / done, "no" = didn't happen, "moved" = happened at a different time. */
export type ReviewAnswer = "yes" | "no" | "moved";

/** The stored answer for a planned block, read from its correction entry. Null when unanswered. */
export function storedAnswer(plan: Pick<TimePlan, "date" | "ref" | "start" | "end">, entries: TimeEntry[]): { answer: ReviewAnswer; start: number; end: number } | null {
  const id = planEntryId(plan.date, plan.ref);
  const e = entries.find((x) => x.id === id && !x.deleted && x.source === "planned");
  if (!e) return null;
  if (e.skipped) return { answer: "no", start: plan.start, end: plan.end };
  const s = localPoint(e.start);
  const end = e.end ? Math.round((Date.parse(e.end) - Date.parse(e.start)) / 60000) + s.min : plan.end;
  const start = s.date === plan.date ? s.min : plan.start;
  return { answer: start === plan.start && end === plan.end ? "yes" : "moved", start, end };
}

/**
 * When a planned block really took place, for drawing the day: the corrected time if there is one,
 * null if it did not happen, otherwise the plan. A "didn't" was about the time planned then, so
 * something since moved to another time shows again. `entry` is the block's stored answer, if any.
 */
export function happenedSpan(plan: Pick<TimePlan, "date" | "start" | "end">, entry: TimeEntry | undefined): { start: number; end: number } | null {
  const planned = { start: plan.start, end: plan.end };
  if (!entry || entry.deleted || entry.source !== "planned" || !entry.end) return planned;
  const s = localPoint(entry.start);
  if (s.date !== plan.date) return planned;
  const span = { start: s.min, end: s.min + Math.round((Date.parse(entry.end) - Date.parse(entry.start)) / 60000) };
  if (!entry.skipped) return span;
  return span.start === plan.start && span.end === plan.end ? null : planned;
}

/**
 * The answer the review shows before the person says anything: meetings default to attended
 * (declined ones never reach the review), done tasks to done, open tasks to unanswered.
 */
export function defaultAnswer(plan: Pick<TimePlan, "kind" | "done">): ReviewAnswer | null {
  if (plan.kind === "event") return "yes";
  return plan.done ? "yes" : null;
}

/** Stored answer if there is one, otherwise the default. */
export function currentAnswer(plan: TimePlan, entries: TimeEntry[]): ReviewAnswer | null {
  return storedAnswer(plan, entries)?.answer ?? defaultAnswer(plan);
}

// ---------- Habits ----------

export type ReviewHabit =
  | { habit: Habit; kind: "counter"; count: number; target: number }
  | { habit: Habit; kind: "slots"; slots: TimeStr[] }
  | { habit: Habit; kind: "duration"; minutes: number; target: number; met: boolean };

/**
 * Habits worth asking about at review time: scheduled on `day`, not met yet, and whose time has
 * already come by `reviewTime`.
 * - Counter habits are asked unless every interval reminder they have starts after the review.
 * - Slot habits list only open slots at or before the review time (a 22:00 slot is not asked
 *   about in a 21:00 review).
 * - "X per week" habits are left out: a day without them is not a miss.
 * - "Takes time" habits have no time of day, so they are always asked ("how long?") when not met.
 *   Ones already logged that day are listed too, with `met`, so the answer can be corrected; an
 *   "X per week" one appears only when something was logged that day.
 * The caller only asks for the day being reviewed; earlier days are never asked about.
 */
export function reviewHabits(
  habits: Habit[], logs: HabitLog[], day: DateStr, reviewTime: TimeStr, reminders: Pick<Reminder, "target_type" | "target" | "kind" | "window_start" | "deleted">[] = [],
): ReviewHabit[] {
  const cutoff = minutesOf(reviewTime);
  const out: ReviewHabit[] = [];
  for (const h of [...habits].sort((a, b) => a.order - b.order)) {
    if (h.kind === "duration") {
      if (h.deleted || h.archived || !isScheduledOn(h, day)) continue;
      const minutes = minutesOn(logs, h.id, day);
      if (h.schedule.type === "per_week" && minutes === 0) continue;
      out.push({ habit: h, kind: "duration", minutes, target: minutesTarget(habitOn(h, day)), met: dayMet(h, logs, day) });
      continue;
    }
    if (h.deleted || h.archived || h.schedule.type === "per_week" || !isScheduledOn(h, day) || dayMet(h, logs, day)) continue;
    if (h.kind === "counter") {
      const windows = reminders.filter((r) => !r.deleted && r.target_type === "habit" && r.target === h.id && r.kind === "interval");
      if (windows.length && windows.every((r) => r.window_start != null && minutesOf(r.window_start) > cutoff)) continue;
      out.push({ habit: h, kind: "counter", count: countOn(logs, h.id, day), target: habitOn(h, day).target });
    } else {
      const done = slotsLogged(logs, h.id, day);
      const slots = habitOn(h, day).slots.filter((s) => !done.has(s) && minutesOf(s) <= cutoff);
      if (slots.length) out.push({ habit: h, kind: "slots", slots });
    }
  }
  return out;
}

// ---------- Untimed work ----------

/**
 * Tasks finished on `day` whose time is not counted anywhere yet: no start time, or planned for
 * another day. Tasks that already have an entry on that day (a timer, or an earlier answer) are
 * left out, unless `keepAnswered` is set (to show what was already said).
 */
export function untimedDone(tasks: Task[], day: DateStr, entries: TimeEntry[], keepAnswered = false): Task[] {
  const timed = new Set<string>();
  for (const e of entries) {
    if (e.deleted || !e.task || e.source === "planned") continue;
    if (localPoint(e.start).date !== day) continue;
    if (keepAnswered && e.id === planEntryId(day, e.task)) continue;
    timed.add(e.task);
  }
  return tasks.filter((t) => {
    if (t.deleted || !t.completed_at || toDateStr(new Date(t.completed_at)) !== day) return false;
    if (t.start_time && t.date === day) return false;
    return !timed.has(t.id);
  });
}

/** Minutes of the "added" entry the review stored for an untimed task, if any. */
export function untimedMinutes(taskId: string, day: DateStr, entries: TimeEntry[]): number | null {
  const e = entries.find((x) => x.id === planEntryId(day, taskId) && !x.deleted && x.source === "added");
  if (!e || !e.end) return null;
  return Math.round((Date.parse(e.end) - Date.parse(e.start)) / 60000);
}
