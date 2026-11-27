// Export (Hours JSON, CSV of tasks, CSV of time entries, ICS of timed tasks) and the import endpoint.
// Secrets — passwords, sessions, Google tokens, AI keys — live in other tables and never leave the server.

import { Hono } from "hono";
import {
  ENTITY_NAMES, SERVER_OWNED, minutesOf, taskState, type Category, type EntityName, type Project, type Task, type TimeEntry,
} from "@hours/shared";
import type { Env } from "./app.ts";
import { allRecords } from "./sync.ts";
import { ImportError, runImport } from "./import.ts";

export const HOURS_EXPORT_VERSION = 1;

/** Entities in an Hours JSON export. Calendars are included for reference; accounts and Google events are not. */
export const EXPORTED_ENTITIES: EntityName[] = ENTITY_NAMES.filter((e) => !SERVER_OWNED.includes(e) || e === "calendar");

export async function buildExport(userId: string): Promise<Record<string, unknown>> {
  const data = await allRecords(userId);
  return {
    hours_export_version: HOURS_EXPORT_VERSION,
    exported_at: new Date().toISOString(),
    ...Object.fromEntries(EXPORTED_ENTITIES.map((e) => [e, data[e]])),
  };
}

// ---------- CSV ----------

export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvLines(rows: unknown[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** RFC 4180 parser: quoted fields, doubled quotes, newlines inside quotes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

export const TASK_CSV_COLUMNS = [
  "id", "title", "state", "date", "start_time", "due_time", "duration", "week", "someday",
  "project", "category", "priority", "tags", "notes", "recurrence", "completed_at",
] as const;

const nameMap = (rows: Record<string, unknown>[]) => new Map(rows.map((r) => [r.id as string, String(r.name ?? "")]));

export function tasksCsv(data: Record<EntityName, Record<string, unknown>[]>): string {
  const projects = nameMap(data.project);
  const categories = nameMap(data.category);
  const tasks = (data.task as unknown as Task[]).slice().sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.order - b.order);
  const rows = tasks.map((t) => [
    t.id, t.title, taskState(t), t.date, t.start_time, t.due_time, t.duration, t.week, t.someday ? "true" : "",
    t.project ? projects.get(t.project) ?? "" : "", t.category ? categories.get(t.category) ?? "" : "",
    t.priority, (t.tags ?? []).join(", "), t.notes, t.recurrence, t.completed_at,
  ]);
  return csvLines([[...TASK_CSV_COLUMNS], ...rows]);
}

export function timeCsv(data: Record<EntityName, Record<string, unknown>[]>): string {
  const projects = new Map((data.project as unknown as Project[]).map((p) => [p.id, p]));
  const categories = new Map((data.category as unknown as Category[]).map((c) => [c.id, c.name]));
  const tasks = new Map((data.task as unknown as Task[]).map((t) => [t.id, t]));
  const entries = (data.time_entry as unknown as TimeEntry[]).filter((e) => !e.skipped).sort((a, b) => a.start.localeCompare(b.start));
  const rows = entries.map((e) => {
    const task = e.task ? tasks.get(e.task) : undefined;
    const projectId = e.project ?? task?.project ?? null;
    const project = projectId ? projects.get(projectId) : undefined;
    const categoryId = e.category ?? task?.category ?? project?.category ?? null;
    return [
      e.start, e.end, e.source, task?.title ?? e.label ?? "", project?.name ?? "",
      categoryId ? categories.get(categoryId) ?? "" : "", (task?.tags ?? []).join(", "),
    ];
  });
  return csvLines([["start", "end", "source", "task", "project", "category", "tags"], ...rows]);
}

// ---------- ICS ----------

function icsText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Fold content lines at 75 octets (RFC 5545 3.1). */
function fold(line: string): string {
  if (Buffer.byteLength(line) <= 75) return line;
  const parts: string[] = [];
  let cur = "";
  let len = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (len + n > (parts.length ? 74 : 75)) {
      parts.push(cur);
      cur = "";
      len = 0;
    }
    cur += ch;
    len += n;
  }
  parts.push(cur);
  return parts.join("\r\n ");
}

const icsLocal = (date: string, minutes: number) => {
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), 0, minutes));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}00`;
};

/** Timed tasks as floating-time VEVENTs (they keep their wall-clock time in any zone). */
export function tasksIcs(tasks: Task[], defaultDuration = 30, now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Hours//Hours//EN", "CALSCALE:GREGORIAN"];
  for (const t of tasks) {
    if (t.deleted || !t.date || !t.start_time) continue;
    const start = minutesOf(t.start_time);
    const dur = t.duration && t.duration > 0 ? t.duration : defaultDuration;
    lines.push("BEGIN:VEVENT", `UID:${t.id}@hours`, `DTSTAMP:${stamp}`, `DTSTART:${icsLocal(t.date, start)}`, `DTEND:${icsLocal(t.date, start + dur)}`);
    lines.push(`SUMMARY:${icsText(t.title)}`);
    if (t.notes) lines.push(`DESCRIPTION:${icsText(t.notes)}`);
    const rule = t.recurrence?.split(";").filter((p) => p && !p.startsWith("X-")).join(";");
    if (rule && !t.recurrence?.includes("X-AFTER-DONE")) lines.push(`RRULE:${rule}`);
    if (t.tags?.length) lines.push(`CATEGORIES:${t.tags.map(icsText).join(",")}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

// ---------- routes ----------

export function exportRoutes() {
  const r = new Hono<Env>();

  r.get("/export", async (c) => {
    const userId = c.get("user").id;
    const format = c.req.query("format") ?? "json";
    const date = new Date().toISOString().slice(0, 10);
    const attach = (name: string) => c.header("content-disposition", `attachment; filename="${name}"`);
    if (format === "json") {
      attach(`hours-${date}.json`);
      return c.json(await buildExport(userId));
    }
    const data = await allRecords(userId);
    if (format === "csv-tasks") {
      attach(`hours-tasks-${date}.csv`);
      return c.body(tasksCsv(data), 200, { "content-type": "text/csv; charset=utf-8" });
    }
    if (format === "csv-time") {
      attach(`hours-time-${date}.csv`);
      return c.body(timeCsv(data), 200, { "content-type": "text/csv; charset=utf-8" });
    }
    if (format === "ics") {
      const settings = data.settings[0] as { default_duration?: number } | undefined;
      attach(`hours-${date}.ics`);
      return c.body(tasksIcs(data.task as unknown as Task[], settings?.default_duration ?? 30), 200, { "content-type": "text/calendar; charset=utf-8" });
    }
    return c.json({ error: "Format must be json, csv-tasks, csv-time or ics." }, 400);
  });

  r.post("/import", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Expected a JSON body." }, 400);
    try {
      return c.json(await runImport(c.get("user").id, body));
    } catch (e) {
      if (e instanceof ImportError) return c.json({ error: e.message }, 400);
      throw e;
    }
  });

  return r;
}
