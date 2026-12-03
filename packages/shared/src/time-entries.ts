// Time tracking: planned vs actual blocks, totals, the line parser for added work in Close the day,
// and the template Review summary used when the assistant is off.
//
// Planned time is derived from scheduled tasks and meetings on visible calendars. Nothing is stored
// for it until the person answers for a block in the daily review (or later from the task panel or
// the meeting sheet); the answer is a time_entry with source "planned", reviewed true and a
// predictable id (planEntryId), skipped for "didn't happen". Timer and added entries are always
// stored.
//
// Counting rules:
// - Declined meetings are left out of the plan by the caller and never count.
// - Any other meeting (accepted, tentative, no answer yet, or your own) counts as attended up to
//   now unless the review says otherwise.
// - A timed task counts once it is done or confirmed in the review. Until then its time is
//   "unconfirmed": shown (unconfirmedBlocks) but not added to totals.

import type { CalendarEvent, DateStr, Project, TimeEntry } from "./types.ts";
import { addDays, fromDateStr, minutesOf, numberWord, toDateStr } from "./time.ts";
import { zonedParts } from "./events.ts";
import type { SentenceSegment } from "./sentence.ts";

export type TimeSource = TimeEntry["source"];
export type GroupBy = "category" | "project" | "tag";

/** One planned item on a day: a scheduled task or a timed meeting. Minutes are past local midnight. */
export interface TimePlan {
  /** Task or event id. */
  ref: string;
  kind: "task" | "event";
  title: string;
  date: DateStr;
  start: number;
  end: number;
  task: string | null;
  project: string | null;
  category: string | null;
  tags: string[];
  /** Tasks: completed. A done task counts as it was planned until a review answer says otherwise. */
  done?: boolean;
}

/** A span of time on one day, planned or actual. */
export interface TimeBlock {
  /** planEntryId(date, ref) for plan-derived blocks, the entry id for timer and added entries. */
  id: string;
  /** Task or event id for plan-derived blocks. */
  ref: string | null;
  kind: "task" | "event" | "entry";
  source: TimeSource;
  title: string;
  date: DateStr;
  start: number;
  end: number;
  task: string | null;
  project: string | null;
  category: string | null;
  tags: string[];
  /** Marked as not happened in Close the day. Skipped blocks never count as actual time. */
  skipped: boolean;
  /** Corrected in Close the day, or a reviewed timer/added entry. */
  reviewed: boolean;
  /** Stored time_entry id, when there is one. */
  entry: string | null;
  /** Timer still running. */
  running?: boolean;
  /** A past timed task nobody has confirmed yet (from unconfirmedBlocks). Never counted. */
  unconfirmed?: boolean;
}

export interface DayTimeInput {
  date: DateStr;
  plans: TimePlan[];
  /** Time entries; only those starting on `date` are used. */
  entries: TimeEntry[];
  /**
   * How much of the day has happened, in minutes past midnight. `null` means the whole day is past
   * (an earlier day), a number means today up to that minute, a negative number means a future day.
   */
  until: number | null;
  /** Wall clock for running timers. */
  now?: Date;
  /** Read entry times in this zone instead of the device's (the server, counting for a person). */
  timeZone?: string;
}

/** Id of the stored correction for a planned block. Stable, so every device writes the same record. */
export function planEntryId(date: DateStr, ref: string): string {
  return `plan-${date}-${ref}`;
}

/** Local date and minutes past midnight of an ISO datetime. */
export function localPoint(iso: string, timeZone?: string): { date: DateStr; min: number } {
  const d = new Date(iso);
  if (timeZone) {
    const p = zonedParts(d, timeZone);
    return { date: p.date, min: minutesOf(p.time) };
  }
  return { date: toDateStr(d), min: d.getHours() * 60 + d.getMinutes() };
}

/** ISO datetime for a local date plus minutes past midnight (minutes may run past 24 h). */
export function isoAt(date: DateStr, min: number): string {
  const d = fromDateStr(date);
  d.setMinutes(Math.round(min));
  return d.toISOString();
}

export function blockMinutes(b: { start: number; end: number }): number {
  return Math.max(0, b.end - b.start);
}

export function sumMinutes(blocks: TimeBlock[]): number {
  return blocks.reduce((n, b) => n + (b.skipped ? 0 : blockMinutes(b)), 0);
}

/** Minutes of an entry measured on its start day; an entry crossing midnight runs past 1440. */
function entrySpan(e: TimeEntry, now: Date | undefined, timeZone?: string): { date: DateStr; start: number; end: number; running: boolean } | null {
  const s = localPoint(e.start, timeZone);
  let endIso = e.end;
  let running = false;
  if (!endIso) {
    if (!now) return null;
    endIso = now.toISOString();
    running = true;
  }
  const endMs = new Date(endIso).getTime();
  const startMs = new Date(e.start).getTime();
  if (!(endMs >= startMs)) return null;
  return { date: s.date, start: s.min, end: s.min + Math.round((endMs - startMs) / 60000), running };
}

function fromEntry(e: TimeEntry, span: { date: DateStr; start: number; end: number; running: boolean }, ref: string | null, plan?: TimePlan): TimeBlock {
  return {
    id: e.id,
    ref,
    kind: plan ? plan.kind : "entry",
    source: e.source,
    title: plan?.title ?? e.label ?? "",
    date: span.date,
    start: span.start,
    end: span.end,
    task: e.task ?? plan?.task ?? null,
    project: e.project ?? plan?.project ?? null,
    category: e.category ?? plan?.category ?? null,
    tags: plan?.tags ?? [],
    skipped: e.skipped,
    reviewed: e.reviewed,
    entry: e.id,
    running: span.running || undefined,
  };
}

function fromPlan(p: TimePlan): TimeBlock {
  return {
    id: planEntryId(p.date, p.ref),
    ref: p.ref,
    kind: p.kind,
    source: "planned",
    title: p.title,
    date: p.date,
    start: p.start,
    end: p.end,
    task: p.task,
    project: p.project,
    category: p.category,
    tags: p.tags,
    skipped: false,
    reviewed: false,
    entry: null,
  };
}

/** Clip a block to the part of the day that has happened. Returns null when none of it has. */
function clip(b: TimeBlock, until: number | null): TimeBlock | null {
  if (until == null) return b;
  if (until < 0 || b.start >= until) return null;
  return b.end > until ? { ...b, end: until } : b;
}

function entriesOn(input: DayTimeInput) {
  const out: { e: TimeEntry; span: NonNullable<ReturnType<typeof entrySpan>> }[] = [];
  for (const e of input.entries) {
    if (e.deleted) continue;
    const span = entrySpan(e, input.now, input.timeZone);
    if (span && span.date === input.date) out.push({ e, span });
  }
  return out;
}

/**
 * The plan for a day: every planned item, plus stored corrections whose task or meeting has since
 * moved away (for example a task moved to tomorrow after it was marked as not happened).
 * With `clipToNow`, only the part of the plan that has already happened is returned.
 */
export function plannedBlocks(input: DayTimeInput, clipToNow = false): TimeBlock[] {
  const refs = new Set(input.plans.map((p) => planEntryId(p.date, p.ref)));
  const out: TimeBlock[] = input.plans.map(fromPlan);
  for (const { e, span } of entriesOn(input)) {
    if (e.source !== "planned" || refs.has(e.id)) continue;
    out.push({ ...fromEntry(e, span, refOf(e, input.date), undefined), skipped: false, reviewed: true });
  }
  const list = clipToNow ? out.map((b) => clip(b, input.until)).filter((b): b is TimeBlock => !!b) : out;
  return list.sort((a, b) => a.start - b.start);
}

/** Meetings count unless you declined them. */
export function meetingCounts(response: CalendarEvent["response_status"] | undefined): boolean {
  return response !== "declined";
}

/**
 * What actually happened on a day. A review answer (a stored correction) always wins. Without
 * one, a meeting counts up to `until`, a done task counts as planned, and an open task does not
 * count (see unconfirmedBlocks). A timer on a task that day replaces its plan. Timer and added
 * entries are added as they are. Skipped blocks are returned with `skipped: true` so the UI can
 * show them; totals ignore them.
 */
export function actualBlocks(input: DayTimeInput): TimeBlock[] {
  const own = entriesOn(input);
  const corrections = new Map<string, (typeof own)[number]>();
  const timedTasks = new Set<string>();
  for (const x of own) {
    if (x.e.source === "planned") corrections.set(x.e.id, x);
    else if (x.e.task) timedTasks.add(x.e.task);
  }
  const out: TimeBlock[] = [];
  const used = new Set<string>();
  for (const p of input.plans) {
    const id = planEntryId(p.date, p.ref);
    const c = corrections.get(id);
    if (c) {
      used.add(id);
      out.push(fromEntry(c.e, c.span, p.ref, p));
      continue;
    }
    if (p.task && timedTasks.has(p.task)) continue;
    if (p.kind === "task") {
      // A done task happened, even if it was finished before its planned time.
      if (p.done && !(input.until != null && input.until < 0)) out.push(fromPlan(p));
      continue;
    }
    const b = clip(fromPlan(p), input.until);
    if (b) out.push(b);
  }
  for (const x of own) {
    if (x.e.source === "planned" && used.has(x.e.id)) continue;
    out.push(fromEntry(x.e, x.span, x.e.source === "planned" ? refOf(x.e, input.date) : null));
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * Timed tasks whose planned time has started but that are neither done nor answered in the
 * review, and had no timer. Shown (hatched) next to the actual time, never added to it.
 */
export function unconfirmedBlocks(input: DayTimeInput): TimeBlock[] {
  const own = entriesOn(input);
  const answered = new Set(own.filter((x) => x.e.source === "planned").map((x) => x.e.id));
  const timedTasks = new Set(own.filter((x) => x.e.source !== "planned" && x.e.task).map((x) => x.e.task!));
  const out: TimeBlock[] = [];
  for (const p of input.plans) {
    if (p.kind !== "task" || p.done || answered.has(planEntryId(p.date, p.ref))) continue;
    if (p.task && timedTasks.has(p.task)) continue;
    const b = clip(fromPlan(p), input.until);
    if (b) out.push({ ...b, unconfirmed: true });
  }
  return out.sort((a, b) => a.start - b.start);
}

// ---------- "Takes time" habits ----------
//
// Logging minutes for a habit also stores an "added" time entry with id habitEntryId(log id), the
// habit's name as label and its category, so the time shows in Review. It is an ordinary added
// entry, so it counts exactly once and never overlaps a plan. A log made by completing a Find time
// task (HabitLog.task) has no entry of its own: the task's planned block already counts.

/** Id of the time entry that goes with a habit log. */
export function habitEntryId(logId: string): string {
  return `habit-${logId}`;
}

/** Log id behind a habit time entry, or null for any other entry or block id. */
export function habitLogOfEntry(id: string): string | null {
  return id.startsWith("habit-") ? id.slice("habit-".length) : null;
}

/**
 * Where a habit's minutes go on the day: ending at `endMin` (minutes past midnight), but never
 * starting before midnight, so the time always counts on the day it was logged for.
 */
export function placeHabitMinutes(endMin: number, minutes: number): { start: number; end: number } {
  const m = Math.max(1, Math.round(minutes));
  const start = Math.max(0, Math.round(endMin) - m);
  return { start, end: start + m };
}

/**
 * Minutes spent on each habit within a set of actual blocks, by category: habit entries (keyed by
 * their log's habit) and blocks of tasks planned for a habit. For "of which Reading 2 h 20 m".
 * `habitOfLog` maps a log id to its habit id; `habitOfTask` maps a task id to its habit id.
 */
export function habitMinutesByCategory(
  blocks: TimeBlock[], habitOfLog: (logId: string) => string | null | undefined, habitOfTask: (taskId: string) => string | null | undefined,
): Map<string | null, Map<string, number>> {
  const out = new Map<string | null, Map<string, number>>();
  for (const b of blocks) {
    if (b.skipped) continue;
    const log = habitLogOfEntry(b.id);
    const habit = log ? habitOfLog(log) : b.task ? habitOfTask(b.task) : null;
    if (!habit) continue;
    const row = out.get(b.category) ?? out.set(b.category, new Map()).get(b.category)!;
    row.set(habit, (row.get(habit) ?? 0) + blockMinutes(b));
  }
  return out;
}

// ---------- Totals ----------

export interface TotalRow {
  /** Category id, project id or tag; null for "none". */
  key: string | null;
  planned: number;
  actual: number;
  children?: TotalRow[];
}

function keysOf(b: TimeBlock, by: GroupBy): (string | null)[] {
  if (by === "category") return [b.category];
  if (by === "project") return [b.project];
  return b.tags.length ? b.tags : [null];
}

/**
 * Planned vs actual minutes grouped by category, project or tag, largest first. A block with
 * several tags counts toward each. With `childBy`, every row also holds its own breakdown.
 */
export function totals(planned: TimeBlock[], actual: TimeBlock[], groupBy: GroupBy, childBy?: GroupBy): TotalRow[] {
  const rows = new Map<string | null, { planned: TimeBlock[]; actual: TimeBlock[] }>();
  const at = (k: string | null) => rows.get(k) ?? rows.set(k, { planned: [], actual: [] }).get(k)!;
  for (const b of planned) for (const k of keysOf(b, groupBy)) at(k).planned.push(b);
  for (const b of actual) if (!b.skipped) for (const k of keysOf(b, groupBy)) at(k).actual.push(b);
  const out: TotalRow[] = [];
  for (const [key, r] of rows) {
    const row: TotalRow = { key, planned: sumPlain(r.planned), actual: sumPlain(r.actual) };
    if (childBy) row.children = totals(r.planned, r.actual, childBy);
    if (row.planned || row.actual) out.push(row);
  }
  return out.sort((a, b) => b.actual - a.actual || b.planned - a.planned);
}

function sumPlain(blocks: TimeBlock[]): number {
  return blocks.reduce((n, b) => n + blockMinutes(b), 0);
}

/** Dates from `from` to `to` inclusive. */
export function datesBetween(from: DateStr, to: DateStr): DateStr[] {
  const out: DateStr[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

// ---------- Added work: "1 h on Exo bug fixes after gym" ----------

export interface AddedWorkContext {
  projects: Pick<Project, "id" | "name" | "category" | "archived" | "deleted">[];
  /** The day's blocks, for "after gym" / "before standup". */
  blocks: { title: string; start: number; end: number }[];
  /** Minutes past midnight now (or the end of the day being closed). */
  nowMin: number;
  defaultDuration?: number;
}

export interface ParsedAddedWork {
  title: string;
  start: number;
  end: number;
  project: string | null;
  category: string | null;
  /** How the start was chosen, for the preview ("after Gym", "at 7:30", "just now"). */
  placement: string;
}

/** Hour without am/pm: 1–7 → pm, 8–11 → am, 12 → noon. */
function hourOf(h: number, mer: string | undefined): number {
  if (mer) {
    const pm = mer.toLowerCase().startsWith("p");
    if (h === 12) return pm ? 12 : 0;
    return pm ? h + 12 : h;
  }
  if (h >= 13) return h;
  if (h >= 1 && h <= 7) return h + 12;
  return h;
}

const clock = (h: string, m: string | undefined, mer: string | undefined) => hourOf(Number(h), mer) * 60 + Number(m ?? 0);

function fmtMin(min: number): string {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  return `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, "0")}` : ""}`;
}

const STOP = new Set(["the", "and", "for", "with", "app", "work", "on", "of"]);

function matchProject(text: string, projects: AddedWorkContext["projects"]) {
  const words = new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const lower = text.toLowerCase();
  let best: { p: AddedWorkContext["projects"][number]; score: number } | null = null;
  for (const p of projects) {
    if (p.deleted || p.archived) continue;
    const name = p.name.toLowerCase();
    let score = 0;
    if (lower.includes(name)) score = name.length + 100;
    else {
      for (const w of name.split(/[^\p{L}\p{N}]+/u)) if (w.length >= 3 && !STOP.has(w) && words.has(w)) score += w.length;
    }
    if (score && (!best || score > best.score)) best = { p, score };
  }
  return best?.p ?? null;
}

function findBlock(q: string, blocks: AddedWorkContext["blocks"]) {
  const s = q.trim().toLowerCase();
  if (!s) return undefined;
  return (
    blocks.find((b) => b.title.toLowerCase() === s) ??
    blocks.find((b) => b.title.toLowerCase().startsWith(s)) ??
    blocks.find((b) => b.title.toLowerCase().includes(s)) ??
    blocks.find((b) => s.split(/\s+/).some((w) => w.length >= 3 && b.title.toLowerCase().includes(w)))
  );
}

/**
 * Parse one line of unplanned work: a duration ("1 h", "45 min", "1h30", "half an hour"), a project
 * ("/exo" or a project name inside the text) and a placement ("after gym", "before standup",
 * "at 7:30", "7-8:30"). Without a placement the work ends now, or right after the last block that
 * finished before now when there is room. Returns null when nothing usable is in the line.
 */
export function parseAddedWork(line: string, ctx: AddedWorkContext): ParsedAddedWork | null {
  let text = ` ${line.trim()} `;
  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = text.match(re);
    if (m) text = text.replace(m[0], " ");
    return m;
  };

  let duration: number | null = null;
  let start: number | null = null;
  let end: number | null = null;
  let placement = "";
  let m: RegExpMatchArray | null;

  // Explicit range first: "7-8:30", "from 7 to 8:30", "7pm to 8pm".
  if ((m = take(/\s(?:from\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?=\s)/i))) {
    const endMer = m[6];
    const startMer = m[3] ?? (endMer && Number(m[1]) <= Number(m[4]) ? endMer : undefined);
    start = clock(m[1]!, m[2], startMer);
    end = clock(m[4]!, m[5], endMer);
    if (end <= start) end += 12 * 60;
    placement = `${fmtMin(start)}–${fmtMin(end)}`;
  }

  // Duration.
  if ((m = take(/\s(?:for\s+)?(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\s*(?:(\d{1,2})\s*(?:m|min|mins|minutes)?)?(?=\s)/i))) {
    duration = Math.round(Number(m[1]) * 60 + Number(m[2] ?? 0));
  } else if ((m = take(/\s(?:for\s+)?(\d+)\s*(?:m|min|mins|minutes)(?=\s)/i))) {
    duration = Number(m[1]);
  } else if ((m = take(/\s(?:for\s+)?(half an hour|an hour and a half|an hour|a couple of hours|two hours|three hours)(?=\s)/i))) {
    const w = m[1]!.toLowerCase();
    duration = w === "half an hour" ? 30 : w === "an hour and a half" ? 90 : w === "an hour" ? 60 : w === "three hours" ? 180 : 120;
  }

  // Placement relative to a block, or a start time.
  if (start == null) {
    if ((m = take(/\s(after|before)\s+(?:the\s+)?(.+?)\s*$/i))) {
      const anchor = findBlock(m[2]!, ctx.blocks);
      if (anchor) {
        const d = duration ?? ctx.defaultDuration ?? 30;
        if (m[1]!.toLowerCase() === "after") {
          start = anchor.end;
          end = start + d;
          placement = `after ${anchor.title}`;
        } else {
          end = anchor.start;
          start = end - d;
          placement = `before ${anchor.title}`;
        }
      } else {
        // Unknown anchor: keep the words in the title.
        text = `${text} ${m[1]} ${m[2]} `;
      }
    } else if ((m = take(/\s(?:at|@)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?=\s)/i) ?? take(/\s(\d{1,2})(?::(\d{2}))\s*(am|pm)?(?=\s)/i) ?? take(/\s(\d{1,2})\s*(am|pm)(?=\s)/i))) {
      const mer = m[3] ?? (m[2] && /^(am|pm)$/i.test(m[2]) ? m[2] : undefined);
      const mins = m[2] && /^\d+$/.test(m[2]) ? m[2] : undefined;
      start = clock(m[1]!, mins, mer);
      end = start + (duration ?? ctx.defaultDuration ?? 30);
      placement = `at ${fmtMin(start)}`;
    }
  }

  // Project: "/exo" wins; otherwise a project named in the text.
  let project: AddedWorkContext["projects"][number] | null = null;
  if ((m = take(/\s\/([\p{L}\p{N}_-]+)(?=\s)/u))) {
    project = matchProject(m[1]!, ctx.projects) ?? fuzzyByPrefix(m[1]!, ctx.projects);
  }

  let title = text.replace(/\s+/g, " ").trim().replace(/^(?:on|doing|for|of|with)\s+/i, "").replace(/\s+(?:on|for)$/i, "").trim();
  if (!project) project = matchProject(title, ctx.projects);
  if (!title && project) title = project.name;
  if (!title) return null;
  title = title.charAt(0).toUpperCase() + title.slice(1);

  if (start == null || end == null) {
    const d = duration ?? ctx.defaultDuration ?? 30;
    const before = ctx.blocks.filter((b) => b.end <= ctx.nowMin).sort((a, b) => b.end - a.end)[0];
    if (before && before.end + d <= ctx.nowMin) {
      start = before.end;
      placement = `after ${before.title}`;
    } else {
      start = Math.max(0, ctx.nowMin - d);
      placement = "just now";
    }
    end = start + d;
  }

  return { title, start, end, project: project?.id ?? null, category: project?.category ?? null, placement };
}

function fuzzyByPrefix(q: string, projects: AddedWorkContext["projects"]) {
  const s = q.toLowerCase();
  const list = projects.filter((p) => !p.deleted && !p.archived);
  return (
    list.find((p) => p.name.toLowerCase().startsWith(s)) ??
    list.find((p) => p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(s))) ??
    list.find((p) => p.name.toLowerCase().includes(s)) ??
    null
  );
}

// ---------- Template Review summary ----------

export interface SummaryItem {
  name: string;
  /** Colour key or hex for the name (category colour). */
  colour: string | null;
  planned: number;
  actual: number;
}

export interface SummaryInput {
  period: "day" | "week" | "month";
  /** The period includes today, so it is still going. */
  soFar: boolean;
  /** The period is entirely in the future. */
  future?: boolean;
  planned: number;
  actual: number;
  /** Projects (or categories when there are no projects) with their totals. */
  items: SummaryItem[];
  study?: boolean;
}

const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

/** Spell a whole number under 100 ("thirty-four"); larger numbers stay as digits. */
export function spellNumber(n: number): string {
  if (n <= 20) return numberWord(n);
  if (n >= 100) return String(n);
  const t = Math.floor(n / 10);
  const r = n % 10;
  return r ? `${TENS[t]}-${numberWord(r)}` : TENS[t]!;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "34 hours" / "thirty-four hours" / "45 minutes" / "an hour". */
function amount(min: number, study: boolean, bare = false): string {
  const m = Math.round(min);
  if (m < 60) {
    const n = Math.max(5, Math.round(m / 5) * 5);
    return `${study ? spellNumber(n) : n} minutes`;
  }
  const h = Math.round(m / 60);
  const word = study || h <= 1 ? (h === 1 ? (bare ? "one" : "an") : spellNumber(h)) : String(h);
  if (bare) return word;
  return `${word} ${h === 1 ? "hour" : "hours"}`;
}

const PERIOD_WORD = { day: "today", week: "this week", month: "this month" } as const;

/**
 * The written summary at the top of Review when the assistant is off:
 * "Thirty-four hours so far, one more than planned. The Exo app ran four hours over; Friends got
 * less time than you meant to give them."
 */
export function reviewSummary(input: SummaryInput): SentenceSegment[] {
  const study = !!input.study;
  const seg: SentenceSegment[] = [];
  const { planned, actual } = input;
  const threshold = input.period === "day" ? 30 : 60;

  if (actual <= 0) {
    if (planned > 0 && (input.future || input.soFar)) {
      return [{ text: `${cap(amount(planned, study))} planned, none of it spent yet.` }];
    }
    if (input.future) return [{ text: `Nothing planned ${PERIOD_WORD[input.period]} yet.` }];
    return [{ text: input.soFar ? "Nothing tracked yet. A clear page." : "Nothing was planned or tracked." }];
  }

  const d = actual - planned;
  let diff: string;
  if (planned <= 0) diff = "none of it planned";
  else if (Math.abs(d) < 30) diff = "about as planned";
  else if (d > 0) diff = `${Math.abs(d) >= 60 ? amount(d, study, true) : amount(d, study)} more than planned`;
  else diff = `${Math.abs(d) >= 60 ? amount(-d, study, true) : amount(-d, study)} ${Math.abs(d) >= 90 ? "fewer" : "less"} than planned`;
  seg.push({ text: `${cap(amount(actual, study))}${input.soFar ? " so far" : ""}, ${diff}. ` });

  const items = input.items.filter((i) => i.name);
  const over = items
    .filter((i) => i.actual - i.planned >= threshold)
    .sort((a, b) => b.actual - b.planned - (a.actual - a.planned))[0];
  const under = items
    .filter((i) => i.planned > 0 && i.planned - i.actual >= threshold)
    .sort((a, b) => b.planned - b.actual - (a.planned - a.actual))[0];

  if (over) {
    if (over.planned > 0) {
      seg.push({ text: "The " });
      seg.push({ text: over.name, category: over.colour, emphasis: true });
      seg.push({ text: ` ran ${amount(over.actual - over.planned, study)} over` });
    } else {
      seg.push({ text: over.name, category: over.colour, emphasis: true });
      seg.push({ text: ` took ${amount(over.actual, study)} you hadn’t planned` });
    }
    if (under) {
      seg.push({ text: "; " });
      seg.push({ text: under.name, category: under.colour, emphasis: true });
      seg.push({ text: " got less time than you meant to give it." });
    } else {
      seg.push({ text: "." });
    }
  } else if (under) {
    seg.push({ text: under.name, category: under.colour, emphasis: true });
    seg.push({ text: " got less time than you meant to give it." });
  } else {
    const top = [...items].sort((a, b) => b.actual - a.actual)[0];
    if (top && top.actual > 0) {
      if (top.actual / actual >= 0.5) {
        seg.push({ text: "Most of it went to " });
        seg.push({ text: top.name, category: top.colour, emphasis: true });
        seg.push({ text: "." });
      } else {
        seg.push({ text: top.name, category: top.colour, emphasis: true });
        seg.push({ text: " took the largest share." });
      }
    }
  }
  const last = seg[seg.length - 1]!;
  last.text = last.text.replace(/\s+$/, "");
  return seg;
}

/** Task or event id a stored planned correction belongs to, read back from its predictable id. */
function refOf(e: TimeEntry, date: DateStr): string | null {
  const prefix = `plan-${date}-`;
  return e.id.startsWith(prefix) ? e.id.slice(prefix.length) : e.task;
}
