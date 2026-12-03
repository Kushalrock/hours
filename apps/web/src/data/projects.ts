// Projects and categories: summaries for the Projects, Project detail and Category detail screens,
// plus the small domain actions those screens need (create, rename, reorder, finish, link meetings).

import {
  SETTINGS_ID, activeRange, addDays, canReceiveTasks, dayName, finishTaskPatch, formatDuration, formatTime, fromDateStr, linkFor, linkKind,
  isHiddenMeeting, mondayOf, monthName, newCategory, newId, newProject, nothingHappening, sameTitle, sumMinutes, taskCategory, toDateStr, ulidDate, withHiddenSeries,
  withHiddenTitle,
  type Calendar, type CalendarEvent, type Category, type DateStr, type FinishTaskChoice, type MeetingLink, type Project, type Task,
  type TimeBlock, type TimeEntry,
} from "@hours/shared";
import { settings } from "./actions.ts";
import { api } from "./api.ts";
import { sync } from "./sync.ts";
import { store } from "./store.ts";
import { cachedRangeTime, scopeTotals, type TimeScope } from "./time.ts";

/* ---------- Words ---------- */

const ONES = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

/** Spell a number for sentences: 27 → "twenty-seven". Numbers of 100 or more stay as digits. */
export function spell(n: number): string {
  if (n < 0 || n >= 100 || !Number.isInteger(n)) return String(n);
  if (n < 20) return ONES[n]!;
  const t = TENS[Math.floor(n / 10)]!;
  return n % 10 ? `${t}-${ONES[n % 10]}` : t;
}

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
export const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

/** Small numbers spelled out (Study style), larger ones as digits. */
export function count(n: number, study: boolean): string {
  return study && n <= 20 ? spell(n) : String(n);
}

/** Whole hours for display: "15 h", or "40 min" under an hour. */
export function hoursLabel(min: number): string {
  if (min <= 0) return "0 h";
  if (min < 60) return formatDuration(min);
  return `${Math.round(min / 60)} h`;
}

/* ---------- Dates ---------- */

/** `12 Dec`, with the year only when it is not this year. */
export function shortDate(d: DateStr, day: DateStr): string {
  const dt = fromDateStr(d);
  const year = dt.getFullYear() !== fromDateStr(day).getFullYear() ? ` ${dt.getFullYear()}` : "";
  return `${dt.getDate()} ${monthName(d, true)}${year}`;
}

/** `Today`, `Tomorrow`, `Sat 28`, or `Thu 3 Dec` when the month differs from today's. */
export function dayLabel(d: DateStr, day: DateStr): string {
  if (d === day) return "Today";
  if (d === addDays(day, 1)) return "Tomorrow";
  const dt = fromDateStr(d);
  const sameMonth = dt.getMonth() === fromDateStr(day).getMonth() && dt.getFullYear() === fromDateStr(day).getFullYear();
  return `${dayName(d, true)} ${dt.getDate()}${sameMonth ? "" : ` ${monthName(d, true)}`}`;
}

export type WhenGroup = "today" | "week" | "later" | "someday" | "done";

export const WHEN_LABEL: Record<WhenGroup, string> = {
  today: "Today",
  week: "This week",
  later: "Later",
  someday: "Someday",
  done: "Done",
};

/** Which "when" group a task belongs to on `day`. Earlier unfinished days count as today (no overdue). */
export function whenGroup(t: Task, day: DateStr): WhenGroup {
  if (t.completed_at) return "done";
  const monday = mondayOf(day);
  const sunday = addDays(monday, 6);
  if (t.date) {
    if (t.date <= day) return "today";
    if (t.date <= sunday) return "week";
    return "later";
  }
  if (t.week) return t.week <= monday ? "week" : "later";
  return "someday";
}

/** Short, calm description of when a task happens: `Today, 4:30 · 90 min`, `Mon 30 · by 6 pm`, `This week`. */
export function whenLabel(t: Task, day: DateStr): string {
  if (t.completed_at) {
    const d = toDateStr(new Date(t.completed_at));
    return `Done ${dayLabel(d, day).replace("Today", "today").replace("Tomorrow", "tomorrow")}`;
  }
  if (t.date) {
    if (t.date < day) return `From ${dayLabel(t.date, day)}`;
    const base = dayLabel(t.date, day);
    if (t.start_time) return `${base}, ${formatTime(t.start_time)}${t.duration ? ` · ${formatDuration(t.duration)}` : ""}`;
    if (t.due_time) return `${base} · by ${formatTime(t.due_time, true)}`;
    return t.date <= addDays(mondayOf(day), 6) ? `${base} · anytime` : base;
  }
  if (t.week) return t.week <= mondayOf(day) ? "This week" : `Week of ${shortDate(t.week, day)}`;
  return t.someday ? "Someday" : "No date";
}

/** Order inside a group: by date, then time, then manual order. */
export function compareWhen(a: Task, b: Task): number {
  const ka = `${a.date ?? a.week ?? "9999"}|${a.start_time ?? a.due_time ?? "99:99"}`;
  const kb = `${b.date ?? b.week ?? "9999"}|${b.start_time ?? b.due_time ?? "99:99"}`;
  if (ka !== kb) return ka < kb ? -1 : 1;
  return a.order - b.order;
}

/** `Today, 3:30`, `Tue 1 Dec, 11:00`, or just the day for all-day events. */
export function eventWhen(e: CalendarEvent, day: DateStr): string {
  const d = dayLabel(e.date, day);
  return e.all_day || !e.start_time ? d : `${d}, ${formatTime(e.start_time)}`;
}

/* ---------- Time entries ---------- */

/** Minutes in an entry. A running timer counts up to `now`. Skipped planned blocks count as zero. */
export function entryMinutes(e: TimeEntry, now = new Date()): number {
  if (e.skipped) return 0;
  const start = new Date(e.start).getTime();
  const end = e.end ? new Date(e.end).getTime() : now.getTime();
  return Math.max(0, Math.round((end - start) / 60000));
}

export const isPlanned = (e: TimeEntry) => e.source === "planned";

/** Category of a time entry: its own, else its project's, else its task's. */
export function entryCategory(e: TimeEntry, projects: Map<string, Project>, tasks: Map<string, Task>): string | null {
  if (e.category) return e.category;
  const p = e.project ? projects.get(e.project) : undefined;
  if (p?.category) return p.category;
  const t = e.task ? tasks.get(e.task) : undefined;
  return t ? taskCategory(t, projects) : null;
}

/** Project of a time entry: its own, else its task's. */
export function entryProject(e: TimeEntry, tasks: Map<string, Task>): string | null {
  if (e.project) return e.project;
  const t = e.task ? tasks.get(e.task) : undefined;
  return t?.project ?? null;
}

const entryDay = (e: TimeEntry) => toDateStr(new Date(e.start));

export interface TimeTotals {
  /** Actual minutes: done tasks, meetings, review answers, timers and added work. */
  actual: number;
  /** The week's whole plan. */
  planned: number;
  /** The part of the plan that has already happened. */
  plannedSoFar: number;
}

/** Hours of a project or category in the week beginning `monday`, counted like Review. */
export function weekTotals(scope: TimeScope, monday: DateStr, now = new Date()): TimeTotals {
  return scopeTotals(scope, monday, addDays(monday, 6), now);
}

/** Actual minutes per week for the last `n` weeks, oldest first, ending with the week of `day`. */
export function lastWeeks(scope: TimeScope, day: DateStr, n = 4, now = new Date()): { monday: DateStr; minutes: number }[] {
  const thisMonday = mondayOf(day);
  const from = addDays(thisMonday, -7 * (n - 1));
  const r = cachedRangeTime(from, addDays(thisMonday, 6), now);
  return Array.from({ length: n }, (_, i) => {
    const monday = addDays(thisMonday, -7 * (n - 1 - i));
    const end = addDays(monday, 6);
    const days = r.days.filter((d) => d.date >= monday && d.date <= end);
    const keep = (b: TimeBlock) => ("project" in scope ? b.project === scope.project : b.category === scope.category);
    return { monday, minutes: sumMinutes(days.flatMap((d) => d.actual).filter(keep)) };
  });
}

/** Actual minutes of a project ever (from its first activity up to `to`, today by default). */
export function totalActual(projectId: string, to?: DateStr, now = new Date()): number {
  const today = toDateStr(now);
  const end = to && to < today ? to : today;
  const first = [ulidDate(projectId), ...projectActivity(projectId, today)].filter(Boolean).sort()[0] ?? end;
  return first > end ? 0 : scopeTotals({ project: projectId }, first, end, now).actual;
}

/** Time entries that belong to a project (directly or through their task). */
export function projectEntries(projectId: string): TimeEntry[] {
  const tasks = store.map("task");
  return store.all("time_entry").filter((e) => entryProject(e, tasks) === projectId);
}

/* ---------- Summaries ---------- */

export interface ProjectSummary {
  project: Project;
  open: number;
  done: number;
  total: number;
  /** Actual minutes this week. */
  weekMinutes: number;
  plannedMinutes: number;
}

export function projectSummary(p: Project, day: DateStr, now = new Date()): ProjectSummary {
  const tasks = store.all("task").filter((t) => t.project === p.id);
  const done = tasks.filter((t) => t.completed_at).length;
  const wk = weekTotals({ project: p.id }, mondayOf(day), now);
  return { project: p, open: tasks.length - done, done, total: tasks.length, weekMinutes: wk.actual, plannedMinutes: wk.planned };
}

/** `Due 12 Dec` or `No date`. */
export function dueLabel(p: Project, day: DateStr): string {
  return p.due_date ? `Due ${shortDate(p.due_date, day)}` : "No date";
}

/** Projects of a category (or with no live category when `categoryId` is null), in order. Finished ones only with `finished`. */
export function projectsIn(categoryId: string | null, finished = false): Project[] {
  const cats = store.map("category");
  return store
    .all("project")
    .filter((p) => p.archived === finished)
    .filter((p) => {
      const c = p.category ? cats.get(p.category) : undefined;
      const live = c && !c.archived ? c.id : null;
      return live === categoryId;
    })
    .sort((a, b) => a.order - b.order);
}

/** Categories in order. Retired ones only with `includeRetired`. */
export function sortedCategories(includeRetired = false): Category[] {
  return store
    .all("category")
    .filter((c) => includeRetired || !c.archived)
    .sort((a, b) => a.order - b.order);
}

/** Calendars that can receive tasks (Two-way or To Google). */
export function taskCalendars(): Calendar[] {
  return store.all("calendar").filter((c) => canReceiveTasks(c)).sort((a, b) => a.name.localeCompare(b.name));
}

export function calendarLabel(id: string | null | undefined): string | null {
  if (!id) return null;
  const c = store.get("calendar", id);
  if (!c) return null;
  const acc = store.get("calendar_account", c.account);
  return acc ? `${acc.google_email} · ${c.name}` : c.name;
}

/** Does a category put timed tasks on the calendar, after inheriting from the user setting? */
export function categorySyncs(c: Category | undefined): boolean {
  if (c && c.sync_tasks !== "inherit") return c.sync_tasks === "on";
  return settings().sync_new_tasks;
}

/** The calendar a category's tasks go to: its default, else the user's default. Only calendars that can receive tasks. */
export function categoryCalendar(c: Category | undefined): string | null {
  for (const id of [c?.default_calendar, settings().default_calendar]) {
    if (id && canReceiveTasks(store.get("calendar", id))) return id;
  }
  return null;
}

/** Does a project put timed tasks on the calendar? Project → category → user setting. */
export function projectSyncs(p: Project): boolean {
  if (p.sync_tasks !== "inherit") return p.sync_tasks === "on";
  return categorySyncs(p.category ? store.get("category", p.category) : undefined);
}

export function projectCalendar(p: Project): string | null {
  if (p.calendar_override && canReceiveTasks(store.get("calendar", p.calendar_override))) return p.calendar_override;
  return categoryCalendar(p.category ? store.get("category", p.category) : undefined);
}

/**
 * Where a project's or category's tasks end up, in the words shown on Projects and the detail screens.
 * Mirrors shouldSync/targetCalendar: only tasks with a time go to Google, and only when a calendar can take them.
 * `short` is "Stays in Hours" or "→ Work"; `long` explains it in a sentence (tooltip).
 */
export function taskDestination(syncs: boolean, calendarId: string | null): { short: string; long: string; calendar: string | null } {
  const c = syncs && calendarId ? store.get("calendar", calendarId) : undefined;
  if (!c) {
    return {
      short: "Stays in Hours",
      long: syncs
        ? "Tasks here stay in Hours: no Google calendar is set to receive them yet."
        : "Tasks here stay in Hours and are not put on any Google calendar.",
      calendar: null,
    };
  }
  return { short: `→ ${c.name}`, long: `Tasks here with a time go to the ${c.name} calendar. Tasks without a time stay in Hours.`, calendar: c.name };
}

/* ---------- Meetings ---------- */

export interface LinkedMeeting {
  linkId: string;
  kind: "single" | "series" | "title";
  /** The meeting's title (for series and title links, the name it goes by). */
  title: string;
  /** Single links: the meeting. Series and title links: the next one from `day`, else the latest one. */
  event: CalendarEvent | undefined;
  /** Every meeting this link covers that Hours knows about (one for single links). */
  events: CalendarEvent[];
}

/** Links for a project. Series and title links appear once, with the meetings they cover. */
export function projectMeetings(projectId: string, day: DateStr = toDateStr(new Date())): LinkedMeeting[] {
  const events = store.all("event").filter((e) => e.response_status !== "declined");
  const links = store.all("meeting_link");
  return links
    .filter((l) => l.project === projectId)
    .map((l) => {
      const kind = linkKind(l);
      if (kind === "single") {
        const e = events.find((e) => e.google_event_id === l.google_event_id && e.calendar === l.calendar) ?? events.find((e) => e.google_event_id === l.google_event_id);
        return { linkId: l.id, kind, title: e?.title ?? "", event: e, events: e ? [e] : [] };
      }
      // Only meetings this link actually decides: a link to one occurrence still wins over the series.
      const covered = events.filter((e) => !e.owned_by_hours && linkFor(e, links)?.id === l.id).sort(eventSort);
      const next = covered.find((e) => e.date >= day) ?? covered[covered.length - 1];
      const title = kind === "title" ? (next?.title ?? l.match_title ?? "") : (next?.title ?? "");
      return { linkId: l.id, kind, title, event: next, events: covered };
    });
}

/** How often a series repeats, from the gap between its meetings: "every week", "every two weeks". */
export function cadenceLabel(events: CalendarEvent[]): string {
  const dates = [...new Set(events.map((e) => e.date))].sort();
  if (dates.length < 2) return "every meeting in the series";
  const gaps = dates.slice(1).map((d, i) => Math.round((fromDateStr(d).getTime() - fromDateStr(dates[i]!).getTime()) / 86_400_000));
  // The most common gap, so a moved week does not change the answer.
  const counts = new Map<number, number>();
  for (const g of gaps) counts.set(g, (counts.get(g) ?? 0) + 1);
  const gap = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
  if (gap === 1) return "every day";
  if (gap === 7) return "every week";
  if (gap % 7 === 0 && gap <= 28) return `every ${spell(gap / 7)} weeks`;
  if (gap >= 28 && gap <= 31) return "every month";
  return "repeating";
}

/** The project an event is linked to, if any (one meeting, its series, or its title). */
export function eventProject(e: CalendarEvent): Project | undefined {
  const link = linkFor(e, store.all("meeting_link"));
  return link ? store.get("project", link.project) : undefined;
}

/** Whether any link (single, series or title) already covers this event. */
export function isLinked(e: CalendarEvent): boolean {
  return !!linkFor(e, store.all("meeting_link"));
}

/** Events from `day` for `days` days, not created by Hours and not hidden from Hours, in time order. */
export function upcomingEvents(day: DateStr, days = 14): CalendarEvent[] {
  const end = addDays(day, days);
  const hidden = settings();
  const links = store.all("meeting_link");
  return store
    .all("event")
    .filter((e) => e.date >= day && e.date < end && !e.owned_by_hours && !isHiddenMeeting(e, hidden, links))
    .sort((a, b) => (a.date + (a.start_time ?? "")).localeCompare(b.date + (b.start_time ?? "")));
}

export function eventSort(a: CalendarEvent, b: CalendarEvent): number {
  return (a.date + (a.start_time ?? "")).localeCompare(b.date + (b.start_time ?? ""));
}

/** How widely a link reaches: this meeting, its Google series, or every meeting with its title on its calendar. */
export type LinkScope = "one" | "series" | "title";

/** Wider ways this meeting could be linked: its series, or (not a series) other meetings with the same title. */
export function linkScopes(e: CalendarEvent): LinkScope[] {
  if (e.recurring_event_id) return ["series", "one"];
  const repeats = store.all("event").some((o) => o.id !== e.id && !o.owned_by_hours && o.calendar === e.calendar && sameTitle(o.title, e.title));
  return repeats ? ["title", "one"] : ["one"];
}

/**
 * Link a Google event to a project. Only inside Hours: the event itself is never changed.
 * A series or title link replaces earlier links that reach the same meetings, so they all go to this project.
 */
export function linkMeeting(e: CalendarEvent, projectId: string, scope: LinkScope = "one") {
  const links = store.all("meeting_link");
  store.batch(() => {
    if (scope === "series" && e.recurring_event_id) {
      const series = e.recurring_event_id;
      const occurrences = new Set(store.all("event").filter((o) => o.recurring_event_id === series).map((o) => o.google_event_id));
      for (const l of links) {
        if (l.series_id === series || (linkKind(l) === "single" && occurrences.has(l.google_event_id))) store.remove("meeting_link", l.id);
      }
      store.create("meeting_link", { id: newId(), deleted: false, google_event_id: "", calendar: e.calendar, project: projectId, series_id: series, match_title: null });
      return;
    }
    if (scope === "title") {
      const named = new Set(store.all("event").filter((o) => o.calendar === e.calendar && sameTitle(o.title, e.title)).map((o) => o.google_event_id));
      for (const l of links) {
        if (l.calendar !== e.calendar) continue;
        if (sameTitle(l.match_title, e.title) || (linkKind(l) === "single" && named.has(l.google_event_id))) store.remove("meeting_link", l.id);
      }
      store.create("meeting_link", { id: newId(), deleted: false, google_event_id: "", calendar: e.calendar, project: projectId, series_id: null, match_title: e.title.trim() });
      return;
    }
    for (const l of links.filter((l) => linkKind(l) === "single" && l.google_event_id === e.google_event_id)) store.remove("meeting_link", l.id);
    store.create("meeting_link", { id: newId(), deleted: false, google_event_id: e.google_event_id, calendar: e.calendar, project: projectId });
  });
}

/** Remove a link. For a series or title link this unlinks every meeting it covered. */
/** Keep one meeting out of any project, even when its series or title is linked to one. */
export function unlinkOneMeeting(e: CalendarEvent) {
  const links = store.all("meeting_link");
  store.batch(() => {
    for (const l of links.filter((l) => linkKind(l) === "single" && l.google_event_id === e.google_event_id)) store.remove("meeting_link", l.id);
    const wide = linkFor(e, store.all("meeting_link"));
    if (wide) store.create("meeting_link", { id: newId(), deleted: false, google_event_id: e.google_event_id, calendar: e.calendar, project: "" });
  });
}

export function unlinkMeeting(linkId: string) {
  store.remove("meeting_link", linkId);
}

/* ---------- Actions ---------- */

/** Calm category colours, each a different lightness so pairs stay distinguishable. Keys follow the theme. */
export const CATEGORY_PALETTE: string[] = ["work", "personal", "#C26A8C", "#8C7AD6", "#4E8A64", "#B08A2E", "#5E7E96", "#9A6B4F"];

export function createProject(name: string, categoryId: string | null): Project {
  const siblings = projectsIn(categoryId);
  const order = siblings.length ? siblings[siblings.length - 1]!.order + 1 : Date.now();
  return store.create("project", newProject({ name: name.trim(), category: categoryId, order }));
}

export function updateProject(id: string, fields: Partial<Project>) {
  store.update("project", id, fields);
}

/* ---------- Finishing and reopening ---------- */

/** What happens to a repeating meeting link when its project finishes. Unanswered means unlink. */
export type LinkDecision = { action: "move"; project: string } | { action: "unlink" } | { action: "hide" };

export interface FinishPlan {
  tasks: FinishTaskChoice;
  /** By meeting link id. Links not listed are unlinked. */
  links: Record<string, LinkDecision>;
}

/** Series and title links of a project that still have meetings to come: the ones finishing asks about. */
export function finishingLinks(projectId: string, day: DateStr): LinkedMeeting[] {
  return projectMeetings(projectId, day).filter((m) => m.kind !== "single" && m.events.some((e) => e.date >= day));
}

/**
 * Keep a repeating link's past meetings with its project: each one before `day` gets its own
 * single-meeting link, so moving, unlinking or hiding the series later leaves past hours where they were.
 */
function pinPastMeetings(link: MeetingLink, day: DateStr) {
  const links = store.all("meeting_link");
  for (const e of store.all("event")) {
    if (e.owned_by_hours || e.date >= day || linkFor(e, links)?.id !== link.id) continue;
    store.create("meeting_link", { id: newId(), deleted: false, google_event_id: e.google_event_id, calendar: e.calendar, project: link.project });
  }
}

/** Hide the meetings a link covers from Hours (its Google series, or its title on its calendar). */
function hideLinkMeetings(link: MeetingLink) {
  const s = settings();
  if (link.series_id) store.update("settings", SETTINGS_ID, { hidden_series: withHiddenSeries(s.hidden_series, link.series_id) });
  else if (link.match_title) store.update("settings", SETTINGS_ID, { hidden_titles: withHiddenTitle(s.hidden_titles, link.calendar, link.match_title) });
}

/**
 * Finish a project. Open tasks follow `plan.tasks`; each repeating meeting link with meetings to come is
 * moved, unlinked or hidden (unanswered: unlinked). Past meetings stay with the project, so its hours do too.
 * Google is never touched. Returns the finish time, which also marks projects finished together.
 */
export function finishProject(id: string, plan: FinishPlan, at = new Date().toISOString(), day: DateStr = toDateStr(new Date())): string {
  const p = store.get("project", id);
  if (!p) return at;
  store.batch(() => {
    for (const t of store.all("task").filter((t) => t.project === id)) {
      const patch = finishTaskPatch(t, plan.tasks, p.category, at);
      if (patch === "delete") store.remove("task", t.id);
      else if (patch) store.update("task", t.id, patch);
    }
    for (const m of finishingLinks(id, day)) {
      const link = store.get("meeting_link", m.linkId);
      if (!link) continue;
      const choice = plan.links[m.linkId] ?? { action: "unlink" };
      pinPastMeetings(link, day);
      if (choice.action === "move" && choice.project !== id && store.get("project", choice.project)) {
        store.update("meeting_link", link.id, { project: choice.project });
        continue;
      }
      if (choice.action === "hide") hideLinkMeetings(link);
      store.remove("meeting_link", link.id);
    }
    store.update("project", id, { archived: true, finished_at: at });
  });
  return at;
}

/** Bring a finished project back. Meetings hidden while finishing stay hidden (Settings › Calendars shows them). */
export function reopenProject(id: string) {
  store.update("project", id, { archived: false, finished_at: null });
}

/** Finished projects, most recently finished first. */
export function finishedProjects(): Project[] {
  return store
    .all("project")
    .filter((p) => p.archived)
    .sort((a, b) => (b.finished_at ?? "").localeCompare(a.finished_at ?? "") || a.name.localeCompare(b.name));
}

/** Days something happened in a project: linked meetings (past and coming), logged time and finished tasks. */
export function projectActivity(projectId: string, day: DateStr = toDateStr(new Date())): DateStr[] {
  const out: DateStr[] = [];
  for (const m of projectMeetings(projectId, day)) for (const e of m.events) out.push(e.date);
  for (const e of projectEntries(projectId)) if (!e.skipped) out.push(toDateStr(new Date(e.start)));
  for (const t of store.all("task")) if (t.project === projectId && t.completed_at) out.push(toDateStr(new Date(t.completed_at)));
  return out;
}

/** The gentle nudge on Projects: no open tasks and nothing for 21 days. Never acted on automatically. */
export function isQuietProject(s: ProjectSummary, day: DateStr): boolean {
  if (s.open > 0) return false;
  return nothingHappening({ openTasks: s.open, activity: projectActivity(s.project.id, day), createdOn: ulidDate(s.project.id), today: day });
}

export interface FinishedInfo {
  project: Project;
  category: Category | undefined;
  finishedOn: DateStr | null;
  /** Actual minutes logged, ever. */
  minutes: number;
  range: { from: DateStr; to: DateStr } | null;
}

/** What the Finished list shows for a project: category, finish date, total hours and when it was active. */
export function finishedInfo(p: Project): FinishedInfo {
  const finishedOn = p.finished_at ? toDateStr(new Date(p.finished_at)) : null;
  const past = projectActivity(p.id).filter((d) => !finishedOn || d <= finishedOn);
  return {
    project: p,
    category: p.category ? store.get("category", p.category) : undefined,
    finishedOn,
    minutes: totalActual(p.id, finishedOn ?? undefined),
    range: activeRange([ulidDate(p.id), ...past, finishedOn]),
  };
}

/** Swap a project with its neighbour in its category group. */
export function moveProject(p: Project, dir: -1 | 1) {
  const cat = p.category && !store.get("category", p.category)?.archived ? p.category : null;
  const list = projectsIn(cat);
  const i = list.findIndex((x) => x.id === p.id);
  const other = list[i + dir];
  if (i < 0 || !other) return;
  // Equal orders cannot be swapped meaningfully; spread them first.
  store.batch(() => {
    if (other.order === p.order) {
      list.forEach((x, idx) => store.update("project", x.id, { order: idx }));
      store.update("project", p.id, { order: i + dir });
      store.update("project", other.id, { order: i });
    } else {
      store.update("project", p.id, { order: other.order });
      store.update("project", other.id, { order: p.order });
    }
  });
}

export function createCategory(name: string, colour?: string): Category {
  const cats = sortedCategories(true);
  const used = new Set(cats.map((c) => c.colour));
  const pick = colour ?? CATEGORY_PALETTE.find((c) => !used.has(c)) ?? CATEGORY_PALETTE[2]!;
  const order = cats.length ? cats[cats.length - 1]!.order + 1 : Date.now();
  return store.create("category", newCategory({ name: name.trim(), colour: pick, order }));
}

export function updateCategory(id: string, fields: Partial<Category>) {
  store.update("category", id, fields);
}


export const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** `Mon–Fri, 9–6` style summary of working hours. */
export function workingHoursLabel(days: number[], start: string, end: string): string {
  const sorted = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  const isRun = sorted.every((d, i) => i === 0 || d === (sorted[i - 1]! + 1) % 7);
  const dayPart = !sorted.length
    ? "No days"
    : sorted.length === 7
      ? "Every day"
      : isRun && sorted.length > 2
        ? `${WEEKDAY_SHORT[sorted[0]!]}–${WEEKDAY_SHORT[sorted[sorted.length - 1]!]}`
        : sorted.map((d) => WEEKDAY_SHORT[d]).join(", ");
  return `${dayPart}, ${formatTime(start)}–${formatTime(end)}`;
}

/* ---------- Calendars owned by a category ---------- */

/** Calendars this category owns (calendar.category === id), by name. */
export function categoryCalendars(categoryId: string): Calendar[] {
  return store
    .all("calendar")
    .filter((c) => c.category === categoryId)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Link a calendar to a category, or unlink it with null. Calendars are server-owned, so the change goes
 * through the API and comes back on the next pull. Keeps the category's default calendar consistent:
 * unlinking the default clears it, and the first linked calendar that can receive tasks becomes the default.
 */
export async function setCalendarCategory(cal: Calendar, categoryId: string | null) {
  const previous = cal.category;
  await api(`/calendars/${cal.id}`, { method: "PATCH", body: { category: categoryId } });
  store.batch(() => {
    if (previous && previous !== categoryId) {
      const old = store.get("category", previous);
      if (old?.default_calendar === cal.id) store.update("category", old.id, { default_calendar: null });
    }
    if (categoryId) {
      const next = store.get("category", categoryId);
      if (next && !next.default_calendar && canReceiveTasks(cal)) store.update("category", next.id, { default_calendar: cal.id });
    }
  });
  sync.soon();
}

/**
 * Move or unlink a meeting link that still points to a finished project (the meeting sheet's safety net).
 * Past meetings of a repeating link stay with the finished project so its hours are kept.
 * `to` null unlinks.
 */
export function relinkFromFinished(linkId: string, to: string | null, day: DateStr = toDateStr(new Date())) {
  const link = store.get("meeting_link", linkId);
  if (!link) return;
  store.batch(() => {
    if (linkKind(link) !== "single") pinPastMeetings(link, day);
    if (to) store.update("meeting_link", link.id, { project: to });
    else store.remove("meeting_link", link.id);
  });
}
