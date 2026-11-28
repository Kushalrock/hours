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
