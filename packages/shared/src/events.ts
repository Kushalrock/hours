// Calendar events that run past midnight or span several days. An event has a first day (`date`),
// an optional last day (`end_date`), and times on those days. These helpers give the part of an
// event that falls on one day, so every view shows it on every day it covers.

import type { CalendarEvent, DateStr } from "./types.ts";
import { addDays, minutesOf } from "./time.ts";

type EventDays = Pick<CalendarEvent, "date" | "end_date" | "start_time" | "end_time" | "all_day">;

/** Last day the event covers (inclusive). */
export function eventLastDay(e: EventDays): DateStr {
  if (!e.end_date || e.end_date < e.date) return e.date;
  // A timed event ending exactly at midnight does not cover its end day.
  if (!e.all_day && e.end_date > e.date && e.end_time != null && minutesOf(e.end_time) === 0) return addDays(e.end_date, -1);
  return e.end_date;
}

export function eventCoversDay(e: EventDays, day: DateStr): boolean {
  return day >= e.date && day <= eventLastDay(e);
}

/**
 * Minutes since midnight that a timed event occupies on `day`, or null when it is all-day,
 * doesn't cover the day, or has no length there. A middle day of a long event is 0–1440.
 */
export function eventSpanOn(e: EventDays, day: DateStr): { start: number; end: number } | null {
  if (e.all_day || !e.start_time || !eventCoversDay(e, day)) return null;
  const lastDay = e.end_date && e.end_date > e.date ? e.end_date : e.date;
  const start = day === e.date ? minutesOf(e.start_time) : 0;
  let end: number;
  if (day === lastDay) end = e.end_time != null ? minutesOf(e.end_time) : start + 30;
  else end = 1440;
  if (day === e.date && day === lastDay && end <= start) end = Math.min(1440, start + 30);
  return end > start ? { start, end } : null;
}

/** Every day an event covers within [from, to], with its span on that day (null span for all-day). */
export function eventDays(e: EventDays, from: DateStr, to: DateStr): { date: DateStr; span: { start: number; end: number } | null }[] {
  const out: { date: DateStr; span: { start: number; end: number } | null }[] = [];
  let d = e.date > from ? e.date : from;
  const last = eventLastDay(e) < to ? eventLastDay(e) : to;
  for (let guard = 0; d <= last && guard < 400; guard++, d = addDays(d, 1)) {
    if (e.all_day) out.push({ date: d, span: null });
    else {
      const span = eventSpanOn(e, d);
      if (span) out.push({ date: d, span });
    }
  }
  return out;
}

/** "Day 2 of 3" style position for multi-day events, or null for one-day events. */
export function eventDayPosition(e: EventDays, day: DateStr): { index: number; total: number } | null {
  const last = eventLastDay(e);
  if (last === e.date) return null;
  const toMs = (s: DateStr) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const total = Math.round((toMs(last) - toMs(e.date)) / 86_400_000) + 1;
  const index = Math.round((toMs(day) - toMs(e.date)) / 86_400_000) + 1;
  return { index, total };
}

/** Local date and time of an instant in a time zone (the device's own zone when `timeZone` is omitted). */
export function zonedParts(instant: Date, timeZone?: string): { date: DateStr; time: string } {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const p = Object.fromEntries(f.formatToParts(instant).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** The current zone of this device, e.g. "Asia/Tokyo". */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** The runtime's canonical name for a zone, so aliases compare equal (Asia/Calcutta = Asia/Kolkata). */
export function canonicalZone(tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return tz;
  }
}

/** Minutes east of UTC for a zone at an instant. */
function offsetAt(tz: string, at: Date): number {
  const p = zonedParts(at, tz);
  const local = Date.UTC(+p.date.slice(0, 4), +p.date.slice(5, 7) - 1, +p.date.slice(8, 10), +p.time.slice(0, 2), +p.time.slice(3, 5));
  return Math.round((local - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
}

/**
 * True when two zone names are the same zone for display: equal names, aliases the runtime
 * canonicalises (Asia/Calcutta = Asia/Kolkata), or the same UTC offset now and across the year.
 */
export function sameZone(a: string, b: string): boolean {
  if (a === b || canonicalZone(a) === canonicalZone(b)) return true;
  try {
    const y = new Date().getUTCFullYear();
    return [new Date(), new Date(Date.UTC(y, 0, 15)), new Date(Date.UTC(y, 6, 15))].every((d) => offsetAt(a, d) === offsetAt(b, d));
  } catch {
    return false;
  }
}

const RENAMED: Record<string, string> = { Calcutta: "Kolkata", Saigon: "Ho Chi Minh", Kiev: "Kyiv", Rangoon: "Yangon", Katmandu: "Kathmandu" };

/** "Asia/Tokyo" → "Tokyo", "America/New_York" → "New York". */
export function zoneCity(timeZone: string): string {
  const city = (timeZone.split("/").pop() ?? timeZone).replace(/_/g, " ");
  return RENAMED[city] ?? city;
}

/**
 * A timed event's date and times in `timeZone` (device zone by default), from its exact instants.
 * Events without instants (older records, all-day events) are returned unchanged.
 */
export function localizeEvent<T extends Pick<CalendarEvent, "date" | "end_date" | "start_time" | "end_time" | "all_day" | "start_at" | "end_at">>(e: T, timeZone?: string): T {
  if (e.all_day || !e.start_at) return e;
  const s = zonedParts(new Date(e.start_at), timeZone);
  const end = e.end_at ? zonedParts(new Date(e.end_at), timeZone) : s;
  return { ...e, date: s.date, start_time: s.time, end_date: end.date > s.date ? end.date : null, end_time: end.time };
}

/** Wall-clock date and time in `timeZone` → the exact instant. */
export function instantOf(date: DateStr, time: string, timeZone: string): Date {
  // Start from the time as if it were UTC, then correct by the zone's offset at that moment (twice, for DST edges).
  const asUtc = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), +time.slice(0, 2), +time.slice(3, 5));
  let t = asUtc;
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(new Date(t), timeZone);
    const shown = Date.UTC(+p.date.slice(0, 4), +p.date.slice(5, 7) - 1, +p.date.slice(8, 10), +p.time.slice(0, 2), +p.time.slice(3, 5));
    t += asUtc - shown;
  }
  return new Date(t);
}

type ZonedTask = { date: DateStr | null; start_time: string | null; due_time: string | null; time_zone?: string | null };

/**
 * A task's date and times in `timeZone` (device zone by default). Tasks with a zone shift when you
 * travel; floating tasks (no zone) and undated tasks are returned unchanged.
 */
export function localizeTask<T extends ZonedTask>(t: T, timeZone?: string): T {
  const from = t.time_zone;
  if (!from || !t.date || (!t.start_time && !t.due_time)) return t;
  const to = timeZone ?? deviceTimeZone();
  if (sameZone(from, to)) return t;
  const anchor = t.start_time ?? t.due_time!;
  const moved = zonedParts(instantOf(t.date, anchor, from), to);
  const out = { ...t, date: moved.date };
  if (t.start_time) out.start_time = moved.time;
  if (t.due_time) out.due_time = t.start_time ? zonedParts(instantOf(t.date, t.due_time, from), to).time : moved.time;
  return out;
}

