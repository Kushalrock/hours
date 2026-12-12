import { Hono, type Context, type Next } from "hono";
import { cors } from "hono/cors";
import { serveStatic } from "hono/bun";
import { join, relative } from "node:path";
import {
  MIN_PASSWORD, changePassword, createSession, deleteSession, findUserByEmail, listSessions,
  sessionFromToken, verifyPassword, type SessionRow, type User,
} from "./accounts.ts";
import { sql } from "./db.ts";
import { SyncError, pull, push, validateChanges } from "./sync.ts";
import { exportRoutes } from "./export.ts";
import { adminRoutes } from "./admin.ts";
import { legalRoutes } from "./legal.ts";
import { updateRoutes } from "./updates.ts";
import { googlePublicRoutes, googleRoutes } from "./google.ts";
import { assistantRoutes } from "./assistant.ts";
import { mcpEndpoint, mcpSettings } from "./mcp.ts";
import { remindersRoutes } from "./reminders.ts";

export type Env = { Variables: { user: User; session: SessionRow } };

// Brute-force guard for sign-in: per email+IP, exponential lockout after 5 failures.
const failures = new Map<string, { count: number; until: number }>();
function guardKey(c: Context, email: string) {
  return `${email}|${c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local"}`;
}

export async function requireAuth(c: Context<Env>, next: Next) {
  const h = c.req.header("authorization");
  const token = h?.startsWith("Bearer ") ? h.slice(7) : null;
  if (!token) return c.json({ error: "Not signed in" }, 401);
  const s = await sessionFromToken(token);
  if (!s) return c.json({ error: "Session ended" }, 401);
  c.set("user", s.user);
  c.set("session", s.session);
  await next();
}

/** Blocks everything except password change until a starting password is replaced. */
async function requirePasswordChanged(c: Context<Env>, next: Next) {
  if (c.get("user").must_change_password) return c.json({ error: "Choose a new password first", must_change_password: true }, 403);
  await next();
}

export function createApp(opts: { webDist?: string; corsOrigins?: string[] } = {}) {
  const app = new Hono<Env>();
  const api = new Hono<Env>();

  api.use(
    "*",
    cors({
      origin: (origin) => {
        if (!origin) return origin;
        const allowed = opts.corsOrigins ?? [];
        // Tauri and Capacitor shells use these origins.
        if (/^(tauri:\/\/localhost|https?:\/\/tauri\.localhost|capacitor:\/\/localhost|https?:\/\/localhost(:\d+)?)$/.test(origin)) return origin;
        return allowed.includes(origin) ? origin : null;
      },
      allowHeaders: ["authorization", "content-type"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    }),
  );

  api.get("/health", async (c) => {
    await sql`SELECT 1`;
    return c.json({ ok: true });
  });

  api.post("/auth/sign-in", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const key = guardKey(c, email);
    const f = failures.get(key);
    if (f && f.until > Date.now()) return c.json({ error: "Too many attempts. Try again in a few minutes." }, 429);
    const user = email ? await findUserByEmail(email) : undefined;
    const ok = user ? await verifyPassword(password, user.password_hash) : await Bun.password.hash("timing").then(() => false);
    if (!user || !ok) {
      const count = (f?.count ?? 0) + 1;
      failures.set(key, { count, until: count >= 5 ? Date.now() + Math.min(2 ** (count - 5), 60) * 60_000 : 0 });
      return c.json({ error: "That email and password don’t match." }, 401);
    }
    failures.delete(key);
    const { token, session } = await createSession(user.id, String(body.device_name ?? "Device"), String(body.platform ?? "web"));
    return c.json({
      token,
      session_id: session.id,
      user: { id: user.id, email: user.email, must_change_password: user.must_change_password },
    });
  });

  api.use("/auth/sign-out", requireAuth);
  api.post("/auth/sign-out", async (c) => {
    await deleteSession(c.get("user").id, c.get("session").id);
    return c.json({ ok: true });
  });

  api.use("/auth/me", requireAuth);
  api.get("/auth/me", (c) => {
    const u = c.get("user");
    return c.json({ id: u.id, email: u.email, must_change_password: u.must_change_password, session_id: c.get("session").id });
  });

  api.use("/auth/password", requireAuth);
  api.post("/auth/password", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const next = String(body.new_password ?? "");
    if (next.length < MIN_PASSWORD) return c.json({ error: `Use at least ${MIN_PASSWORD} characters.` }, 400);
    const user = await findUserByEmail(c.get("user").email);
    if (!user || !(await verifyPassword(String(body.current_password ?? ""), user.password_hash))) {
      return c.json({ error: "Current password is wrong." }, 400);
    }
    if (await verifyPassword(next, user.password_hash)) return c.json({ error: "Choose a password different from the current one." }, 400);
    await changePassword(user.id, next, c.get("session").id);
    return c.json({ ok: true });
  });

  api.use("/auth/sessions", requireAuth);
  api.use("/auth/sessions/*", requireAuth);
  api.get("/auth/sessions", async (c) => {
    const current = c.get("session").id;
    const list = await listSessions(c.get("user").id);
    return c.json(list.map((s) => ({ ...s, current: s.id === current })));
  });
  api.delete("/auth/sessions/:id", async (c) => {
    const ok = await deleteSession(c.get("user").id, c.req.param("id"));
    return ok ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404);
  });

  api.use("/auth/account", requireAuth);
  api.delete("/auth/account", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const user = await findUserByEmail(c.get("user").email);
    if (!user || !(await verifyPassword(String(body.password ?? ""), user.password_hash))) {
      return c.json({ error: "Password is wrong." }, 400);
    }
    await sql`DELETE FROM users WHERE id = ${user.id}`;
    return c.json({ ok: true });
  });

  // Everything below needs a signed-in user who has chosen their own password.
  const authed = new Hono<Env>();
  authed.use("*", requireAuth, requirePasswordChanged);

  authed.post("/sync/push", async (c) => {
    try {
      const changes = validateChanges(await c.req.json().catch(() => null));
      return c.json(await push(c.get("user").id, changes));
    } catch (e) {
      if (e instanceof SyncError) return c.json({ error: e.message }, e.status as 400);
      throw e;
    }
  });

  authed.get("/sync/pull", async (c) => {
    const cursor = Math.max(0, Number(c.req.query("cursor") ?? 0) || 0);
    return c.json(await pull(c.get("user").id, cursor));
  });

  app.route("/mcp", mcpEndpoint());
  authed.route("/mcp", mcpSettings());
  authed.route("/", exportRoutes());
  authed.route("/", googleRoutes());
  api.route("/", googlePublicRoutes());
  authed.route("/", assistantRoutes());
  authed.route("/", remindersRoutes());

  api.route("/", adminRoutes());
  api.route("/", updateRoutes());
  api.route("/", authed);
  app.route("/api", api);
  // Public About / Privacy / Terms pages (Google OAuth branding needs them without sign-in).
  app.route("/", legalRoutes());

  if (opts.webDist) {
    // Hono's static handler resolves paths against the working directory.
    const root = relative(process.cwd(), opts.webDist) || ".";
    app.use("/*", serveStatic({ root }));
    // SPA fallback.
    app.get("*", serveStatic({ path: join(root, "index.html") }));
  }

  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "Something went wrong on the server." }, 500);
  });

  return app;
}
