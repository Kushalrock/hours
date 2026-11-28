// Assistant tools. The model decides which tool to call; plain code here does the real work over the
// user's own records. Nothing in this file writes data: propose_changes only collects proposal cards
// that the client applies after the person confirms.
//
// Privacy: tool results never contain task or event titles unless Settings.ai_privacy allows titles,
// and never contain notes unless it allows titles and notes. Category, project and habit names are
// always allowed because totals are reported per category, project and habit.

import {
  addDays, dayMet, eventDays, eventLastDay, findFreeSlots, isScheduledOn, minutesOf, streak, taskState, timeFromMinutes,
  type BusyBlock, type CalendarEvent, type Category, type DateStr, type EntityName, type Habit,
  type HabitLog, type Project, type Settings, type Task, type TimeEntry,
} from "@hours/shared";

export type Records = Record<EntityName, Record<string, unknown>[]>;
export type Privacy = Settings["ai_privacy"];

/** A change the assistant suggests. Shown as a card; applied by the client only after confirmation. */
export interface Proposal {
  id: string;
  kind: "create" | "move" | "schedule";
  /** Existing task for move and schedule; null for create. */
  task_id: string | null;
  title: string;
  date: DateStr | null;
  start_time: string | null;
  duration: number | null;
  category: string | null;
  project: string | null;
  reason: string;
}

export interface ToolCtx {
  data: Records;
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
  fn("propose_changes", "Show proposed changes to the person as cards. Nothing is written until they confirm. Use kind 'create' for a new task, 'schedule' to give an existing task a date and start time, 'move' to change an existing task's date or time. Never use it for calendar events.", {
    changes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["create", "move", "schedule"] },
          task_id: { type: "string", description: "Existing task id (move, schedule)." },
          title: { type: "string", description: "Title for a new task (create)." },
          date: { type: "string", description: "YYYY-MM-DD" },
          start_time: { type: "string", description: "HH:MM, 24 hour" },
          duration: { type: "integer", description: "Minutes" },
          category: { type: "string", description: "Category id or name" },
          project: { type: "string", description: "Project id or name" },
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

function busyBlocks(data: Records, from: DateStr, to: DateStr): BusyBlock[] {
  const out: BusyBlock[] = [];
  for (const t of list<Task>(data, "task")) {
    if (!t.date || !t.start_time || t.completed_at || t.date < from || t.date > to) continue;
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
  for (const t of list<Task>(ctx.data, "task")) {
    if (!t.date || t.date < from || t.date > to) continue;
    const cat = taskCat(t, projects);
    items.push({
      type: "task",
      id: t.id,
      date: t.date,
      start: t.start_time,
      end: t.start_time ? timeFromMinutes(minutesOf(t.start_time) + (t.duration ?? 30)) : null,
      by: t.due_time,
      category: cat ? categories.get(cat)?.name ?? null : null,
      project: t.project ? projects.get(t.project)?.name ?? null : null,
      done: !!t.completed_at,
      ...(showTitles(ctx.privacy) ? { title: t.title } : {}),
      ...(showNotes(ctx.privacy) && t.notes ? { notes: t.notes } : {}),
    });
  }
  for (const e of list<CalendarEvent>(ctx.data, "event")) {
    if (eventLastDay(e) < from || e.date > to) continue;
    items.push({
      type: "event",
      id: e.id,
      date: e.date,
      end_date: e.end_date ?? e.date,
      start: e.start_time,
      end: e.end_time,
      all_day: e.all_day,
      // Events Hours did not create are read-only: Hours never edits them.
      editable_by_hours: false,
      owned_by_hours: e.owned_by_hours,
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

function entryMinutes(e: TimeEntry): number {
  if (!e.end) return 0;
  return Math.max(0, (Date.parse(e.end) - Date.parse(e.start)) / 60000);
}

export function getTotals(ctx: ToolCtx, args: { range?: unknown; group_by?: unknown }) {
  const { from, to } = parseRange(args.range, ctx.today);
  const by = args.group_by === "project" || args.group_by === "tag" ? args.group_by : "category";
  const { categories, projects } = lookups(ctx.data);
  const tasks = new Map(list<Task>(ctx.data, "task").map((t) => [t.id, t]));
  const groups = new Map<string, { planned: number; actual: number }>();
  const add = (keys: string[], kind: "planned" | "actual", min: number) => {
    for (const k of keys.length ? keys : ["(none)"]) {
      const g = groups.get(k) ?? { planned: 0, actual: 0 };
      g[kind] += min;
      groups.set(k, g);
    }
  };
  const keysFor = (category: string | null, project: string | null, task: Task | undefined): string[] => {
    if (by === "tag") return task?.tags ?? [];
    if (by === "project") return project ? [projects.get(project)?.name ?? "(unknown)"] : [];
    const c = category ?? (project ? projects.get(project)?.category ?? null : null);
    return c ? [categories.get(c)?.name ?? "(unknown)"] : [];
  };

  for (const e of list<TimeEntry>(ctx.data, "time_entry")) {
    const day = e.start.slice(0, 10);
    if (day < from || day > to || e.skipped) continue;
    const task = e.task ? tasks.get(e.task) : undefined;
    const category = e.category ?? (task ? taskCat(task, projects) : null);
    const project = e.project ?? task?.project ?? null;
    add(keysFor(category, project, task), e.source === "planned" ? "planned" : "actual", entryMinutes(e));
  }
  // Timed tasks count as planned time.
  for (const t of tasks.values()) {
    if (!t.date || !t.start_time || t.date < from || t.date > to) continue;
    add(keysFor(taskCat(t, projects), t.project, t), "planned", t.duration ?? 30);
  }
  const hours = (m: number) => Math.round((m / 60) * 10) / 10;
  return {
    from,
    to,
    group_by: by,
    groups: [...groups.entries()].map(([group, g]) => ({ group, planned_hours: hours(g.planned), actual_hours: hours(g.actual) })),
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
      let scheduled = 0;
      let met = 0;
      for (let d = from; d <= last; d = addDays(d, 1)) {
        if (!isScheduledOn(h, d)) continue;
        scheduled++;
        if (dayMet(h, logs, d)) met++;
      }
      return { name: h.name, kind: h.kind, target: h.target, schedule: h.schedule.type, days_scheduled: scheduled, days_met: met, streak: streak(h, logs, ctx.today) };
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
    if (state === "overdue" && !(t.date && t.date < ctx.today && !t.completed_at)) continue;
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

export function proposeChanges(ctx: ToolCtx, args: { changes?: unknown }) {
  if (!ctx.allowProposals) return { error: "Proposals are not available for this request." };
  const raw = Array.isArray(args.changes) ? args.changes.slice(0, 20) : [];
  const { categories, projects } = lookups(ctx.data);
  const tasks = new Map(list<Task>(ctx.data, "task").map((t) => [t.id, t]));
  const events = new Map(list<CalendarEvent>(ctx.data, "event").map((e) => [e.id, e]));
  const rejected: { index: number; reason: string }[] = [];
  let shown = 0;

  raw.forEach((c: Record<string, unknown>, index) => {
    const kind = c?.kind;
    if (kind !== "create" && kind !== "move" && kind !== "schedule") return rejected.push({ index, reason: "kind must be create, move or schedule" });
    const date = typeof c.date === "string" && DATE_RE.test(c.date) ? c.date : null;
    const start = typeof c.start_time === "string" && TIME_RE.test(c.start_time) ? c.start_time : null;
    const duration = Number.isFinite(Number(c.duration)) && Number(c.duration) > 0 ? Math.min(Math.round(Number(c.duration)), 24 * 60) : null;
    const reason = typeof c.reason === "string" ? c.reason.slice(0, 200) : "";
    const cat = resolveByIdOrName(categories, c.category);
    const proj = resolveByIdOrName(projects, c.project);
    let title = "";
    let taskId: string | null = null;

    if (kind === "create") {
      title = typeof c.title === "string" ? c.title.trim().slice(0, 300) : "";
      if (!title) return rejected.push({ index, reason: "create needs a title" });
    } else {
      const id = typeof c.task_id === "string" ? c.task_id : "";
      if (events.has(id)) {
        return rejected.push({ index, reason: "That is a calendar event. Hours never edits events it did not create. Tell the person and offer draft_message instead." });
      }
      const t = tasks.get(id);
      if (!t) return rejected.push({ index, reason: "task_id not found" });
      if (!date && !start) return rejected.push({ index, reason: "move and schedule need a date or start_time" });
      if (kind === "schedule" && !start) return rejected.push({ index, reason: "schedule needs a start_time" });
      taskId = t.id;
      // The title goes only to the person's own client, never back to the model.
      title = t.title;
    }

    const task = taskId ? tasks.get(taskId) : undefined;
    ctx.proposals.push({
      id: `p${ctx.proposals.length + 1}`,
      kind,
      task_id: taskId,
      title,
      date: date ?? task?.date ?? null,
      start_time: start,
      duration: duration ?? task?.duration ?? null,
      category: cat?.id ?? task?.category ?? proj?.category ?? null,
      project: proj?.id ?? task?.project ?? null,
      reason,
    });
    shown++;
  });

  return { shown, rejected, note: "Cards are shown to the person. Nothing changes until they confirm." };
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
