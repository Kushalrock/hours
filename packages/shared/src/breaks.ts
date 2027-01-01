// Breaks: days when a habit (or a recurring task) is paused or asks for less. A breather puts the
// same dates on several of them at once; a break can also stand alone, for one habit.
//
// Breaks live on the habit or task itself and stay there after they end, so looking back at an
// earlier day always uses what was asked for on that day.

import type { Break, BreakChoice, DateStr, Habit, HabitSchedule, Settings, Task } from "./types.ts";
import { addDays, fromDateStr } from "./time.ts";
import { nextOccurrence } from "./recurrence.ts";

type WithBreaks = { breaks?: Break[] | null };

export function breakCovers(b: Pick<Break, "from" | "to">, day: DateStr): boolean {
  return day >= b.from && (b.to == null || day <= b.to);
}

/** The break in force on `day`. When several overlap, a pause wins, then the latest one added. */
export function breakOn(x: WithBreaks, day: DateStr): Break | null {
  const on = (x.breaks ?? []).filter((b) => breakCovers(b, day));
  return on.filter((b) => b.mode === "pause").at(-1) ?? on.at(-1) ?? null;
}

export function isPausedOn(x: WithBreaks, day: DateStr): boolean {
  return breakOn(x, day)?.mode === "pause";
}

/** A break's schedule only replaces one it fits: times a week for times a week, days for days. */
function lighterSchedule(base: HabitSchedule, lighter: HabitSchedule | undefined): HabitSchedule {
  if (!lighter || (base.type === "per_week") !== (lighter.type === "per_week")) return base;
  return lighter;
}

/**
 * The habit as it stands on `day`, with a lighter target, times or schedule applied. Use it to show
 * or measure that one day. Anything spanning days (streaks, months) takes the stored habit.
 */
export function habitOn(h: Habit, day: DateStr): Habit {
  const b = breakOn(h, day);
  if (!b || b.mode !== "lighter") return h;
  const kept = h.kind === "slots" && b.slots ? h.slots.filter((s) => b.slots!.includes(s)) : h.slots;
  const slots = kept.length ? kept : h.slots;
  return {
    ...h,
    slots,
    target: h.kind === "slots" ? slots.length : b.target != null ? Math.max(1, Math.min(h.target, b.target)) : h.target,
    schedule: lighterSchedule(h.schedule, b.schedule),
  };
}

/**
 * What an "X per week" habit asks of the week starting `monday`. `times` is the lowest number in
 * force on any day of it; `paused` is true when a pause touches the week, which then never counts
 * as missed.
 */
export function weekTarget(h: Habit, monday: DateStr): { times: number; paused: boolean } {
  let times = h.schedule.type === "per_week" ? h.schedule.times : 7;
  let paused = false;
  for (let i = 0; i < 7; i++) {
    const day = addDays(monday, i);
    if (isPausedOn(h, day)) paused = true;
    const s = habitOn(h, day).schedule;
    if (s.type === "per_week") times = Math.min(times, s.times);
  }
  return { times, paused };
}

// ---------- Starting, changing and ending ----------

function sameAsk(a: BreakChoice, b: BreakChoice): boolean {
  const key = (x: BreakChoice) => JSON.stringify([x.mode, x.target ?? null, x.slots ?? null, x.schedule ?? null]);
  return key(a) === key(b);
}

/** Close a break the day before `day`. One that had not started by then is dropped. */
function closeBefore(b: Break, day: DateStr): Break[] {
  return b.from < day ? [{ ...b, to: addDays(day, -1) }] : [];
}

/**
 * Put a breather's dates and choice on one habit's breaks. `ask` null means it carries on as usual.
 * From `day` on, the new choice applies. Days already gone keep what this breather asked of them, as
 * long as the dates still cover them; gone days it asked nothing of take the new choice. So moving
 * the start back, or adding a habit that was left out, restores the streak.
 */
export function setBreatherBreak(breaks: Break[] | null | undefined, ask: Break | null, breather: string, from: DateStr, to: DateStr | null, day: DateStr): Break[] {
  const all = breaks ?? [];
  const yesterday = addDays(day, -1);
  const goneTo = to != null && to < yesterday ? to : yesterday;
  const parts = all
    .filter((b) => b.breather === breather)
    .map((b) => ({ ...b, from: b.from > from ? b.from : from, to: b.to != null && b.to < goneTo ? b.to : goneTo }))
    .filter((b) => b.from <= b.to)
    .sort((a, b) => a.from.localeCompare(b.from));
  const out: Break[] = [];
  const add = (b: Break) => {
    const last = out.at(-1);
    if (last?.to && addDays(last.to, 1) === b.from && sameAsk(last, b)) out[out.length - 1] = { ...last, to: b.to };
    else out.push(out.some((o) => o.id === b.id) ? { ...b, id: `${b.id}-${b.from}` } : b);
  };
  let next = from;
  for (const b of parts) {
    if (ask && next < b.from) add({ ...ask, from: next, to: addDays(b.from, -1) });
    add(b);
    next = addDays(b.to, 1);
  }
  if (ask && (to == null || next <= to)) add({ ...ask, from: next, to });
  return [...all.filter((b) => b.breather !== breather), ...out];
}

/** End breaks so that `day` is an ordinary day again. `which` narrows it to some of them. */
export function endBreaks(breaks: Break[] | null | undefined, day: DateStr, which: (b: Break) => boolean = () => true): Break[] {
  return (breaks ?? []).flatMap((b) => ((b.to == null || b.to >= day) && which(b) ? closeBefore(b, day) : [b]));
}

/** The breather under way or coming up, or null once its last day has passed. */
export function currentBreather(s: Pick<Settings, "breather">, day: DateStr): NonNullable<Settings["breather"]> | null {
  const b = s.breather;
  return b && (b.to == null || b.to >= day) ? b : null;
}

/** A starting point for "lighter": about half of what the habit usually asks. */
export function suggestLighter(h: Pick<Habit, "kind" | "target" | "slots" | "schedule">): BreakChoice {
  const half = (n: number) => Math.max(1, Math.ceil(n / 2));
  if (h.schedule.type === "per_week" && h.schedule.times > 1) return { mode: "lighter", schedule: { type: "per_week", times: Math.max(1, Math.floor(h.schedule.times / 2)) } };
  if (h.kind === "slots" && h.slots.length > 1) return { mode: "lighter", slots: h.slots.slice(0, half(h.slots.length)) };
  if (h.kind !== "slots" && h.target > 1) return { mode: "lighter", target: half(h.target) };
  if (h.schedule.type === "daily") return { mode: "lighter", schedule: { type: "weekdays", days: [1, 3, 5] } };
  if (h.schedule.type === "weekdays" && h.schedule.days.length > 1) return { mode: "lighter", schedule: { type: "weekdays", days: h.schedule.days.slice(0, half(h.schedule.days.length)) } };
  return { mode: "pause" };
}

/** False for habits already at their smallest, e.g. once a week: those can only be paused. */
export function canLighten(h: Pick<Habit, "kind" | "target" | "slots" | "schedule">): boolean {
  return suggestLighter(h).mode === "lighter";
}

// ---------- Recurring tasks ----------

/**
 * True when this occurrence of a recurring task falls on a paused day. It is then hidden, silent
 * and off Google Calendar. Finished occurrences always stay.
 */
export function isTaskPaused(t: Pick<Task, "date" | "recurrence" | "completed_at" | "breaks">): boolean {
  return !!t.recurrence && !t.completed_at && !!t.date && isPausedOn(t, t.date);
}

/**
 * Once a pause is over, moves a recurring task to its next usual day from `day` on, so nothing is
 * waiting overdue. "After done" tasks are due on `day` itself. Null when there is nothing to do.
 */
export function resumeTaskFields(t: Task, day: DateStr): Partial<Task> | null {
  const breaks = t.breaks ?? [];
  if (!t.recurrence || t.completed_at || isPausedOn(t, day)) return null;
  const left = breaks.filter((b) => b.to == null || b.to >= day);
  if (left.length === breaks.length) return null;
  // One first due after the pause is simply late, not something the pause held back.
  const due = t.carried_over_from ?? t.date;
  if (!t.date || !due || due >= day || !breaks.some((b) => b.to != null && b.to < day && b.to >= due)) return { breaks: left };
  const date = t.recurrence.includes("X-AFTER-DONE") ? day : nextOccurrence(t.recurrence, t.date, addDays(day, -1));
  return { breaks: left, ...(date ? { date, carried_over_from: null } : {}) };
}

// ---------- Words ----------

/** "12 Jan", or "12 Jan 2028" in another year than `today`. */
export function shortDate(day: DateStr, today: DateStr): string {
  const d = fromDateStr(day);
  const text = `${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "short" })}`;
  return day.slice(0, 4) === today.slice(0, 4) ? text : `${text} ${d.getFullYear()}`;
}

/** "20 Dec to 28 Dec", or "20 Dec" for a single day. */
export function breakDates(b: { from: DateStr; to: DateStr }, today: DateStr): string {
  return b.from === b.to ? shortDate(b.from, today) : `${shortDate(b.from, today)} to ${shortDate(b.to, today)}`;
}

/** "until 12 Jan", "from 5 Jan to 12 Jan", "until you’re back", "from 5 Jan". */
export function describeBreak(b: Pick<Break, "from" | "to">, today: DateStr): string {
  if (b.from > today) return b.to ? `from ${shortDate(b.from, today)} to ${shortDate(b.to, today)}` : `from ${shortDate(b.from, today)}`;
  return b.to ? `until ${shortDate(b.to, today)}` : "until you’re back";
}
