import { describe, expect, test } from "bun:test";
import {
  accountOnlyIn, activeRange, finishTaskPatch, finishedWith, hiddenWithProject, isFinished, isHiddenMeeting, nothingHappening, ulidDate,
  withHiddenSeries, withHiddenTitle,
} from "./lifecycle.ts";
import { newId } from "./factories.ts";
import { planReminders, type ReminderRule } from "./reminders.ts";
import { toDateStr } from "./time.ts";
import type { CalendarEvent, MeetingLink } from "./types.ts";

const ev = (p: Partial<{ google_event_id: string; calendar: string; title: string; recurring_event_id: string | null }> = {}) => ({
  google_event_id: "e1", calendar: "cal", title: "Weekly design sync", recurring_event_id: "s1", ...p,
});
const link = (p: Partial<MeetingLink>): MeetingLink => ({
  id: "l", updated_at: "", deleted: false, google_event_id: "", calendar: "cal", project: "p", ...p,
});

describe("isHiddenMeeting", () => {
  test("nothing hidden", () => {
    expect(isHiddenMeeting(ev(), null)).toBe(false);
    expect(isHiddenMeeting(ev(), {})).toBe(false);
  });

  test("hidden series", () => {
    expect(isHiddenMeeting(ev(), { hidden_series: ["s1"] })).toBe(true);
    expect(isHiddenMeeting(ev({ recurring_event_id: "s2" }), { hidden_series: ["s1"] })).toBe(false);
    expect(isHiddenMeeting(ev({ recurring_event_id: null }), { hidden_series: ["s1"] })).toBe(false);
  });

  test("hidden title only on its own calendar, compared loosely", () => {
    const hidden = { hidden_titles: [{ calendar: "cal", title: "weekly design sync " }] };
    expect(isHiddenMeeting(ev({ recurring_event_id: null }), hidden)).toBe(true);
    expect(isHiddenMeeting(ev({ recurring_event_id: null, calendar: "other" }), hidden)).toBe(false);
  });

  test("a meeting pinned by its own link stays visible", () => {
    const hidden = { hidden_series: ["s1"] };
    expect(isHiddenMeeting(ev(), hidden, [link({ google_event_id: "e1" })])).toBe(false);
    // A series link does not pin.
    expect(isHiddenMeeting(ev(), hidden, [link({ series_id: "s1" })])).toBe(true);
  });

  test("adding to the lists keeps them unique", () => {
    expect(withHiddenSeries(["a"], "a")).toEqual(["a"]);
    expect(withHiddenSeries(undefined, "b")).toEqual(["b"]);
    expect(withHiddenTitle([{ calendar: "c", title: "Standup" }], "c", " standup")).toHaveLength(1);
    expect(withHiddenTitle([{ calendar: "c", title: "Standup" }], "d", "Standup")).toHaveLength(2);
  });
});

describe("finished projects", () => {
  test("archived flag means finished", () => {
    expect(isFinished({ archived: true })).toBe(true);
    expect(isFinished({ archived: false })).toBe(false);
    expect(isFinished({ archived: true, deleted: true })).toBe(false);
    expect(isFinished(undefined)).toBe(false);
  });

  test("open tasks hide with a finished project, done ones stay", () => {
    const projects = new Map([["p", { archived: true }], ["q", { archived: false }]]);
    expect(hiddenWithProject({ project: "p", completed_at: null }, projects)).toBe(true);
    expect(hiddenWithProject({ project: "p", completed_at: "2026-11-01T10:00:00Z" }, projects)).toBe(false);
    expect(hiddenWithProject({ project: "q", completed_at: null }, projects)).toBe(false);
    expect(hiddenWithProject({ project: null, completed_at: null }, projects)).toBe(false);
  });

  test("task choices", () => {
    const t = { category: null, completed_at: null };
    expect(finishTaskPatch(t, "done", "work", "NOW")).toEqual({ completed_at: "NOW" });
    expect(finishTaskPatch(t, "delete", "work", "NOW")).toBe("delete");
    expect(finishTaskPatch(t, "leave", "work", "NOW")).toBeNull();
    const inbox = finishTaskPatch(t, "inbox", "work", "NOW") as Record<string, unknown>;
    expect(inbox.project).toBeNull();
    expect(inbox.category).toBe("work");
    expect(inbox.date).toBeNull();
    expect(inbox.someday).toBe(false);
    expect(finishTaskPatch({ category: "home", completed_at: null }, "inbox", "work", "NOW")).toMatchObject({ category: "home" });
    expect(finishTaskPatch({ category: null, completed_at: "x" }, "delete", null, "NOW")).toBeNull();
  });

  test("ulidDate reads the timestamp", () => {
    // 01JD... is late 2024; any valid ULID gives a plausible date, garbage gives null.
    const d = ulidDate("01JD3Z8Q5V7W2K9X4M6N8P0R1S");
    expect(d).toMatch(/^2024-\d{2}-\d{2}$/);
    expect(ulidDate("settings")).toBeNull();
    expect(ulidDate(newId())).toBe(toDateStr(new Date()));
  });

  test("nothing happening lately", () => {
    const base = { openTasks: 0, activity: [], today: "2026-11-28" };
    expect(nothingHappening(base)).toBe(true);
    expect(nothingHappening({ ...base, openTasks: 1 })).toBe(false);
    expect(nothingHappening({ ...base, activity: ["2026-11-20"] })).toBe(false);
    expect(nothingHappening({ ...base, activity: ["2026-12-05"] })).toBe(false);
    expect(nothingHappening({ ...base, activity: ["2026-11-01"] })).toBe(true);
    expect(nothingHappening({ ...base, createdOn: "2026-11-20" })).toBe(false);
    expect(nothingHappening({ ...base, createdOn: "2026-10-01", days: 60 })).toBe(false);
  });

  test("active range", () => {
    expect(activeRange([])).toBeNull();
    expect(activeRange(["2026-03-02", null, "2026-01-05", "2026-02-01"])).toEqual({ from: "2026-01-05", to: "2026-03-02" });
  });
});

describe("retired categories", () => {
  test("an account can go only when all its calendars are in the category", () => {
    const cals = [
      { account: "a", category: "work", deleted: false },
      { account: "a", category: "work", deleted: false },
      { account: "b", category: "work", deleted: false },
      { account: "b", category: "home", deleted: false },
    ];
    expect(accountOnlyIn(cals, "a", "work")).toBe(true);
    expect(accountOnlyIn(cals, "b", "work")).toBe(false);
    expect(accountOnlyIn(cals, "c", "work")).toBe(false);
  });

  test("projects finished with the category", () => {
    const projects = [
      { id: "1", category: "work", archived: true, finished_at: "T", deleted: false },
      { id: "2", category: "work", archived: true, finished_at: "earlier", deleted: false },
      { id: "3", category: "work", archived: false, finished_at: null, deleted: false },
    ];
    expect(finishedWith(projects, "work", "T")).toEqual(["1"]);
    expect(finishedWith(projects, "work", null)).toEqual([]);
  });
});

describe("reminders and hidden meetings", () => {
  test("a hidden series no longer makes interval reminders quiet", () => {
    const day = "2026-11-28";
    const meeting: CalendarEvent = {
      id: "m", updated_at: "", deleted: false, calendar: "cal", google_event_id: "g", title: "Sync", date: day, end_date: null,
      start_time: "10:00", end_time: "12:00", all_day: false, owned_by_hours: false, recurring_event_id: "s1",
    };
    const rule = {
      id: "r", updated_at: "", deleted: false, target_type: "habit", target: "h", kind: "interval", offset: 60, time: null,
      window_start: "09:00", window_end: "13:00", repeat_until_done: false, quiet_in_meetings: true,
    } as ReminderRule;
    const habit = { id: "h", updated_at: "", deleted: false, name: "Water", category: null, kind: "counter" as const, target: 8, slots: [], schedule: { type: "daily" as const }, order: 0, archived: false };
    const from = new Date(`${day}T00:00:00`).getTime();
    const to = new Date(`${day}T23:59:00`).getTime();
    const base = { from, to, reminders: [rule], tasks: [], habits: [habit], logs: [], events: [meeting] };
    const quiet = planReminders(base).length;
    const shown = planReminders({ ...base, hidden: { hidden_series: ["s1"] } }).length;
    expect(shown).toBeGreaterThan(quiet);
  });
});
