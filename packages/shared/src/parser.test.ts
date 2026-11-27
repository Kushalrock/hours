import { describe, expect, test } from "bun:test";
import { parseQuickAdd, applyDefaults } from "./parser.ts";
import { defaultSettings } from "./factories.ts";
import type { Settings } from "./types.ts";

// Friday 27 November 2026, 2:14 pm
const now = new Date(2026, 10, 27, 14, 14);
const projects = [
  { id: "p1", name: "Exo app", category: "work", archived: false, deleted: false },
  { id: "p2", name: "Home", category: "personal", archived: false, deleted: false },
];

describe("parseQuickAdd", () => {
  test("tomorrow at 4", () => {
    const p = parseQuickAdd("Call bank tomorrow at 4", { now });
    expect(p.title).toBe("Call bank");
    expect(p.fields.date).toBe("2026-11-28");
    expect(p.fields.start_time).toBe("16:00");
  });

  test("by 6 is a deadline today", () => {
    const p = parseQuickAdd("Send invoice by 6", { now });
    expect(p.title).toBe("Send invoice");
    expect(p.fields.date).toBe("2026-11-27");
    expect(p.fields.due_time).toBe("18:00");
    expect(p.fields.start_time).toBeUndefined();
  });

  test("fri 10-11:30", () => {
    const p = parseQuickAdd("Design review fri 10-11:30", { now: new Date(2026, 10, 24, 9) });
    expect(p.fields.date).toBe("2026-11-27");
    expect(p.fields.start_time).toBe("10:00");
    expect(p.fields.duration).toBe(90);
    expect(p.title).toBe("Design review");
  });

  test("for 90 min", () => {
    const p = parseQuickAdd("Deep work at 9am for 90 min", { now });
    expect(p.fields.start_time).toBe("09:00");
    expect(p.fields.duration).toBe(90);
    expect(p.title).toBe("Deep work");
  });

  test("this week and someday", () => {
    expect(parseQuickAdd("Plan trip this week", { now }).fields.week).toBe("2026-11-23");
    const s = parseQuickAdd("Learn piano someday", { now });
    expect(s.fields.someday).toBe(true);
    expect(s.title).toBe("Learn piano");
  });

  test("recurrence", () => {
    expect(parseQuickAdd("Water plants every 3 days after done", { now }).fields.recurrence).toBe("FREQ=DAILY;INTERVAL=3;X-AFTER-DONE=1");
    const m = parseQuickAdd("Team sync every monday at 10", { now });
    expect(m.fields.recurrence).toBe("FREQ=WEEKLY;BYDAY=MO");
    expect(m.fields.date).toBe("2026-11-30");
    expect(m.fields.start_time).toBe("10:00");
    expect(m.title).toBe("Team sync");
  });

  test("tag, project, priority, reminder", () => {
    const p = parseQuickAdd("Run 5k #health /hom !! remind 15m", { now, projects });
    expect(p.title).toBe("Run 5k");
    expect(p.fields.tags).toEqual(["health"]);
    expect(p.fields.project).toBe("p2");
    expect(p.fields.category).toBe("personal");
    expect(p.fields.priority).toBe("high");
    expect(p.reminder).toBe(15);
  });

  test("fuzzy project /exo", () => {
    expect(parseQuickAdd("Fix bug /exo", { now, projects }).fields.project).toBe("p1");
  });

  test("plain title stays", () => {
    const p = parseQuickAdd("Reply to landlord", { now });
    expect(p.title).toBe("Reply to landlord");
    expect(p.chips).toHaveLength(0);
  });
});

describe("applyDefaults", () => {
  const settings = { ...defaultSettings(), updated_at: "" } as Settings;

  test("timed task gets default duration and reminder as dashed chips", () => {
    const p = parseQuickAdd("Gym at 6", { now });
    const r = applyDefaults(p, { settings, now });
    expect(r.fields.duration).toBe(30);
    expect(r.reminder).toBe(15);
    expect(r.chips.filter((c) => c.source === "default").map((c) => c.kind)).toEqual(["duration", "reminder"]);
  });

  test("typed beats place", () => {
    const p = parseQuickAdd("Thing /exo", { now, projects });
    const r = applyDefaults(p, { settings, now, place: { project: "p2" } });
    expect(r.fields.project).toBe("p1");
  });

  test("undated goes to inbox by default", () => {
    const r = applyDefaults(parseQuickAdd("Thing", { now }), { settings, now });
    expect(r.fields.date).toBeUndefined();
  });
});
