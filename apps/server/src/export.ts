// Export (Hours JSON). Secrets — passwords, sessions, Google tokens, AI keys — never leave the server.
// CSV, ICS, import and TickTick import are added in milestone 8.

import { Hono } from "hono";
import { ENTITY_NAMES, SERVER_OWNED } from "@hours/shared";
import type { Env } from "./app.ts";
import { allRecords } from "./sync.ts";

export const HOURS_EXPORT_VERSION = 1;

export function exportRoutes() {
  const r = new Hono<Env>();
  r.get("/export", async (c) => {
    const format = c.req.query("format") ?? "json";
    if (format !== "json") return c.json({ error: `Format ${format} is not available yet.` }, 400);
    const data = await allRecords(c.get("user").id);
    const body = {
      hours_export_version: HOURS_EXPORT_VERSION,
      exported_at: new Date().toISOString(),
      ...Object.fromEntries(ENTITY_NAMES.filter((e) => !SERVER_OWNED.includes(e) || e === "calendar").map((e) => [e, data[e]])),
    };
    const date = new Date().toISOString().slice(0, 10);
    c.header("content-disposition", `attachment; filename="hours-${date}.json"`);
    return c.json(body);
  });
  return r;
}
