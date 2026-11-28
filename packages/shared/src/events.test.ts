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

import { localizeEvent, zoneCity } from "./events.ts";
describe("time zones", () => {
  test("a meeting shows at the local time of wherever the device is", () => {
    const e = { date: "2026-11-27", end_date: null, start_time: "15:00", end_time: "15:30", all_day: false, start_at: "2026-11-27T09:30:00Z", end_at: "2026-11-27T10:00:00Z" };
    expect(localizeEvent(e, "Asia/Kolkata")).toMatchObject({ date: "2026-11-27", start_time: "15:00", end_time: "15:30", end_date: null });
    expect(localizeEvent(e, "Asia/Tokyo")).toMatchObject({ date: "2026-11-27", start_time: "18:30", end_time: "19:00" });
    // In New York the same meeting is early morning, still the same date.
    expect(localizeEvent(e, "America/New_York")).toMatchObject({ date: "2026-11-27", start_time: "04:30" });
    // Late meeting crosses midnight in Tokyo.
    const late = { ...e, start_at: "2026-11-27T14:30:00Z", end_at: "2026-11-27T16:00:00Z" };
    expect(localizeEvent(late, "Asia/Tokyo")).toMatchObject({ date: "2026-11-27", start_time: "23:30", end_date: "2026-11-28", end_time: "01:00" });
  });
  test("older records without instants are unchanged; city names", () => {
    const e = { date: "2026-11-27", end_date: null, start_time: "15:00", end_time: "15:30", all_day: false };
    expect(localizeEvent(e, "Asia/Tokyo")).toBe(e);
    expect(zoneCity("America/New_York")).toBe("New York");
  });
});

import { sameZone } from "./events.ts";
test("zone aliases are the same zone, and old names read as current ones", () => {
  expect(sameZone("Asia/Calcutta", "Asia/Kolkata")).toBe(true);
  expect(sameZone("Asia/Tokyo", "Asia/Kolkata")).toBe(false);
  expect(zoneCity("Asia/Calcutta")).toBe("Kolkata");
});

import { instantOf, localizeTask } from "./events.ts";
describe("task zones", () => {
  test("a timed task made in Kolkata shifts to Tokyo time; floating tasks don't", () => {
    const t = { date: "2026-12-02", start_time: "16:00", due_time: null, time_zone: "Asia/Kolkata" };
    expect(localizeTask(t, "Asia/Tokyo")).toMatchObject({ date: "2026-12-02", start_time: "19:30" });
    expect(localizeTask(t, "Asia/Kolkata")).toBe(t);
    const floating = { ...t, time_zone: null };
    expect(localizeTask(floating, "Asia/Tokyo")).toBe(floating);
    // Late evening in Kolkata is the next morning in Tokyo's... no: same night, crossing midnight.
    expect(localizeTask({ ...t, start_time: "22:00" }, "Asia/Tokyo")).toMatchObject({ date: "2026-12-03", start_time: "01:30" });
    expect(localizeTask({ ...t, start_time: null, due_time: "18:00" }, "America/New_York")).toMatchObject({ date: "2026-12-02", due_time: "07:30" });
  });
  test("instantOf respects daylight saving", () => {
    expect(instantOf("2026-07-01", "09:00", "Europe/London").toISOString()).toBe("2026-07-01T08:00:00.000Z");
    expect(instantOf("2026-01-01", "09:00", "Europe/London").toISOString()).toBe("2026-01-01T09:00:00.000Z");
  });
});

