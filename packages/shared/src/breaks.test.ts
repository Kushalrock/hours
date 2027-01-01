import { describe, expect, test } from "bun:test";
import {
  addDays, bestStreak, currentBreather, dayMet, dayState, endBreaks, habitOn, isScheduledOn, isTaskPaused, newTask, nextTaskFields, planReminders,
  resumeTaskFields, reviewHabits, setBreatherBreak, shouldSync, stillDue, streak, suggestLighter, defaultSettings,
  type Break, type Habit, type HabitLog, type ReminderRule, type Settings, type Task,
} from "./index.ts";

// Mondays: 2027-01-04, 11, 18, 25.
const habit = (p: Partial<Habit> = {}): Habit => ({
  id: "h1", updated_at: "", deleted: false, name: "Water", category: null, kind: "counter", target: 1, slots: [], schedule: { type: "daily" }, order: 1, archived: false, ...p,
});
const brk = (p: Partial<Break> = {}): Break => ({ id: "b1", mode: "pause", from: "2027-01-05", to: "2027-01-08", breather: "B", ...p });
const log = (date: string, p: Partial<HabitLog> = {}): HabitLog => ({
  id: `l-${date}-${p.slot ?? ""}-${Math.random()}`, updated_at: "", deleted: false, habit: "h1", logged_at: `${date}T12:00:00Z`, date, count: 1, slot: null, ...p,
});
const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i));
const task = (p: Partial<Task> = {}): Task => ({ ...newTask({ title: "Water plants", date: "2027-01-04", recurrence: "FREQ=WEEKLY;BYDAY=MO", ...p }), updated_at: "" }) as Task;

describe("paused habits", () => {
  const h = habit({ breaks: [brk()] });
  test("are not scheduled on paused days, both ends included", () => {
    expect(days("2027-01-04", 6).map((d) => isScheduledOn(h, d))).toEqual([true, false, false, false, false, true]);
  });
  test("keep their streak, and a log on a paused day adds to it", () => {
    const logs = [...days("2027-01-01", 4), "2027-01-09"].map((d) => log(d));
    expect(streak(h, logs, "2027-01-09")).toBe(5);
    expect(bestStreak(h, logs, "2027-01-09")).toBe(5);
    expect(streak(h, [...logs, log("2027-01-06")], "2027-01-09")).toBe(6);
    expect(streak(habit(), logs, "2027-01-09")).toBe(1);
  });
  test("show as paused in the month, unless met", () => {
    expect(dayState(h, [], "2027-01-06", "2027-01-20")).toBe("paused");
    expect(dayState(h, [log("2027-01-06")], "2027-01-06", "2027-01-20")).toBe("met");
    expect(dayState(h, [], "2027-01-09", "2027-01-20")).toBe("missed");
  });
  test("an open-ended pause runs on", () => {
    expect(isScheduledOn(habit({ breaks: [brk({ to: null })] }), "2028-01-01")).toBe(false);
  });
  test("are not asked about in the daily review", () => {
    expect(reviewHabits([h], [], "2027-01-06", "23:00")).toEqual([]);
    expect(reviewHabits([h], [], "2027-01-09", "23:00")).toHaveLength(1);
  });
  test("a week touched by a pause never breaks an X per week streak", () => {
    const gym = habit({ schedule: { type: "per_week", times: 2 }, breaks: [brk({ from: "2027-01-07", to: "2027-01-12" })] });
    const logs = ["2026-12-28", "2026-12-30", "2027-01-18", "2027-01-19"].map((d) => log(d));
    expect(streak(gym, logs, "2027-01-20")).toBe(2);
    expect(bestStreak(gym, logs, "2027-01-20")).toBe(2);
    expect(streak({ ...gym, breaks: [] }, logs, "2027-01-20")).toBe(1);
  });
});

describe("lighter habits", () => {
  test("a lighter target counts as met, only on those days", () => {
    const h = habit({ target: 8, breaks: [brk({ mode: "lighter", target: 4 })] });
    expect(dayMet(h, [log("2027-01-06", { count: 4 })], "2027-01-06")).toBe(true);
    expect(dayMet(h, [log("2027-01-09", { count: 4 })], "2027-01-09")).toBe(false);
  });
  test("minutes, set times and days", () => {
    const read = habit({ kind: "duration", target: 30, breaks: [brk({ mode: "lighter", target: 10 })] });
    expect(dayMet(read, [log("2027-01-06", { minutes: 10 })], "2027-01-06")).toBe(true);
    const meds = habit({ kind: "slots", slots: ["09:00", "14:00", "21:00"], target: 3, breaks: [brk({ mode: "lighter", slots: ["09:00"] })] });
    expect(habitOn(meds, "2027-01-06").slots).toEqual(["09:00"]);
    expect(dayMet(meds, [log("2027-01-06", { slot: "09:00" })], "2027-01-06")).toBe(true);
    const run = habit({ breaks: [brk({ mode: "lighter", schedule: { type: "weekdays", days: [3] } })] });
    expect(days("2027-01-05", 4).map((d) => isScheduledOn(run, d))).toEqual([false, true, false, false]);
  });
  test("a week asks for the lowest number in force", () => {
    const gym = habit({ schedule: { type: "per_week", times: 4 }, breaks: [brk({ mode: "lighter", schedule: { type: "per_week", times: 2 } })] });
    expect(streak(gym, [log("2027-01-04"), log("2027-01-05")], "2027-01-12")).toBe(1);
  });
  test("a pause wins over a lighter spell", () => {
    const h = habit({ target: 8, breaks: [brk({ id: "p", breather: null }), brk({ mode: "lighter", target: 4 })] });
    expect(isScheduledOn(h, "2027-01-06")).toBe(false);
  });
  test("suggestions ask for less, or pause when nothing can shrink", () => {
    expect(suggestLighter(habit({ target: 8 }))).toEqual({ mode: "lighter", target: 4 });
    expect(suggestLighter(habit({ target: 8, schedule: { type: "per_week", times: 4 } })).schedule).toEqual({ type: "per_week", times: 2 });
    expect(suggestLighter(habit({ schedule: { type: "per_week", times: 1 } })).mode).toBe("pause");
  });
});

describe("changing a breather", () => {
  const set = (breaks: Break[], ask: Partial<Break> | null, from: string, to: string | null, day: string) =>
    setBreatherBreak(breaks, ask && brk({ id: "new", ...ask }), "B", from, to, day);
  const light = { mode: "lighter", target: 4 } as const;
  test("extending keeps the break and its start", () => {
    expect(set([brk()], {}, "2027-01-05", "2027-01-20", "2027-01-06")).toEqual([brk({ to: "2027-01-20" })]);
  });
  test("a changed choice leaves the days gone as they were", () => {
    expect(set([brk()], light, "2027-01-05", "2027-01-08", "2027-01-07")).toEqual([brk({ to: "2027-01-06" }), brk({ id: "new", ...light, from: "2027-01-07" })]);
    expect(set([brk()], null, "2027-01-05", "2027-01-08", "2027-01-07")).toEqual([brk({ to: "2027-01-06" })]);
  });
  test("an earlier start covers the days before it, whatever was asked since", () => {
    expect(set([brk()], {}, "2027-01-02", "2027-01-08", "2027-01-07")).toEqual([brk({ id: "new", from: "2027-01-02" })]);
    expect(set([brk()], light, "2027-01-02", null, "2027-01-07").map((b) => [b.mode, b.from, b.to])).toEqual([
      ["lighter", "2027-01-02", "2027-01-04"], ["pause", "2027-01-05", "2027-01-06"], ["lighter", "2027-01-07", null],
    ]);
  });
  test("break ids stay unique when a choice lands on both sides", () => {
    const ids = set([brk()], light, "2027-01-02", null, "2027-01-07").map((b) => b.id);
    expect(new Set(ids).size).toBe(3);
  });
  test("a habit added late is covered from the start", () => {
    expect(set([], {}, "2027-01-05", "2027-01-08", "2027-01-07")).toEqual([brk({ id: "new" })]);
  });
  test("a later start or an end already gone gives the other days back", () => {
    expect(set([brk()], {}, "2027-01-06", "2027-01-08", "2027-01-07")).toEqual([brk({ from: "2027-01-06" })]);
    expect(set([brk({ to: null })], {}, "2027-01-05", "2027-01-06", "2027-01-10")).toEqual([brk({ to: "2027-01-06" })]);
    expect(set([brk()], {}, "2027-01-12", null, "2027-01-07")).toEqual([brk({ id: "new", from: "2027-01-12", to: null })]);
  });
  test("one wholly in the past restores a broken streak, and today is as usual", () => {
    const logs = [...days("2027-01-01", 4), "2027-01-09", "2027-01-10"].map((d) => log(d));
    expect(streak(habit(), logs, "2027-01-10")).toBe(2);
    const h = habit({ breaks: set([], {}, "2027-01-05", "2027-01-08", "2027-01-10") });
    expect(streak(h, logs, "2027-01-10")).toBe(6);
    expect(isScheduledOn(h, "2027-01-10")).toBe(true);
  });
  test("other breaks are left alone", () => {
    const own = brk({ id: "own", breather: null });
    expect(set([own], null, "2027-01-05", "2027-01-08", "2027-01-06")).toEqual([own]);
    expect(endBreaks([own, brk()], "2027-01-06", (b) => b.breather === "B")).toEqual([own, brk({ to: "2027-01-05" })]);
  });
  test("ending on the first day leaves no trace", () => {
    expect(endBreaks([brk()], "2027-01-05")).toEqual([]);
  });
  test("is over the day after its last day", () => {
    const s = { breather: { id: "B", from: "2027-01-05", to: "2027-01-08" } };
    expect(currentBreather(s, "2027-01-08")?.id).toBe("B");
    expect(currentBreather(s, "2027-01-09")).toBeNull();
  });
});

describe("paused recurring tasks", () => {
  const pause = [brk({ from: "2027-01-05", to: "2027-01-20" })];
  test("hide only occurrences on paused days", () => {
    expect(isTaskPaused(task({ breaks: pause }))).toBe(false);
    expect(isTaskPaused(task({ date: "2027-01-11", breaks: pause }))).toBe(true);
    expect(isTaskPaused(task({ date: "2027-01-11", breaks: pause, completed_at: "2027-01-11T09:00:00Z" }))).toBe(false);
  });
  test("finishing one before the pause carries the pause to the next", () => {
    const next = task({ ...nextTaskFields(task({ breaks: pause }), "2027-01-04") });
    expect(next.date).toBe("2027-01-11");
    expect(isTaskPaused(next)).toBe(true);
  });
  test("come back on the next usual day", () => {
    const t = task({ date: "2027-01-11", breaks: pause });
    expect(resumeTaskFields(t, "2027-01-20")).toBeNull();
    expect(resumeTaskFields(t, "2027-01-21")).toEqual({ breaks: [], date: "2027-01-25", carried_over_from: null });
  });
  test("every two weeks keeps its rhythm; after done is due at once", () => {
    const t = task({ date: "2027-01-11", recurrence: "FREQ=WEEKLY;INTERVAL=2", breaks: pause });
    expect(resumeTaskFields(t, "2027-01-21")?.date).toBe("2027-01-25");
    expect(resumeTaskFields({ ...t, date: "2027-01-18" }, "2027-01-21")?.date).toBe("2027-02-01");
    expect(resumeTaskFields({ ...t, recurrence: "FREQ=DAILY;INTERVAL=3;X-AFTER-DONE=1" }, "2027-01-21")?.date).toBe("2027-01-21");
  });
  test("one first due after the pause is left as late; one carried over from it moves on", () => {
    expect(resumeTaskFields(task({ date: "2027-01-25", breaks: pause }), "2027-01-27")).toEqual({ breaks: [] });
    expect(resumeTaskFields(task({ date: "2027-01-22", carried_over_from: "2027-01-18", breaks: pause }), "2027-01-22")?.date).toBe("2027-01-25");
  });
  test("stay off Google Calendar", () => {
    const ctx = { projects: new Map(), categories: new Map(), calendars: new Map(), settings: defaultSettings() as Settings };
    const t = task({ date: "2027-01-11", start_time: "09:00", sync_to_calendar: "on" });
    expect(shouldSync(t, ctx)).toBe(true);
    expect(shouldSync({ ...t, breaks: pause }, ctx)).toBe(false);
  });
});

describe("reminders", () => {
  const rule = (p: Partial<ReminderRule>): ReminderRule => ({
    id: "r1", updated_at: "", deleted: false, target_type: "habit", target: "h1", kind: "slot_follow_up", offset: null, time: null,
    window_start: null, window_end: null, repeat_until_done: false, quiet_in_meetings: false, ...p,
  });
  const plan = (day: string, habits: Habit[], tasks: Task[], reminders: ReminderRule[]) =>
    planReminders({ from: Date.parse(`${day}T00:00:00Z`) - 1, to: Date.parse(`${day}T23:59:00Z`), timeZone: "UTC", reminders, habits, tasks, logs: [] });
  const meds = habit({ kind: "slots", slots: ["09:00", "21:00"], target: 2 });

  test("are silent when paused, and only for the times kept when lighter", () => {
    expect(plan("2027-01-06", [meds], [], [rule({})])).toHaveLength(2);
    expect(plan("2027-01-06", [{ ...meds, breaks: [brk()] }], [], [rule({})])).toEqual([]);
    expect(plan("2027-01-06", [{ ...meds, breaks: [brk({ mode: "lighter", slots: ["21:00"] })] }], [], [rule({})]).map((f) => f.slot)).toEqual(["21:00"]);
  });
  test("a snooze does not ring through a pause", () => {
    expect(plan("2027-01-06", [{ ...meds, breaks: [brk()] }], [], [rule({ snoozed_until: "2027-01-06T10:00:00Z" })])).toEqual([]);
  });
  test("one already showing goes away once paused", () => {
    const [f] = plan("2027-01-06", [meds], [], [rule({})]);
    expect(stillDue(f!, [], [meds], [], "UTC")).toBe(true);
    expect(stillDue(f!, [], [{ ...meds, breaks: [brk()] }], [], "UTC")).toBe(false);
  });
  test("an open recurring task does not nag through a pause", () => {
    const t = task({ id: "t1", start_time: "09:00" });
    const r = rule({ target_type: "task", target: "t1", kind: "relative", offset: 0, repeat_until_done: true, repeat_every: 600 });
    expect(plan("2027-01-06", [], [t], [r]).length).toBeGreaterThan(0);
    expect(plan("2027-01-06", [], [{ ...t, breaks: [brk()] }], [r])).toEqual([]);
  });
});
