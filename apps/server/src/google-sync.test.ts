// Integration: calendar settings, Google routes and a full sync cycle against a fake Google (fetch is mocked).
// Skipped when Postgres is down. No real Google calls are made.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Clock, defaultSettings, newCategory, newTask } from "@hours/shared";
import { asUser, sql } from "./db.ts";
import { migrate } from "./migrate.ts";
import { createApp } from "./app.ts";
import { createUser, removeUser } from "./accounts.ts";
import { serverWrite } from "./sync.ts";
import { getSecret } from "./crypto.ts";
import { REFRESH_KIND, accountsOf, channelToken, saveConnection, syncUser } from "./google-sync.ts";
import { calendarRecordId, todayIn, type GEvent } from "./google-map.ts";

let up = true;
try {
  await sql`SELECT 1`;
} catch {
  up = false;
}
const d = up ? describe : describe.skip;
const app = createApp();
const EMAIL = `google-${Date.now()}@test.local`;
const clock = new Clock("test-google");
process.env.SECRET_KEY ??= Buffer.alloc(32, 9).toString("base64");

async function call(path: string, init: { method?: string; body?: unknown; token?: string; headers?: Record<string, string> } = {}) {
  const res = await app.request(`/api${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: { "content-type": "application/json", ...(init.token ? { authorization: `Bearer ${init.token}` } : {}), ...init.headers },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

/** In-memory Google Calendar: one calendar, events keyed by id; records every write. */
function fakeGoogle() {
  const events = new Map<string, GEvent>();
  const writes: string[] = [];
  let n = 0;
  const handler = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? "GET";
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.host === "oauth2.googleapis.com") return json({ access_token: "fake-access", expires_in: 3600 });
    if (url.pathname.endsWith("/users/me/calendarList")) {
      return json({ items: [{ id: "me@example.com", summary: "Me", accessRole: "owner", primary: true, timeZone: "UTC", backgroundColor: "#335577" }] });
    }
    const m = url.pathname.match(/\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/);
    if (m) {
      const id = m[2] ? decodeURIComponent(m[2]) : null;
      if (method === "GET" && !id) return json({ items: [...events.values()], nextSyncToken: `sync-${++n}` });
      if (method === "POST") {
        const ev = { ...(JSON.parse(String(init!.body)) as GEvent), id: `g${++n}`, status: "confirmed", updated: new Date().toISOString() };
        events.set(ev.id, ev);
        writes.push(`create ${ev.id}`);
        return json(ev);
      }
      if (method === "PATCH" && id) {
        const ev = { ...events.get(id)!, ...(JSON.parse(String(init!.body)) as GEvent), updated: new Date().toISOString() };
        events.set(id, ev);
        writes.push(`patch ${id}`);
        return json(ev);
      }
      if (method === "DELETE" && id) {
        events.set(id, { id, status: "cancelled" });
        writes.push(`delete ${id}`);
        return new Response(null, { status: 204 });
      }
    }
    return json({ error: { errors: [{ reason: "notFound" }] } }, 404);
  };
  return { events, writes, handler };
}

d("google", () => {
  let tok = "";
  let userId = "";
  const realFetch = globalThis.fetch;
  const google = fakeGoogle();

  beforeAll(async () => {
    await migrate();
    const { user, password } = await createUser(EMAIL);
    userId = user.id;
    const s = await call("/auth/sign-in", { body: { email: EMAIL, password } });
    tok = s.json.token;
    await call("/auth/password", { token: tok, body: { current_password: password, new_password: "correct horse battery" } });
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    await removeUser(EMAIL);
  });

  test("connect without Google configured is 501", async () => {
    const saved = [process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET];
    delete process.env.GOOGLE_CLIENT_ID;
    const r = await call("/google/connect", { token: tok });
    expect(r.status).toBe(501);
    expect(r.json.error).toBe("Google isn't set up on this server.");
    if (saved[0]) process.env.GOOGLE_CLIENT_ID = saved[0];
  });

  test("connect returns a consent URL with a signed state", async () => {
    process.env.GOOGLE_CLIENT_ID = "client-id";
    process.env.GOOGLE_CLIENT_SECRET = "client-secret";
    const r = await call("/google/connect", { token: tok });
    expect(r.status).toBe(200);
    const url = new URL(r.json.url);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("scope")).toContain("calendar.events");
    const bad = await call(`/google/callback?state=forged.sig&code=x`);
    expect(bad.status).toBe(400);
  });

  test("webhook rejects unknown channels", async () => {
    const r = await call("/google/webhook", { method: "POST", headers: { "x-goog-channel-id": "c1", "x-goog-channel-token": channelToken(userId, "c1") } });
    expect(r.status).toBe(403);
    const r2 = await call("/google/webhook", { method: "POST", headers: { "x-goog-channel-id": "c1", "x-goog-channel-token": `${userId}.nope` } });
    expect(r2.status).toBe(403);
  });

  test("full cycle: connect, events in, tasks out, two-way", async () => {
    globalThis.fetch = google.handler as typeof fetch;
    const accountId = await saveConnection(userId, { email: "me@example.com", accessToken: "fake-access", expiresIn: 3600, refreshToken: "refresh-secret" });
    const calId = calendarRecordId(accountId, "me@example.com");

    // Refresh token is stored encrypted.
    expect(await getSecret(userId, REFRESH_KIND, accountId)).toBe("refresh-secret");
    const [raw] = await asUser(userId, (tx) => tx`SELECT value FROM secrets WHERE user_id = ${userId}`);
    expect(raw.value).not.toContain("refresh-secret");

    const pull = async () => (await call("/sync/pull?cursor=0", { token: tok })).json.records as any[];
    const rec = async (entity: string, id: string) => (await pull()).find((r) => r.entity === entity && r.id === id);
    expect((await rec("calendar", calId)).data).toMatchObject({ sync_mode: "two_way", visible: true, category: null, name: "Me" });

    // A meeting Hours did not create, and a scheduled task that should sync.
    google.events.set("meet1", {
      id: "meet1", status: "confirmed", summary: "Team meeting",
      start: { dateTime: "2026-11-27T11:00:00Z" }, end: { dateTime: "2026-11-27T12:00:00Z" }, updated: new Date().toISOString(),
    });
    const task = newTask({ title: "Write", date: "2026-11-27", start_time: "16:00", duration: 60 });
    const settings = { ...defaultSettings(), default_calendar: calId, sync_new_tasks: true };
    await serverWrite(userId, [
      { entity: "settings", id: "settings", fields: settings },
      { entity: "task", id: task.id, fields: task },
    ]);

    await syncUser(userId);
    const events = (await pull()).filter((r) => r.entity === "event" && !r.deleted);
    expect(events.find((e) => e.data.google_event_id === "meet1").data).toMatchObject({ title: "Team meeting", start_time: "11:00", owned_by_hours: false });
    const t1 = await rec("task", task.id);
    const gid = t1.data.google_event_id as string;
    expect(gid).toBeTruthy();
    expect(google.events.get(gid)).toMatchObject({ summary: "Write", start: { dateTime: "2026-11-27T16:00:00", timeZone: "UTC" } });

    // A second sync with nothing changed writes nothing to Google.
    const before = google.writes.length;
    await syncUser(userId);
    expect(google.writes.length).toBe(before);

    // Moved and resized in Google: the task follows.
    google.events.set(gid, {
      ...google.events.get(gid)!, start: { dateTime: "2026-11-27T18:00:00Z" }, end: { dateTime: "2026-11-27T19:30:00Z" },
      updated: new Date(Date.now() + 60_000).toISOString(),
    });
    await syncUser(userId);
    expect((await rec("task", task.id)).data).toMatchObject({ date: "2026-11-27", start_time: "18:00", duration: 90 });
    expect(google.writes.length).toBe(before);

    // Completed in Hours: Done prefix.
    await call("/sync/push", { token: tok, body: { changes: [{ entity: "task", id: task.id, fields: { completed_at: new Date().toISOString() }, hlc: clock.now() }] } });
    await syncUser(userId);
    expect(google.events.get(gid)!.summary).toBe("Done: Write");

    // Deleted in Google: back to Today, anytime; the task survives.
    google.events.set(gid, { id: gid, status: "cancelled" });
    await syncUser(userId);
    const t2 = await rec("task", task.id);
    expect(t2.deleted).toBe(false);
    expect(t2.data).toMatchObject({ date: todayIn("UTC"), start_time: null, google_event_id: null });

    // Hours never wrote to the meeting.
    expect(google.writes.some((w) => w.endsWith("meet1"))).toBe(false);
    globalThis.fetch = realFetch;
    // Keep later tests from scheduling syncs against real Google.
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  });

  test("default calendar is filled when empty or invalid, never overwritten", async () => {
    globalThis.fetch = google.handler as typeof fetch;
    process.env.GOOGLE_CLIENT_ID = "client-id";
    process.env.GOOGLE_CLIENT_SECRET = "client-secret";
    try {
      const [acc] = await accountsOf(userId);
      const calId = calendarRecordId(acc!.account_id, "me@example.com");
      const pull = async () => (await call("/sync/pull?cursor=0", { token: tok })).json.records as any[];
      const current = async () => (await pull()).find((r) => r.entity === "settings" && r.id === "settings").data.default_calendar;

      await serverWrite(userId, [{ entity: "settings", id: "settings", fields: { default_calendar: null } }]);
      await syncUser(userId);
      expect(await current()).toBe(calId);

      await serverWrite(userId, [{ entity: "settings", id: "settings", fields: { default_calendar: "cal_gone" } }]);
      await syncUser(userId);
      expect(await current()).toBe(calId);

      // Saving the connection again keeps a valid choice.
      await saveConnection(userId, { email: "me@example.com", accessToken: "fake-access", expiresIn: 3600 });
      expect(await current()).toBe(calId);
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
    }
  });

  test("PATCH /calendars/:id", async () => {
    const calId = "cal_patch_test";
    await serverWrite(userId, [
      { entity: "calendar", id: calId, fields: { account: "acc", google_id: "x", name: "Work", colour: "#000", sync_mode: "two_way", visible: true, category: null, deleted: false } },
      { entity: "event", id: "ev_patch", fields: { calendar: calId, google_event_id: "e", title: "E", date: "2026-11-27", start_time: null, end_time: null, all_day: true, owned_by_hours: false, deleted: false } },
    ]);
    const cat = newCategory({ name: "Work" });
    await call("/sync/push", { token: tok, body: { changes: [{ entity: "category", id: cat.id, fields: cat, hlc: clock.now() }] } });

    const r = await call(`/calendars/${calId}`, { method: "PATCH", token: tok, body: { sync_mode: "to_google", visible: false, category: cat.id } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ id: calId, sync_mode: "to_google", visible: false, category: cat.id });
    const recs = (await call("/sync/pull?cursor=0", { token: tok })).json.records as any[];
    expect(recs.find((x) => x.id === calId).data).toMatchObject({ sync_mode: "to_google", visible: false, category: cat.id });
    // Events of a calendar that no longer comes into Hours are removed.
    expect(recs.find((x) => x.id === "ev_patch").deleted).toBe(true);

    expect((await call(`/calendars/${calId}`, { method: "PATCH", token: tok, body: { sync_mode: "sideways" } })).status).toBe(400);
    expect((await call(`/calendars/${calId}`, { method: "PATCH", token: tok, body: { category: "missing" } })).status).toBe(400);
    expect((await call(`/calendars/${calId}`, { method: "PATCH", token: tok, body: {} })).status).toBe(400);
    expect((await call(`/calendars/nope`, { method: "PATCH", token: tok, body: { visible: true } })).status).toBe(404);
    expect((await call(`/calendars/${calId}`, { method: "PATCH", body: { visible: true } })).status).toBe(401);
  });

  test("sync now reads Google at once, finds new calendars and says when it could not", async () => {
    expect((await call("/google/sync", { method: "POST" })).status).toBe(401);
    expect((await call("/google/sync", { method: "POST", token: tok })).json).toEqual({ status: "not_connected" });
    process.env.GOOGLE_CLIENT_ID = "client-id";
    process.env.GOOGLE_CLIENT_SECRET = "client-secret";
    const list = [{ id: "me@example.com", summary: "Me", accessRole: "owner", primary: true, timeZone: "UTC" }, { id: "new@example.com", summary: "New one", accessRole: "reader" }];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes("/users/me/calendarList") ? new Response(JSON.stringify({ items: list })) : google.handler(input, init)) as typeof fetch;
    const names = async () => ((await call("/sync/pull?cursor=0", { token: tok })).json.records as any[]).filter((r) => r.entity === "calendar" && !r.deleted).map((r) => r.data.name);
    try {
      expect(await names()).not.toContain("New one");
      expect((await call("/google/sync", { method: "POST", token: tok })).json).toEqual({ status: "done" });
      expect(await names()).toContain("New one");
      globalThis.fetch = (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch;
      expect((await call("/google/sync", { method: "POST", token: tok })).json).toEqual({ status: "failed" });
      // Back to one calendar for the tests that follow.
      list.pop();
      globalThis.fetch = google.handler as typeof fetch;
      await call("/google/sync", { method: "POST", token: tok });
      expect(await names()).not.toContain("New one");
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
    }
  });

  test("disconnect: revokes, removes Hours events on request, keeps tasks, clears references", async () => {
    process.env.GOOGLE_CLIENT_ID = "client-id";
    process.env.GOOGLE_CLIENT_SECRET = "client-secret";
    const g = fakeGoogle();
    const revoked: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/revoke")) revoked.push(String(init?.body));
      return g.handler(input, init);
    }) as typeof fetch;

    const accountId = await saveConnection(userId, { email: "two@example.com", accessToken: "fake-access", expiresIn: 3600, refreshToken: "refresh-two" });
    const calId = calendarRecordId(accountId, "me@example.com");
    const cat = newCategory({ name: "Disc", default_calendar: calId });
    const task = newTask({ title: "Ship", date: "2026-11-27", start_time: "10:00", duration: 30, sync_to_calendar: "on", calendar: calId });
    await serverWrite(userId, [
      { entity: "category", id: cat.id, fields: cat },
      { entity: "task", id: task.id, fields: task },
    ]);
    await syncUser(userId);
    const pull = async () => (await call("/sync/pull?cursor=0", { token: tok })).json.records as any[];
    const gid = (await pull()).find((r) => r.id === task.id).data.google_event_id as string;
    expect(gid).toBeTruthy();

    expect((await call(`/google/accounts/nope`, { method: "DELETE", token: tok })).status).toBe(404);
    const r = await call(`/google/accounts/${accountId}?remove_events=1`, { method: "DELETE", token: tok });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ ok: true, events_removed_from_google: 1 });
    expect(g.writes).toContain(`delete ${gid}`);
    expect(revoked.some((b) => b.includes("refresh-two"))).toBe(true);
    expect(await getSecret(userId, REFRESH_KIND, accountId)).toBeNull();

    const recs = await pull();
    expect(recs.find((x) => x.entity === "calendar_account" && x.id === accountId).deleted).toBe(true);
    expect(recs.find((x) => x.entity === "calendar" && x.id === calId).deleted).toBe(true);
    const t = recs.find((x) => x.id === task.id);
    expect(t.deleted).toBe(false);
    expect(t.data).toMatchObject({ google_event_id: null, calendar: null, start_time: "10:00" });
    expect(recs.find((x) => x.id === cat.id).data.default_calendar).toBeNull();
    const [left] = await asUser(userId, (tx) => tx`
      SELECT (SELECT count(*) FROM google_accounts WHERE user_id = ${userId} AND account_id = ${accountId})::int AS a,
             (SELECT count(*) FROM google_task_events WHERE user_id = ${userId} AND calendar_id = ${calId})::int AS l`);
    expect(left).toEqual({ a: 0, l: 0 });

    // Later syncs no longer see that account (other connected accounts carry on as normal).
    expect((await accountsOf(userId)).some((a) => a.account_id === accountId)).toBe(false);

    globalThis.fetch = realFetch;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  });
});
