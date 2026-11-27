import { describe, expect, test } from "bun:test";
import { weekSentence, type WeekItem } from "./week.ts";
import { weekDays } from "./time.ts";

const days = weekDays("2026-11-23");
const text = (s: { text: string }[]) => s.map((x) => x.text).join("");
const item = (date: string, minutes: number, p: Partial<WeekItem> = {}): WeekItem => ({
  date, kind: "task", minutes, group: "Exo app", colour: "work", ...p,
});

describe("weekSentence", () => {
  test("empty week", () => {
    expect(text(weekSentence([], days))).toBe("Nothing planned yet. A clear week.");
  });

  test("dominant project, heavy day, clear weekend", () => {
    const meet = (d: string) => item(d, 60, { kind: "event", group: "Work" });
    const items = [
      item("2026-11-23", 300), item("2026-11-25", 240),
      meet("2026-11-24"), meet("2026-11-24"), meet("2026-11-24"), meet("2026-11-24"),
      item("2026-11-28", 60, { group: "Personal", colour: "personal" }),
    ];
    const s = weekSentence(items, days);
    expect(text(s)).toBe("Exo app takes most of this week. Tuesday is heavy with meetings; the weekend is nearly clear.");
    expect(s.find((x) => x.emphasis)?.category).toBe("work");
  });

  test("shared week", () => {
    const items = [
      item("2026-11-23", 120, { group: "Work" }),
      item("2026-11-24", 100, { group: "Personal", colour: "personal" }),
      item("2026-11-25", 90, { group: "Garden", colour: "personal" }),
      item("2026-11-28", 200, { group: "Home" }),
    ];
    expect(text(weekSentence(items, days))).toBe("The week is shared between Home and Work.");
  });
});
