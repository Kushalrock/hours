// Admin routes: off without a token, token required, add / reset / list / remove.
import { afterAll, describe, expect, test } from "bun:test";
import { sql } from "./db.ts";
import { migrate } from "./migrate.ts";
import { createApp } from "./app.ts";
import { removeUser } from "./accounts.ts";

let up = true;
try { await sql`SELECT 1`; } catch { up = false; }
const d = up ? describe : describe.skip;
const app = createApp();
const TOKEN = "t".repeat(40);
const EMAIL = `admin-${Date.now()}@test.local`;
const call = async (method: string, path: string, body?: unknown, token = TOKEN) => {
  const res = await app.request(`/api${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: (await res.json()) as any };
};

d("admin", () => {
  afterAll(async () => { delete process.env.HOURS_ADMIN_TOKEN; await removeUser(EMAIL); });

  test("off unless HOURS_ADMIN_TOKEN is set", async () => {
    await migrate();
    delete process.env.HOURS_ADMIN_TOKEN;
    expect((await call("GET", "/admin/users")).status).toBe(404);
  });

  test("wrong token rejected; full lifecycle works", async () => {
    process.env.HOURS_ADMIN_TOKEN = TOKEN;
    expect((await call("GET", "/admin/users", undefined, "x".repeat(40))).status).toBe(401);
    const add = await call("POST", "/admin/users", { email: EMAIL });
    expect(add.status).toBe(200);
    expect(add.json.password).toMatch(/^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/);
    expect((await call("POST", "/admin/users", { email: EMAIL })).status).toBe(409);
    const signIn = await app.request("/api/auth/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: add.json.password }) });
    expect(((await signIn.json()) as any).user.must_change_password).toBe(true);
    const reset = await call("POST", "/admin/users/reset-password", { email: EMAIL });
    expect(reset.json.password).not.toBe(add.json.password);
    expect((await call("GET", "/admin/users")).json.some((u: any) => u.email === EMAIL)).toBe(true);
    expect((await call("POST", "/admin/users/remove", { email: EMAIL })).status).toBe(400);
    expect((await call("POST", "/admin/users/remove", { email: EMAIL, confirm: EMAIL })).status).toBe(200);
  });

  test("public legal pages", async () => {
    for (const p of ["/about", "/privacy", "/terms"]) {
      const res = await app.request(p);
      expect(res.status).toBe(200);
    }
    expect(await (await app.request("/privacy")).text()).toContain("Limited Use");
  });
});
