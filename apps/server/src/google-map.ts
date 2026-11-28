// Pure mapping between Google Calendar events and Hours records, and the decisions the sync makes.
// No network or database access here, so every rule can be unit tested.

import { createHash } from "node:crypto";
import { addDays, minutesOf, timeFromMinutes, type CalendarEvent, type DateStr, type Settings, type Task, type TimeStr } from "@hours/shared";

export interface GEventTime {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}

export interface GEvent {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  start?: GEventTime;
  end?: GEventTime;
  /** RFC 3339 time of the last change in Google. */
  updated?: string;
  extendedProperties?: { private?: Record<string, string>; shared?: Record<string, string> };
  /** Set on every occurrence of a recurring event (including moved ones): the series' event id. */
  recurringEventId?: string;
  organizer?: { email?: string; self?: boolean };
  attendees?: GAttendee[];
}

export interface GAttendee {
  email?: string;
  /** True for the attendee entry that is the calendar's owner (you). */
  self?: boolean;
  responseStatus?: string;
}

const RESPONSES = ["accepted", "declined", "tentative", "needsAction"] as const;

/**
 * Your answer to a Google invitation. Null when the event has no guests or you organised it (your own event),
 * or when you are not among the attendees.
 */
export function responseStatus(ev: GEvent): CalendarEvent["response_status"] {
  if (!ev.attendees?.length || ev.organizer?.self) return null;
  const me = ev.attendees.find((a) => a.self);
  const r = me?.responseStatus;
  return (RESPONSES as readonly string[]).includes(r ?? "") ? (r as NonNullable<CalendarEvent["response_status"]>) : null;
}

/** What Hours wrote to (or last saw in) Google for a task's event. Times are local to the account zone. */
export interface EventSnapshot {
  summary: string;
  description: string;
  /** `YYYY-MM-DDTHH:MM` */
  start: string;
  end: string;
  /** Zone `start`/`end` are written in. Missing on older links (the account's zone was used). */
  tz?: string;
}

/** The zone name if the runtime knows it, else null (guards against bad values in synced settings). */
export function validZone(tz: string | null | undefined): string | null {
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

export interface TaskEventLink {
  calendar_id: string;
  google_event_id: string;
  snapshot: EventSnapshot;
}

export const DONE_PREFIX = "Done: ";
export const TASK_ID_PROPERTY = "hours_task_id";

/** Stable record id for a Google event in one calendar. Google ids can be long; ours must be at most 64 chars. */
export function eventRecordId(calendarId: string, googleEventId: string): string {
  return `ev_${createHash("sha256").update(`${calendarId}\n${googleEventId}`).digest("hex").slice(0, 40)}`;
}

/** Stable calendar record id for a Google calendar under one account. */
export function calendarRecordId(accountId: string, googleCalendarId: string): string {
  return `cal_${createHash("sha256").update(`${accountId}\n${googleCalendarId}`).digest("hex").slice(0, 40)}`;
}

/** Local date and time of an instant in `timeZone`. */
export function localParts(instant: Date, timeZone: string): { date: DateStr; time: TimeStr } {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const p = Object.fromEntries(f.formatToParts(instant).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export function todayIn(timeZone: string, now = new Date()): DateStr {
  return localParts(now, timeZone).date;
}

/** Local `YYYY-MM-DDTHH:MM` of a timed Google event boundary, or null for all-day boundaries. */
export function localStamp(t: GEventTime | undefined, timeZone: string): string | null {
  if (!t?.dateTime) return null;
  const { date, time } = localParts(new Date(t.dateTime), timeZone);
  return `${date}T${time}`;
}

/** Google event → `event` record fields. Null when the event is cancelled or has no usable start. */
export function eventToRecord(ev: GEvent, calendarId: string, timeZone: string): Omit<CalendarEvent, "id" | "updated_at"> | null {
  if (ev.status === "cancelled" || !ev.start) return null;
  const base = {
    deleted: false,
    calendar: calendarId,
    google_event_id: ev.id,
    title: ev.summary?.trim() || "Untitled event",
    owned_by_hours: !!ev.extendedProperties?.private?.[TASK_ID_PROPERTY],
    start_at: null as string | null,
    end_at: null as string | null,
    recurring_event_id: ev.recurringEventId ?? null,
    response_status: responseStatus(ev),
  };
  if (ev.start.date) {
    // Google's all-day end date is exclusive: a one-day event ends the next day.
    const last = ev.end?.date ? addDays(ev.end.date, -1) : ev.start.date;
    return { ...base, date: ev.start.date, end_date: last > ev.start.date ? last : null, start_time: null, end_time: null, all_day: true };
  }
  const s = localStamp(ev.start, timeZone);
  if (!s) return null;
  const e = localStamp(ev.end, timeZone) ?? s;
  const [sd, st] = s.split("T") as [string, string];
  const [ed, et] = e.split("T") as [string, string];
  // Events running past midnight keep their real end; views show them on every day they cover.
  // Exact instants let every device show the meeting in its own time zone (travel).
  const startAt = new Date(ev.start.dateTime!).toISOString();
  const endAt = ev.end?.dateTime ? new Date(ev.end.dateTime).toISOString() : startAt;
  return { ...base, date: sd, end_date: ed > sd ? ed : null, start_time: st, end_time: et, all_day: false, start_at: startAt, end_at: endAt };
}

/** Fields of an `event` record that differ from what is stored (empty when nothing changed). */
export function changedFields(stored: Record<string, unknown> | undefined, next: Record<string, unknown>): Record<string, unknown> {
  if (!stored || stored.deleted === true) return { ...next, deleted: false };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(next)) {
    if (JSON.stringify(stored[k]) !== JSON.stringify(v)) out[k] = v;
  }
  return out;
}

function addMinutesStamp(date: DateStr, time: TimeStr, minutes: number): string {
  const total = minutesOf(time) + minutes;
  const days = Math.floor(total / 1440);
  return `${addDays(date, days)}T${timeFromMinutes(total)}`;
}

function stampMinutes(a: string, b: string): number {
  const toMs = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16));
  return Math.round((toMs(b) - toMs(a)) / 60_000);
}

/** The event Hours wants in Google for a scheduled task. */
export function taskSnapshot(t: Task, settings: Pick<Settings, "completed_event" | "default_duration" | "time_zone">): EventSnapshot | null {
  if (!t.date || !t.start_time) return null;
  const duration = t.duration && t.duration > 0 ? t.duration : settings.default_duration > 0 ? settings.default_duration : 30;
  const done = !!t.completed_at && settings.completed_event === "mark_done";
  return {
    summary: (done ? DONE_PREFIX : "") + t.title,
    description: t.notes ?? "",
    start: `${t.date}T${t.start_time}`,
    end: addMinutesStamp(t.date, t.start_time, duration),
    // A task's own zone wins (it shifts when you travel); floating tasks use the zone you are in now.
    ...(validZone(t.time_zone) ? { tz: t.time_zone! } : validZone(settings.time_zone) ? { tz: settings.time_zone! } : {}),
  };
}

/** Snapshot of a timed Google event as seen by Hours. Null for all-day events. */
export function eventSnapshot(ev: GEvent, timeZone: string): EventSnapshot | null {
  const start = localStamp(ev.start, timeZone);
  const end = localStamp(ev.end, timeZone);
  if (!start || !end) return null;
  return { summary: ev.summary ?? "", description: ev.description ?? "", start, end };
}

export function sameSnapshot(a: EventSnapshot, b: EventSnapshot): boolean {
  const sameZone = !a.tz || !b.tz || a.tz === b.tz;
  return a.summary === b.summary && a.description === b.description && a.start === b.start && a.end === b.end && sameZone;
}

/** Request body for creating or updating a task's event. */
export function eventBody(s: EventSnapshot, taskId: string, timeZone: string) {
  return {
    summary: s.summary,
    description: s.description,
    start: { dateTime: `${s.start}:00`, timeZone: s.tz ?? timeZone },
    end: { dateTime: `${s.end}:00`, timeZone: s.tz ?? timeZone },
    extendedProperties: { private: { [TASK_ID_PROPERTY]: taskId } },
  };
}

export type PushPlan =
  | { kind: "none" }
  | { kind: "create"; calendar: string; snapshot: EventSnapshot }
  | { kind: "update"; calendar: string; eventId: string; snapshot: EventSnapshot }
  | { kind: "delete"; calendar: string; eventId: string }
  | { kind: "move"; from: string; eventId: string; to: string; snapshot: EventSnapshot };

/**
 * What to do in Google for one task.
 * `wanted` is shouldSync(); `target` is targetCalendar(). Only events in `link` (ones Hours created) are touched.
 */
export function planTaskPush(
  t: Task,
  wanted: boolean,
  target: string | null,
  link: TaskEventLink | undefined,
  settings: Pick<Settings, "completed_event" | "default_duration" | "time_zone">,
): PushPlan {
  const snapshot = taskSnapshot(t, settings);
  const removeOnDone = !!t.completed_at && settings.completed_event === "delete";
  const keep = !t.deleted && wanted && !!target && !!snapshot && !removeOnDone;
  if (!keep) return link ? { kind: "delete", calendar: link.calendar_id, eventId: link.google_event_id } : { kind: "none" };
  if (!link) return { kind: "create", calendar: target!, snapshot: snapshot! };
  if (link.calendar_id !== target) return { kind: "move", from: link.calendar_id, eventId: link.google_event_id, to: target!, snapshot: snapshot! };
  if (!sameSnapshot(link.snapshot, snapshot!)) return { kind: "update", calendar: target!, eventId: link.google_event_id, snapshot: snapshot! };
  return { kind: "none" };
}

/**
 * An Hours-owned event changed in Google. Decide whose time wins.
 * - Google moved or resized it and the task's time is unchanged since the last sync: Google wins.
 * - Both changed: the later change wins (Google `updated` vs the task's time-field clocks).
 * - Google did not change the time: nothing to do (title or notes edits in Google are not pulled back).
 */
export function decideTimeChange(input: {
  last: EventSnapshot;
  google: EventSnapshot;
  googleUpdatedMs: number;
  task: EventSnapshot | null;
  taskChangedMs: number;
}): "google" | "hours" | "none" {
  const { last, google, task } = input;
  const googleMoved = google.start !== last.start || google.end !== last.end;
  if (!googleMoved) return "none";
  const hoursMoved = !task || task.start !== last.start || task.end !== last.end;
  if (!hoursMoved) return "google";
  return input.googleUpdatedMs > input.taskChangedMs ? "google" : "hours";
}

/** Task fields after the event was moved or resized in Google. */
export function taskTimeFromSnapshot(s: EventSnapshot): Pick<Task, "date" | "start_time" | "duration"> {
  return { date: s.start.slice(0, 10), start_time: s.start.slice(11, 16), duration: Math.max(5, stampMinutes(s.start, s.end)) };
}

/** Task fields after its event was deleted in Google: back to Today, anytime. The task is not deleted. */
export function unscheduledFields(today: DateStr): Pick<Task, "date" | "start_time" | "google_event_id"> {
  return { date: today, start_time: null, google_event_id: null };
}

export interface CalendarChoice {
  id: string;
  google_id: string;
  account: string;
  sync_mode: string;
  deleted?: boolean;
}

const takesTasks = (c: CalendarChoice | undefined) => !!c && !c.deleted && (c.sync_mode === "two_way" || c.sync_mode === "to_google");

/**
 * The calendar new tasks should default to, or null to leave settings alone.
 * A current choice that still exists and can take tasks is never replaced. Otherwise: an account's primary
 * calendar (its id is the account email) when it can take tasks, else the first calendar that can.
 */
export function pickDefaultCalendar(
  current: string | null | undefined,
  calendars: CalendarChoice[],
  accounts: { account_id: string; email: string }[],
): string | null {
  if (current && takesTasks(calendars.find((c) => c.id === current))) return null;
  for (const a of accounts) {
    const primary = calendars.find((c) => c.account === a.account_id && c.google_id.toLowerCase() === a.email.toLowerCase());
    if (takesTasks(primary)) return primary!.id;
  }
  const first = calendars.filter(takesTasks).sort((a, b) => a.id.localeCompare(b.id))[0];
  return first && first.id !== current ? first.id : null;
}

/** Physical milliseconds of an HLC string (`<13 digit ms>-...`). */
export function hlcMs(h: string | undefined): number {
  return h ? Number(h.slice(0, 13)) || 0 : 0;
}
