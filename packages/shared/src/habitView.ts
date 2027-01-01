// Habit wording and history for the Habits list, habit detail and Review: schedule and target in
// words, best streak, and a month of dots.

import type { DateStr, Habit, HabitLog } from "./types.ts";
import { addDays, formatTime, fromDateStr, mondayOf, numberWord, toDateStr } from "./time.ts";
import { countOn, dayMet, isScheduledOn, logsOn, minutesOn, minutesTarget, weekMet } from "./habits.ts";
import { isPausedOn, weekTarget } from "./breaks.ts";

const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Every day", "Mon, Wed, Fri", "Weekdays", "3 times a week". */
export function describeSchedule(h: Pick<Habit, "schedule">, study = false): string {
  const s = h.schedule;
  if (s.type === "daily") return "Every day";
  if (s.type === "per_week") {
    const n = study ? numberWord(s.times) : String(s.times);
    return s.times === 1 ? "Once a week" : s.times === 2 ? "Twice a week" : `${cap(n)} times a week`;
  }
  const days = [...s.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  if (days.length === 7) return "Every day";
  if (days.length === 5 && [1, 2, 3, 4, 5].every((d) => days.includes(d))) return "Weekdays";
  if (days.length === 2 && days.includes(0) && days.includes(6)) return "Weekends";
  return days.map((d) => SHORT_DAYS[d]).join(", ");
}

/** "20 minutes", "1 hour", "1 h 30 m": a habit's minutes in calm words. */
export function minutesWords(min: number, study = false): string {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${study && m <= 20 ? numberWord(m) : m} ${m === 1 ? "minute" : "minutes"}`;
  if (m % 60 === 0) {
    const h = m / 60;
    return `${study ? numberWord(h) : h} ${h === 1 ? "hour" : "hours"}`;
  }
  return `${Math.floor(m / 60)} h ${m % 60} m`;
}

/** "Eight a day", "Once a day", "At 9 am, 2 pm and 9 pm", "20 minutes a day". */
export function describeTarget(h: Pick<Habit, "kind" | "target" | "slots">, study = false): string {
  if (h.kind === "duration") return `${cap(minutesWords(minutesTarget(h), study))} a day`;
  if (h.kind === "slots") {
    const times = h.slots.map((s) => formatTime(s, true));
    if (!times.length) return "No times set";
    const list = times.length === 1 ? times[0] : `${times.slice(0, -1).join(", ")} and ${times[times.length - 1]}`;
    return `At ${list}`;
  }
  if (h.target <= 1) return "Once a day";
  return `${cap(study || h.target <= 20 ? numberWord(h.target) : String(h.target))} a day`;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function firstLogDate(logs: HabitLog[], habit: string): DateStr | null {
  let first: DateStr | null = null;
  for (const l of logs) if (!l.deleted && l.habit === habit && (first == null || l.date < first)) first = l.date;
  return first;
}

/** Longest run ever, in days (or weeks for "X times a week" habits). */
export function bestStreak(h: Habit, logs: HabitLog[], today: DateStr): number {
  const first = firstLogDate(logs, h.id);
  if (!first) return 0;
  let best = 0;
  let run = 0;
  if (h.schedule.type === "per_week") {
    for (let m = mondayOf(first); m <= today; m = addDays(m, 7)) {
      if (weekMet(h, logs, m)) best = Math.max(best, ++run);
      else if (!weekTarget(h, m).paused) run = 0;
    }
    return best;
  }
  for (let d = first; d <= today; d = addDays(d, 1)) {
    if (!isScheduledOn(h, d)) {
      if (isPausedOn(h, d) && dayMet(h, logs, d)) best = Math.max(best, ++run);
      continue;
    }
    if (dayMet(h, logs, d)) best = Math.max(best, ++run);
    else if (d !== today) run = 0;
  }
  return best;
}

export type DayState = "met" | "partly" | "missed" | "off" | "paused" | "future";

export interface MonthCell {
  date: DateStr;
  day: number;
  state: DayState;
  today: boolean;
}

/** Cells for one month, Monday first. Leading nulls pad the first week. */
export function monthCells(h: Habit, logs: HabitLog[], anyDayInMonth: DateStr, today: DateStr): (MonthCell | null)[] {
  const d0 = fromDateStr(anyDayInMonth);
  const first = toDateStr(new Date(d0.getFullYear(), d0.getMonth(), 1));
  const lead = (fromDateStr(first).getDay() + 6) % 7;
  const out: (MonthCell | null)[] = Array.from({ length: lead }, () => null);
  for (let d = first; fromDateStr(d).getMonth() === d0.getMonth(); d = addDays(d, 1)) {
    out.push({ date: d, day: fromDateStr(d).getDate(), state: dayState(h, logs, d, today), today: d === today });
  }
  return out;
}

export function dayState(h: Habit, logs: HabitLog[], day: DateStr, today: DateStr): DayState {
  if (day > today) return "future";
  if (dayMet(h, logs, day)) return "met";
  if (h.kind === "duration") {
    if (minutesOn(logs, h.id, day) > 0) return "partly";
  } else if (logsOn(logs, h.id, day).length > 0 && countOn(logs, h.id, day) > 0) return "partly";
  if (isPausedOn(h, day)) return "paused";
  if (!isScheduledOn(h, day) || h.schedule.type === "per_week") return "off";
  return "missed";
}
