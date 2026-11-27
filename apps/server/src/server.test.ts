// Integration tests against the dev database (bun run db:up). Skipped when Postgres is unreachable.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Clock } from "@hours/shared";
import { sql } from "./db.ts";
import { migrate } from "./migrate.ts";
import { createApp } from "./app.ts";
import { createUser, removeUser, resetPassword } from "./accounts.ts";

let up = true;
try {
  await sql`SELECT 1`;
} catch {
  up = false;
}

const d = up ? describe : describe.skip;
const app = createApp();
const A = `a-${Date.now()}@test.local`;
const B = `b-${Date.now()}@test.local`;

async function call(path: string, init: { method?: string; body?: unknown; token?: string } = {}) {
  const res = await app.request(`/api${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: { "content-type": "application/json", ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  return { status: res.status, json: (await res.json()) as any };
}

async function signInFresh(email: string, starting: string) {
  const s = await call("/auth/sign-in", { body: { email, password: starting, device_name: "test" } });
  expect(s.status).toBe(200);
  expect(s.json.user.must_change_password).toBe(true);
  const blocked = await call("/sync/pull", { token: s.json.token });
  expect(blocked.status).toBe(403);
  const ch = await call("/auth/password", { token: s.json.token, body: { current_password: starting, new_password: "correct horse battery" } });
  expect(ch.status).toBe(200);
  return s.json.token as string;
}

d("server", () => {
  let tokA = "";
  let tokB = "";

  beforeAll(async () => {
    await migrate();
    const a = await createUser(A);
    const b = await createUser(B);
    tokA = await signInFresh(A, a.password);
    tokB = await signInFresh(B, b.password);
  });

  afterAll(async () => {
    await removeUser(A);
    await removeUser(B);
  });

  test("wrong password rejected", async () => {
    const r = await call("/auth/sign-in", { body: { email: A, password: "nope" } });
    expect(r.status).toBe(401);
  });

  test("push, pull, per-field LWW", async () => {
    const clock = new Clock("dev1");
    const h1 = clock.now();
    const h2 = clock.now();
    let r = await call("/sync/push", { token: tokA, body: { changes: [{ entity: "task", id: "t1", fields: { title: "One", notes: "n" }, hlc: h2 }] } });
    expect(r.status).toBe(200);
    r = await call("/sync/push", { token: tokA, body: { changes: [{ entity: "task", id: "t1", fields: { title: "Old" }, hlc: h1 }] } });
    expect(r.json.overwritten).toEqual([{ entity: "task", id: "t1", fields: ["title"] }]);
    const p = await call("/sync/pull?cursor=0", { token: tokA });
    const t1 = p.json.records.find((x: any) => x.id === "t1");
    expect(t1.data).toEqual({ title: "One", notes: "n" });
    const again = await call(`/sync/pull?cursor=${p.json.cursor}`, { token: tokA });
    expect(again.json.records).toHaveLength(0);
  });

  test("users are isolated", async () => {
    const p = await call("/sync/pull?cursor=0", { token: tokB });
    expect(p.json.records.find((x: any) => x.id === "t1")).toBeUndefined();
    // Same id for B is a different record.
    await call("/sync/push", { token: tokB, body: { changes: [{ entity: "task", id: "t1", fields: { title: "B's" }, hlc: new Clock("x").now() }] } });
    const pa = await call("/sync/pull?cursor=0", { token: tokA });
    expect(pa.json.records.find((x: any) => x.id === "t1").data.title).toBe("One");
  });

  test("RLS blocks reads without app.user_id", async () => {
    const rows = await sql`SELECT count(*)::int AS n FROM records`;
    expect(rows[0].n).toBe(0);
  });

  test("server-owned entities rejected from clients", async () => {
    const r = await call("/sync/push", { token: tokA, body: { changes: [{ entity: "calendar", id: "c", fields: {}, hlc: new Clock("x").now() }] } });
    expect(r.status).toBe(400);
  });

  test("sessions list and reset signs out everywhere", async () => {
    const s = await call("/auth/sessions", { token: tokA });
    expect(s.json.some((x: any) => x.current)).toBe(true);
    await resetPassword(A);
    const after = await call("/auth/me", { token: tokA });
    expect(after.status).toBe(401);
  });

  test("export json", async () => {
    const r = await call("/export?format=json", { token: tokB });
    expect(r.json.hours_export_version).toBe(1);
    expect(r.json.task).toHaveLength(1);
  });
});
