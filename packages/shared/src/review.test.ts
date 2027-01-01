import { describe, expect, test } from "bun:test";
import { ulid } from "ulid";
import { currentAnswer, defaultAnswer, happenedSpan, reviewHabits, storedAnswer, untimedDone, untimedMinutes } from "./review.ts";
import { existedOn, habitStartDate, isScheduledOn, streak } from "./habits.ts";
import { dayState } from "./habitView.ts";
import { localMs, planReminders, reviewPlan, stillDue, type PlanInput } from "./reminders.ts";
import { isoAt, planEntryId, type TimePlan } from "./time-entries.ts";
import { defaultSettings, newHabit, newTask, newTimeEntry } from "./factories.ts";
import type { Habit, HabitLog, Task, TimeEntry } from "./types.ts";

const DAY = "2026-11-27"; // a Friday

const at = (h: number, m = 0, day = DAY) => localMs(day, h * 60 + m);

function habit(p: Partial<Habit> & { name: string }): Habit {
  return { ...newHabit(p), id: p.id ?? "h1", updated_at: "" } as Habit;
}

function log(habitId: string, slot: string | null = null, count = 1, day = DAY): HabitLog {
  return { id: `l${habitId}${slot ?? ""}${count}`, updated_at: "", deleted: false, habit: habitId, logged_at: new Date(at(12, 0, day)).toISOString(), date: day, count, slot };
}

const entry = (p: Partial<TimeEntry> & { start: string }): TimeEntry => ({ ...newTimeEntry(p), updated_at: "" }) as TimeEntry;

const plan = (ref: string, kind: "task" | "event", extra: Partial<TimePlan> = {}): TimePlan => ({
  ref, kind, title: ref, date: DAY, start: 600, end: 660, task: kind === "task" ? ref : null, project: null, category: null, tags: [], ...extra,
});

describe("review fire", () => {
  const base = (p: Partial<PlanInput> = {}): PlanInput => ({ from: at(0), to: at(23, 59), reminders: [], tasks: [], habits: [], logs: [], ...p });

  test("one fire at the review time, targeting the day", () => {
    const fires = planReminders(base({ review: { time: "21:30", closed: [] } }));
    expect(fires.length).toBe(1);
    expect(fires[0]).toMatchObject({ target_type: "review", target: DAY, reminder: "review", at: at(21, 30), actions: [] });
  });

  test("skipped once the day is closed", () => {
    expect(planReminders(base({ review: { time: "21:30", closed: [DAY] } }))).toEqual([]);
  });

  test("silenced by quiet hours", () => {
    const quiet = { start: "22:00", end: "07:00" };
    expect(planReminders(base({ review: { time: "23:00", closed: [] }, quietHours: quiet }))).toEqual([]);
    expect(planReminders(base({ review: { time: "21:00", closed: [] }, quietHours: quiet })).length).toBe(1);
  });

  test("one per day over a longer range", () => {
    const fires = planReminders(base({ to: at(23, 59, "2026-11-29"), review: { time: "23:00", closed: ["2026-11-28"] } }));
    expect(fires.map((f) => f.target)).toEqual([DAY, "2026-11-29"]);
  });

  test("reviewPlan from settings: never means none, older settings use 23:00", () => {
    const s = defaultSettings();
    expect(reviewPlan({ ...s, close_day_prompt: "never" }, [])).toBeNull();
    expect(reviewPlan({ ...s, close_day_prompt: "when_off", review_time: undefined }, [])).toEqual({ time: "23:00", closed: [] });
    expect(reviewPlan({ ...s, review_time: "21:15" }, [{ date: DAY, deleted: false }, { date: "2026-11-26", deleted: true }])).toEqual({ time: "21:15", closed: [DAY] });
  });

  test("a review fire stays due until the day is closed", () => {
    const [f] = planReminders(base({ review: { time: "21:30", closed: [] } }));
    expect(stillDue(f!, [], [], [], undefined, [])).toBe(true);
    expect(stillDue(f!, [], [], [], undefined, [DAY])).toBe(false);
  });
});

describe("habits at review time", () => {
  test("slots after the review time are not asked", () => {
    const meds = habit({ id: "meds", name: "Meds", kind: "slots", slots: ["09:00", "14:00", "22:00"] });
    const r = reviewHabits([meds], [log("meds", "09:00")], DAY, "21:00");
    expect(r).toEqual([{ habit: meds, kind: "slots", slots: ["14:00"] }]);
    expect(reviewHabits([meds], [log("meds", "09:00"), log("meds", "14:00")], DAY, "21:00")).toEqual([]);
  });

  test("counters show progress; met, unscheduled and weekly habits are left out", () => {
    const water = habit({ id: "water", name: "Water", kind: "counter", target: 8 });
    const met = habit({ id: "read", name: "Read", kind: "counter", target: 1 });
    const weekend = habit({ id: "run", name: "Run", kind: "counter", target: 1, schedule: { type: "weekdays", days: [0, 6] } });
    const weekly = habit({ id: "gym", name: "Gym", kind: "counter", target: 1, schedule: { type: "per_week", times: 3 } });
    const r = reviewHabits([water, met, weekend, weekly], [log("water", null, 5), log("read")], DAY, "23:00");
    expect(r).toEqual([{ habit: water, kind: "counter", count: 5, target: 8 }]);
  });

  test("a counter whose reminder window starts after the review is not asked", () => {
    const stretch = habit({ id: "s", name: "Stretch", kind: "counter", target: 2 });
    const late = { target_type: "habit" as const, target: "s", kind: "interval" as const, window_start: "22:00", deleted: false };
    expect(reviewHabits([stretch], [], DAY, "21:00", [late])).toEqual([]);
    expect(reviewHabits([stretch], [], DAY, "23:00", [late]).length).toBe(1);
  });

  test("a habit created after the day is never asked about", () => {
    const id = ulid(at(9, 0, "2026-11-28"));
    const h = habit({ id, name: "New", kind: "counter", target: 1 });
    expect(reviewHabits([h], [], DAY, "23:00")).toEqual([]);
    expect(reviewHabits([h], [], "2026-11-28", "23:00").length).toBe(1);
  });
});

describe("habit start date", () => {
  const id = ulid(at(9, 0, "2026-11-20"));
  const h = habit({ id, name: "Water", kind: "counter", target: 1 });

  test("read from the ULID; non-ULID ids always existed", () => {
    expect(habitStartDate(h)).toBe("2026-11-20");
    expect(habitStartDate({ id: "h1" })).toBeNull();
    expect(existedOn({ id: "h1" }, "2000-01-01")).toBe(true);
    expect(existedOn(h, "2026-11-19")).toBe(false);
    expect(existedOn(h, "2026-11-20")).toBe(true);
  });

  test("days before it existed are off, not missed, and stop streaks", () => {
    expect(isScheduledOn(h, "2026-11-19")).toBe(false);
    expect(dayState(h, [], "2026-11-19", DAY)).toBe("off");
    expect(dayState(h, [], "2026-11-21", DAY)).toBe("missed");
    const logs = ["2026-11-20", "2026-11-21", "2026-11-22"].map((d) => log(h.id, null, 1, d));
    expect(streak(h, logs, "2026-11-22")).toBe(3);
  });
});

describe("answers", () => {
  test("defaults: meetings attended, done tasks done, open tasks unanswered", () => {
    expect(defaultAnswer(plan("m", "event"))).toBe("yes");
    expect(defaultAnswer(plan("t", "task", { done: true }))).toBe("yes");
    expect(defaultAnswer(plan("t", "task"))).toBeNull();
  });

  test("stored answers read back as yes, no or moved", () => {
    const p = plan("m", "event");
    const id = planEntryId(DAY, "m");
    const yes = entry({ id, source: "planned", reviewed: true, start: isoAt(DAY, 600), end: isoAt(DAY, 660) });
    const no = { ...yes, skipped: true };
    const moved = entry({ id, source: "planned", reviewed: true, start: isoAt(DAY, 615), end: isoAt(DAY, 700) });
    expect(storedAnswer(p, [])).toBeNull();
    expect(storedAnswer(p, [yes])!.answer).toBe("yes");
    expect(currentAnswer(p, [no])).toBe("no");
    expect(storedAnswer(p, [moved])).toEqual({ answer: "moved", start: 615, end: 700 });
  });
});

describe("untimed done tasks", () => {
  const task = (p: Partial<Task> & { id: string }): Task => ({ ...newTask({ title: p.id, ...p }), id: p.id, updated_at: "" }) as Task;
  const doneAt = new Date(at(15)).toISOString();

  test("done today without a time, or planned for another day", () => {
    const tasks = [
      task({ id: "anytime", date: DAY, completed_at: doneAt }),
      task({ id: "other-day", date: "2026-11-30", start_time: "10:00", completed_at: doneAt }),
      task({ id: "timed", date: DAY, start_time: "10:00", completed_at: doneAt }),
      task({ id: "open", date: DAY }),
      task({ id: "timer", date: DAY, completed_at: doneAt }),
    ];
    const timer = entry({ source: "timer", task: "timer", start: isoAt(DAY, 600), end: isoAt(DAY, 630) });
    expect(untimedDone(tasks, DAY, [timer]).map((t) => t.id)).toEqual(["anytime", "other-day"]);
  });

  test("an answered one stays listed when asked to, with its minutes", () => {
    const tasks = [task({ id: "a", date: DAY, completed_at: doneAt })];
    const added = entry({ id: planEntryId(DAY, "a"), source: "added", task: "a", start: isoAt(DAY, 870), end: isoAt(DAY, 900) });
    expect(untimedDone(tasks, DAY, [added])).toEqual([]);
    expect(untimedDone(tasks, DAY, [added], true).length).toBe(1);
    expect(untimedMinutes("a", DAY, [added])).toBe(30);
  });
});

describe("when a block really took place", () => {
  const plan = { date: DAY, start: 600, end: 660 };
  const answer = (start: number, end: number, skipped = false) =>
    ({ ...newTimeEntry({ id: planEntryId(DAY, "m1"), source: "planned", start: isoAt(DAY, start), end: isoAt(DAY, end), skipped }), updated_at: "" }) as TimeEntry;

  test("follows the plan until answered, and when attended", () => {
    expect(happenedSpan(plan, undefined)).toEqual({ start: 600, end: 660 });
    expect(happenedSpan(plan, answer(600, 660))).toEqual({ start: 600, end: 660 });
    expect(happenedSpan(plan, { ...answer(700, 760), deleted: true })).toEqual({ start: 600, end: 660 });
  });
  test("moves, lengthens or shortens with a different time, also past midnight", () => {
    expect(happenedSpan(plan, answer(630, 750))).toEqual({ start: 630, end: 750 });
    expect(happenedSpan(plan, answer(600, 620))).toEqual({ start: 600, end: 620 });
    expect(happenedSpan(plan, answer(1380, 1500))).toEqual({ start: 1380, end: 1500 });
  });
  test("is gone when it did not happen, unless it has since been moved", () => {
    expect(happenedSpan(plan, answer(600, 660, true))).toBeNull();
    expect(happenedSpan({ ...plan, start: 900, end: 960 }, answer(600, 660, true))).toEqual({ start: 900, end: 960 });
  });
});
