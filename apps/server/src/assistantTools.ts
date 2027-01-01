// Assistant tools. The model decides which tool to call; plain code here does the real work over the
// user's own records. Nothing in this file writes data: propose_changes only collects proposal cards
// that the client applies after the person confirms.
//
// Privacy: tool results never contain task or event titles unless Settings.ai_privacy allows titles,
// and never contain notes unless it allows titles and notes. Category, project and habit names are
// always allowed because totals are reported per category, project and habit.

import {
  actualBlocks, addDays, breakOn, buildPlans, countOn, datesBetween, plannedBlocks, totals, dayMet, eventDays, eventLastDay, findFreeSlots, fuzzyScore, habitOn, isPausedOn, isTaskPaused, isHiddenMeeting, isScheduledOn, linkFor, minutesOf, minutesOn, slotsLogged, streak, taskState,
  timeFromMinutes,
  type BusyBlock, type GroupBy, type TimeBlock, type Calendar, type CalendarEvent, type Category, type DateStr, type EntityName, type Habit,
  type HabitLog, type MeetingLink, type Project, type Settings, type Task, type TimeEntry,
} from "@hours/shared";

export type Records = Record<EntityName, Record<string, unknown>[]>;
export type Privacy = Settings["ai_privacy"];

export type ProposalKind =
  | "create" | "move" | "schedule"
  | "update_task" | "delete_task" | "complete_task"
  | "meeting_review" | "hide_meeting" | "log_time" | "create_project" | "habit_log";

export const PROPOSAL_KINDS: ProposalKind[] = [
  "create", "move", "schedule", "update_task", "delete_task", "complete_task", "meeting_review", "hide_meeting", "log_time", "create_project",
  "habit_log",
];

/** Task fields update_task may change. Project and category are ids once validated. */
export interface TaskFields {
  title?: string;
  date?: DateStr | null;
  start_time?: string | null;
  duration?: number | null;
  due_time?: string | null;
  project?: string | null;
  category?: string | null;
  notes?: string;
  priority?: Task["priority"];
}

/**
 * A change the assistant suggests. Shown as a card; applied by the client only after confirmation.
 * Mirrored in apps/web/src/data/assistant.ts.
 * - create / move / schedule: a new task, or an existing task's day and time.
 * - update_task (`fields`), delete_task, complete_task: an existing task.
 * - meeting_review: the daily review answer for a meeting (`event_id`) or a timed task (`task_id`),
 *   on `date`: attended, didn't ("didnt", stored as skipped) or a different time (`start_time`-`end_time`).
 * - hide_meeting: hide a meeting from Hours, just this one (`scope` "this") or its whole series.
 * - log_time: `minutes` of work, starting at `start_time` when given.
 * - create_project: a new project called `title` in `category`.
 * - habit_log: a habit on `date`: minutes for a "takes time" habit (the day's total), a count for a
 *   counter habit (the day's total), or one slot time for a slots habit.
 */
export interface Proposal {
  id: string;
  kind: ProposalKind;
  /** Existing task, when the change is about one. */
  task_id: string | null;
  /** What the card is about: the task, meeting, project or log label. */
  title: string;
  date: DateStr | null;
  start_time: string | null;
  duration: number | null;
  category: string | null;
  project: string | null;
  reason: string;
  /** Calendar event, for meeting_review and hide_meeting. */
  event_id?: string | null;
  answer?: "attended" | "didnt" | "different_time" | null;
  end_time?: string | null;
  scope?: "this" | "series" | null;
  /** hide_meeting with scope "series": the Google series, or (no series) the title on its calendar. */
  series_id?: string | null;
  calendar?: string | null;
  fields?: TaskFields | null;
  minutes?: number | null;
  /**
   * A project name that matched nothing ("for Xeno"). The card asks "No project called Xeno. Create it?";
   * confirming creates the project first and uses it.
   */
  new_project?: { name: string; category: string | null } | null;
  /** The meeting is in Google and Hours did not create it: only Hours' own record changes. */
  stays_in_google?: boolean;
  /** Set when this card clashes with another card in the same batch (shown on the card). */
  conflict?: string | null;
  habit_id?: string | null;
  count?: number | null;
  slot?: string | null;
}

export interface ToolCtx {
  data: Records;
  /** The person's time zone, for reading time entries. */
  tz?: string | null;
  privacy: Privacy;
  today: DateStr;
  /** Minutes after local midnight, for "nothing before now" today. */
  nowMinute: number;
  proposals: Proposal[];
  drafts: string[];
  /** When false, propose_changes is refused (for summaries). */
  allowProposals: boolean;
}

const MAX_RANGE_DAYS = 62;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** OpenAI-style function definitions sent to the model. */
export const TOOL_DEFS = [
  fn("get_schedule", "Tasks and calendar events for a date range, with times and categories.", {
    range: rangeSchema(),
  }, ["range"]),
  fn("find_free_slots", "Free gaps of at least `duration` minutes in a date range. Respects the category's working hours, quiet weekends, meetings and timed tasks.", {
    range: rangeSchema(),
    duration: { type: "integer", description: "Minutes needed." },
    category: { type: "string", description: "Category id or name (optional)." },
  }, ["range", "duration"]),
  fn("get_totals", "Hours by category, project or tag in a date range: planned versus actual.", {
    range: rangeSchema(),
    group_by: { type: "string", enum: ["category", "project", "tag"] },
  }, ["range"]),
  fn("get_habits", "Habits with days met, days scheduled and current streak for a date range.", {
    range: rangeSchema(),
  }, ["range"]),
  fn("search_tasks", "Find tasks by text, project or tag. `state` narrows to inbox, overdue, unscheduled for a date, or any.", {
    query: { type: "string", description: "Text to match. May be empty." },
    state: { type: "string", enum: ["any", "inbox", "overdue", "open"] },
  }, []),
  fn("draft_message", "Draft a short, polite note for the person to send themselves, for example asking the organiser to move a meeting Hours does not own.", {
    to: { type: "string", description: "Who the note is for, if known." },
    about: { type: "string", description: "What the meeting or topic is." },
    ask: { type: "string", description: "What the person would like, e.g. 'move it to Thursday afternoon'." },
  }, ["ask"]),
  fn("propose_changes", [
    "Show proposed changes to the person as cards. Nothing is written until they confirm.",
    "Kinds: 'create' a new task (title, optional date, start_time, duration or end_time, project, category);",
    "'schedule' or 'move' an existing task's date or time; 'update_task' (task_id, fields); 'delete_task' (task_id); 'complete_task' (task_id);",
    "'meeting_review' (event_id or task_id, date, answer attended | didnt | different_time, start_time and end_time for different_time);",
    "'hide_meeting' (event_id, scope this | series); 'log_time' (minutes, label, optional date, start_time, project, category);",
    "'create_project' (title is the name, optional category);",
    "'habit_log' (habit_id, date, and minutes for a takes-time habit, count for a counter habit as the day's total, or slot HH:MM for a slots habit).",
    "Calendar events Hours did not create (owned_by_hours false) can only get meeting_review or hide_meeting, never update or delete.",
    "Events Hours created for a task (owned_by_hours true, with task_id) are changed through that task.",
  ].join(" "), {
    changes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: PROPOSAL_KINDS },
          task_id: { type: "string", description: "Existing task id." },
          event_id: { type: "string", description: "Calendar event id (meeting_review, hide_meeting)." },
          title: { type: "string", description: "Title for a new task, or the name for create_project." },
          date: { type: "string", description: "YYYY-MM-DD" },
          start_time: { type: "string", description: "HH:MM, 24 hour" },
          end_time: { type: "string", description: "HH:MM, 24 hour" },
          duration: { type: "integer", description: "Minutes" },
          category: { type: "string", description: "Category id or name" },
          project: { type: "string", description: "Project id or name" },
          answer: { type: "string", enum: ["attended", "didnt", "different_time"] },
          scope: { type: "string", enum: ["this", "series"] },
          minutes: { type: "integer", description: "Minutes worked (log_time)." },
          label: { type: "string", description: "What the time was spent on (log_time)." },
          habit_id: { type: "string", description: "Habit id (habit_log)." },
          count: { type: "integer", description: "Day's total for a counter habit (habit_log)." },
          slot: { type: "string", description: "HH:MM slot for a slots habit (habit_log)." },
          fields: {
            type: "object",
            description: "update_task: only the fields that change.",
            properties: {
              title: { type: "string" },
              date: { type: ["string", "null"], description: "YYYY-MM-DD, or null to take it off a day" },
              start_time: { type: ["string", "null"] },
              duration: { type: "integer" },
              due_time: { type: ["string", "null"] },
              project: { type: ["string", "null"], description: "Project id or name, or null to unlink" },
              category: { type: ["string", "null"] },
              notes: { type: "string" },
              priority: { type: "string", enum: ["none", "low", "medium", "high"] },
            },
          },
          reason: { type: "string", description: "One short line the person will read, e.g. 'your longest free stretch'." },
        },
        required: ["kind", "reason"],
      },
    },
  }, ["changes"]),
];

function fn(name: string, description: string, properties: Record<string, unknown>, required: string[]) {
  return { type: "function" as const, function: { name, description, parameters: { type: "object", properties, required } } };
}

function rangeSchema() {
  return {
    type: "object",
    description: "Inclusive date range.",
    properties: { from: { type: "string", description: "YYYY-MM-DD" }, to: { type: "string", description: "YYYY-MM-DD" } },
    required: ["from", "to"],
  };
}

// ---------- helpers ----------

function list<T>(data: Records, e: EntityName): T[] {
  return (data[e] ?? []) as unknown as T[];
}

/** Clamp a model-supplied range to something sane; default is the next seven days. */
export function parseRange(raw: unknown, today: DateStr): { from: DateStr; to: DateStr } {
  const r = (raw ?? {}) as { from?: unknown; to?: unknown };
  const from = typeof r.from === "string" && DATE_RE.test(r.from) ? r.from : today;
  let to = typeof r.to === "string" && DATE_RE.test(r.to) ? r.to : addDays(from, 6);
  if (to < from) to = from;
  if (to > addDays(from, MAX_RANGE_DAYS - 1)) to = addDays(from, MAX_RANGE_DAYS - 1);
  return { from, to };
}

const showTitles = (p: Privacy) => p !== "totals";
const showNotes = (p: Privacy) => p === "titles_notes";

function lookups(data: Records) {
  const categories = new Map(list<Category>(data, "category").map((c) => [c.id, c]));
  const projects = new Map(list<Project>(data, "project").map((p) => [p.id, p]));
  return { categories, projects };
}

function taskCat(t: Task, projects: Map<string, Project>): string | null {
  if (t.category) return t.category;
  if (t.project) return projects.get(t.project)?.category ?? null;
  return null;
}

/** Resolve a category or project given as id or (case-insensitive) name. */
function resolveByIdOrName<T extends { id: string; name: string }>(map: Map<string, T>, v: unknown): T | undefined {
  if (typeof v !== "string" || !v.trim()) return undefined;
  if (map.has(v)) return map.get(v);
  const low = v.trim().toLowerCase();
  for (const x of map.values()) if (x.name.toLowerCase() === low) return x;
  return undefined;
}

/**
 * Resolve a project or category the way people say it: id, exact name, then the single best loose
 * match ("xeno" finds "Xeno launch"). Open ones win over finished ones. Undefined when nothing fits
 * or two fit equally well.
 */
export function resolveFuzzy<T extends { id: string; name: string; archived?: boolean; deleted?: boolean }>(map: Map<string, T>, v: unknown): T | undefined {
  const exact = resolveByIdOrName(map, v);
  if (exact) return exact;
  if (typeof v !== "string" || !v.trim()) return undefined;
  const scored = [...map.values()]
    .filter((x) => !x.deleted)
    .map((x) => ({ x, s: (fuzzyScore(v, x.name) ?? -1) - (x.archived ? 20 : 0) }))
    .filter((r) => r.s >= 45)
    .sort((a, b) => b.s - a.s);
  if (!scored.length) return undefined;
  if (scored.length > 1 && scored[1]!.s === scored[0]!.s) return undefined;
  return scored[0]!.x;
}

function settingsOf(data: Records): Partial<Settings> {
  return ((data.settings ?? []).find((r) => r.id === "settings") ?? {}) as Partial<Settings>;
}

/** The task Hours created this event for, if any (owned events carry the task's Google event id). */
function taskForEvent(data: Records, e: CalendarEvent): Task | undefined {
  if (!e.owned_by_hours) return undefined;
  return list<Task>(data, "task").find((t) => !t.deleted && t.google_event_id === e.google_event_id);
}

export function busyBlocks(data: Records, from: DateStr, to: DateStr): BusyBlock[] {
  const out: BusyBlock[] = [];
  for (const t of list<Task>(data, "task")) {
    if (!t.date || !t.start_time || t.completed_at || isTaskPaused(t) || t.date < from || t.date > to) continue;
    const s = minutesOf(t.start_time);
    out.push({ date: t.date, start: s, end: s + (t.duration ?? 30) });
  }
  for (const e of list<CalendarEvent>(data, "event")) {
    if (e.all_day || !e.start_time) continue;
    for (const { date, span } of eventDays(e, from, to)) if (span) out.push({ date, start: span.start, end: span.end });
  }
  return out;
}

// ---------- tools ----------

export function getSchedule(ctx: ToolCtx, args: { range?: unknown }) {
  const { from, to } = parseRange(args.range, ctx.today);
  const { categories, projects } = lookups(ctx.data);
  const items: Record<string, unknown>[] = [];
  const calendars = new Map(list<Calendar>(ctx.data, "calendar").map((c) => [c.id, c]));
  const settings = settingsOf(ctx.data);
  const links = list<MeetingLink>(ctx.data, "meeting_link");
  for (const t of list<Task>(ctx.data, "task")) {
    if (t.deleted || !t.date || t.date < from || t.date > to || isTaskPaused(t)) continue;
    const cat = taskCat(t, projects);
    items.push({
      type: "task",
      id: t.id,
      date: t.date,
      start: t.start_time,
      end: t.start_time ? timeFromMinutes(minutesOf(t.start_time) + (t.duration ?? 30)) : null,
      duration: t.duration,
      by: t.due_time,
      category: cat ? categories.get(cat)?.name ?? null : null,
      project: t.project ? projects.get(t.project)?.name ?? null : null,
      priority: t.priority,
      done: !!t.completed_at,
      on_calendar: !!t.google_event_id,
      ...(showTitles(ctx.privacy) ? { title: t.title } : {}),
      ...(showNotes(ctx.privacy) && t.notes ? { notes: t.notes } : {}),
    });
  }
  for (const e of list<CalendarEvent>(ctx.data, "event")) {
    if (e.deleted || eventLastDay(e) < from || e.date > to) continue;
    const task = taskForEvent(ctx.data, e);
    const link = linkFor(e, links);
    items.push({
      type: "event",
      id: e.id,
      date: e.date,
      end_date: e.end_date ?? e.date,
      // Times are in the asking device's zone.
      start: e.start_time,
      end: e.end_time,
      all_day: e.all_day,
      calendar: calendars.get(e.calendar)?.name ?? null,
      // Events Hours did not create are read-only: Hours never edits them. Ones it created for a
      // task are changed through that task (task_id).
      owned_by_hours: e.owned_by_hours,
      task_id: task?.id ?? null,
      response_status: e.response_status ?? null,
      series_id: e.recurring_event_id ?? null,
      project: link ? projects.get(link.project)?.name ?? null : null,
      hidden: isHiddenMeeting(e, settings, links),
      ...(showTitles(ctx.privacy) ? { title: e.title } : {}),
    });
  }
  items.sort((a, b) => `${a.date} ${a.start ?? "99"}`.localeCompare(`${b.date} ${b.start ?? "99"}`));
  return { from, to, titles_hidden: !showTitles(ctx.privacy), items };
}

export function findSlotsTool(ctx: ToolCtx, args: { range?: unknown; duration?: unknown; category?: unknown }) {
  const { from, to } = parseRange(args.range, ctx.today);
  const duration = Math.min(Math.max(Math.round(Number(args.duration) || 30), 5), 12 * 60);
  const { categories } = lookups(ctx.data);
  const cat = resolveByIdOrName(categories, args.category);
  const slots = findFreeSlots({ from, to }, duration, busyBlocks(ctx.data, from, to), {
    workingHours: cat?.working_hours ?? null,
    quietWeekends: cat?.quiet_weekends ?? false,
    earliest: { date: ctx.today, minute: ctx.nowMinute },
    limit: 12,
  });
  return {
    duration,
    category: cat?.name ?? null,
    slots: slots.map((s) => ({ date: s.date, start: timeFromMinutes(s.start), end: timeFromMinutes(s.end), minutes: s.end - s.start })),
  };
}

/**
 * Hours by category, project or tag, counted with the same rules as the Review screen: meetings
 * that happened, done tasks, review answers, timers and added work are actual; planned is the part
 * of the plan that has already happened (the whole plan for a range in the future).
 */
export function getTotals(ctx: ToolCtx, args: { range?: unknown; group_by?: unknown }, includeMinutes = false) {
  const { from, to } = parseRange(args.range, ctx.today);
  const by: GroupBy = args.group_by === "project" || args.group_by === "tag" ? args.group_by : "category";
  const { categories, projects } = lookups(ctx.data);
  const tasks = new Map(list<Task>(ctx.data, "task").map((t) => [t.id, t]));
  const plans = buildPlans({
    tasks: [...tasks.values()],
    events: list<CalendarEvent>(ctx.data, "event"),
    projects,
    categories,
    calendars: new Map(list<Calendar>(ctx.data, "calendar").map((c) => [c.id, c])),
    links: list<MeetingLink>(ctx.data, "meeting_link"),
    hidden: settingsOf(ctx.data),
  }, from, to);
  // Entries take their project and category from their task when they have none of their own.
  const entries = list<TimeEntry>(ctx.data, "time_entry").map((e) => {
    if (e.category) return e;
    const t = e.task ? tasks.get(e.task) : undefined;
    const project = e.project ?? t?.project ?? null;
    const category = (project ? projects.get(project)?.category : null) ?? (t ? taskCat(t, projects) : null);
    return { ...e, project, category };
  });
  const future = from > ctx.today;
  const now = new Date();
  const planned: TimeBlock[] = [];
  const actual: TimeBlock[] = [];
  for (const date of datesBetween(from, to)) {
    const until = date < ctx.today ? null : date > ctx.today ? -1 : ctx.nowMinute;
    const input = { date, plans: plans.get(date) ?? [], entries, until, now, timeZone: ctx.tz ?? undefined };
    planned.push(...plannedBlocks(input, !future));
    actual.push(...actualBlocks(input));
  }
  const name = (key: string | null): string => {
    if (by === "tag") return key ?? "(untagged)";
    if (!key) return by === "project" ? "(no project)" : "(no category)";
    return (by === "project" ? projects.get(key)?.name : categories.get(key)?.name) ?? "(unknown)";
  };
  const hours = (m: number) => Math.round((m / 60) * 10) / 10;
  return {
    from,
    to,
    group_by: by,
    planned_counts: future ? "the whole plan" : "only the part of the plan that has already happened",
    groups: totals(planned, actual, by).map((r) => ({ group: name(r.key), planned_hours: hours(r.planned), actual_hours: hours(r.actual), ...(includeMinutes ? { planned_minutes: r.planned, actual_minutes: r.actual } : {}) })),
  };
}

export function getHabits(ctx: ToolCtx, args: { range?: unknown }) {
  const { from, to } = parseRange(args.range, ctx.today);
  const logs = list<HabitLog>(ctx.data, "habit_log");
  const habits = list<Habit>(ctx.data, "habit").filter((h) => !h.archived);
  const last = to < ctx.today ? to : ctx.today;
  return {
    from,
    to,
    habits: habits.map((h) => {
      // What is asked on the last day of the range: a breather may have lightened or paused it.
      const asked = habitOn(h, last);
      const brk = breakOn(h, last);
      let scheduled = 0;
      let met = 0;
      for (let d = from; d <= last; d = addDays(d, 1)) {
        if (!isScheduledOn(h, d)) continue;
        scheduled++;
        if (dayMet(h, logs, d)) met++;
      }
      return {
        id: h.id, name: h.name, kind: h.kind, target: asked.target, schedule: asked.schedule.type, days_scheduled: scheduled, days_met: met, streak: streak(h, logs, ctx.today),
        ...(h.kind === "slots" ? { slots: asked.slots } : {}),
        // Paused days are not scheduled and never break a streak.
        ...(brk ? { [brk.mode === "pause" ? "paused" : "lighter"]: { from: brk.from, to: brk.to } } : {}),
        // What is logged on the last day of the range (the day being reviewed, for one-day ranges).
        [`logged_on_${to}`]: h.kind === "duration" ? { minutes: minutesOn(logs, h.id, to) } : h.kind === "slots" ? { slots: [...slotsLogged(logs, h.id, to)] } : { count: countOn(logs, h.id, to) },
      };
    }),
  };
}

export function searchTasks(ctx: ToolCtx, args: { query?: unknown; state?: unknown }) {
  const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
  const state = typeof args.state === "string" ? args.state : "any";
  const { categories, projects } = lookups(ctx.data);
  const out: Record<string, unknown>[] = [];
  for (const t of list<Task>(ctx.data, "task")) {
    const st = taskState(t);
    if (state === "inbox" && (st !== "inbox" || t.completed_at)) continue;
    if (state === "open" && t.completed_at) continue;
    if (state === "overdue" && !(t.date && t.date < ctx.today && !t.completed_at && !isTaskPaused(t) && !isPausedOn(t, ctx.today))) continue;
    if (q) {
      const project = t.project ? projects.get(t.project)?.name ?? "" : "";
      const hay = [t.title, project, ...t.tags, showNotes(ctx.privacy) ? t.notes : ""].join(" ").toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const cat = taskCat(t, projects);
    out.push({
      id: t.id,
      state: st,
      date: t.date,
      week: t.week,
      start: t.start_time,
      by: t.due_time,
      duration: t.duration,
      category: cat ? categories.get(cat)?.name ?? null : null,
      project: t.project ? projects.get(t.project)?.name ?? null : null,
      tags: t.tags,
      done: !!t.completed_at,
      ...(isTaskPaused(t) ? { paused: true } : {}),
      ...(showTitles(ctx.privacy) ? { title: t.title } : {}),
      ...(showNotes(ctx.privacy) && t.notes ? { notes: t.notes } : {}),
    });
    if (out.length >= 30) break;
  }
  return { count: out.length, titles_hidden: !showTitles(ctx.privacy), tasks: out };
}

export function draftMessage(ctx: ToolCtx, args: { to?: unknown; about?: unknown; ask?: unknown }) {
  const to = typeof args.to === "string" && args.to.trim() ? args.to.trim() : "";
  const about = typeof args.about === "string" && args.about.trim() ? args.about.trim() : "our meeting";
  const ask = typeof args.ask === "string" && args.ask.trim() ? args.ask.trim() : "find another time";
  const draft = `${to ? `Hi ${to},` : "Hi,"}\n\nWould it be possible to ${ask.replace(/\.$/, "")} for ${about}? Happy to work around what suits you.\n\nThanks!`;
  ctx.drafts.push(draft);
  return { draft, note: "Shown to the person to copy and send themselves. Hours does not send it." };
}

type Raw = Record<string, unknown>;
const PRIORITIES: Task["priority"][] = ["none", "low", "medium", "high"];
const ANSWERS = ["attended", "didnt", "different_time"] as const;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const dateArg = (v: unknown): DateStr | null => (typeof v === "string" && DATE_RE.test(v) ? v : null);
const timeArg = (v: unknown): string | null => (typeof v === "string" && TIME_RE.test(v) ? v : null);
const minutesArg = (v: unknown, max: number): number | null =>
  Number.isFinite(Number(v)) && Number(v) > 0 ? Math.min(Math.round(Number(v)), max) : null;
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** The time slot a proposal would fill, for spotting clashes inside one batch. */
function proposalSlot(p: Proposal, tasks: Map<string, Task>): { date: DateStr; start: number; end: number } | null {
  const task = p.task_id ? tasks.get(p.task_id) : undefined;
  let date: DateStr | null = null;
  let start: string | null = null;
  let duration: number | null = null;
  if (p.kind === "create" || p.kind === "move" || p.kind === "schedule") {
    date = p.date;
    start = p.start_time ?? (p.kind === "move" ? task?.start_time ?? null : null);
    duration = p.duration ?? task?.duration ?? 30;
  } else if (p.kind === "update_task" && p.fields && (has(p.fields, "date") || has(p.fields, "start_time") || has(p.fields, "duration"))) {
    date = has(p.fields, "date") ? p.fields.date ?? null : task?.date ?? null;
    start = has(p.fields, "start_time") ? p.fields.start_time ?? null : task?.start_time ?? null;
    duration = p.fields.duration ?? task?.duration ?? 30;
  } else {
    return null;
  }
  if (!date || !start) return null;
  const s = minutesOf(start);
  return { date, start: s, end: s + (duration ?? 30) };
}

/**
 * Flag proposals in the same batch that would fill overlapping time (two tasks placed at 15:00, or a
 * move into a slot a new task takes). The card shows the note; the model is told so it can fix it.
 */
export function markConflicts(proposals: Proposal[], tasks: Map<string, Task>): { a: string; b: string }[] {
  const clashes: { a: string; b: string }[] = [];
  const slots = proposals.map((p) => ({ p, s: proposalSlot(p, tasks) }));
  for (const x of slots) x.p.conflict = null;
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i]!;
      const b = slots[j]!;
      if (!a.s || !b.s || a.s.date !== b.s.date || a.s.start >= b.s.end || b.s.start >= a.s.end) continue;
      if (a.p.task_id && a.p.task_id === b.p.task_id) continue;
      const at = timeFromMinutes(Math.max(a.s.start, b.s.start));
      clashes.push({ a: a.p.id, b: b.p.id });
      b.p.conflict = `Overlaps “${a.p.title}” at ${at}.`;
      a.p.conflict ??= `Overlaps “${b.p.title}” at ${at}.`;
    }
  }
  return clashes;
}

export function proposeChanges(ctx: ToolCtx, args: { changes?: unknown }) {
  if (!ctx.allowProposals) return { error: "Proposals are not available for this request." };
  const raw = Array.isArray(args.changes) ? (args.changes.slice(0, 20) as Raw[]) : [];
  const { categories, projects } = lookups(ctx.data);
  const tasks = new Map(list<Task>(ctx.data, "task").filter((t) => !t.deleted).map((t) => [t.id, t]));
  const events = new Map(list<CalendarEvent>(ctx.data, "event").filter((e) => !e.deleted).map((e) => [e.id, e]));
  const rejected: { index: number; reason: string }[] = [];
  let shown = 0;
  const base = { task_id: null, title: "", date: null, start_time: null, duration: null, category: null, project: null, reason: "" };
  const push = (p: Partial<Proposal> & Pick<Proposal, "kind">) => {
    ctx.proposals.push({ ...base, ...p, id: `p${ctx.proposals.length + 1}` });
    shown++;
  };

  /** Project and category from loose names. "for Xeno" may name either; an unknown project is offered for creation. */
  const place = (projectArg: unknown, categoryArg: unknown) => {
    let proj = resolveFuzzy(projects, projectArg);
    let cat = resolveFuzzy(categories, categoryArg);
    let newProject: Proposal["new_project"] = null;
    const pName = str(projectArg, 100);
    if (!proj && pName) {
      const asCat = cat ? undefined : resolveFuzzy(categories, pName);
      if (asCat) cat = asCat;
      else newProject = { name: pName, category: cat?.id ?? null };
    }
    const cName = str(categoryArg, 100);
    if (!cat && !proj && cName) proj = resolveFuzzy(projects, cName);
    return { project: proj?.id ?? null, category: cat?.id ?? proj?.category ?? null, newProject };
  };

  /** A task, by its id or by the id of an event Hours created for it. A string explains a refusal. */
  const taskRef = (c: Raw): Task | string => {
    const id = str(c.task_id, 100) || str(c.event_id, 100);
    const t = tasks.get(id);
    if (t) return t;
    const e = events.get(id);
    if (e) {
      const owned = taskForEvent(ctx.data, e);
      if (owned) return owned;
      return "That is a calendar event Hours did not create, so Hours never edits or deletes it. Use meeting_review with answer didnt (and hide_meeting if they want it out of Hours), or offer draft_message.";
    }
    return "task_id not found";
  };

  raw.forEach((c, index) => {
    if (!c || typeof c !== "object") return rejected.push({ index, reason: "each change must be an object" });
    const kind = c.kind as ProposalKind;
    if (!PROPOSAL_KINDS.includes(kind)) return rejected.push({ index, reason: `kind must be one of ${PROPOSAL_KINDS.join(", ")}` });
    const reason = str(c.reason, 200);
    const date = dateArg(c.date);
    const start = timeArg(c.start_time);
    const end = timeArg(c.end_time);
    let duration = minutesArg(c.duration, 24 * 60);
    if (!duration && start && end && minutesOf(end) > minutesOf(start)) duration = minutesOf(end) - minutesOf(start);

    switch (kind) {
      case "create": {
        const title = str(c.title, 300);
        if (!title) return rejected.push({ index, reason: "create needs a title" });
        const where = place(c.project, c.category);
        return push({ kind, title, date, start_time: start, duration, category: where.category, project: where.project, new_project: where.newProject, reason });
      }
      case "move":
      case "schedule": {
        const t = taskRef(c);
        if (typeof t === "string") return rejected.push({ index, reason: t });
        if (!date && !start) return rejected.push({ index, reason: "move and schedule need a date or start_time" });
        if (kind === "schedule" && !start) return rejected.push({ index, reason: "schedule needs a start_time" });
        const where = place(c.project, c.category);
        // The title goes only to the person's own client, never back to the model.
        return push({
          kind, task_id: t.id, title: t.title, date: date ?? t.date ?? null, start_time: start, duration: duration ?? t.duration ?? null,
          category: where.category ?? t.category ?? null, project: where.project ?? t.project ?? null, reason,
        });
      }
      case "update_task": {
        const t = taskRef(c);
        if (typeof t === "string") return rejected.push({ index, reason: t });
        // Models sometimes put the fields at the top level; accept that too (but never `title` there,
        // which some models fill with the old title).
        const nested = !!c.fields && typeof c.fields === "object";
        const f = (nested ? c.fields : c) as Raw;
        const fields: TaskFields = {};
        const bad: string[] = [];
        let newProject: Proposal["new_project"] = null;
        if (nested && has(f, "title")) {
          const v = str(f.title, 300);
          if (v) fields.title = v;
          else bad.push("title");
        }
        if (!nested && str(c.new_title, 300)) fields.title = str(c.new_title, 300);
        if (has(f, "date")) {
          if (f.date === null) fields.date = null;
          else if (dateArg(f.date)) fields.date = dateArg(f.date);
          else bad.push("date");
        }
        for (const k of ["start_time", "due_time"] as const) {
          if (!has(f, k)) continue;
          if (f[k] === null) fields[k] = null;
          else if (timeArg(f[k])) fields[k] = timeArg(f[k]);
          else bad.push(k);
        }
        if (has(f, "duration")) {
          const d = minutesArg(f.duration, 24 * 60);
          if (d) fields.duration = d;
          else bad.push("duration");
        }
        if (has(f, "project")) {
          if (f.project === null || f.project === "") fields.project = null;
          else {
            const where = place(f.project, null);
            if (where.project) {
              fields.project = where.project;
              if (!t.category && where.category) fields.category = where.category;
            } else if (where.newProject) newProject = where.newProject;
            else if (where.category) fields.category = where.category;
          }
        }
        if (has(f, "category")) {
          if (f.category === null || f.category === "") fields.category = null;
          else {
            const cat = resolveFuzzy(categories, f.category);
            if (cat) fields.category = cat.id;
            else bad.push("category (no category by that name)");
          }
        }
        if (has(f, "notes") && typeof f.notes === "string") fields.notes = f.notes.slice(0, 5000);
        if (has(f, "priority")) {
          if (PRIORITIES.includes(f.priority as Task["priority"])) fields.priority = f.priority as Task["priority"];
          else bad.push("priority");
        }
        if (!Object.keys(fields).length && !newProject) {
          return rejected.push({ index, reason: `update_task needs at least one valid field${bad.length ? ` (not valid: ${bad.join(", ")})` : ""}` });
        }
        return push({
          kind, task_id: t.id, title: t.title, fields, new_project: newProject,
          date: fields.date !== undefined ? fields.date : t.date,
          start_time: fields.start_time !== undefined ? fields.start_time : t.start_time,
          duration: fields.duration ?? t.duration,
          category: fields.category !== undefined ? fields.category : t.category,
          project: fields.project !== undefined ? fields.project : t.project,
          reason,
        });
      }
      case "delete_task":
      case "complete_task": {
        const t = taskRef(c);
        if (typeof t === "string") return rejected.push({ index, reason: t });
        if (kind === "complete_task" && t.completed_at) return rejected.push({ index, reason: "that task is already done" });
        return push({ kind, task_id: t.id, title: t.title, date: t.date, start_time: t.start_time, duration: t.duration, category: t.category, project: t.project, reason });
      }
      case "meeting_review": {
        const answer = ANSWERS.find((a) => a === c.answer);
        if (!answer) return rejected.push({ index, reason: "answer must be attended, didnt or different_time" });
        if (answer === "different_time" && (!start || !end || minutesOf(end) <= minutesOf(start))) {
          return rejected.push({ index, reason: "different_time needs start_time and a later end_time" });
        }
        const e = events.get(str(c.event_id, 100)) ?? events.get(str(c.task_id, 100));
        const owned = e ? taskForEvent(ctx.data, e) : undefined;
        if (e && !owned) {
          if (e.all_day || !e.start_time) return rejected.push({ index, reason: "all-day events have no review answer" });
          const day = date ?? e.date;
          if (day < e.date || day > eventLastDay(e)) return rejected.push({ index, reason: `that meeting is on ${e.date}` });
          return push({
            kind, event_id: e.id, title: e.title, date: day, answer, calendar: e.calendar, stays_in_google: true,
            start_time: answer === "different_time" ? start : e.start_time, end_time: answer === "different_time" ? end : e.end_time, reason,
          });
        }
        // A timed task, or the event Hours created for one: answered as the task.
        const t = owned ?? tasks.get(str(c.task_id, 100)) ?? tasks.get(str(c.event_id, 100));
        if (!t) return rejected.push({ index, reason: "event_id or task_id not found" });
        if (!t.date || !t.start_time) return rejected.push({ index, reason: "that task has no time to review; use complete_task or log_time" });
        return push({
          kind, task_id: t.id, title: t.title, date: t.date, answer, category: t.category, project: t.project, duration: t.duration,
          start_time: answer === "different_time" ? start : t.start_time,
          end_time: answer === "different_time" ? end : timeFromMinutes(minutesOf(t.start_time) + (t.duration ?? 30)),
          reason,
        });
      }
      case "hide_meeting": {
        const e = events.get(str(c.event_id, 100));
        if (!e) return rejected.push({ index, reason: "event_id not found" });
        const owned = taskForEvent(ctx.data, e);
        if (owned) return rejected.push({ index, reason: `Hours created this event for task ${owned.id}; use delete_task or update_task on it` });
        const scope = c.scope === "series" ? "series" : "this";
        return push({
          kind, event_id: e.id, title: e.title, date: date && date >= e.date && date <= eventLastDay(e) ? date : e.date,
          start_time: e.start_time, end_time: e.end_time, scope, series_id: scope === "series" ? e.recurring_event_id ?? null : null,
          calendar: e.calendar, stays_in_google: true, reason,
        });
      }
      case "log_time": {
        const minutes = minutesArg(c.minutes ?? c.duration, 12 * 60)
          ?? (start && end && minutesOf(end) > minutesOf(start) ? minutesOf(end) - minutesOf(start) : null);
        if (!minutes) return rejected.push({ index, reason: "log_time needs minutes" });
        const t = str(c.task_id, 100) ? tasks.get(str(c.task_id, 100)) : undefined;
        const label = str(c.label, 200) || str(c.title, 200) || t?.title || "";
        if (!label) return rejected.push({ index, reason: "log_time needs a label" });
        const where = place(c.project, c.category);
        return push({
          kind, task_id: t?.id ?? null, title: label, date: date ?? ctx.today, start_time: start, minutes, duration: minutes,
          project: where.project ?? t?.project ?? null, category: where.category ?? t?.category ?? null, new_project: where.newProject, reason,
        });
      }
      case "habit_log": {
        const h = list<Habit>(ctx.data, "habit").find((x) => x.id === str(c.habit_id, 100) && !x.deleted);
        if (!h || h.archived) return rejected.push({ index, reason: "habit_id not found" });
        const day = date ?? ctx.today;
        if (h.kind === "duration") {
          const minutes = minutesArg(c.minutes ?? c.duration, 12 * 60);
          if (!minutes) return rejected.push({ index, reason: "a takes-time habit needs minutes" });
          return push({ kind, habit_id: h.id, title: h.name, date: day, minutes, category: h.category, reason });
        }
        if (h.kind === "counter") {
          const n = Number(c.count);
          if (!Number.isInteger(n) || n < 0 || n > 100) return rejected.push({ index, reason: "a counter habit needs count, the day's total" });
          return push({ kind, habit_id: h.id, title: h.name, date: day, count: n, category: h.category, reason });
        }
        const slot = timeArg(c.slot);
        if (!slot || !h.slots.includes(slot)) return rejected.push({ index, reason: `slot must be one of ${h.slots.join(", ")}` });
        return push({ kind, habit_id: h.id, title: h.name, date: day, slot, category: h.category, reason });
      }
      case "create_project": {
        const name = str(c.title, 100) || str(c.name, 100);
        if (!name) return rejected.push({ index, reason: "create_project needs a name in title" });
        if (resolveByIdOrName(projects, name)) return rejected.push({ index, reason: `a project called ${name} already exists` });
        const cat = resolveFuzzy(categories, c.category);
        return push({ kind, title: name, category: cat?.id ?? null, reason });
      }
    }
  });

  const conflicts = markConflicts(ctx.proposals, tasks);
  return {
    shown,
    rejected,
    ...(conflicts.length
      ? { conflicts: conflicts.map((x) => `${x.a} overlaps ${x.b}`), conflict_note: "Some proposals overlap each other. Pick different times with find_free_slots, or tell the person." }
      : {}),
    note: "Cards are shown to the person in this order. Nothing changes until they confirm.",
  };
}

export function runTool(ctx: ToolCtx, name: string, args: Record<string, unknown>): unknown {
  switch (name) {
    case "get_schedule": return getSchedule(ctx, args);
    case "find_free_slots": return findSlotsTool(ctx, args);
    case "get_totals": return getTotals(ctx, args);
    case "get_habits": return getHabits(ctx, args);
    case "search_tasks": return searchTasks(ctx, args);
    case "draft_message": return draftMessage(ctx, args);
    case "propose_changes": return proposeChanges(ctx, args);
    default: return { error: `Unknown tool ${name}` };
  }
}
