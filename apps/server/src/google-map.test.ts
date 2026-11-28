import { describe, expect, test } from "bun:test";
import { newTask, type Task } from "@hours/shared";
import {
  decideTimeChange, eventBody, eventRecordId, eventSnapshot, eventToRecord, localParts, pickDefaultCalendar, planTaskPush, taskSnapshot,
  taskTimeFromSnapshot, unscheduledFields, validZone, type EventSnapshot, type TaskEventLink,
} from "./google-map.ts";

const settings = { completed_event: "mark_done" as const, default_duration: 30 };
const task = (p: Partial<Task> = {}): Task => ({ ...newTask({ title: "Write", date: "2026-11-27", start_time: "16:00", duration: 60 }), updated_at: "", ...p }) as Task;

describe("events in", () => {
  test("timed event in the account zone", () => {
    const r = eventToRecord(
      { id: "e1", summary: "Standup", start: { dateTime: "2026-11-27T09:30:00Z" }, end: { dateTime: "2026-11-27T10:00:00Z" } },
      "cal1", "Asia/Kolkata",
    );
    expect(r).toMatchObject({ date: "2026-11-27", start_time: "15:00", end_time: "15:30", all_day: false, owned_by_hours: false, title: "Standup" });
  });

  test("all-day and cancelled", () => {
    expect(eventToRecord({ id: "e", start: { date: "2026-11-28" }, end: { date: "2026-11-29" } }, "c", "UTC")).toMatchObject({ all_day: true, start_time: null, date: "2026-11-28" });
    // Multi-day: Google's end date is exclusive.
    expect(eventToRecord({ id: "e", start: { date: "2026-12-04" }, end: { date: "2026-12-07" } }, "c", "UTC")).toMatchObject({ date: "2026-12-04", end_date: "2026-12-06" });
    expect(eventToRecord({ id: "e", start: { date: "2026-11-28" }, end: { date: "2026-11-29" } }, "c", "UTC")).toMatchObject({ end_date: null });
    expect(eventToRecord({ id: "e", status: "cancelled" }, "c", "UTC")).toBeNull();
  });

  test("overnight event keeps its real end on the next day; hours-owned flag", () => {
    const r = eventToRecord({
      id: "e", start: { dateTime: "2026-11-27T22:00:00Z" }, end: { dateTime: "2026-11-28T01:00:00Z" },
      extendedProperties: { private: { hours_task_id: "t1" } },
    }, "c", "UTC");
    expect(r).toMatchObject({ date: "2026-11-27", start_time: "22:00", end_date: "2026-11-28", end_time: "01:00", owned_by_hours: true });
  });

  test("series id and your response", () => {
    const t = { start: { dateTime: "2026-11-27T09:30:00Z" }, end: { dateTime: "2026-11-27T10:00:00Z" } };
    // Own event with no guests: no response, no series.
    expect(eventToRecord({ id: "a", ...t }, "c", "UTC")).toMatchObject({ recurring_event_id: null, response_status: null });
    // An occurrence of a series you were invited to.
    const invited = eventToRecord({
      id: "s_20261127", recurringEventId: "s", ...t,
      organizer: { email: "boss@example.com" },
      attendees: [{ email: "boss@example.com", responseStatus: "accepted" }, { email: "me@example.com", self: true, responseStatus: "declined" }],
    }, "c", "UTC");
    expect(invited).toMatchObject({ recurring_event_id: "s", response_status: "declined" });
    // You organised it: your own event even though it has guests.
    expect(eventToRecord({
      id: "b", ...t, organizer: { self: true },
      attendees: [{ email: "me@example.com", self: true, responseStatus: "accepted" }, { email: "x@example.com", responseStatus: "needsAction" }],
    }, "c", "UTC")).toMatchObject({ response_status: null });
    // Tentative and unanswered invitations pass through; unknown values and missing self entries are null.
    expect(eventToRecord({ id: "c", ...t, attendees: [{ self: true, responseStatus: "tentative" }] }, "c", "UTC")!.response_status).toBe("tentative");
    expect(eventToRecord({ id: "d", ...t, attendees: [{ self: true, responseStatus: "needsAction" }] }, "c", "UTC")!.response_status).toBe("needsAction");
    expect(eventToRecord({ id: "e", ...t, attendees: [{ self: true, responseStatus: "maybe" }] }, "c", "UTC")!.response_status).toBeNull();
    expect(eventToRecord({ id: "f", ...t, attendees: [{ email: "x@example.com", responseStatus: "accepted" }] }, "c", "UTC")!.response_status).toBeNull();
  });

  test("record ids are stable and short", () => {
    const id = eventRecordId("cal", "x".repeat(500));
    expect(id).toBe(eventRecordId("cal", "x".repeat(500)));
    expect(id.length).toBeLessThanOrEqual(64);
  });

  test("localParts handles zones", () => {
    expect(localParts(new Date("2026-11-27T23:30:00Z"), "America/New_York")).toEqual({ date: "2026-11-27", time: "18:30" });
  });
});

describe("default calendar", () => {
  const acc = [{ account_id: "a1", email: "Me@example.com" }];
  const cal = (id: string, google_id: string, sync_mode: string, deleted = false) => ({ id, google_id, account: "a1", sync_mode, deleted });
  const primary = cal("c_primary", "me@example.com", "two_way");
  const team = cal("c_team", "team@group.calendar.google.com", "two_way");
  const holidays = cal("c_hol", "en.holiday", "from_google");

  test("empty: the account's primary calendar", () => {
    expect(pickDefaultCalendar(null, [team, primary, holidays], acc)).toBe("c_primary");
  });

  test("a valid choice is never replaced", () => {
    expect(pickDefaultCalendar("c_team", [team, primary], acc)).toBeNull();
  });

  test("a deleted or read-only choice is replaced", () => {
    expect(pickDefaultCalendar("c_gone", [team, primary], acc)).toBe("c_primary");
    expect(pickDefaultCalendar("c_hol", [team, primary, holidays], acc)).toBe("c_primary");
    expect(pickDefaultCalendar("c_team", [cal("c_team", "t", "two_way", true), primary], acc)).toBe("c_primary");
  });

  test("primary cannot take tasks: the first calendar that can", () => {
    expect(pickDefaultCalendar(null, [cal("c_primary", "me@example.com", "from_google"), holidays, team, cal("c_out", "o", "to_google")], acc)).toBe("c_out");
  });

  test("nothing can take tasks: leave it alone", () => {
    expect(pickDefaultCalendar(null, [holidays], acc)).toBeNull();
    expect(pickDefaultCalendar(null, [], acc)).toBeNull();
  });
});

describe("tasks out", () => {
  test("snapshot and body", () => {
    const s = taskSnapshot(task(), settings)!;
    expect(s).toEqual({ summary: "Write", description: "", start: "2026-11-27T16:00", end: "2026-11-27T17:00" });
    const b = eventBody(s, "t1", "Europe/London");
    expect(b.start).toEqual({ dateTime: "2026-11-27T16:00:00", timeZone: "Europe/London" });
    expect(b.extendedProperties.private.hours_task_id).toBe("t1");
  });

  test("snapshot crosses midnight and uses default duration", () => {
    expect(taskSnapshot(task({ start_time: "23:45", duration: null }), settings)!.end).toBe("2026-11-28T00:15");
  });

  test("completed: Done prefix or delete", () => {
    const t = task({ completed_at: "2026-11-27T17:00:00Z" });
    expect(taskSnapshot(t, settings)!.summary).toBe("Done: Write");
    const link: TaskEventLink = { calendar_id: "c1", google_event_id: "g1", snapshot: taskSnapshot(task(), settings)! };
    expect(planTaskPush(t, true, "c1", link, settings)).toMatchObject({ kind: "update" });
    expect(planTaskPush(t, true, "c1", link, { ...settings, completed_event: "delete" })).toEqual({ kind: "delete", calendar: "c1", eventId: "g1" });
    expect(planTaskPush(t, true, "c1", undefined, { ...settings, completed_event: "delete" })).toEqual({ kind: "none" });
  });

  test("create, none, move, sync off removes", () => {
    const t = task();
    expect(planTaskPush(t, true, "c1", undefined, settings).kind).toBe("create");
    expect(planTaskPush(t, false, null, undefined, settings).kind).toBe("none");
    const link: TaskEventLink = { calendar_id: "c1", google_event_id: "g1", snapshot: taskSnapshot(t, settings)! };
    expect(planTaskPush(t, true, "c1", link, settings).kind).toBe("none");
    expect(planTaskPush(t, true, "c2", link, settings)).toMatchObject({ kind: "move", from: "c1", to: "c2" });
    expect(planTaskPush(t, false, null, link, settings).kind).toBe("delete");
    expect(planTaskPush({ ...t, deleted: true }, true, "c1", link, settings).kind).toBe("delete");
    expect(planTaskPush({ ...t, start_time: null }, true, "c1", link, settings).kind).toBe("delete");
  });
});

describe("two-way decisions", () => {
  const last = { summary: "Write", description: "", start: "2026-11-27T16:00", end: "2026-11-27T17:00" };
  const moved = { ...last, start: "2026-11-27T18:00", end: "2026-11-27T19:30" };

  test("moved in Google only: Google wins", () => {
    expect(decideTimeChange({ last, google: moved, googleUpdatedMs: 1, task: last, taskChangedMs: 2 })).toBe("google");
  });
  test("nothing moved in Google", () => {
    expect(decideTimeChange({ last, google: { ...last, summary: "Renamed" }, googleUpdatedMs: 9, task: last, taskChangedMs: 1 })).toBe("none");
  });
  test("both moved: later change wins", () => {
    const hours = { ...last, start: "2026-11-27T10:00", end: "2026-11-27T11:00" };
    expect(decideTimeChange({ last, google: moved, googleUpdatedMs: 200, task: hours, taskChangedMs: 100 })).toBe("google");
    expect(decideTimeChange({ last, google: moved, googleUpdatedMs: 100, task: hours, taskChangedMs: 200 })).toBe("hours");
  });
  test("task fields from a moved event", () => {
    expect(taskTimeFromSnapshot(moved)).toEqual({ date: "2026-11-27", start_time: "18:00", duration: 90 });
  });
  test("deleted in Google: back to Today anytime", () => {
    expect(unscheduledFields("2026-11-28")).toEqual({ date: "2026-11-28", start_time: null, google_event_id: null });
  });
  test("event snapshot", () => {
    expect(eventSnapshot({ id: "e", summary: "A", start: { dateTime: "2026-11-27T16:00:00+00:00" }, end: { dateTime: "2026-11-27T17:00:00+00:00" } }, "UTC"))
      .toEqual({ summary: "A", description: "", start: "2026-11-27T16:00", end: "2026-11-27T17:00" });
  });
});

describe("travel", () => {
  const base = { completed_event: "mark_done" as const, default_duration: 30 };
  const task = { ...newTask({ title: "Gym", date: "2026-12-02", start_time: "18:00", duration: 60 }), updated_at: "" } as Task;

  test("moving to another zone re-writes synced tasks at the same wall-clock time there", () => {
    const home = taskSnapshot(task, { ...base, time_zone: "Asia/Kolkata" })!;
    const link = { calendar_id: "c", google_event_id: "g", snapshot: home };
    expect(planTaskPush(task, true, "c", link, { ...base, time_zone: "Asia/Kolkata" })).toEqual({ kind: "none" });
    const plan = planTaskPush(task, true, "c", link, { ...base, time_zone: "Asia/Tokyo" });
    expect(plan.kind).toBe("update");
    const body = eventBody((plan as { snapshot: EventSnapshot }).snapshot, task.id, "Asia/Kolkata");
    expect(body.start).toEqual({ dateTime: "2026-12-02T18:00:00", timeZone: "Asia/Tokyo" });
  });

  test("meetings carry exact instants so devices can show local times", () => {
    const r = eventToRecord({ id: "m", start: { dateTime: "2026-11-27T09:30:00Z" }, end: { dateTime: "2026-11-27T10:00:00Z" } }, "c", "Asia/Kolkata");
    expect(r).toMatchObject({ start_at: "2026-11-27T09:30:00.000Z", end_at: "2026-11-27T10:00:00.000Z" });
  });

  test("bad zone names in settings are ignored", () => {
    expect(validZone("Mars/Olympus")).toBeNull();
    expect(taskSnapshot(task, { ...base, time_zone: "Mars/Olympus" })!.tz).toBeUndefined();
  });
});

test("a task's own zone wins over the settings zone", () => {
  const t = { ...newTask({ title: "Call", date: "2026-12-02", start_time: "16:00", time_zone: "Asia/Kolkata" }), updated_at: "" } as Task;
  expect(taskSnapshot(t, { completed_event: "mark_done", default_duration: 30, time_zone: "Asia/Tokyo" })!.tz).toBe("Asia/Kolkata");
});

