import { describe, expect, test } from "bun:test";
import { Clock } from "./hlc.ts";
import { mergeFields } from "./sync.ts";
import { nextOccurrence } from "./recurrence.ts";
import { compareToday, taskState } from "./tasks.ts";
import { newTask } from "./factories.ts";
import type { Task } from "./types.ts";

describe("hlc", () => {
  test("monotonic and sortable", () => {
    const c = new Clock("a");
    const a = c.now(1000);
    const b = c.now(1000);
    const d = c.now(900);
    expect(a < b).toBe(true);
    expect(b < d).toBe(true);
  });
  test("receive moves past remote", () => {
    const c = new Clock("a");
    c.receive(new Clock("b").now(5000), 1000);
    expect(c.now(1000) > "0000000005000-0000-b").toBe(true);
  });
});

describe("mergeFields", () => {
  test("per-field last writer wins", () => {
    const r1 = mergeFields({}, {}, { title: "a", notes: "x" }, "2");
    const r2 = mergeFields(r1.data, r1.clocks, { title: "b" }, "1");
    expect(r2.data.title).toBe("a");
    expect(r2.rejected).toEqual(["title"]);
    const r3 = mergeFields(r2.data, r2.clocks, { title: "c" }, "3");
    expect(r3.data).toEqual({ title: "c", notes: "x" });
  });
});

describe("recurrence", () => {
  test("weekly", () => {
    expect(nextOccurrence("FREQ=WEEKLY;BYDAY=MO", "2026-11-30", "2026-11-30")).toBe("2026-12-07");
  });
  test("after done", () => {
    expect(nextOccurrence("FREQ=DAILY;INTERVAL=3;X-AFTER-DONE=1", "2026-11-20", "2026-11-20", "2026-11-27")).toBe("2026-11-30");
  });
});

describe("tasks", () => {
  const t = (p: Partial<Task>) => ({ ...newTask({ title: "x", ...p }), updated_at: "" }) as Task;
  test("states", () => {
    expect(taskState(t({}))).toBe("inbox");
    expect(taskState(t({ someday: true }))).toBe("someday");
    expect(taskState(t({ week: "2026-11-23" }))).toBe("this_week");
    expect(taskState(t({ date: "2026-11-27" }))).toBe("today_anytime");
    expect(taskState(t({ date: "2026-11-27", due_time: "18:00" }))).toBe("today_by");
    expect(taskState(t({ date: "2026-11-27", start_time: "16:00" }))).toBe("scheduled");
  });
  test("today order", () => {
    const list = [
      t({ title: "any-low", priority: "low", order: 1 }),
      t({ title: "by6", due_time: "18:00" }),
      t({ title: "at4", start_time: "16:00" }),
      t({ title: "any-high", priority: "high", order: 2 }),
      t({ title: "at9", start_time: "09:00" }),
    ].sort(compareToday);
    expect(list.map((x) => x.title)).toEqual(["at9", "at4", "by6", "any-high", "any-low"]);
  });
});

import { daySentence, setProperNouns } from "./sentence.ts";
describe("daySentence", () => {
  test("keeps project names capitalised mid-sentence", () => {
    setProperNouns(["Exo app"]);
    const items = [
      { id: "a", title: "Design sync", start: 930, category: null, done: false, kind: "task" as const },
      { id: "b", title: "Exo onboarding flow", start: 1000, category: null, done: false, kind: "task" as const },
      { id: "c", title: "Gym", start: 1080, category: null, done: false, kind: "task" as const },
    ];
    const text = daySentence(items, 900).map((s) => s.text).join("");
    expect(text).toContain("Exo onboarding flow");
    expect(text).toContain("before gym");
    setProperNouns([]);
  });
});
