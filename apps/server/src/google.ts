// Google Calendar routes: connect (OAuth), callback, webhook, and calendar settings.

import { Hono } from "hono";
import type { Env } from "./app.ts";
import { asUser } from "./db.ts";
import { serverWrite } from "./sync.ts";
import { hasSecretKey, signToken, verifyToken } from "./crypto.ts";
import { GoogleError, consentUrl, exchangeCode, googleConfigured, publicUrl, userEmail } from "./google-api.ts";
import { accountsOf, channelBelongsTo, clearCalendarEvents, disconnectAccount, requestSync, resetCalendarSync, saveConnection, syncUser, userFromChannelToken } from "./google-sync.ts";

const NOT_SET_UP = "Google isn't set up on this server.";
const SYNC_MODES = new Set(["two_way", "from_google", "to_google", "off"]);
const STATE_TTL_SECONDS = 10 * 60;
/** How long "sync now" waits for Google. A longer sync carries on, and devices pick it up later. */
const SYNC_WAIT_MS = 20_000;

/** Routes that need a signed-in user (mounted on the authed router). */
export function googleRoutes() {
  const r = new Hono<Env>();

  r.get("/google/connect", (c) => {
    if (!googleConfigured()) return c.json({ error: NOT_SET_UP }, 501);
    if (!hasSecretKey()) return c.json({ error: "SECRET_KEY isn't set on this server." }, 501);
    const state = signToken({ u: c.get("user").id, p: "google-connect" }, STATE_TTL_SECONDS);
    return c.json({ url: consentUrl(state) });
  });

  // Read every connected calendar now instead of waiting for a change notice or the regular check.
  r.post("/google/sync", async (c) => {
    const userId = c.get("user").id;
    if (!googleConfigured() || !(await accountsOf(userId)).length) return c.json({ status: "not_connected" });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = new Promise<"running">((resolve) => (timer = setTimeout(() => resolve("running"), SYNC_WAIT_MS)));
    const status = await Promise.race([syncUser(userId, { relist: true }).then((ok) => (ok ? "done" : "failed")), wait]);
    clearTimeout(timer);
    return c.json({ status });
  });

  // Disconnect a Google account. ?remove_events=1 also deletes the events Hours created in Google.
  r.delete("/google/accounts/:id", async (c) => {
    const removeEvents = ["1", "true"].includes(c.req.query("remove_events") ?? "");
    const result = await disconnectAccount(c.get("user").id, c.req.param("id"), { removeEvents });
    if (!result) return c.json({ error: "That Google account isn't connected." }, 404);
    return c.json({ ok: true, ...result });
  });

  r.patch("/calendars/:id", async (c) => {
    const userId = c.get("user").id;
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return c.json({ error: "Expected a JSON body." }, 400);
    const fields: Record<string, unknown> = {};
    if ("sync_mode" in body) {
      if (!SYNC_MODES.has(body.sync_mode as string)) return c.json({ error: "sync_mode must be two_way, from_google, to_google or off." }, 400);
      fields.sync_mode = body.sync_mode;
    }
    if ("visible" in body) {
      if (typeof body.visible !== "boolean") return c.json({ error: "visible must be true or false." }, 400);
      fields.visible = body.visible;
    }
    if ("category" in body) {
      const cat = body.category;
      if (cat !== null && typeof cat !== "string") return c.json({ error: "category must be a category id or null." }, 400);
      if (cat !== null) {
        const [row] = await asUser(userId, (tx) => tx`
          SELECT 1 AS ok FROM records WHERE user_id = ${userId} AND entity = 'category' AND id = ${cat} AND deleted = FALSE`);
        if (!row) return c.json({ error: "That category doesn't exist." }, 400);
      }
      fields.category = cat;
    }
    if (!Object.keys(fields).length) return c.json({ error: "Nothing to change." }, 400);

    const [cal] = await asUser(userId, (tx) => tx`
      SELECT data FROM records WHERE user_id = ${userId} AND entity = 'calendar' AND id = ${id} AND deleted = FALSE`);
    if (!cal) return c.json({ error: "Calendar not found." }, 404);

    await serverWrite(userId, [{ entity: "calendar", id, fields }]);
    const before = cal.data.sync_mode;
    const after = fields.sync_mode ?? before;
    const pulled = (m: unknown) => m === "two_way" || m === "from_google";
    if (pulled(before) && !pulled(after)) {
      // Events from this calendar no longer come into Hours.
      await clearCalendarEvents(userId, id);
      await resetCalendarSync(userId, id);
    } else if (!pulled(before) && pulled(after)) {
      await resetCalendarSync(userId, id);
    }
    if (fields.sync_mode !== undefined) requestSync(userId, 0);
    return c.json({ ...cal.data, ...fields, id });
  });

  return r;
}

/** Routes Google calls directly (no session). Mounted on the api router before the authed one. */
export function googlePublicRoutes() {
  const r = new Hono<Env>();

  r.get("/google/callback", async (c) => {
    const done = (status: string) => c.redirect(`${publicUrl()}/settings/calendars?google=${status}`);
    if (!googleConfigured()) return c.json({ error: NOT_SET_UP }, 501);
    const state = verifyToken<{ u: string; p: string }>(c.req.query("state") ?? "");
    if (!state || state.p !== "google-connect" || typeof state.u !== "string") return c.json({ error: "This sign-in link has expired. Try connecting again." }, 400);
    if (c.req.query("error")) return done("cancelled");
    const code = c.req.query("code");
    if (!code) return c.json({ error: "Missing code." }, 400);
    try {
      const t = await exchangeCode(code);
      const email = await userEmail(t.access_token);
      if (!email) return done("failed");
      await saveConnection(state.u, { email, accessToken: t.access_token, expiresIn: t.expires_in, refreshToken: t.refresh_token });
      void syncUser(state.u);
      return done("connected");
    } catch (e) {
      console.warn(`[google] Connecting an account failed${e instanceof GoogleError ? ` (${e.status})` : e instanceof Error ? ` (${e.message})` : ""}`);
      return done("failed");
    }
  });

  r.post("/google/webhook", async (c) => {
    const channelId = c.req.header("x-goog-channel-id") ?? "";
    const token = c.req.header("x-goog-channel-token") ?? "";
    const userId = channelId && token && hasSecretKey() ? userFromChannelToken(token, channelId) : null;
    if (!userId || !(await channelBelongsTo(userId, channelId))) return c.body(null, 403);
    // The first message on a new channel is a handshake ("sync"); later ones mean something changed.
    if (c.req.header("x-goog-resource-state") !== "sync") requestSync(userId);
    return c.body(null, 200);
  });

  return r;
}
