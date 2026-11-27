// Rule-based free-slot finder and planner. Used by "Find slots" / "Plan these" when the assistant is off,
// and by the assistant's find_free_slots tool. Pure: callers pass busy blocks in, nothing reads a store.
// Times are minutes after local midnight; dates are `YYYY-MM-DD`.

import type { DateStr, WorkingHours } from "./types.ts";
import { addDays, fromDateStr, minutesOf } from "./time.ts";

/** Something already taking time on a day (a timed task, an event, or an earlier proposal). */
export interface BusyBlock {
  date: DateStr;
  start: number;
  end: number;
}

/** A free gap on a day. `end - start` is at least the requested duration. */
export interface FreeSlot {
  date: DateStr;
  start: number;
  end: number;
}

export interface DateRange {
  /** First day, inclusive. */
  from: DateStr;
  /** Last day, inclusive. */
  to: DateStr;
}

export interface SlotOptions {
  /** Category working hours. When null, `window` applies on every day. */
  workingHours?: WorkingHours | null;
  /** Skip Saturday and Sunday. */
  quietWeekends?: boolean;
  /** Daily window used when there are no working hours. Default 08:00 to 21:00. */
  window?: { start: number; end: number };
  /** Nothing starts before this moment (usually now). */
  earliest?: { date: DateStr; minute: number };
  /** Start times are rounded up to this many minutes. Default 15. */
  step?: number;
  /** Stop after this many slots. Default unlimited. */
  limit?: number;
}

export const DEFAULT_PLAN_WINDOW = { start: 8 * 60, end: 21 * 60 };

function roundUp(min: number, step: number): number {
  return Math.ceil(min / step) * step;
}

/** The hours a day is open for planning, or null when the day is closed. */
export function dayWindow(date: DateStr, opts: SlotOptions = {}): { start: number; end: number } | null {
  const dow = fromDateStr(date).getDay();
  if (opts.quietWeekends && (dow === 0 || dow === 6)) return null;
  const wh = opts.workingHours;
  if (wh) {
    if (!wh.days.includes(dow)) return null;
    return { start: minutesOf(wh.start), end: minutesOf(wh.end) };
  }
  return opts.window ?? DEFAULT_PLAN_WINDOW;
}

/**
 * Free gaps of at least `duration` minutes in a date range, earliest first. Gaps respect working hours
 * (or the default window), quiet weekends, busy blocks and an optional earliest start.
 */
export function findFreeSlots(range: DateRange, duration: number, busy: BusyBlock[], opts: SlotOptions = {}): FreeSlot[] {
  const step = opts.step ?? 15;
  const out: FreeSlot[] = [];
  if (duration <= 0 || range.from > range.to) return out;
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) {
    if (opts.earliest && d < opts.earliest.date) continue;
    const win = dayWindow(d, opts);
    if (!win) continue;
    let cursor = win.start;
    if (opts.earliest && d === opts.earliest.date) cursor = Math.max(cursor, opts.earliest.minute);
    cursor = roundUp(cursor, step);
    const blocks = busy
      .filter((b) => b.date === d && b.end > win.start && b.start < win.end)
      .sort((a, b) => a.start - b.start);
    for (const b of blocks) {
      if (b.start - cursor >= duration) {
        out.push({ date: d, start: cursor, end: b.start });
        if (opts.limit && out.length >= opts.limit) return out;
      }
      cursor = Math.max(cursor, roundUp(b.end, step));
    }
    if (win.end - cursor >= duration) {
      out.push({ date: d, start: cursor, end: win.end });
      if (opts.limit && out.length >= opts.limit) return out;
    }
  }
  return out;
}

/** One thing to place. Options override the planner's defaults for this item (its category's hours). */
export interface PlanItem {
  id: string;
  duration: number;
  workingHours?: WorkingHours | null;
  quietWeekends?: boolean;
  /** Latest day it may land on, inclusive. */
  before?: DateStr | null;
}

export interface Placement {
  id: string;
  date: DateStr;
  start: number;
  end: number;
}

export interface PlanResult {
  placed: Placement[];
  /** Ids that did not fit anywhere in the range. */
  unplaced: string[];
}

/**
 * Place items one after another, in the order given, into the earliest free gap that fits each.
 * Each placement becomes busy for the items after it, so proposals never overlap.
 */
export function planInto(items: PlanItem[], range: DateRange, busy: BusyBlock[], opts: SlotOptions = {}): PlanResult {
  const taken = [...busy];
  const placed: Placement[] = [];
  const unplaced: string[] = [];
  for (const it of items) {
    const to = it.before && it.before < range.to ? it.before : range.to;
    const slot = findFreeSlots({ from: range.from, to }, it.duration, taken, {
      ...opts,
      workingHours: it.workingHours !== undefined ? it.workingHours : opts.workingHours,
      quietWeekends: it.quietWeekends ?? opts.quietWeekends,
      limit: 1,
    })[0];
    if (!slot) {
      unplaced.push(it.id);
      continue;
    }
    const p = { id: it.id, date: slot.date, start: slot.start, end: slot.start + it.duration };
    placed.push(p);
    taken.push({ date: p.date, start: p.start, end: p.end });
  }
  return { placed, unplaced };
}
