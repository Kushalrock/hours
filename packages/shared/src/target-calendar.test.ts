import { describe, expect, test } from "bun:test";
import { defaultSettings, newCategory, newTask } from "./factories.ts";
import { targetCalendar } from "./tasks.ts";
import type { Calendar, Category, Settings, Task } from "./types.ts";

const cal = (id: string, category: string | null, sync_mode: Calendar["sync_mode"] = "two_way"): Calendar => ({
  id, deleted: false, updated_at: "", account: "a", google_id: id, name: id, colour: "work", sync_mode, visible: true, category,
});

function ctx(cats: Category[], cals: Calendar[]) {
  return {
    projects: new Map(),
    categories: new Map(cats.map((c) => [c.id, c])),
    calendars: new Map(cals.map((c) => [c.id, c])),
    settings: { ...defaultSettings(), default_calendar: "global", updated_at: "" } as Settings,
  };
}

describe("targetCalendar", () => {
  const work = { ...newCategory({ name: "Work" }), updated_at: "" } as Category;
  const task = (p: Partial<Task>) => ({ ...newTask({ title: "x", date: "2026-11-29", start_time: "10:00", ...p }), updated_at: "" }) as Task;

  test("category default wins over the global default", () => {
    const c = ctx([{ ...work, default_calendar: "work-cal" }], [cal("global", null), cal("work-cal", work.id)]);
    expect(targetCalendar(task({ category: work.id }), c)).toBe("work-cal");
  });

  test("a category with no default still uses a calendar it owns before the global default", () => {
    const c = ctx([work], [cal("global", null), cal("work-cal", work.id)]);
    expect(targetCalendar(task({ category: work.id }), c)).toBe("work-cal");
  });

  test("owned calendars that cannot take tasks fall through to the global default", () => {
    const c = ctx([work], [cal("global", null), cal("work-cal", work.id, "from_google")]);
    expect(targetCalendar(task({ category: work.id }), c)).toBe("global");
  });

  test("no project and no category: the global default", () => {
    const c = ctx([work], [cal("global", null), cal("work-cal", work.id)]);
    expect(targetCalendar(task({}), c)).toBe("global");
  });
});
