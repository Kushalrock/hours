import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { randomBytes } from "node:crypto";
import {
  defaultSettings,
  instantOf,
  localizeEvent,
  localizeTask,
  minutesOf,
  newId,
  newTask,
  newTimeEntry,
  zonedParts,
  type CalendarEvent,
  type Task,
  type Settings,
} from "@hours/shared";
import type { Env } from "./app.ts";
import { hashToken } from "./accounts.ts";
import { asUser, sql } from "./db.ts";
import { allRecords, applyChanges, readRecords, serverClock } from "./sync.ts";
import {
  getTotals,
  busyBlocks,
  runTool,
  TOOL_DEFS,
  parseRange,
  type Records,
  type ToolCtx,
} from "./assistantTools.ts";

const protocol = "2025-06-18";
const reads = new Set([
  "get_schedule",
  "get_totals",
  "get_habits",
  "find_free_slots",
  "search_tasks",
]);
const readTools = TOOL_DEFS.filter((t) => reads.has(t.function.name)).map(
  ({ function: f }) => ({
    name: f.name,
    description: f.description,
    inputSchema: f.parameters,
  }),
);
const properties = {
  request_id: {
    type: "string",
    description: "Stable unique ID for this proposed action. Reuse on retry.",
  },
  kind: { type: "string", enum: ["create", "schedule", "log_time"] },
  title: { type: "string", description: "Required for create and log_time." },
  task_id: { type: "string", description: "Existing task ID for schedule." },
  date: { type: "string", description: "YYYY-MM-DD in account time zone." },
  start_time: {
    type: "string",
    description:
      "HH:MM. Required with date and duration for schedule and log_time.",
  },
  due_time: { type: "string", description: "Optional deadline for create." },
  duration: { type: "integer", minimum: 1, maximum: 1440 },
  project: { type: "string", description: "Existing project ID." },
  category: { type: "string", description: "Existing category ID." },
  source_url: {
    type: "string",
    description: "Optional http(s) source link for a new task.",
  },
};
const proposalTool = {
  name: "propose_change",
  description: "Queue one change for approval in Hours Settings > Account.",
  inputSchema: {
    type: "object",
    properties,
    required: ["kind", "request_id"],
    additionalProperties: false,
  },
};

class Invalid extends Error {}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Invalid(message);
}
function object(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
function dateOK(d: unknown): d is string {
  return (
    typeof d === "string" &&
    /^\d{4}-\d\d-\d\d$/.test(d) &&
    new Date(d + "T00:00Z").toJSON()?.slice(0, 10) === d
  );
}
function context(raw: Records): ToolCtx {
  const s = {
    ...defaultSettings(),
    ...raw.settings.find((r) => r.id === "settings"),
  } as Settings;
  const tz = s.time_zone || "UTC";
  const now = zonedParts(new Date(), tz);
  const data = {
    ...raw,
    task: raw.task.map((r) => ({
      ...r,
      ...localizeTask(r as unknown as Task, tz),
    })),
    event: raw.event.map((r) => ({
      ...r,
      ...localizeEvent(r as unknown as CalendarEvent, tz),
    })),
  };
  return {
    data,
    today: now.date,
    nowMinute: minutesOf(now.time),
    tz,
    privacy: s.ai_privacy,
    proposals: [],
    drafts: [],
    allowProposals: false,
  };
}

type Action = {
  kind: "create" | "schedule" | "log_time";
  request_id: string;
  title?: string;
  task_id?: string;
  date?: string;
  start_time?: string;
  due_time?: string;
  duration?: number;
  category?: string;
  project?: string;
  source_url?: string;
};
function action(args: Record<string, unknown>, ctx: ToolCtx): Action {
  check(
    Object.keys(args).every((k) => Object.hasOwn(properties, k)),
    "Unknown action field",
  );
  const a = args as Action;
  check(["create", "schedule", "log_time"].includes(a.kind), "Unknown action");
  check(
    typeof a.request_id === "string" && /^[\w.-]{1,128}$/.test(a.request_id),
    "Invalid request_id",
  );
  if (a.kind === "schedule") {
    check(
      ctx.data.task.some((t) => t.id === a.task_id && !t.completed_at),
      "Open task required",
    );
    check(a.title === undefined, "Scheduling preserves the task title");
  } else {
    check(
      typeof a.title === "string" && a.title.trim() && a.title.length <= 300,
      "Title required (1–300 characters)",
    );
    check(a.task_id === undefined, "task_id is only for scheduling");
  }
  if (
    a.date !== undefined ||
    a.start_time !== undefined ||
    a.due_time !== undefined ||
    a.kind !== "create"
  )
    check(dateOK(a.date), "Valid date required");
  if (a.start_time !== undefined || a.kind !== "create") {
    check(
      typeof a.start_time === "string" &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(a.start_time),
      "Valid start_time required",
    );
    check(
      Number.isInteger(a.duration) &&
        a.duration! > 0 &&
        minutesOf(a.start_time) + a.duration! <= 1440,
      "Duration must fit within the day",
    );
  } else if (a.duration !== undefined)
    check(
      Number.isInteger(a.duration) && a.duration > 0 && a.duration <= 1440,
      "Invalid duration",
    );
  if (a.due_time !== undefined)
    check(
      a.kind === "create" &&
        typeof a.due_time === "string" &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(a.due_time),
      "Invalid deadline",
    );
  if (a.source_url !== undefined)
    check(
      a.kind === "create" &&
        typeof a.source_url === "string" &&
        a.source_url.length <= 2000 &&
        /^https?:\/\//i.test(a.source_url) &&
        URL.canParse(a.source_url),
      "Invalid source link",
    );
  for (const key of ["category", "project"] as const)
    if (a[key] !== undefined)
      check(
        ctx.data[key].some((r) => r.id === a[key] && !r.archived),
        "Unknown " + key,
      );
  return a;
}
function checkSlot(a: Action, ctx: ToolCtx) {
  if (!a.date || !a.start_time || a.kind === "log_time") return;
  const data = planningRecords(ctx.data, a.task_id);
  const start = minutesOf(a.start_time);
  check(
    !busyBlocks(data, a.date, a.date).some(
      (b) => b.start < start + a.duration! && b.end > start,
    ),
    "Time slot is occupied",
  );
}
function planningRecords(data: Records, exclude?: string): Records {
  const hidden = new Set(
    data.calendar.filter((c) => c.visible === false).map((c) => c.id),
  );
  const ownEvent =
    exclude && data.task.find((t) => t.id === exclude)?.google_event_id;
  const duration =
    data.settings.find((r) => r.id === "settings")?.default_duration ?? 30;
  return {
    ...data,
    task: data.task
      .filter((t) => t.id !== exclude)
      .map((t) => ({ ...t, duration: t.duration ?? duration })),
    event: data.event.filter(
      (e) =>
        !hidden.has(e.calendar) &&
        e.response_status !== "declined" &&
        !(ownEvent && e.owned_by_hours && e.google_event_id === ownEvent),
    ),
  };
}
function change(a: Action, zone: string) {
  const fields = {
    date: a.date ?? null,
    start_time: a.start_time ?? null,
    duration: a.duration ?? null,
    time_zone: a.start_time ? zone : null,
    ...(a.category ? { category: a.category } : {}),
    ...(a.project ? { project: a.project } : {}),
  };
  if (a.kind === "schedule")
    return {
      entity: "task" as const,
      id: a.task_id!,
      fields: {
        ...fields,
        week: null,
        someday: false,
        carried_over_from: null,
      },
    };
  if (a.kind === "create") {
    const task = newTask({
      ...fields,
      title: a.title!,
      due_time: a.due_time ?? null,
      notes: a.source_url ?? "",
    });
    return { entity: "task" as const, id: task.id, fields: task };
  }
  const start = instantOf(a.date!, a.start_time!, zone);
  const entry = newTimeEntry({
    label: a.title,
    category: a.category ?? null,
    project: a.project ?? null,
    source: "added",
    reviewed: true,
    start: start.toISOString(),
    end: new Date(+start + a.duration! * 60000).toISOString(),
  });
  return { entity: "time_entry" as const, id: entry.id, fields: entry };
}

export function mcpEndpoint() {
  const app = new Hono();
  app.use("*", bodyLimit({ maxSize: 32768 }));
  app.all("/", async (c) => {
    const origin = c.req.header("origin");
    if (origin && origin !== new URL(c.req.url).origin)
      return c.body(null, 403);
    const auth = c.req.header("authorization");
    if (!auth?.startsWith("Bearer hours_mcp_"))
      return c.body(null, 401, { "WWW-Authenticate": "Bearer" });
    const [conn] =
      await sql`SELECT c.* FROM mcp_connections c JOIN users u ON u.id=c.user_id WHERE token_hash=${hashToken(auth.slice(7))} AND NOT u.must_change_password`;
    if (!conn) return c.body(null, 401);
    if (c.req.method !== "POST") return c.body(null, 405, { Allow: "POST" });
    const version = c.req.header("mcp-protocol-version");
    if (version && version !== protocol) return c.body(null, 400);
    const req = await c.req.json().catch(() => null);
    const id = req?.id ?? null;
    const error = (code: number, message: string) =>
      c.json({ jsonrpc: "2.0", id, error: { code, message } });
    if (!object(req) || req.jsonrpc !== "2.0" || typeof req.method !== "string")
      return error(-32600, "Invalid request");
    if (id === null)
      return req.id === undefined && req.method.startsWith("notifications/")
        ? c.body(null, 202)
        : error(-32600, "Request id required");
    const reply = (result: unknown) => c.json({ jsonrpc: "2.0", id, result });
    if (req.method === "initialize")
      return reply({
        protocolVersion: protocol,
        capabilities: { tools: {} },
        serverInfo: { name: "hours", version: "1.0.0" },
      });
    if (req.method === "ping") return reply({});
    if (req.method === "tools/list")
      return reply({
        tools: conn.can_propose ? [...readTools, proposalTool] : readTools,
      });
    if (req.method !== "tools/call") return error(-32601, "Method not found");
    const params = req.params;
    if (!object(params) || typeof params.name !== "string")
      return error(-32602, "Tool name required");
    const name = params.name,
      args = params.arguments ?? {};
    if (
      !object(args) ||
      !(reads.has(name) || (conn.can_propose && name === "propose_change"))
    )
      return error(-32602, "Unknown tool or invalid arguments");
    try {
      const ctx = context(await allRecords(conn.user_id));
      let result: unknown;
      if (name === "propose_change") {
        check(typeof args.request_id === "string", "request_id required");
        const [previous] =
          await sql`SELECT id,input=${args}::jsonb AS same,result_id,dismissed FROM mcp_proposals WHERE connection_id=${conn.id} AND request_id=${args.request_id}`;
        if (!previous) checkSlot(action(args, ctx), ctx);
        const a = args as Action;
        const [row] = previous
          ? [previous]
          : await sql`INSERT INTO mcp_proposals(id,connection_id,request_id,input,preview)
          VALUES(${newId()},${conn.id},${a.request_id},${args},${{ zone: ctx.tz, title: a.title ?? ctx.data.task.find((t) => t.id === a.task_id)?.title }})
          ON CONFLICT(connection_id,request_id) DO UPDATE SET request_id=excluded.request_id
          RETURNING id,input=${args}::jsonb AS same,result_id,dismissed`;
        check(row.same, "request_id already used for a different action");
        result = {
          proposal_id: row.id,
          status: row.dismissed
            ? "dismissed"
            : row.result_id
              ? "confirmed"
              : "pending",
          record_id: row.result_id,
        };
      } else {
        if (name !== "search_tasks")
          check(
            object(args.range) &&
              dateOK(args.range.from) &&
              dateOK(args.range.to) &&
              args.range.from <= args.range.to,
            "Valid inclusive range required",
          );
        if (name === "find_free_slots")
          check(
            Number.isInteger(args.duration) &&
              Number(args.duration) >= 5 &&
              Number(args.duration) <= 720,
            "Duration must be 5–720 minutes",
          );
        if (name === "search_tasks" && ctx.privacy === "totals")
          ctx.data.task = ctx.data.task.map((t) => ({
            ...t,
            title: "",
            notes: "",
          }));
        if (name === "find_free_slots") ctx.data = planningRecords(ctx.data);
        result = {
          as_of: new Date().toISOString(),
          time_zone: ctx.tz,
          ...(args.range ? { range: parseRange(args.range, ctx.today) } : {}),
          data:
            name === "get_totals"
              ? getTotals(ctx, args, true)
              : runTool(ctx, name, args),
        };
      }
      return reply({
        content: [{ type: "text", text: JSON.stringify(result) }],
      });
    } catch (e) {
      if (!(e instanceof Invalid)) throw e;
      return reply({
        isError: true,
        content: [{ type: "text", text: e.message }],
      });
    }
  });
  return app;
}

export function mcpSettings() {
  const app = new Hono<Env>();
  app.get("/", async (c) => {
    const uid = c.get("user").id;
    const connections =
      await sql`SELECT id,can_propose FROM mcp_connections WHERE user_id=${uid} ORDER BY id`;
    const proposals =
      await sql`SELECT p.id,p.input,p.preview FROM mcp_proposals p JOIN mcp_connections c ON c.id=p.connection_id WHERE c.user_id=${uid} AND p.result_id IS NULL AND NOT p.dismissed ORDER BY p.id`;
    return c.json({ connections, proposals });
  });
  app.post("/connections", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.can_propose !== "boolean")
      return c.json({ error: "Choose connection permissions" }, 400);
    const token = "hours_mcp_" + randomBytes(32).toString("base64url");
    await sql`INSERT INTO mcp_connections VALUES(${newId()},${c.get("user").id},${c.get("session").id},${hashToken(token)},${body.can_propose})`;
    c.header("Cache-Control", "no-store");
    return c.json({ token });
  });
  app.delete("/connections/:id", async (c) => {
    await sql`DELETE FROM mcp_connections WHERE user_id=${c.get("user").id} AND id=${c.req.param("id")}`;
    return c.json({ ok: true });
  });
  app.post("/proposals/:id/confirm", async (c) => {
    const uid = c.get("user").id;
    try {
      const id = await asUser(uid, async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${uid}))`;
        const [p] =
          await tx`SELECT p.* FROM mcp_proposals p JOIN mcp_connections c ON c.id=p.connection_id WHERE p.id=${c.req.param("id")} AND c.user_id=${uid} FOR UPDATE`;
        check(p && !p.dismissed, "Proposal unavailable");
        if (p.result_id) return p.result_id;
        const ctx = context(await readRecords(tx, uid));
        check(
          ctx.tz === p.preview.zone,
          "Account time zone changed. Request a new proposal",
        );
        const a = action(p.input, ctx);
        checkSlot(a, ctx);
        const write = change(a, ctx.tz!);
        const rejected = await applyChanges(tx, uid, [
          { ...write, hlc: serverClock.now() },
        ]);
        check(!rejected.length, "Record changed. Request a new proposal");
        await tx`UPDATE mcp_proposals SET result_id=${write.id} WHERE id=${p.id}`;
        return write.id;
      });
      return c.json({ record_id: id });
    } catch (e) {
      if (e instanceof Invalid) return c.json({ error: e.message }, 409);
      throw e;
    }
  });
  app.delete("/proposals/:id", async (c) => {
    await sql`UPDATE mcp_proposals p SET dismissed=true FROM mcp_connections c WHERE c.id=p.connection_id AND c.user_id=${c.get("user").id} AND p.id=${c.req.param("id")} AND p.result_id IS NULL`;
    return c.json({ ok: true });
  });
  return app;
}
