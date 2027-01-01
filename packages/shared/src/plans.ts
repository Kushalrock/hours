// The plan for a range of days: scheduled tasks and timed meetings, as TimePlans for the
// counting rules in time-entries.ts. Pure, so the app and the server's assistant count the same
// way: the app passes its store, the server passes the synced records (events already shifted
// into the person's time zone).

import { isTaskPaused } from "./breaks.ts";
import type { Calendar, CalendarEvent, Category, DateStr, MeetingLink, Project, Task } from "./types.ts";
import type { HiddenMeetings } from "./lifecycle.ts";
import { hiddenWithProject, isHiddenMeeting } from "./lifecycle.ts";
import { linkFor } from "./meetings.ts";
import { eventDays } from "./events.ts";
import { minutesOf } from "./time.ts";
import { taskCategory } from "./tasks.ts";
import { meetingCounts, type TimePlan } from "./time-entries.ts";

export interface PlanData {
  tasks: readonly Task[];
  events: readonly CalendarEvent[];
  projects: Map<string, Project>;
  categories: Map<string, Category>;
  calendars: Map<string, Calendar>;
  links: readonly MeetingLink[];
  hidden: HiddenMeetings | null | undefined;
}

/** Category of a meeting: its linked project's, else its calendar's, else the category it is the default calendar of. */
export function meetingCategory(e: CalendarEvent, d: Pick<PlanData, "projects" | "categories" | "calendars" | "links">): string | null {
  const link = linkFor(e, d.links);
  if (link) {
    const p = d.projects.get(link.project);
    if (p?.category) return p.category;
  }
  const cal = d.calendars.get(e.calendar);
  if (cal?.category && d.categories.get(cal.category)) return cal.category;
  for (const c of d.categories.values()) if (c.default_calendar === e.calendar) return c.id;
  return null;
}

/** Plans for each date in a range: scheduled tasks and timed meetings on visible calendars (not declined). */
export function buildPlans(d: PlanData, from: DateStr, to: DateStr): Map<DateStr, TimePlan[]> {
  const out = new Map<DateStr, TimePlan[]>();
  const push = (p: TimePlan) => (out.get(p.date) ?? out.set(p.date, []).get(p.date)!).push(p);
  // Open tasks left in a finished project are hidden with it; done ones keep their hours.
  const tasks = d.tasks.filter((t) => !t.deleted && t.date && t.date >= from && t.date <= to && t.start_time && !hiddenWithProject(t, d.projects) && !isTaskPaused(t));
  const hoursEvents = new Set([...tasks, ...d.tasks.filter((t) => isTaskPaused(t))].map((t) => t.google_event_id).filter(Boolean));
  for (const t of tasks) {
    const start = minutesOf(t.start_time!);
    push({
      ref: t.id, kind: "task", title: t.title, date: t.date!, start, end: start + (t.duration ?? 30),
      task: t.id, project: t.project, category: taskCategory(t, d.projects), tags: t.tags ?? [], done: !!t.completed_at,
    });
  }
  for (const e of d.events) {
    if (e.deleted || e.all_day || !e.start_time || !meetingCounts(e.response_status)) continue;
    // Series hidden from Hours never count. Past meetings a finished project pinned keep counting.
    if (isHiddenMeeting(e, d.hidden, d.links)) continue;
    const cal = d.calendars.get(e.calendar);
    if (cal && !cal.visible) continue;
    // Events Hours created for a task are counted as the task.
    if (e.owned_by_hours && hoursEvents.has(e.google_event_id)) continue;
    const link = linkFor(e, d.links);
    // An event running past midnight counts on each day it covers.
    for (const { date, span } of eventDays(e, from, to)) {
      if (!span) continue;
      push({
        ref: date === e.date ? e.id : `${e.id}@${date}`, kind: "event", title: e.title, date, start: span.start, end: span.end,
        task: null, project: link && d.projects.get(link.project) ? link.project : null, category: meetingCategory(e, d), tags: [],
      });
    }
  }
  return out;
}
