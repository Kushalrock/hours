import { describe, expect, test } from "bun:test";
import { dayWindow, findFreeSlots, planInto, type BusyBlock } from "./slots.ts";
import type { WorkingHours } from "./types.ts";

// 30 November 2026 is a Monday.
const MON = "2026-11-30";
const TUE = "2026-12-01";
const SAT = "2026-12-05";
const SUN = "2026-12-06";
const work: WorkingHours = { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" };
const h = (n: number) => n * 60;

describe("dayWindow", () => {
  test("working hours and closed days", () => {
    expect(dayWindow(MON, { workingHours: work })).toEqual({ start: h(9), end: h(18) });
    expect(dayWindow(SAT, { workingHours: work })).toBeNull();
  });
  test("quiet weekends close Saturday and Sunday", () => {
    expect(dayWindow(SUN, { quietWeekends: true })).toBeNull();
    expect(dayWindow(SUN)).toEqual({ start: h(8), end: h(21) });
  });
});

describe("findFreeSlots", () => {
  test("gaps between busy blocks inside working hours", () => {
    const busy: BusyBlock[] = [
      { date: MON, start: h(9), end: h(10) },
      { date: MON, start: h(11), end: h(18) },
    ];
    const slots = findFreeSlots({ from: MON, to: MON }, 60, busy, { workingHours: work });
    expect(slots).toEqual([{ date: MON, start: h(10), end: h(11) }]);
  });

  test("too-short gaps are skipped", () => {
    const busy: BusyBlock[] = [
      { date: MON, start: h(9) + 30, end: h(18) },
    ];
    expect(findFreeSlots({ from: MON, to: MON }, 45, busy, { workingHours: work })).toEqual([]);
    expect(findFreeSlots({ from: MON, to: MON }, 30, busy, { workingHours: work })).toHaveLength(1);
  });

  test("respects earliest and rounds to the step", () => {
    const slots = findFreeSlots({ from: MON, to: TUE }, 30, [], { workingHours: work, earliest: { date: MON, minute: h(17) + 40 } });
    expect(slots[0]).toEqual({ date: TUE, start: h(9), end: h(18) });
    const s2 = findFreeSlots({ from: MON, to: MON }, 30, [], { workingHours: work, earliest: { date: MON, minute: h(10) + 7 } });
    expect(s2[0]!.start).toBe(h(10) + 15);
  });

  test("skips weekends when quiet, uses the default window otherwise", () => {
    expect(findFreeSlots({ from: SAT, to: SUN }, 30, [], { quietWeekends: true })).toEqual([]);
    expect(findFreeSlots({ from: SAT, to: SAT }, 30, [])[0]).toEqual({ date: SAT, start: h(8), end: h(21) });
  });

  test("overlapping and out-of-window blocks", () => {
    const busy: BusyBlock[] = [
      { date: MON, start: h(7), end: h(9) + 30 },
      { date: MON, start: h(9) + 15, end: h(12) },
      { date: MON, start: h(17), end: h(20) },
    ];
    expect(findFreeSlots({ from: MON, to: MON }, 30, busy, { workingHours: work })).toEqual([{ date: MON, start: h(12), end: h(17) }]);
  });

  test("limit stops early", () => {
    expect(findFreeSlots({ from: MON, to: SUN }, 30, [], { limit: 2 })).toHaveLength(2);
  });
});

describe("planInto", () => {
  test("places in order without overlapping", () => {
    const busy: BusyBlock[] = [{ date: MON, start: h(9), end: h(10) }];
    const r = planInto(
      [{ id: "a", duration: 60 }, { id: "b", duration: 30 }],
      { from: MON, to: TUE },
      busy,
      { workingHours: work },
    );
    expect(r.placed).toEqual([
      { id: "a", date: MON, start: h(10), end: h(11) },
      { id: "b", date: MON, start: h(11), end: h(11) + 30 },
    ]);
    expect(r.unplaced).toEqual([]);
  });

  test("per-item hours override the default", () => {
    const r = planInto(
      [{ id: "w", duration: 60, workingHours: work }, { id: "p", duration: 60, workingHours: null, quietWeekends: false }],
      { from: "2026-11-28", to: TUE },
      [],
    );
    expect(r.placed[0]).toEqual({ id: "w", date: MON, start: h(9), end: h(10) });
    expect(r.placed[1]).toEqual({ id: "p", date: "2026-11-28", start: h(8), end: h(9) });
  });

  test("reports what does not fit and honours a latest day", () => {
    const busy: BusyBlock[] = [{ date: MON, start: h(9), end: h(18) }];
    const r = planInto([{ id: "x", duration: 60, before: MON }, { id: "y", duration: 600 }], { from: MON, to: TUE }, busy, { workingHours: work });
    expect(r.placed).toEqual([]);
    expect(r.unplaced).toEqual(["x", "y"]);
  });
});
