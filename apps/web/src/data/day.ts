// Day model shared by Today, Ambient, Close the day and widgets: tasks and calendar events for one day,
// with categories resolved, ordered for the agenda.

import { useMemo } from "react";
import {
  compareToday, eventCoversDay, eventDayPosition, eventSpanOn, hiddenWithProject, isFinished, isTaskPaused, isHiddenMeeting, isWeekend, linkFor,
  habitLogOfEntry, meetingCounts, minutesOf, nowMinutes, taskCategory, toDateStr,
  type CalendarEvent, type DateStr, type Task,
} from "@hours/shared";
import { settings } from "./actions.ts";
import { inFilter } from "./filter.ts";
import { entryCategory } from "./projects.ts";
import { store, useStoreVersion } from "./store.ts";

export interface AgendaItem {
  id: string;
  kind: "task" | "event";
  title: string;
  start: number | null;
  end: number | null;
  due: number | null;
  category: string | null;
  /** Category colour key or hex. */
  colour: string | null;
  project: string | null;
  projectName: string | null;
  calendarName: string | null;
  done: boolean;
  /** A meeting that has ended. Shown quietly; not "done" (only the daily review says it happened). */
  past?: boolean;
  carried: boolean;
  /** Work logged after the fact (the daily review's "something else you did", or a timer without a
   *  task). Shown as done so a look back finds it; never counted as planned. */
  logged?: boolean;
  task?: Task;
  event?: CalendarEvent;
}

export function eventCategory(e: CalendarEvent): string | null {
  const link = linkFor(e, store.all("meeting_link"));
  if (link) {
    const p = store.get("project", link.project);
    if (p?.category) return p.category;
  }
  const cal = store.get("calendar", e.calendar);
  if (cal?.category && store.get("category", cal.category)) return cal.category;
  const c = store.all("category").find((c) => c.default_calendar === e.calendar);
  return c?.id ?? null;
}

export function buildDay(day: DateStr, filter = "all", opts: { logged?: boolean } = {}): AgendaItem[] {
  const projects = store.map("project");
  const categories = store.map("category");
  const calendars = store.map("calendar");
  const weekend = isWeekend(day);
  const items: AgendaItem[] = [];

  const hidden = settings();
  const links = store.all("meeting_link");
  // Open tasks left in a finished project are hidden with it; so are paused recurring tasks.
  const onDay = store.all("task").filter((t) => t.date === day);
  const pausedEvents = new Set(onDay.filter((t) => isTaskPaused(t) && t.google_event_id).map((t) => t.google_event_id));
  const tasks = onDay.filter((t) => !hiddenWithProject(t, projects) && !isTaskPaused(t)).sort(compareToday);
  for (const t of tasks) {
    const cat = taskCategory(t, projects);
    // Finished projects no longer label anything on Today or Week.
    const p = t.project && !isFinished(projects.get(t.project)) ? projects.get(t.project) : undefined;
    const start = t.start_time ? minutesOf(t.start_time) : null;
    items.push({
      id: t.id,
      kind: "task",
      title: t.title,
      start,
      end: start != null ? start + (t.duration ?? 30) : null,
      due: t.due_time ? minutesOf(t.due_time) : null,
      category: cat,
      colour: cat ? (categories.get(cat)?.colour ?? null) : null,
      project: p?.id ?? null,
      projectName: p?.name ?? null,
      calendarName: null,
      done: !!t.completed_at,
      carried: !!t.carried_over_from && t.carried_over_from < day,
      task: t,
    });
  }

  for (const e of store.all("event")) {
    // Declined meetings are hidden everywhere and never count.
    if (!meetingCounts(e.response_status)) continue;
    // Series hidden from Hours (the meeting is untouched in Google).
    if (isHiddenMeeting(e, hidden, links)) continue;
    const span = eventSpanOn(e, day);
    if (!span) continue;
    const cal = calendars.get(e.calendar);
    if (cal && !cal.visible) continue;
    // Events Hours created for a task are already shown as the task.
    if (e.owned_by_hours && (pausedEvents.has(e.google_event_id) || tasks.some((t) => t.google_event_id === e.google_event_id))) continue;
    const cat = eventCategory(e);
    const start = span.start;
    const link = linkFor(e, links);
    const linked = link ? projects.get(link.project) : undefined;
    const p = linked && !isFinished(linked) ? linked : undefined;
    items.push({
      id: e.id,
      kind: "event",
      title: e.title,
      start,
      end: span.end,
      due: null,
      category: cat,
      colour: cat ? (categories.get(cat)?.colour ?? null) : null,
      project: p?.id ?? null,
      projectName: p?.name ?? null,
      calendarName: cal?.name ?? null,
      done: false,
      carried: false,
      event: e,
    });
  }

  if (opts.logged) {
    const tasks = store.map("task");
    for (const e of store.all("time_entry")) {
      if ((e.source !== "added" && e.source !== "timer") || e.task || !e.end || habitLogOfEntry(e.id)) continue;
      const s = new Date(e.start);
      if (toDateStr(s) !== day) continue;
      const cat = entryCategory(e, projects, tasks);
      const p = e.project && !isFinished(projects.get(e.project)) ? projects.get(e.project) : undefined;
      const start = nowMinutes(s);
      items.push({
        id: e.id,
        kind: "task",
        title: e.label || p?.name || "Work",
        start,
        end: Math.max(start + 1, Math.min(24 * 60, start + Math.round((new Date(e.end).getTime() - s.getTime()) / 60000))),
        due: null,
        category: cat,
        colour: cat ? (categories.get(cat)?.colour ?? null) : null,
        project: e.project ?? null,
        projectName: p?.name ?? null,
        calendarName: null,
        done: true,
        carried: false,
        logged: true,
      });
    }
  }

  return items
    .filter((i) => {
      const project = i.logged ? i.project : i.task ? i.task.project : i.event ? (linkFor(i.event, links)?.project ?? null) : null;
      if (!inFilter(filter, i.category, project)) return false;
      if (weekend && i.category && categories.get(i.category)?.quiet_weekends) return false;
      return true;
    })
    .sort((a, b) => {
      const ra = a.start != null ? 0 : a.due != null ? 1 : 2;
      const rb = b.start != null ? 0 : b.due != null ? 1 : 2;
      if (ra !== rb) return ra - rb;
      if (ra === 0) return a.start! - b.start!;
      if (ra === 1) return a.due! - b.due!;
      return 0;
    });
}

/**
 * Mark meetings that have ended as past. They are not done: whether you went is the daily
 * review's question. Callers may still treat them as behind you for the sentence and progress.
 */
export function markPastEvents(items: AgendaItem[], nowMin: number): AgendaItem[] {
  return items.map((i) => (i.kind === "event" && i.end != null && i.end <= nowMin ? { ...i, past: true } : i));
}

export function useDay(day: DateStr, filter = "all", logged = false): AgendaItem[] {
  const v = useStoreVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => buildDay(day, filter, { logged }), [day, filter, logged, v]);
}

export interface AllDayItem {
  id: string;
  title: string;
  colour: string | null;
  /** "Day 2 of 3" for events spanning several days. */
  position: { index: number; total: number } | null;
}

/** All-day events covering `day` (trips, birthdays, out of office), on visible calendars. */
export function allDayEvents(day: DateStr, filter = "all"): AllDayItem[] {
  const calendars = store.map("calendar");
  const categories = store.map("category");
  const weekend = isWeekend(day);
  const hidden = settings();
  const links = store.all("meeting_link");
  const out: AllDayItem[] = [];
  for (const e of store.all("event")) {
    if (!e.all_day || !eventCoversDay(e, day) || !meetingCounts(e.response_status)) continue;
    if (isHiddenMeeting(e, hidden, links)) continue;
    const cal = calendars.get(e.calendar);
    if (cal && !cal.visible) continue;
    const cat = eventCategory(e);
    if (!inFilter(filter, cat, linkFor(e, links)?.project ?? null)) continue;
    if (weekend && cat && categories.get(cat)?.quiet_weekends) continue;
    out.push({ id: e.id, title: e.title, colour: cat ? (categories.get(cat)?.colour ?? null) : null, position: eventDayPosition(e, day) });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

export function useAllDay(day: DateStr, filter = "all"): AllDayItem[] {
  const v = useStoreVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => allDayEvents(day, filter), [day, filter, v]);
}
