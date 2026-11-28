// Endings: finishing projects, retiring categories and hiding meeting series from Hours.
// Pure rules shared by the web app, the server (reminders) and tests. Nothing here touches Google:
// hiding a meeting only changes what Hours shows; the meeting itself stays exactly as it is.

import { linkFor, linkKind, sameTitle } from "./meetings.ts";
import { addDays } from "./time.ts";
import type { Calendar, CalendarEvent, DateStr, MeetingLink, Project, Settings, Task } from "./types.ts";

/* ---------- Hidden meetings ---------- */

export type HiddenTitle = { calendar: string; title: string };
export type HiddenMeetings = Pick<Settings, "hidden_series" | "hidden_titles">;

type EventKey = Pick<CalendarEvent, "google_event_id" | "calendar" | "title"> & { recurring_event_id?: string | null };
type LinkKey = Pick<MeetingLink, "google_event_id" | "calendar" | "deleted" | "project"> & { series_id?: string | null; match_title?: string | null };

/**
 * Whether Hours should leave this meeting out: its Google series is hidden, or its title is hidden on
 * its calendar. A meeting with its own single-meeting link stays visible, because finishing a project
 * pins its past meetings that way so their hours are kept.
 */
export function isHiddenMeeting(event: EventKey, hidden: HiddenMeetings | null | undefined, links: readonly LinkKey[] = []): boolean {
  if (!hidden) return false;
  const series = !!event.recurring_event_id && (hidden.hidden_series ?? []).includes(event.recurring_event_id);
  const titled = !series && (hidden.hidden_titles ?? []).some((h) => h.calendar === event.calendar && sameTitle(h.title, event.title));
  if (!series && !titled) return false;
  const link = links.length ? linkFor(event, links) : null;
  return !(link && linkKind(link) === "single");
}

/** The hidden series list with `id` added once. */
export function withHiddenSeries(list: readonly string[] | null | undefined, id: string): string[] {
  const out = [...(list ?? [])];
  if (id && !out.includes(id)) out.push(id);
  return out;
}

/** The hidden titles list with this calendar and title added once (titles compare loosely). */
export function withHiddenTitle(list: readonly HiddenTitle[] | null | undefined, calendar: string, title: string): HiddenTitle[] {
  const out = [...(list ?? [])];
  const t = title.trim();
  if (t && !out.some((h) => h.calendar === calendar && sameTitle(h.title, t))) out.push({ calendar, title: t });
  return out;
}

/* ---------- Finished projects ---------- */

type ProjectKey = Pick<Project, "archived"> & { deleted?: boolean };

/** Finished projects reuse the stored `archived` flag, so data from before the rename keeps working. */
export function isFinished(p: ProjectKey | null | undefined): boolean {
  return !!p && !p.deleted && p.archived;
}

/**
 * An open task left in a finished project. These are hidden with the project (Today, Week, Inbox,
 * the daily review and reminders) and come back when it reopens.
 */
export function hiddenWithProject(t: Pick<Task, "project" | "completed_at">, projects: ReadonlyMap<string, ProjectKey>): boolean {
  if (t.completed_at || !t.project) return false;
  return isFinished(projects.get(t.project));
}

export type FinishTaskChoice = "done" | "inbox" | "delete" | "leave";

/**
 * What finishing does to one open task. "inbox" takes it out of the project and off any day, keeping
 * the project's category so it keeps its colour. Returns null for no change, "delete" to remove it.
 */
export function finishTaskPatch(
  t: Pick<Task, "category" | "completed_at">,
  choice: FinishTaskChoice,
  projectCategory: string | null,
  nowIso: string,
): Partial<Task> | "delete" | null {
  if (t.completed_at) return null;
  if (choice === "done") return { completed_at: nowIso };
  if (choice === "delete") return "delete";
  if (choice === "inbox") {
    return { project: null, category: t.category ?? projectCategory, date: null, week: null, start_time: null, due_time: null, someday: false, carried_over_from: null };
  }
  return null;
}

/** Local date a ULID was made on (its first ten characters are a millisecond timestamp). Null if not a ULID. */
export function ulidDate(id: string): DateStr | null {
  const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/i.test(id)) return null;
  let ms = 0;
  for (const ch of id.slice(0, 10).toUpperCase()) ms = ms * 32 + ALPHABET.indexOf(ch);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime()) || d.getFullYear() < 2000) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export interface QuietInput {
  openTasks: number;
  /** Days something happened: linked meetings (past or coming), time logged, tasks completed. */
  activity: readonly DateStr[];
  /** When the project was made, if known. A project younger than the window is never nudged. */
  createdOn?: DateStr | null;
  today: DateStr;
  /** Window in days (default 21). */
  days?: number;
}

/**
 * "Nothing happening lately": no open tasks, and no meeting, logged time or finished task in the last
 * `days` days or still to come. Only ever a suggestion; Hours never finishes a project by itself.
 */
export function nothingHappening(input: QuietInput): boolean {
  if (input.openTasks > 0) return false;
  const since = addDays(input.today, -(input.days ?? 21));
  if (input.createdOn && input.createdOn > since) return false;
  return !input.activity.some((d) => d > since);
}

/** First and last day in a list of dates, or null when it is empty. */
export function activeRange(dates: readonly (DateStr | null | undefined)[]): { from: DateStr; to: DateStr } | null {
  const list = dates.filter((d): d is DateStr => !!d).sort();
  return list.length ? { from: list[0]!, to: list[list.length - 1]! } : null;
}

/* ---------- Retired categories ---------- */

/**
 * Whether a Google account can be disconnected as part of retiring a category: every one of its
 * calendars belongs to that category, so nothing another category relies on goes with it.
 */
export function accountOnlyIn(calendars: readonly Pick<Calendar, "account" | "category" | "deleted">[], accountId: string, categoryId: string): boolean {
  const mine = calendars.filter((c) => !c.deleted && c.account === accountId);
  return mine.length > 0 && mine.every((c) => c.category === categoryId);
}

/** Projects finished together with a retired category (same timestamp), offered back when it returns. */
export function finishedWith(projects: readonly Pick<Project, "id" | "category" | "archived" | "finished_at" | "deleted">[], categoryId: string, retiredAt: string | null | undefined): string[] {
  if (!retiredAt) return [];
  return projects.filter((p) => !p.deleted && p.archived && p.category === categoryId && p.finished_at === retiredAt).map((p) => p.id);
}
