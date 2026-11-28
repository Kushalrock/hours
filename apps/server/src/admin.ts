// Account administration over HTTPS for the server owner (used by scripts/hours-admin.ts).
// Off unless HOURS_ADMIN_TOKEN is set. The token is compared in constant time, and repeated failures
// from one address are locked out. There is still no sign-up and no admin screen in the app.

import { Hono, type Context } from "hono";
import { timingSafeEqual } from "node:crypto";
import { createUser, findUserByEmail, listUsers, removeUser, resetPassword } from "./accounts.ts";

const failures = new Map<string, { count: number; until: number }>();

function ip(c: Context): string {
  return c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || c.req.header("x-real-ip") || "local";
}

function tokenOk(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const validEmail = (e: unknown): e is string => typeof e === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e.trim());

export function adminRoutes() {
  const r = new Hono();

  r.use("/admin/*", async (c, next) => {
    const expected = process.env.HOURS_ADMIN_TOKEN;
    // Not configured: behave as if the routes don't exist.
    if (!expected || expected.length < 32) return c.json({ error: "Not found" }, 404);
    const who = ip(c);
    const f = failures.get(who);
    if (f && f.until > Date.now()) return c.json({ error: "Too many attempts. Try again later." }, 429);
    const h = c.req.header("authorization");
    const given = h?.startsWith("Bearer ") ? h.slice(7) : "";
    if (!tokenOk(given, expected)) {
      const count = (f?.count ?? 0) + 1;
      failures.set(who, { count, until: count >= 5 ? Date.now() + Math.min(2 ** (count - 5), 60) * 60_000 : 0 });
      return c.json({ error: "Wrong admin token." }, 401);
    }
    failures.delete(who);
    await next();
  });

  r.get("/admin/users", async (c) => {
    const users = await listUsers();
    return c.json(users.map((u) => ({ email: u.email, created_at: u.created_at, last_seen_at: u.last_seen_at, must_change_password: u.must_change_password })));
  });

  r.post("/admin/users", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { email?: unknown };
    if (!validEmail(body.email)) return c.json({ error: "Give a valid email." }, 400);
    if (await findUserByEmail(body.email)) return c.json({ error: `${body.email} already has an account.` }, 409);
    const { user, password } = await createUser(body.email);
    return c.json({ email: user.email, password });
  });

  r.post("/admin/users/reset-password", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { email?: unknown };
    if (!validEmail(body.email)) return c.json({ error: "Give a valid email." }, 400);
    const password = await resetPassword(body.email);
    if (!password) return c.json({ error: `No account for ${body.email}.` }, 404);
    return c.json({ email: body.email.trim().toLowerCase(), password });
  });

  r.post("/admin/users/remove", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { email?: unknown; confirm?: unknown };
    if (!validEmail(body.email)) return c.json({ error: "Give a valid email." }, 400);
    if (body.confirm !== body.email) return c.json({ error: "Confirm by sending the same email in `confirm`." }, 400);
    const ok = await removeUser(body.email);
    return ok ? c.json({ removed: body.email.trim().toLowerCase() }) : c.json({ error: `No account for ${body.email}.` }, 404);
  });

  return r;
}
