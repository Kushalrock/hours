// "Takes time" habits: minutes, met / partial days, streaks, the daily review, the daily reminder
// and the time entries that go with each log.

import { describe, expect, test } from "bun:test";
import { dayMet, minutesOn, progressOn, streak } from "./habits.ts";
import { bestStreak, dayState, describeTarget } from "./habitView.ts";
import { reviewHabits } from "./review.ts";
import { localMs, planReminders, stillDue, type PlanInput, type ReminderRule } from "./reminders.ts";
import {
  actualBlocks, habitEntryId, habitLogOfEntry, habitMinutesByCategory, isoAt, placeHabitMinutes, sumMinutes, totals, type TimePlan,
} from "./time-entries.ts";
import { newHabit, newTimeEntry } from "./factories.ts";
import type { Habit, HabitLog, TimeEntry } from "./types.ts";

const DAY = "2026-11-27"; // a Friday
const at = (h: number, m = 0, day = DAY) => localMs(day, h * 60 + m);

function habit(p: Partial<Habit> & { name: string }): Habit {
  return { ...newHabit(p), id: p.id ?? "read", updated_at: "" } as Habit;
}

let n = 0;
function log(habitId: string, minutes: number | undefined, day = DAY, extra: Partial<HabitLog> = {}): HabitLog {
  n++;
  return {
    id: `l${n}`, updated_at: "", deleted: false, habit: habitId, logged_at: new Date(at(12, 0, day)).toISOString(),
    date: day, count: 1, slot: null, ...(minutes === undefined ? {} : { minutes }), ...extra,
  };
}

const read = habit({ id: "read", name: "Read", kind: "duration", target: 20, category: "personal", order: 1 });

describe("met and partial days", () => {
  test("met at or above the target, partial below it", () => {
    expect(dayMet(read, [log("read", 10)], DAY)).toBe(false);
    expect(dayMet(read, [log("read", 10), log("read", 10)], DAY)).toBe(true);
    expect(dayMet(read, [log("read", 35)], DAY)).toBe(true);
    expect(progressOn(read, [log("read", 10)], DAY)).toEqual({ done: 10, target: 20, met: false, partial: true });
    expect(progressOn(read, [], DAY)).toEqual({ done: 0, target: 20, met: false, partial: false });
  });

  test("older logs without minutes count as nothing", () => {
    expect(minutesOn([log("read", undefined), log("read", 5)], "read", DAY)).toBe(5);
    expect(dayMet(read, [log("read", undefined)], DAY)).toBe(false);
  });

  test("counter habits are unchanged by minutes on their logs", () => {
    const water = habit({ id: "water", name: "Water", kind: "counter", target: 2 });
    expect(dayMet(water, [log("water", undefined), log("water", 30)], DAY)).toBe(true);
  });

  test("day state shows partial days as partly, never as met", () => {
    expect(dayState(read, [log("read", 10)], DAY, DAY)).toBe("partly");
    expect(dayState(read, [log("read", 20)], DAY, DAY)).toBe("met");
    expect(dayState(read, [], "2026-11-26", DAY)).toBe("missed");
  });

  test("target in words", () => {
    expect(describeTarget(read)).toBe("20 minutes a day");
    expect(describeTarget({ kind: "duration", target: 60, slots: [] })).toBe("1 hour a day");
    expect(describeTarget({ kind: "duration", target: 90, slots: [] })).toBe("1 h 30 m a day");
  });
});

describe("streaks", () => {
  test("partial days do not extend the streak", () => {
    const logs = [log("read", 20, "2026-11-24"), log("read", 25, "2026-11-25"), log("read", 10, "2026-11-26"), log("read", 30, DAY)];
    // Today met, yesterday partial: the run stops there.
    expect(streak(read, logs, DAY)).toBe(1);
    expect(bestStreak(read, logs, DAY)).toBe(2);
    const full = [log("read", 20, "2026-11-25"), log("read", 15, "2026-11-26"), log("read", 5, "2026-11-26"), log("read", 20, DAY)];
    expect(streak(read, full, DAY)).toBe(3);
  });

  test("today partial does not break a running streak", () => {
    const logs = [log("read", 20, "2026-11-25"), log("read", 20, "2026-11-26"), log("read", 5, DAY)];
    expect(streak(read, logs, DAY)).toBe(2);
  });
});

describe("daily review", () => {
  test("unmet ones are asked, logged ones listed as met for correcting", () => {
    const guitar = habit({ id: "guitar", name: "Guitar", kind: "duration", target: 30, order: 2 });
    const r = reviewHabits([read, guitar], [log("guitar", 35), log("read", 5)], DAY, "21:00");
    expect(r).toEqual([
      { habit: read, kind: "duration", minutes: 5, target: 20, met: false },
      { habit: guitar, kind: "duration", minutes: 35, target: 30, met: true },
    ]);
  });

  test("no time of day: asked even in an early review; weekly ones only when logged", () => {
    const weekly = habit({ id: "w", name: "Long walk", kind: "duration", target: 60, schedule: { type: "per_week", times: 2 } });
    const weekdays = habit({ id: "d", name: "Draw", kind: "duration", target: 15, schedule: { type: "weekdays", days: [0, 6] } });
    expect(reviewHabits([read, weekly, weekdays], [], DAY, "06:00").map((x) => x.habit.id)).toEqual(["read"]);
    expect(reviewHabits([weekly], [log("w", 40)], DAY, "23:00")).toEqual([{ habit: weekly, kind: "duration", minutes: 40, target: 60, met: false }]);
  });
});

describe("daily reminder", () => {
  const rule: ReminderRule = {
    id: "r1", updated_at: "", deleted: false, target_type: "habit", target: "read", kind: "daily", offset: null, time: null,
    window_start: "19:00", window_end: null, repeat_until_done: false, quiet_in_meetings: false,
  };
  const input = (p: Partial<PlanInput>): PlanInput => ({ from: at(0), to: at(23, 59), reminders: [rule], tasks: [], habits: [read], logs: [], ...p });

  test("fires once at the chosen time with progress", () => {
    const plan = planReminders(input({}));
    expect(plan.map((p) => p.at)).toEqual([at(19)]);
    expect(plan[0]!.body).toBe("20 minutes today");
    expect(plan[0]!.actions).toEqual(["snooze"]);
    expect(planReminders(input({ logs: [log("read", 5)] }))[0]!.body).toBe("5 of 20 minutes so far");
  });

  test("skipped when the target is already met that day", () => {
    expect(planReminders(input({ logs: [log("read", 20)] }))).toEqual([]);
  });

  test("honours quiet hours and unscheduled days, and never repeats", () => {
    expect(planReminders(input({ quietHours: { start: "18:00", end: "07:00" } }))).toEqual([]);
    const weekends = { ...read, schedule: { type: "weekdays" as const, days: [0, 6] } };
    expect(planReminders(input({ habits: [weekends] }))).toEqual([]);
    expect(planReminders(input({ to: at(23, 59, "2026-11-28") })).length).toBe(2);
  });

  test("ignored for other habit kinds; still due until met", () => {
    const water = habit({ id: "read", name: "Water", kind: "counter", target: 8 });
    expect(planReminders(input({ habits: [water] }))).toEqual([]);
    const f = planReminders(input({}))[0]!;
    expect(stillDue(f, [], [read], [log("read", 10)])).toBe(true);
    expect(stillDue(f, [], [read], [log("read", 25)])).toBe(false);
  });
});

describe("time entries for habit logs", () => {
  test("placed ending at the log time, never before midnight", () => {
    expect(placeHabitMinutes(20 * 60, 30)).toEqual({ start: 19 * 60 + 30, end: 20 * 60 });
    expect(placeHabitMinutes(10, 30)).toEqual({ start: 0, end: 30 });
    expect(habitLogOfEntry(habitEntryId("abc"))).toBe("abc");
    expect(habitLogOfEntry("plan-2026-11-27-x")).toBeNull();
  });

  function entry(logId: string, start: number, minutes: number): TimeEntry {
    return {
      ...newTimeEntry({ id: habitEntryId(logId), source: "added", label: "Read", category: "personal", reviewed: true, start: isoAt(DAY, start), end: isoAt(DAY, start + minutes) }),
      updated_at: "",
    } as TimeEntry;
  }

  test("each habit entry counts once in totals", () => {
    const entries = [entry("l1", 8 * 60, 20), entry("l2", 21 * 60, 40)];
    const actual = actualBlocks({ date: DAY, plans: [], entries, until: null });
    expect(sumMinutes(actual)).toBe(60);
    expect(totals([], actual, "category")).toEqual([{ key: "personal", planned: 0, actual: 60 }]);
  });

  test("a Find time task logged as a habit counts once, through its plan", () => {
    // Completing the task logs the habit without an entry of its own, so only the plan counts.
    const plan: TimePlan = {
      ref: "t1", kind: "task", title: "Read", date: DAY, start: 16 * 60, end: 16 * 60 + 20, task: "t1",
      project: null, category: "personal", tags: [], done: true,
    };
    const entries = [entry("l1", 8 * 60, 15)];
    const actual = actualBlocks({ date: DAY, plans: [plan], entries, until: null });
    expect(sumMinutes(actual)).toBe(35);
    const byCat = habitMinutesByCategory(actual, (id) => (id === "l1" ? "read" : null), (id) => (id === "t1" ? "read" : null));
    expect(byCat.get("personal")?.get("read")).toBe(35);
  });

  test("removed entries stop counting", () => {
    const e = { ...entry("l1", 8 * 60, 20), deleted: true };
    expect(sumMinutes(actualBlocks({ date: DAY, plans: [], entries: [e], until: null }))).toBe(0);
  });
});
