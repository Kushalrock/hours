// Account administration over HTTPS for the server owner (used by scripts/hours-admin.ts).
// Off unless HOURS_ADMIN_TOKEN is set. The token is compared in constant time, and repeated failures
// from one address are locked out. There is still no sign-up and no admin screen in the app.

import { Hono, type Context } from "hono";
import { timingSafeEqual } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { ENTITY_NAMES, type EntityName } from "@hours/shared";
import { createUser, findUserByEmail, listUsers, removeUser, resetPassword } from "./accounts.ts";
import { asUser } from "./db.ts";
import { serverWrite } from "./sync.ts";
import { putUpdateFile } from "./updates.ts";

/**
 * Delete everything a user has stored but keep the account. Records are soft-deleted (not dropped)
 * so the deletion syncs to every device and their local copies clear too. Google connection, AI key,
 * reminders state and nightly backups go as well.
 */
export async function wipeUserData(userId: string): Promise<{ records: number }> {
  const rows: { entity: EntityName; id: string }[] = await asUser(userId, (tx) => tx`
    SELECT entity, id FROM records WHERE user_id = ${userId} AND deleted = FALSE`);
  const changes = rows.filter((r) => ENTITY_NAMES.includes(r.entity)).map((r) => ({ entity: r.entity, id: r.id, fields: { deleted: true } }));
  for (let i = 0; i < changes.length; i += 1000) await serverWrite(userId, changes.slice(i, i + 1000));
  await asUser(userId, async (tx) => {
    await tx`DELETE FROM secrets WHERE user_id = ${userId}`;
    for (const table of ["google_task_events", "google_calendar_state", "google_accounts", "assistant_usage", "mcp_connections"]) {
      const [exists] = await tx`SELECT to_regclass(${"public." + table}) AS t`;
      if (exists?.t) await tx.unsafe(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
    }
  });
  const backups = process.env.BACKUP_DIR?.trim();
  if (backups) await rm(join(backups, userId), { recursive: true, force: true });
  return { records: changes.length };
}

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

  // Desktop app updates (scripts/publish-update.ts).
  r.put("/admin/updates/:name", putUpdateFile);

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

  r.post("/admin/users/wipe-data", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { email?: unknown; confirm?: unknown };
    if (!validEmail(body.email)) return c.json({ error: "Give a valid email." }, 400);
    if (body.confirm !== body.email) return c.json({ error: "Confirm by sending the same email in `confirm`." }, 400);
    const user = await findUserByEmail(body.email);
    if (!user) return c.json({ error: `No account for ${body.email}.` }, 404);
    const result = await wipeUserData(user.id);
    return c.json({ email: user.email, ...result });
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
