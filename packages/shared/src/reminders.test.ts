import { describe, expect, test } from "bun:test";
import { durationWords, inQuietHours, localMs, planReminders, stillDue, type PlanInput, type ReminderRule } from "./reminders.ts";
import { bestStreak, describeSchedule, describeTarget, monthCells } from "./habitView.ts";
import { newHabit, newTask } from "./factories.ts";
import type { CalendarEvent, Habit, HabitLog, Task } from "./types.ts";

const DAY = "2026-11-27"; // a Friday

const at = (h: number, m = 0, day = DAY) => localMs(day, h * 60 + m);

function rule(p: Partial<ReminderRule> & Pick<ReminderRule, "target_type" | "target" | "kind">): ReminderRule {
  return {
    id: "r1", updated_at: "", deleted: false, offset: null, time: null, window_start: null, window_end: null,
    repeat_until_done: false, quiet_in_meetings: false, ...p,
  };
}

function habit(p: Partial<Habit> & { name: string }): Habit {
  return { ...newHabit(p), id: p.id ?? "h1", updated_at: "" } as Habit;
}

function task(p: Partial<Task> & { title: string }): Task {
  return { ...newTask(p), id: p.id ?? "t1", updated_at: "" } as Task;
}

function log(habitId: string, h: number, m = 0, slot: string | null = null, day = DAY): HabitLog {
  return { id: `l${h}${m}${slot ?? ""}`, updated_at: "", deleted: false, habit: habitId, logged_at: new Date(at(h, m, day)).toISOString(), date: day, count: 1, slot };
}

function input(p: Partial<PlanInput>): PlanInput {
  return { from: at(0), to: at(23, 59), reminders: [], tasks: [], habits: [], logs: [], ...p };
}

const hm = (ms: number) => {
  const d = new Date(ms);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};

describe("task reminders", () => {
  const t = task({ title: "Design sync", date: DAY, start_time: "15:30" });

  test("relative fires before the start", () => {
    const plan = planReminders(input({ tasks: [t], reminders: [rule({ target_type: "task", target: "t1", kind: "relative", offset: 15 })] }));
    expect(plan.map((p) => hm(p.at))).toEqual(["15:15"]);
    expect(plan[0]!.actions).toEqual(["done", "snooze"]);
    expect(plan[0]!.body).toBe("Starts at 3:30 pm");
  });

  test("absolute fires at its time", () => {
    const time = new Date(at(9)).toISOString();
    const plan = planReminders(input({ tasks: [t], reminders: [rule({ target_type: "task", target: "t1", kind: "absolute", time })] }));
    expect(plan.map((p) => hm(p.at))).toEqual(["9:00"]);
  });

  test("repeat until done repeats every X minutes, and stops when done", () => {
    const r = rule({ target_type: "task", target: "t1", kind: "relative", offset: 0, repeat_until_done: true, repeat_every: 20 });
    const plan = planReminders(input({ to: at(16, 30), tasks: [t], reminders: [r] }));
    expect(plan.map((p) => hm(p.at))).toEqual(["15:30", "15:50", "16:10", "16:30"]);
    const done = { ...t, completed_at: new Date().toISOString() };
    expect(planReminders(input({ tasks: [done], reminders: [r] }))).toEqual([]);
  });

  test("only fires inside the range", () => {
    const r = rule({ target_type: "task", target: "t1", kind: "relative", offset: 15 });
    expect(planReminders(input({ from: at(15, 15), tasks: [t], reminders: [r] }))).toEqual([]);
  });

  test("snooze moves the fire", () => {
    const r = rule({ target_type: "task", target: "t1", kind: "relative", offset: 15, snoozed_until: new Date(at(15, 45)).toISOString() });
    const plan = planReminders(input({ tasks: [t], reminders: [r] }));
    expect(plan.map((p) => hm(p.at))).toEqual(["15:45"]);
  });
});

describe("interval habit reminders", () => {
  const water = habit({ name: "Water", kind: "counter", target: 8 });
  const base = rule({ target_type: "habit", target: "h1", kind: "interval", offset: 90, window_start: "09:00", window_end: "21:00" });

  test("rhythm through the window", () => {
    const plan = planReminders(input({ habits: [water], reminders: [base] }));
    expect(plan.map((p) => hm(p.at))).toEqual(["9:00", "10:30", "12:00", "13:30", "15:00", "16:30", "18:00", "19:30", "21:00"]);
    expect(plan[0]!.actions).toEqual(["plus_one", "snooze"]);
  });

  test("a log restarts the rhythm", () => {
    const plan = planReminders(input({ habits: [water], logs: [log("h1", 14, 0)], reminders: [base] }));
    expect(plan.map((p) => hm(p.at))).toEqual(["15:30", "17:00", "18:30", "20:00"]);
    expect(plan[0]!.body).toBe("An hour and a half since you last logged water");
  });

  test("fixed grid when skip after log is off", () => {
    const r = { ...base, skip_after_log: false };
    const plan = planReminders(input({ from: at(13), habits: [water], logs: [log("h1", 14, 0)], reminders: [r] }));
    expect(plan[0] && hm(plan[0].at)).toBe("13:30");
  });

  test("stops once the target is met", () => {
    const logs = Array.from({ length: 8 }, (_, i) => log("h1", 9, i));
    expect(planReminders(input({ habits: [water], logs, reminders: [base] }))).toEqual([]);
    const keepGoing = { ...base, stop_when_met: false };
    expect(planReminders(input({ habits: [water], logs, reminders: [keepGoing] })).length).toBeGreaterThan(0);
  });

  test("quiet during meetings", () => {
    const ev: CalendarEvent = {
      id: "e1", updated_at: "", deleted: false, calendar: "c", google_event_id: "g", title: "Sync", date: DAY, end_date: null,
      start_time: "11:30", end_time: "12:30", all_day: false, owned_by_hours: false,
    };
    const r = { ...base, quiet_in_meetings: true };
    const plan = planReminders(input({ habits: [water], events: [ev], reminders: [r] }));
    expect(plan.map((p) => hm(p.at))).not.toContain("12:00");
    expect(plan.map((p) => hm(p.at))).toContain("13:30");
  });

  test("not on unscheduled days, nor archived habits", () => {
    const weekdaysOnlyMon = habit({ name: "Water", target: 8, schedule: { type: "weekdays", days: [1] } });
    expect(planReminders(input({ habits: [weekdaysOnlyMon], reminders: [base] }))).toEqual([]);
    expect(planReminders(input({ habits: [{ ...water, archived: true }], reminders: [base] }))).toEqual([]);
  });

  test("quiet hours silence everything", () => {
    const plan = planReminders(input({ habits: [water], reminders: [base], quietHours: { start: "18:00", end: "08:00" } }));
    expect(plan.map((p) => hm(p.at))).toEqual(["9:00", "10:30", "12:00", "13:30", "15:00", "16:30"]);
  });
});

describe("slot habit reminders", () => {
  const meds = habit({ name: "Meds", kind: "slots", slots: ["09:00", "14:00", "21:00"] });

  test("fires at each open slot with a follow-up", () => {
    const r = rule({ target_type: "habit", target: "h1", kind: "slot_follow_up", offset: 30 });
    const plan = planReminders(input({ habits: [meds], logs: [log("h1", 9, 2, "09:00")], reminders: [r] }));
    expect(plan.map((p) => hm(p.at))).toEqual(["14:00", "14:30", "21:00", "21:30"]);
    expect(plan[0]!.slot).toBe("14:00");
    expect(plan[0]!.actions).toEqual(["took_it", "snooze"]);
  });

  test("no follow-up when offset is empty", () => {
    const r = rule({ target_type: "habit", target: "h1", kind: "slot_follow_up", offset: null });
    expect(planReminders(input({ habits: [meds], reminders: [r] })).map((p) => hm(p.at))).toEqual(["9:00", "14:00", "21:00"]);
  });
});

describe("stillDue", () => {
  const water = habit({ name: "Water", target: 8 });
  const fire = { key: "k", reminder: "r1", target_type: "habit" as const, target: "h1", at: at(12), slot: null, title: "Water", body: "", actions: [] };
  test("a log after the fire clears it", () => {
    expect(stillDue(fire, [], [water], [log("h1", 11)])).toBe(true);
    expect(stillDue(fire, [], [water], [log("h1", 12, 5)])).toBe(false);
  });
  test("a slot log clears a slot fire", () => {
    const meds = habit({ name: "Meds", kind: "slots", slots: ["09:00"] });
    const f = { ...fire, slot: "09:00" };
    expect(stillDue(f, [], [meds], [])).toBe(true);
    expect(stillDue(f, [], [meds], [log("h1", 9, 10, "09:00")])).toBe(false);
  });
});

describe("helpers", () => {
  test("quiet hours across midnight", () => {
    const q = { start: "22:00", end: "07:00" };
    expect(inQuietHours(at(23), q)).toBe(true);
    expect(inQuietHours(at(6, 59), q)).toBe(true);
    expect(inQuietHours(at(7), q)).toBe(false);
    expect(inQuietHours(at(12), null)).toBe(false);
  });
  test("duration words", () => {
    expect(durationWords(2)).toBe("a few minutes");
    expect(durationWords(45)).toBe("45 minutes");
    expect(durationWords(60)).toBe("an hour");
    expect(durationWords(90)).toBe("an hour and a half");
    expect(durationWords(180)).toBe("3 hours");
    expect(durationWords(150)).toBe("2 and a half hours");
  });
});

describe("planning for a given time zone", () => {
  // Zones that differ from the runtime's, so these pass on a UTC server and on a laptop alike.
  const utc = (y: number, mo: number, d: number, h: number, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);
  const tokyoDay = { from: utc(2026, 11, 26, 15), to: utc(2026, 11, 27, 15) }; // 27 Nov in Tokyo (UTC+9)

  test("localMs reads the date and time in the zone", () => {
    expect(localMs(DAY, 15 * 60 + 30, "Asia/Tokyo")).toBe(utc(2026, 11, 27, 6, 30));
    expect(localMs(DAY, 25 * 60, "Asia/Tokyo")).toBe(utc(2026, 11, 27, 16)); // 01:00 the next day
    expect(localMs(DAY, 9 * 60, "UTC")).toBe(utc(2026, 11, 27, 9));
  });

  test("task reminders use the zone's wall clock", () => {
    const t = task({ title: "Design sync", date: DAY, start_time: "15:30" });
    const r = rule({ target_type: "task", target: "t1", kind: "relative", offset: 15 });
    const plan = planReminders({ ...input({ tasks: [t], reminders: [r] }), ...tokyoDay, timeZone: "Asia/Tokyo" });
    expect(plan.map((p) => p.at)).toEqual([utc(2026, 11, 27, 6, 15)]);
  });

  test("an absolute time without an offset is read in the zone; one with Z is exact", () => {
    const t = task({ title: "Call", date: DAY });
    const floating = rule({ id: "r1", target_type: "task", target: "t1", kind: "absolute", time: "2026-11-27T09:00:00" });
    const exact = rule({ id: "r2", target_type: "task", target: "t1", kind: "absolute", time: "2026-11-27T02:00:00.000Z" });
    const plan = planReminders({ ...input({ tasks: [t], reminders: [floating, exact] }), ...tokyoDay, timeZone: "Asia/Tokyo" });
    expect(plan.map((p) => [p.reminder, p.at])).toEqual([["r1", utc(2026, 11, 27, 0)], ["r2", utc(2026, 11, 27, 2)]]);
  });

  test("habit windows, slots and quiet hours follow the zone", () => {
    const water = habit({ name: "Water", kind: "counter", target: 8 });
    const r = rule({ target_type: "habit", target: "h1", kind: "interval", offset: 180, window_start: "09:00", window_end: "21:00" });
    const plan = planReminders({
      ...input({ habits: [water], reminders: [r], quietHours: { start: "18:00", end: "08:00" } }), ...tokyoDay, timeZone: "Asia/Tokyo",
    });
    // 09:00, 12:00 and 15:00 in Tokyo; 18:00 and 21:00 fall in quiet hours.
    expect(plan.map((p) => p.at)).toEqual([utc(2026, 11, 27, 0), utc(2026, 11, 27, 3), utc(2026, 11, 27, 6)]);
    expect(inQuietHours(utc(2026, 11, 27, 14), { start: "22:00", end: "07:00" }, "Asia/Tokyo")).toBe(true); // 23:00 Tokyo
    expect(inQuietHours(utc(2026, 11, 27, 3), { start: "22:00", end: "07:00" }, "Asia/Tokyo")).toBe(false); // 12:00 Tokyo
  });

  test("a slot keeps its wall-clock time across a daylight saving change", () => {
    const meds = habit({ name: "Meds", kind: "slots", slots: ["09:00"] });
    const r = rule({ target_type: "habit", target: "h1", kind: "slot_follow_up", offset: null });
    // New York leaves daylight saving time on 1 November 2026.
    const plan = planReminders({
      ...input({ habits: [meds], reminders: [r] }), from: utc(2026, 10, 31, 4), to: utc(2026, 11, 2, 5), timeZone: "America/New_York",
    });
    expect(plan.map((p) => p.at)).toEqual([utc(2026, 10, 31, 13), utc(2026, 11, 1, 14)]);
  });

  test("stillDue reads the fire's day in the zone", () => {
    const meds = habit({ name: "Meds", kind: "slots", slots: ["08:00"] });
    // 08:00 on 27 Nov in Tokyo is 23:00 on 26 Nov in UTC.
    const f = { key: "k", reminder: "r1", target_type: "habit" as const, target: "h1", at: utc(2026, 11, 26, 23), slot: "08:00", title: "Meds", body: "", actions: [] };
    const logged: HabitLog = {
      id: "l", updated_at: "", deleted: false, habit: "h1", logged_at: new Date(utc(2026, 11, 26, 23, 5)).toISOString(), date: DAY, count: 1, slot: "08:00",
    };
    expect(stillDue(f, [], [meds], [logged], "Asia/Tokyo")).toBe(false);
  });

  test("without a zone the runtime's zone is used, as before", () => {
    const meds = habit({ name: "Meds", kind: "slots", slots: ["09:00", "14:00"] });
    const r = rule({ target_type: "habit", target: "h1", kind: "slot_follow_up", offset: 30 });
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const a = planReminders(input({ habits: [meds], reminders: [r] }));
    const b = planReminders({ ...input({ habits: [meds], reminders: [r] }), timeZone: zone });
    expect(b).toEqual(a);
  });
});

describe("habit view", () => {
  test("schedule and target in words", () => {
    expect(describeSchedule({ schedule: { type: "daily" } })).toBe("Every day");
    expect(describeSchedule({ schedule: { type: "weekdays", days: [5, 1, 3] } })).toBe("Mon, Wed, Fri");
    expect(describeSchedule({ schedule: { type: "weekdays", days: [1, 2, 3, 4, 5] } })).toBe("Weekdays");
    expect(describeSchedule({ schedule: { type: "per_week", times: 3 } })).toBe("3 times a week");
    expect(describeTarget({ kind: "counter", target: 8, slots: [] })).toBe("Eight a day");
    expect(describeTarget({ kind: "slots", target: 1, slots: ["09:00", "14:00", "21:00"] })).toBe("At 9 am, 2 pm and 9 pm");
  });

  test("best streak and month cells", () => {
    const h = habit({ name: "Read", target: 1 });
    const logs = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-06", "2026-11-26", "2026-11-27"].map((d, i) => ({
      ...log("h1", 9, i, null, d), id: `x${i}`,
    }));
    expect(bestStreak(h, logs, DAY)).toBe(3);
    const cells = monthCells(h, logs, DAY, DAY);
    // November 2026 starts on a Sunday: six blanks before the 1st.
    expect(cells.slice(0, 6)).toEqual([null, null, null, null, null, null]);
    expect(cells[6]!.day).toBe(1);
    expect(cells.find((c) => c?.date === "2026-11-02")!.state).toBe("met");
    expect(cells.find((c) => c?.date === "2026-11-05")!.state).toBe("missed");
    expect(cells.find((c) => c?.date === "2026-11-28")!.state).toBe("future");
    expect(cells.find((c) => c?.date === DAY)!.today).toBe(true);
  });

  test("best streak counts weeks for per-week habits", () => {
    const h = habit({ name: "Gym", target: 1, schedule: { type: "per_week", times: 2 } });
    const days = ["2026-11-02", "2026-11-04", "2026-11-10", "2026-11-12", "2026-11-17"];
    const logs = days.map((d, i) => ({ ...log("h1", 9, i, null, d), id: `w${i}` }));
    expect(bestStreak(h, logs, DAY)).toBe(2);
  });
});


