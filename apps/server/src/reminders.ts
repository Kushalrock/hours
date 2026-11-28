// Upcoming reminders for one device, planned on the server.
//
// Reminders are normally planned on each device from its synced data. A device whose app is closed
// cannot sync, so it would never learn about a reminder added elsewhere. The Android shell calls
// this endpoint from a background worker and schedules exact alarms for the result.
//
// GET /api/reminders/upcoming?from=<ISO>&to=<ISO>&tz=<IANA zone>
//   -> { reminders: [{ id, at, title, body, actions, data }] }
//
// `tz` is the device's current zone. Tasks, habits and quiet hours are wall-clock times, so they
// are planned in that zone; meetings are fixed instants and are converted to it.

import { Hono } from "hono";
import {
  defaultSettings, hiddenWithProject, localizeEvent, localizeTask, meetingCounts, planReminders, reviewPlan,
  type CalendarEvent, type DayClose, type Habit, type HabitLog, type PlannedReminder, type ReminderAction, type ReminderRule,
  type MeetingLink, type Project, type Settings, type Task,
} from "@hours/shared";
import type { Env } from "./app.ts";
import { allRecords } from "./sync.ts";

/** Longest range one request may cover. */
export const MAX_RANGE_MS = 48 * 60 * 60 * 1000;

/** Same shape as NativeReminder in apps/web/src/native/types.ts, so shells can schedule it as is. */
export interface UpcomingReminder {
  /** Stable per fire (reminder id plus fire time), the same key the in-app planner uses. */
  id: string;
  /** Epoch milliseconds. */
  at: number;
  title: string;
  body: string;
  actions: ReminderAction[];
  /** The daily review carries the screen to open when the notification is tapped. */
  data: { taskId: string } | { habitId: string; slot: string | null } | { open: string; date: string };
}

function validZone(tz: string | undefined): string | null {
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

function toUpcoming(f: PlannedReminder): UpcomingReminder {
  return {
    id: f.key,
    at: f.at,
    title: f.title,
    body: f.body,
    actions: f.actions,
    data:
      f.target_type === "task" ? { taskId: f.target }
      : f.target_type === "review" ? { open: `/close?date=${f.target}`, date: f.target }
      : { habitId: f.target, slot: f.slot },
  };
}

/** Plans every reminder fire for a user in (from, to], with wall-clock times read in `timeZone`. */
export async function upcomingReminders(userId: string, from: number, to: number, timeZone: string): Promise<UpcomingReminder[]> {
  const data = await allRecords(userId);
  // allRecords leaves out deleted records and returns only the data fields.
  const live = <T>(rows: Record<string, unknown>[]) => rows.map((r) => ({ ...r, deleted: false }) as T);
  const stored = data.settings.find((s) => s.id === "settings");
  const settings = { ...defaultSettings(), ...(stored ?? {}) } as Settings;
  const projects = new Map(live<Project>(data.project ?? []).map((p) => [p.id, p]));
  const plan = planReminders({
    from,
    to,
    timeZone,
    reminders: live<ReminderRule>(data.reminder),
    // Open tasks left in a finished project are hidden with it, reminders included.
    tasks: live<Task>(data.task).filter((t) => !hiddenWithProject(t, projects)).map((t) => localizeTask(t, timeZone)),
    habits: live<Habit>(data.habit),
    logs: live<HabitLog>(data.habit_log),
    events: live<CalendarEvent>(data.event).filter((e) => meetingCounts(e.response_status)).map((e) => localizeEvent(e, timeZone)),
    hidden: settings,
    links: live<MeetingLink>(data.meeting_link ?? []),
    quietHours: settings.quiet_hours,
    review: reviewPlan(settings, live<DayClose>(data.day_close)),
  });
  return plan.map(toUpcoming);
}

export function remindersRoutes() {
  const r = new Hono<Env>();

  r.get("/reminders/upcoming", async (c) => {
    const from = Date.parse(c.req.query("from") ?? "");
    const to = Date.parse(c.req.query("to") ?? "");
    const tz = validZone(c.req.query("tz"));
    if (Number.isNaN(from) || Number.isNaN(to)) return c.json({ error: "from and to must be ISO date-times." }, 400);
    if (to <= from) return c.json({ error: "to must be after from." }, 400);
    if (to - from > MAX_RANGE_MS) return c.json({ error: "The range can be at most 48 hours." }, 400);
    if (!tz) return c.json({ error: "tz must be an IANA time zone, for example Europe/London." }, 400);
    return c.json({ reminders: await upcomingReminders(c.get("user").id, from, to, tz) });
  });

  return r;
}
