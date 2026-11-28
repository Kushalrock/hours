// Habit progress and streaks. Habits are logged, not completed.

import { decodeTime } from "ulid";
import type { DateStr, Habit, HabitLog } from "./types.ts";
import { addDays, fromDateStr, mondayOf, toDateStr } from "./time.ts";

/**
 * Local date the habit was created, read from the time in its ULID id. Null for ids that are not
 * ULIDs (older imports, tests); such habits are treated as always having existed.
 */
export function habitStartDate(h: Pick<Habit, "id"> & { start_date?: DateStr | null }): DateStr | null {
  if (h.start_date) return h.start_date;
  try {
    const ms = decodeTime(h.id);
    return Number.isFinite(ms) && ms > 0 ? toDateStr(new Date(ms)) : null;
  } catch {
    return null;
  }
}

/** False for days before the habit existed: it is not shown, asked about or counted as missed. */
export function existedOn(h: Pick<Habit, "id"> & { start_date?: DateStr | null }, day: DateStr): boolean {
  const start = habitStartDate(h);
  return !start || day >= start;
}

export function logsOn(logs: HabitLog[], habit: string, day: DateStr): HabitLog[] {
  return logs.filter((l) => !l.deleted && l.habit === habit && l.date === day);
}

export function countOn(logs: HabitLog[], habit: string, day: DateStr): number {
  return logsOn(logs, habit, day).reduce((n, l) => n + l.count, 0);
}

/**
 * Minutes logged on a day ("takes time" habits). Logs without minutes (older logs, or logs made
 * while the habit was another kind) count as 0.
 */
export function minutesOn(logs: HabitLog[], habit: string, day: DateStr): number {
  return logsOn(logs, habit, day).reduce((n, l) => n + (typeof l.minutes === "number" && l.minutes > 0 ? l.minutes : 0), 0);
}

/** Daily minimum in minutes for a "takes time" habit (never below 1). */
export function minutesTarget(h: Pick<Habit, "target">): number {
  return Math.max(1, Math.round(h.target) || 1);
}

/**
 * Progress on a day in the habit's own unit: taps (counter), slots logged (slots) or minutes
 * (duration). `partial` means something was logged but the day is not met yet.
 */
export function progressOn(h: Habit, logs: HabitLog[], day: DateStr): { done: number; target: number; met: boolean; partial: boolean } {
  let done: number;
  let target: number;
  if (h.kind === "slots") {
    done = slotsLogged(logs, h.id, day).size;
    target = h.slots.length;
  } else if (h.kind === "duration") {
    done = minutesOn(logs, h.id, day);
    target = minutesTarget(h);
  } else {
    done = countOn(logs, h.id, day);
    target = h.target;
  }
  const met = dayMet(h, logs, day);
  return { done, target, met, partial: !met && done > 0 };
}

export function slotsLogged(logs: HabitLog[], habit: string, day: DateStr): Set<string> {
  return new Set(logsOn(logs, habit, day).map((l) => l.slot).filter((s): s is string => !!s));
}

/** Scheduled on `day` and already existing then (see existedOn). */
export function isScheduledOn(h: Habit, day: DateStr): boolean {
  if (!existedOn(h, day)) return false;
  if (h.schedule.type === "weekdays") return h.schedule.days.includes(fromDateStr(day).getDay());
  return true;
}

/**
 * Whether the day's target is reached. "Takes time" habits need at least `target` minutes; less is
 * partial progress, which never extends a streak.
 */
export function dayMet(h: Habit, logs: HabitLog[], day: DateStr): boolean {
  if (h.kind === "duration") return minutesOn(logs, h.id, day) >= minutesTarget(h);
  if (h.kind === "slots") {
    const done = slotsLogged(logs, h.id, day);
    return h.slots.length > 0 && h.slots.every((s) => done.has(s));
  }
  return countOn(logs, h.id, day) >= h.target;
}

/** Current streak in days (or weeks for "X per week" habits). Today counts only if already met. */
export function streak(h: Habit, logs: HabitLog[], today: DateStr): number {
  if (h.schedule.type === "per_week") {
    const times = h.schedule.times;
    let n = 0;
    let monday = mondayOf(today);
    const weekMet = (m: DateStr) => {
      let days = 0;
      for (let i = 0; i < 7; i++) if (dayMet(h, logs, addDays(m, i))) days++;
      return days >= times;
    };
    if (weekMet(monday)) n++;
    monday = addDays(monday, -7);
    const start = habitStartDate(h);
    while ((!start || addDays(monday, 6) >= start) && weekMet(monday) && n < 520) { n++; monday = addDays(monday, -7); }
    return n;
  }
  let n = 0;
  let d = today;
  if (dayMet(h, logs, d)) n++;
  d = addDays(d, -1);
  const start = habitStartDate(h);
  for (let guard = 0; guard < 3650; guard++) {
    if (start && d < start) break;
    if (!isScheduledOn(h, d)) { d = addDays(d, -1); continue; }
    if (!dayMet(h, logs, d)) break;
    n++;
    d = addDays(d, -1);
  }
  return n;
}
