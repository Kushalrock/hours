// Integration tests for GET /api/reminders/upcoming against the dev database (bun run db:up).
// Skipped when Postgres is unreachable.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Clock } from "@hours/shared";
import { sql } from "./db.ts";
import { migrate } from "./migrate.ts";
import { createApp } from "./app.ts";
import { createUser, removeUser } from "./accounts.ts";
import { serverWrite } from "./sync.ts";

let up = true;
try {
  await sql`SELECT 1`;
} catch {
  up = false;
}

const d = up ? describe : describe.skip;
const app = createApp();
const A = `rem-a-${Date.now()}@test.local`;
const B = `rem-b-${Date.now()}@test.local`;

async function call(path: string, init: { method?: string; body?: unknown; token?: string } = {}) {
  const res = await app.request(`/api${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: { "content-type": "application/json", ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  return { status: res.status, json: (await res.json()) as any };
}

async function signIn(email: string): Promise<{ token: string; userId: string }> {
  const { user, password } = await createUser(email);
  const s = await call("/auth/sign-in", { body: { email, password, device_name: "test" } });
  const ch = await call("/auth/password", { token: s.json.token, body: { current_password: password, new_password: "correct horse battery" } });
  expect(ch.status).toBe(200);
  return { token: s.json.token as string, userId: user.id };
}

const upcoming = (token: string, from: string, to: string, tz: string) =>
  call(`/reminders/upcoming?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&tz=${encodeURIComponent(tz)}`, { token });

const iso = (s: string) => new Date(s).getTime();

d("reminders/upcoming", () => {
  let tokA = "";
  let tokB = "";

  beforeAll(async () => {
    await migrate();
    const a = await signIn(A);
    tokA = a.token;
    tokB = (await signIn(B)).token;
    const clock = new Clock("rem-test");
    const change = (entity: string, id: string, fields: Record<string, unknown>) => ({ entity, id, fields, hlc: clock.now() });
    const pushed = await call("/sync/push", {
      token: tokA,
      body: {
        changes: [
          change("settings", "settings", { quiet_hours: { start: "22:00", end: "07:00" } }),
          // Floating task: 18:00 wherever the person is.
          change("task", "gym", { title: "Gym", date: "2026-12-01", start_time: "18:00", due_time: null, completed_at: null }),
          change("reminder", "r-gym", { target_type: "task", target: "gym", kind: "relative", offset: 15, repeat_until_done: false }),
          // Task pinned to New York: 09:00 there is 14:00 UTC, 23:00 in Tokyo (quiet hours there).
          change("task", "call", { title: "Call", date: "2026-12-01", start_time: "09:00", due_time: null, completed_at: null, time_zone: "America/New_York" }),
          change("reminder", "r-call", { target_type: "task", target: "call", kind: "relative", offset: 0, repeat_until_done: false }),
          // Finished task: no reminder.
          change("task", "done", { title: "Done", date: "2026-12-01", start_time: "12:00", due_time: null, completed_at: "2026-11-30T10:00:00Z" }),
          change("reminder", "r-done", { target_type: "task", target: "done", kind: "relative", offset: 0, repeat_until_done: false }),
          // Slot habit at 08:00.
          change("habit", "meds", { name: "Meds", category: null, kind: "slots", target: 1, slots: ["08:00"], schedule: { type: "daily" }, order: 0, archived: false }),
          change("reminder", "r-meds", { target_type: "habit", target: "meds", kind: "slot_follow_up", offset: null, repeat_until_done: false }),
          // Counter habit every hour 09:00 to 12:00, quiet during meetings.
          change("habit", "water", { name: "Water", category: null, kind: "counter", target: 8, slots: [], schedule: { type: "daily" }, order: 1, archived: false }),
          change("reminder", "r-water", {
            target_type: "habit", target: "water", kind: "interval", offset: 60, window_start: "09:00", window_end: "12:00",
            repeat_until_done: false, quiet_in_meetings: true,
          }),
        ],
      },
    });
    expect(pushed.status).toBe(200);
    // A meeting 01:30 to 02:30 UTC (10:30 to 11:30 in Tokyo). Events are server-owned.
    await serverWrite(a.userId, [{
      entity: "event", id: "meet", fields: {
        calendar: "c", google_event_id: "g", title: "Sync", date: "2026-12-01", end_date: null, start_time: "01:30", end_time: "02:30",
        all_day: false, owned_by_hours: false, start_at: "2026-12-01T01:30:00Z", end_at: "2026-12-01T02:30:00Z",
      },
    }]);
  });

  afterAll(async () => {
    await removeUser(A);
    await removeUser(B);
  });

  test("needs a session", async () => {
    const r = await call("/reminders/upcoming?from=2026-12-01T00:00:00Z&to=2026-12-01T12:00:00Z&tz=UTC");
    expect(r.status).toBe(401);
  });

  test("checks its parameters", async () => {
    expect((await upcoming(tokA, "nope", "2026-12-01T12:00:00Z", "UTC")).status).toBe(400);
    expect((await upcoming(tokA, "2026-12-01T12:00:00Z", "2026-12-01T00:00:00Z", "UTC")).status).toBe(400);
    expect((await upcoming(tokA, "2026-12-01T00:00:00Z", "2026-12-03T00:00:01Z", "UTC")).status).toBe(400);
    expect((await upcoming(tokA, "2026-12-01T00:00:00Z", "2026-12-01T12:00:00Z", "Mars/Olympus")).status).toBe(400);
    expect((await upcoming(tokA, "2026-12-01T00:00:00Z", "2026-12-03T00:00:00Z", "UTC")).status).toBe(200);
  });

  test("plans in the device's zone, with quiet hours and meetings", async () => {
    // 1 December in Tokyo.
    const r = await upcoming(tokA, "2026-11-30T15:00:00Z", "2026-12-01T15:00:00Z", "Asia/Tokyo");
    expect(r.status).toBe(200);
    const got = (r.json.reminders as any[]).map((x) => [x.id.split(":")[0], x.at]);
    expect(got).toEqual([
      ["r-meds", iso("2026-11-30T23:00:00Z")], // 08:00 Tokyo
      ["r-water", iso("2026-12-01T00:00:00Z")], // 09:00
      ["r-water", iso("2026-12-01T01:00:00Z")], // 10:00; 11:00 is in the meeting
      ["r-water", iso("2026-12-01T03:00:00Z")], // 12:00
      ["r-gym", iso("2026-12-01T08:45:00Z")], // 17:45 Tokyo
      // r-call at 23:00 Tokyo falls in quiet hours.
    ]);
    const gym = (r.json.reminders as any[]).find((x) => x.id.startsWith("r-gym:"));
    expect(gym).toEqual({
      id: `r-gym:${iso("2026-12-01T08:45:00Z")}`, at: iso("2026-12-01T08:45:00Z"), title: "Gym", body: "Starts at 6 pm",
      actions: ["done", "snooze"], data: { taskId: "gym" },
    });
    const meds = (r.json.reminders as any[]).find((x) => x.id.startsWith("r-meds:"));
    expect(meds.data).toEqual({ habitId: "meds", slot: "08:00" });
    expect(meds.actions).toEqual(["took_it", "snooze"]);
  });

  test("the same data in another zone", async () => {
    const r = await upcoming(tokA, "2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z", "Europe/London");
    const ids = (r.json.reminders as any[]).map((x) => `${x.id.split(":")[0]}@${new Date(x.at).toISOString().slice(11, 16)}`);
    expect(ids).toContain("r-meds@08:00");
    expect(ids).toContain("r-call@14:00"); // fixed to New York, not in quiet hours here
    expect(ids).toContain("r-gym@17:45");
    expect(ids).toContain("r-water@11:00"); // the meeting is at 01:30 London time
    expect(ids.some((x) => x.startsWith("r-done"))).toBe(false);
  });

  test("users are isolated", async () => {
    const r = await upcoming(tokB, "2026-11-30T15:00:00Z", "2026-12-01T15:00:00Z", "Asia/Tokyo");
    expect(r.status).toBe(200);
    // B has no records of its own, only the daily review from default settings.
    expect((r.json.reminders as any[]).map((x) => x.id.split(":")[0])).toEqual(["review"]);
  });

  test("the daily review fires at the review time until the day is closed", async () => {
    const r = await upcoming(tokB, "2026-11-30T15:00:00Z", "2026-12-01T15:00:00Z", "Asia/Tokyo");
    expect(r.json.reminders[0]).toEqual({
      id: `review:${iso("2026-12-01T14:00:00Z")}`, at: iso("2026-12-01T14:00:00Z"), title: "Review your day",
      body: "A minute to set what really happened.", actions: [], data: { open: "/close?date=2026-12-01", date: "2026-12-01" },
    });
    const clock = new Clock("rem-test-b");
    const pushed = await call("/sync/push", {
      token: tokB,
      body: { changes: [{ entity: "day_close", id: "close-2026-12-01", fields: { date: "2026-12-01", closed_at: "2026-12-01T13:00:00Z" }, hlc: clock.now() }] },
    });
    expect(pushed.status).toBe(200);
    const after = await upcoming(tokB, "2026-11-30T15:00:00Z", "2026-12-01T15:00:00Z", "Asia/Tokyo");
    expect(after.json.reminders).toEqual([]);
  });

  test("a takes-time habit's daily reminder, skipped once its minutes are in", async () => {
    const clock = new Clock("rem-test-read");
    const change = (entity: string, id: string, fields: Record<string, unknown>) => ({ entity, id, fields, hlc: clock.now() });
    const push = (changes: unknown[]) => call("/sync/push", { token: tokB, body: { changes } });
    expect((await push([
      change("habit", "read", { name: "Read", category: null, kind: "duration", target: 20, slots: [], schedule: { type: "daily" }, order: 0, archived: false }),
      change("reminder", "r-read", { target_type: "habit", target: "read", kind: "daily", offset: null, time: null, window_start: "19:00", window_end: null, repeat_until_done: false, quiet_in_meetings: false }),
    ])).status).toBe(200);
    const reads = async () =>
      ((await upcoming(tokB, "2026-12-02T00:00:00Z", "2026-12-03T00:00:00Z", "Europe/London")).json.reminders as any[]).filter((x) => x.id.startsWith("r-read:"));
    expect(await reads()).toEqual([{
      id: `r-read:${iso("2026-12-02T19:00:00Z")}`, at: iso("2026-12-02T19:00:00Z"), title: "Read", body: "20 minutes today",
      actions: ["snooze"], data: { habitId: "read", slot: null },
    }]);
    // Ten minutes in: still reminded, with progress.
    await push([change("habit_log", "log-1", { habit: "read", logged_at: "2026-12-02T08:00:00Z", date: "2026-12-02", count: 1, slot: null, minutes: 10 })]);
    expect((await reads())[0].body).toBe("10 of 20 minutes so far");
    // Target met: no reminder that day.
    await push([change("habit_log", "log-2", { habit: "read", logged_at: "2026-12-02T09:00:00Z", date: "2026-12-02", count: 1, slot: null, minutes: 15 })]);
    expect(await reads()).toEqual([]);
  });
});
