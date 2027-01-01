// Reminder planner. Pure: given synced records and a time range, it returns the moments a reminder
// should fire. Every shell (web timers, Tauri, Android exact alarms) schedules from this one list.
//
// Rules (see the brief, "Habits and reminders"):
// - Task, relative: `offset` minutes before the task's start (or its deadline when it has no start).
// - Task, absolute: at `time` (ISO datetime).
// - Task, repeat until done: after the first fire, again every `repeat_every` minutes until the task
//   is completed or snoozed.
// - Habit, interval (counter habits): every `offset` minutes inside the window. With "skip after log"
//   the rhythm restarts from the last log, so logging on time means no nudge. Stops once the day's
//   target is met (unless turned off). Optionally quiet during calendar meetings.
// - Habit, slot (`slot_follow_up`): at each slot not yet logged, plus an optional follow-up
//   `offset` minutes (15 or 30) later if still not logged.
// - Habit, daily (`daily`, "takes time" habits): one fire a day at `window_start`, skipped when
//   the day's minutes are already met (or the week's target, for "X per week" habits). No repeats:
//   the daily review covers the rest.
// - Daily review: one fire a day at `review.time`, skipped once that day is closed. It has no
//   reminder record; its key is `review:<at>` and its target is the date being reviewed.
// - Quiet hours silence everything. A snooze moves the next fire of that reminder.
//
// Wall-clock maths ("09:00 on 27 November") uses the runtime's local zone by default. Pass
// `timeZone` (an IANA name) to plan for another zone, for example on the server, which runs in UTC.

import type { CalendarEvent, DateStr, DayClose, Habit, HabitLog, MeetingLink, Reminder, Settings, Task, TimeStr } from "./types.ts";
import { addDays, formatTime, fromDateStr, minutesOf, mondayOf, toDateStr } from "./time.ts";
import { countOn, dayMet, isScheduledOn, minutesOn, minutesTarget, slotsLogged, weekMet } from "./habits.ts";
import { habitOn, isPausedOn, isTaskPaused } from "./breaks.ts";
import { eventSpanOn, instantOf } from "./events.ts";
import { isHiddenMeeting, type HiddenMeetings } from "./lifecycle.ts";

/**
 * Optional reminder fields beyond the base entity. Records store any field, so these sync like
 * the rest; older records simply lack them and fall back to the defaults below.
 */
export interface ReminderExtras {
  /** Interval reminders: restart the rhythm after each log. Default true. */
  skip_after_log?: boolean;
  /** Interval reminders: stop for the day once the target is met. Default true. */
  stop_when_met?: boolean;
  /** Repeat-until-done task reminders: minutes between repeats. Default 10. */
  repeat_every?: number | null;
  /** ISO datetime. Fires before this are dropped and one fire happens at this moment instead. */
  snoozed_until?: string | null;
}

export type ReminderRule = Reminder & ReminderExtras;

export type ReminderAction = "plus_one" | "took_it" | "done" | "snooze";

export interface PlannedReminder {
  /** Stable per fire: reminder id plus fire time. Use as the notification tag. */
  key: string;
  /** Reminder record id, or REVIEW_REMINDER for the daily review. */
  reminder: string;
  target_type: "task" | "habit" | "review";
  /** Task or habit id, or the date being reviewed (`YYYY-MM-DD`) for the daily review. */
  target: string;
  /** Epoch milliseconds. */
  at: number;
  /** Slot this fire belongs to (slot habits). */
  slot: TimeStr | null;
  title: string;
  body: string;
  actions: ReminderAction[];
}

export interface PlanInput {
  /** Exclusive lower bound, epoch ms. */
  from: number;
  /** Inclusive upper bound, epoch ms. */
  to: number;
  reminders: ReminderRule[];
  tasks: Task[];
  habits: Habit[];
  logs: HabitLog[];
  /** Calendar events, used for "quiet during meetings". */
  events?: CalendarEvent[];
  /** Meeting series and titles hidden from Hours: they never make reminders quiet. */
  hidden?: HiddenMeetings | null;
  /** Meeting links, so a meeting pinned by its own link stays visible even when its series is hidden. */
  links?: MeetingLink[];
  quietHours?: Settings["quiet_hours"];
  /** The daily review notification, or null/undefined for none. See reviewPlan(). */
  review?: ReviewPlan | null;
  /**
   * IANA zone that "local" means for wall-clock times (task dates and times, habit windows and
   * slots, quiet hours, ISO times without an offset). Default: the runtime's own zone.
   */
  timeZone?: string;
}

/** When and whether the daily review notification fires. */
export interface ReviewPlan {
  /** `HH:MM` wall-clock time. */
  time: TimeStr;
  /** Dates already closed (a day_close record exists); no review fire for them. */
  closed: DateStr[];
}

/** Reminder id used for every daily review fire (there is no reminder record behind it). */
export const REVIEW_REMINDER = "review";
export const DEFAULT_REVIEW_TIME = "23:00";

/** The review time from settings, falling back to the default for older records or bad values. */
export function reviewTimeOf(settings: Pick<Settings, "review_time">): TimeStr {
  const t = settings.review_time;
  return t && /^\d{2}:\d{2}$/.test(t) ? t : DEFAULT_REVIEW_TIME;
}

/**
 * The review part of a plan from settings and day closes. Null when the person chose never to be
 * asked (close_day_prompt "never"); both other values mean one notification at the review time.
 */
export function reviewPlan(settings: Pick<Settings, "close_day_prompt" | "review_time">, closes: Pick<DayClose, "date" | "deleted">[]): ReviewPlan | null {
  if (settings.close_day_prompt === "never") return null;
  return { time: reviewTimeOf(settings), closed: closes.filter((c) => !c.deleted).map((c) => c.date) };
}

export const DEFAULT_INTERVAL = 90;
export const DEFAULT_WINDOW: { start: TimeStr; end: TimeStr } = { start: "09:00", end: "21:00" };
export const DEFAULT_REPEAT_EVERY = 10;
export const SNOOZE_MINUTES = 30;
/** Upper bound on fires per reminder per plan, so a bad record cannot flood a device. */
const MAX_FIRES = 200;

const MIN = 60_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock date and minutes since midnight of an instant in a zone (one cached formatter per zone). */
function zonedWall(ms: number, timeZone: string): { date: DateStr; minutes: number } {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
    formatters.set(timeZone, f);
  }
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/**
 * Epoch ms for a local date and minutes since midnight (minutes may exceed a day). Local means the
 * runtime's zone, or `timeZone` when given.
 */
export function localMs(day: DateStr, minutes: number, timeZone?: string): number {
  if (timeZone) {
    const whole = Math.floor(minutes / 1440);
    const rest = minutes - whole * 1440;
    const time = `${String(Math.floor(rest / 60)).padStart(2, "0")}:${String(rest % 60).padStart(2, "0")}`;
    return instantOf(whole ? addDays(day, whole) : day, time, timeZone).getTime();
  }
  const d = fromDateStr(day);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minutes).getTime();
}

function minutesOfDay(ms: number, timeZone?: string): number {
  if (timeZone) return zonedWall(ms, timeZone).minutes;
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
}

/** Local date of an instant (the runtime's zone, or `timeZone` when given). */
function dateOf(ms: number, timeZone?: string): DateStr {
  return timeZone ? zonedWall(ms, timeZone).date : toDateStr(new Date(ms));
}

/**
 * Parses an ISO datetime. One without "Z" or an offset is a wall-clock time: it is read in
 * `timeZone` when given, otherwise in the runtime's zone (as Date.parse does).
 */
function parseIso(s: string, timeZone?: string): number {
  const m = timeZone ? /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(s) : null;
  if (m) return localMs(m[1]!, Number(m[2]) * 60 + Number(m[3]), timeZone);
  return Date.parse(s);
}

/** True when a moment falls inside quiet hours. Handles ranges that cross midnight. */
export function inQuietHours(ms: number, quiet: Settings["quiet_hours"] | undefined, timeZone?: string): boolean {
  if (!quiet) return false;
  const m = minutesOfDay(ms, timeZone);
  const s = minutesOf(quiet.start);
  const e = minutesOf(quiet.end);
  if (s === e) return false;
  return s < e ? m >= s && m < e : m >= s || m < e;
}

function inMeeting(ms: number, events: CalendarEvent[], timeZone?: string): boolean {
  const day = dateOf(ms, timeZone);
  const m = minutesOfDay(ms, timeZone);
  return events.some((e) => {
    if (e.deleted) return false;
    const span = eventSpanOn(e, day);
    return !!span && m >= span.start && m < span.end;
  });
}

/** Spoken duration: "a few minutes", "45 minutes", "an hour", "an hour and a half", "3 hours". */
export function durationWords(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 5) return "a few minutes";
  if (m < 55) return `${m} minutes`;
  const h = Math.floor((m + 5) / 60);
  const rest = m - h * 60;
  const half = rest >= 20 && rest < 45;
  if (h === 1) return half ? "an hour and a half" : rest >= 45 ? "almost two hours" : "an hour";
  return half ? `${h} and a half hours` : `${rest >= 45 ? h + 1 : h} hours`;
}

function lastLogMs(logs: HabitLog[], habit: string, day: DateStr): number | null {
  let last: number | null = null;
  for (const l of logs) {
    if (l.deleted || l.habit !== habit || l.date !== day) continue;
    const t = Date.parse(l.logged_at);
    if (!Number.isNaN(t) && (last == null || t > last)) last = t;
  }
  return last;
}

function weekTargetMet(h: Habit, logs: HabitLog[], day: DateStr): boolean {
  if (h.schedule.type !== "per_week") return false;
  return weekMet(h, logs, mondayOf(day));
}

function daysInRange(from: number, to: number, timeZone?: string): DateStr[] {
  const out: DateStr[] = [];
  let d = dateOf(from, timeZone);
  const last = dateOf(to, timeZone);
  for (let i = 0; i < 400 && d <= last; i++) {
    out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

function taskAnchor(t: Task, timeZone?: string): number | null {
  if (!t.date) return null;
  const time = t.start_time ?? t.due_time;
  if (!time) return null;
  return localMs(t.date, minutesOf(time), timeZone);
}

function planTask(r: ReminderRule, t: Task, input: PlanInput): PlannedReminder[] {
  if (t.completed_at || isTaskPaused(t)) return [];
  let first: number | null = null;
  if (r.kind === "relative") {
    const anchor = taskAnchor(t, input.timeZone);
    if (anchor != null) first = anchor - (r.offset ?? 0) * MIN;
  } else if (r.kind === "absolute" && r.time) {
    const ms = parseIso(r.time, input.timeZone);
    if (!Number.isNaN(ms)) first = ms;
  }
  if (first == null) return [];
  const times = [first];
  if (r.repeat_until_done) {
    const every = Math.max(1, r.repeat_every ?? DEFAULT_REPEAT_EVERY) * MIN;
    for (let at = first + every; at <= input.to && times.length < MAX_FIRES; at += every) times.push(at);
  }
  const when = t.start_time ? `Starts at ${formatTime(t.start_time, true)}` : t.due_time ? `Due by ${formatTime(t.due_time, true)}` : "";
  // An earlier occurrence left open does not nag through a pause either.
  const awake = t.recurrence && t.breaks?.length ? times.filter((at) => !isPausedOn(t, dateOf(at, input.timeZone))) : times;
  return awake.map((at) => ({
    key: `${r.id}:${at}`,
    reminder: r.id,
    target_type: "task" as const,
    target: t.id,
    at,
    slot: null,
    title: t.title,
    body: when,
    actions: ["done", "snooze"] as ReminderAction[],
  }));
}

function counterBody(h: Habit, logs: HabitLog[], day: DateStr, at: number): string {
  const last = lastLogMs(logs, h.id, day);
  const count = countOn(logs, h.id, day);
  const target = habitOn(h, day).target;
  const progress = target > 1 ? `${count} of ${target} so far` : "";
  if (last != null && last < at) return `${cap(durationWords((at - last) / MIN))} since you last logged ${h.name.toLowerCase()}`;
  return progress || `Nothing logged yet today`;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function planInterval(r: ReminderRule, h: Habit, input: PlanInput): PlannedReminder[] {
  if (h.kind !== "counter") return [];
  const every = Math.max(5, r.offset ?? DEFAULT_INTERVAL);
  const ws = minutesOf(r.window_start ?? DEFAULT_WINDOW.start);
  let we = minutesOf(r.window_end ?? DEFAULT_WINDOW.end);
  if (we <= ws) we += 1440;
  const skipAfterLog = r.skip_after_log ?? true;
  const stopWhenMet = r.stop_when_met ?? true;
  const out: PlannedReminder[] = [];
  // Start a day early so a window that crosses midnight is covered.
  for (const day of daysInRange(input.from - 1440 * MIN, input.to, input.timeZone)) {
    if (!isScheduledOn(h, day)) continue;
    if (stopWhenMet && (dayMet(h, input.logs, day) || weekTargetMet(h, input.logs, day))) continue;
    const start = localMs(day, ws, input.timeZone);
    const end = localMs(day, we, input.timeZone);
    const last = skipAfterLog ? lastLogMs(input.logs, h.id, day) : null;
    // With "skip after log" the rhythm restarts at the last log; otherwise it is a fixed grid.
    let at = last != null && last >= start ? last + every * MIN : start;
    for (let n = 0; at <= end && n < MAX_FIRES; at += every * MIN, n++) {
      if (at <= input.from || at > input.to) continue;
      out.push({
        key: `${r.id}:${at}`,
        reminder: r.id,
        target_type: "habit",
        target: h.id,
        at,
        slot: null,
        title: h.name,
        body: counterBody(h, input.logs, day, at),
        actions: ["plus_one", "snooze"],
      });
    }
  }
  return out;
}

function planSlots(r: ReminderRule, h: Habit, input: PlanInput): PlannedReminder[] {
  if (h.kind !== "slots") return [];
  const follow = r.offset && r.offset > 0 ? r.offset : 0;
  const out: PlannedReminder[] = [];
  for (const day of daysInRange(input.from - 1440 * MIN, input.to, input.timeZone)) {
    if (!isScheduledOn(h, day)) continue;
    if (weekTargetMet(h, input.logs, day)) continue;
    const done = slotsLogged(input.logs, h.id, day);
    for (const slot of habitOn(h, day).slots) {
      if (done.has(slot)) continue;
      const base = localMs(day, minutesOf(slot), input.timeZone);
      const times = follow ? [base, base + follow * MIN] : [base];
      times.forEach((at, i) => {
        if (at <= input.from || at > input.to) return;
        out.push({
          key: `${r.id}:${at}`,
          reminder: r.id,
          target_type: "habit",
          target: h.id,
          at,
          slot,
          title: h.name,
          body: i === 0 ? `Time for ${h.name.toLowerCase()}` : `${h.name} is not logged yet`,
          actions: ["took_it", "snooze"],
        });
      });
    }
  }
  return out;
}

function durationBody(h: Habit, logs: HabitLog[], day: DateStr): string {
  const done = minutesOn(logs, h.id, day);
  const target = minutesTarget(habitOn(h, day));
  return done > 0 ? `${done} of ${target} minutes so far` : `${target} minutes today`;
}

function planDaily(r: ReminderRule, h: Habit, input: PlanInput): PlannedReminder[] {
  if (h.kind !== "duration" || !r.window_start || !/^\d{2}:\d{2}$/.test(r.window_start)) return [];
  const out: PlannedReminder[] = [];
  for (const day of daysInRange(input.from, input.to, input.timeZone)) {
    if (!isScheduledOn(h, day)) continue;
    if (dayMet(h, input.logs, day) || weekTargetMet(h, input.logs, day)) continue;
    const at = localMs(day, minutesOf(r.window_start), input.timeZone);
    if (at <= input.from || at > input.to) continue;
    out.push({
      key: `${r.id}:${at}`,
      reminder: r.id,
      target_type: "habit",
      target: h.id,
      at,
      slot: null,
      title: h.name,
      body: durationBody(h, input.logs, day),
      actions: ["snooze"],
    });
  }
  return out;
}

function planReview(review: ReviewPlan, input: PlanInput): PlannedReminder[] {
  const closed = new Set(review.closed);
  const out: PlannedReminder[] = [];
  for (const day of daysInRange(input.from, input.to, input.timeZone)) {
    if (closed.has(day)) continue;
    const at = localMs(day, minutesOf(review.time), input.timeZone);
    if (at <= input.from || at > input.to || inQuietHours(at, input.quietHours, input.timeZone)) continue;
    out.push({
      key: `${REVIEW_REMINDER}:${at}`,
      reminder: REVIEW_REMINDER,
      target_type: "review",
      target: day,
      at,
      slot: null,
      title: "Review your day",
      body: "A minute to set what really happened.",
      actions: [],
    });
  }
  return out;
}

/**
 * Every reminder fire in (from, to], sorted by time. Fires for finished tasks, met habits,
 * logged slots and quiet hours are left out.
 */
export function planReminders(input: PlanInput): PlannedReminder[] {
  const tasks = new Map(input.tasks.filter((t) => !t.deleted).map((t) => [t.id, t]));
  const habits = new Map(input.habits.filter((h) => !h.deleted && !h.archived).map((h) => [h.id, h]));
  const links = input.links ?? [];
  const events = (input.events ?? []).filter((e) => !isHiddenMeeting(e, input.hidden, links));
  const out: PlannedReminder[] = [];

  for (const r of input.reminders) {
    if (r.deleted) continue;
    let fires: PlannedReminder[] = [];
    if (r.target_type === "task") {
      const t = tasks.get(r.target);
      if (t && (r.kind === "relative" || r.kind === "absolute")) fires = planTask(r, t, input);
    } else {
      const h = habits.get(r.target);
      if (h && r.kind === "interval") fires = planInterval(r, h, input);
      else if (h && r.kind === "slot_follow_up") fires = planSlots(r, h, input);
      else if (h && r.kind === "daily") fires = planDaily(r, h, input);
    }
    if (r.kind === "interval" && r.quiet_in_meetings) fires = fires.filter((f) => !inMeeting(f.at, events, input.timeZone));

    // A snooze drops fires before it ends and fires once when it ends.
    const until = r.snoozed_until ? parseIso(r.snoozed_until, input.timeZone) : NaN;
    if (!Number.isNaN(until) && until > input.from) {
      fires = fires.filter((f) => f.at > until);
      if (until <= input.to) {
        const sample = sampleFor(r, input, tasks, habits, until);
        if (sample) fires.unshift(sample);
      }
    }
    out.push(...fires.filter((f) => f.at > input.from && f.at <= input.to && !inQuietHours(f.at, input.quietHours, input.timeZone)));
  }
  if (input.review) out.push(...planReview(input.review, input));
  return out.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
}

/** A fire used as the template for a snooze when the snooze replaced every fire in range. */
function sampleFor(r: ReminderRule, input: PlanInput, tasks: Map<string, Task>, habits: Map<string, Habit>, until: number): PlannedReminder | undefined {
  const key = `${r.id}:${until}`;
  if (r.target_type === "task") {
    const t = tasks.get(r.target);
    if (!t || t.completed_at || isTaskPaused(t) || (t.recurrence && isPausedOn(t, dateOf(until, input.timeZone)))) return undefined;
    return { key, reminder: r.id, target_type: "task", target: t.id, at: until, slot: null, title: t.title, body: "Snoozed reminder", actions: ["done", "snooze"] };
  }
  const h = habits.get(r.target);
  if (!h) return undefined;
  const day = dateOf(until, input.timeZone);
  if (isPausedOn(h, day)) return undefined;
  if (h.kind === "slots") {
    const done = slotsLogged(input.logs, h.id, day);
    const slot = habitOn(h, day).slots.find((s) => !done.has(s) && localMs(day, minutesOf(s), input.timeZone) <= until) ?? null;
    if (!slot) return undefined;
    return { key, reminder: r.id, target_type: "habit", target: h.id, at: until, slot, title: h.name, body: `${h.name} is not logged yet`, actions: ["took_it", "snooze"] };
  }
  if (h.kind === "duration") {
    if (dayMet(h, input.logs, day)) return undefined;
    return { key, reminder: r.id, target_type: "habit", target: h.id, at: until, slot: null, title: h.name, body: durationBody(h, input.logs, day), actions: ["snooze"] };
  }
  if (dayMet(h, input.logs, day) && (r.stop_when_met ?? true)) return undefined;
  return { key, reminder: r.id, target_type: "habit", target: h.id, at: until, slot: null, title: h.name, body: counterBody(h, input.logs, day, until), actions: ["plus_one", "snooze"] };
}

/**
 * Whether a fired reminder still asks for something: the task is open, the slot is not logged,
 * the counter habit has had no log since the fire (and is not yet met), or the reviewed day is
 * not closed yet (`closed` lists closed dates).
 */
export function stillDue(f: PlannedReminder, tasks: Task[], habits: Habit[], logs: HabitLog[], timeZone?: string, closed: DateStr[] = []): boolean {
  if (f.target_type === "review") return !closed.includes(f.target);
  if (f.target_type === "task") {
    const t = tasks.find((x) => x.id === f.target);
    return !!t && !t.deleted && !t.completed_at && !isTaskPaused(t) && !(t.recurrence && isPausedOn(t, dateOf(f.at, timeZone)));
  }
  const h = habits.find((x) => x.id === f.target);
  if (!h || h.deleted || h.archived) return false;
  const day = dateOf(f.at, timeZone);
  if (isPausedOn(h, day)) return false;
  if (f.slot && !habitOn(h, day).slots.includes(f.slot)) return false;
  if (f.slot) return !slotsLogged(logs, h.id, day).has(f.slot);
  if (dayMet(h, logs, day)) return false;
  // "Takes time" habits: still due until the day's minutes are met, even after a partial log.
  if (h.kind === "duration") return true;
  const last = lastLogMs(logs, h.id, day);
  return last == null || last < f.at;
}
