import { describe, expect, test } from "bun:test";
import { eventCoversDay, eventDayPosition, eventDays, eventLastDay, eventSpanOn } from "./events.ts";

const timed = (date: string, start: string, end_date: string | null, end: string) => ({ date, start_time: start, end_date, end_time: end, all_day: false });
const allDay = (date: string, end_date: string | null) => ({ date, start_time: null, end_date, end_time: null, all_day: true });

describe("events across midnight and several days", () => {
  test("Friday 10 pm to Saturday 1 am shows on both days", () => {
    const e = timed("2026-11-27", "22:00", "2026-11-28", "01:00");
    expect(eventSpanOn(e, "2026-11-27")).toEqual({ start: 1320, end: 1440 });
    expect(eventSpanOn(e, "2026-11-28")).toEqual({ start: 0, end: 60 });
    expect(eventSpanOn(e, "2026-11-29")).toBeNull();
  });

  test("ending exactly at midnight stays on its first day", () => {
    const e = timed("2026-11-27", "22:00", "2026-11-28", "00:00");
    expect(eventLastDay(e)).toBe("2026-11-27");
    expect(eventSpanOn(e, "2026-11-27")).toEqual({ start: 1320, end: 1440 });
    expect(eventCoversDay(e, "2026-11-28")).toBe(false);
  });

  test("a three-day trip covers every day, middle day whole", () => {
    const trip = allDay("2026-12-04", "2026-12-06");
    expect(eventDays(trip, "2026-12-01", "2026-12-31").map((d) => d.date)).toEqual(["2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(eventDayPosition(trip, "2026-12-05")).toEqual({ index: 2, total: 3 });
    const conf = timed("2026-12-04", "09:00", "2026-12-06", "17:00");
    expect(eventSpanOn(conf, "2026-12-05")).toEqual({ start: 0, end: 1440 });
    expect(eventSpanOn(conf, "2026-12-06")).toEqual({ start: 0, end: 1020 });
  });

  test("one-day events behave as before", () => {
    const e = timed("2026-11-27", "15:30", null, "16:15");
    expect(eventSpanOn(e, "2026-11-27")).toEqual({ start: 930, end: 975 });
    expect(eventDayPosition(e, "2026-11-27")).toBeNull();
    expect(eventCoversDay(allDay("2026-11-27", null), "2026-11-27")).toBe(true);
  });
});
