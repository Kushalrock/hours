// Habit progress and streaks. Habits are logged, not completed.

import type { DateStr, Habit, HabitLog } from "./types.ts";
import { addDays, fromDateStr, mondayOf } from "./time.ts";

export function logsOn(logs: HabitLog[], habit: string, day: DateStr): HabitLog[] {
  return logs.filter((l) => !l.deleted && l.habit === habit && l.date === day);
}

export function countOn(logs: HabitLog[], habit: string, day: DateStr): number {
  return logsOn(logs, habit, day).reduce((n, l) => n + l.count, 0);
}

export function slotsLogged(logs: HabitLog[], habit: string, day: DateStr): Set<string> {
  return new Set(logsOn(logs, habit, day).map((l) => l.slot).filter((s): s is string => !!s));
}

export function isScheduledOn(h: Habit, day: DateStr): boolean {
  if (h.schedule.type === "weekdays") return h.schedule.days.includes(fromDateStr(day).getDay());
  return true;
}

export function dayMet(h: Habit, logs: HabitLog[], day: DateStr): boolean {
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
    while (weekMet(monday) && n < 520) { n++; monday = addDays(monday, -7); }
    return n;
  }
  let n = 0;
  let d = today;
  if (dayMet(h, logs, d)) n++;
  d = addDays(d, -1);
  for (let guard = 0; guard < 3650; guard++) {
    if (!isScheduledOn(h, d)) { d = addDays(d, -1); continue; }
    if (!dayMet(h, logs, d)) break;
    n++;
    d = addDays(d, -1);
  }
  return n;
}
