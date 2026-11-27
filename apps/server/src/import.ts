// Import: Hours JSON (full restore or merge), CSV of tasks, TickTick backup CSV.
// Every import is planned first (creates, updates, deletes per entity) and applied in one transaction
// unless `dry_run` is true. Server-owned entities (Google accounts, calendars, events) are never imported.

import { ENTITY_NAMES, SERVER_OWNED, newId, newTask, type Change, type EntityName } from "@hours/shared";
import { asUser } from "./db.ts";
import { allRecords, applyChanges, serverClock } from "./sync.ts";
import { HOURS_EXPORT_VERSION, TASK_CSV_COLUMNS, parseCsv } from "./export.ts";
import { parseTickTick } from "./import-ticktick.ts";

export class ImportError extends Error {}

export type ImportFormat = "json" | "csv-tasks" | "ticktick";
export type ImportMode = "merge" | "replace";

type Counts = Partial<Record<EntityName, number>>;
export interface ImportSummary {
  dry_run: boolean;
  creates: Counts;
  updates: Counts;
  deletes: Counts;
  warnings: string[];
}

type Row = Record<string, unknown>;
export type Existing = Record<EntityName, Row[]>;
/** Records an import wants to exist, by entity. Each has a string `id`. */
export type Incoming = Partial<Record<EntityName, Row[]>>;

const IMPORTABLE = new Set<EntityName>(ENTITY_NAMES.filter((e) => !SERVER_OWNED.includes(e)));
const META = new Set(["id", "updated_at", "deleted"]);
const ID_RE = /^[\w-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Compare incoming records with what the user has.
 * Merge: create missing records, update changed fields, leave everything else alone.
 * Replace: as merge, plus soft-delete live records of `replaceScope` entities that are not in the file
 * (settings are never deleted).
 */
export function planChanges(existing: Existing, incoming: Incoming, mode: ImportMode, replaceScope: EntityName[]) {
  const changes: Omit<Change, "hlc">[] = [];
  const creates: Counts = {};
  const updates: Counts = {};
  const deletes: Counts = {};
  const bump = (c: Counts, e: EntityName) => (c[e] = (c[e] ?? 0) + 1);

  for (const [entity, rows] of Object.entries(incoming) as [EntityName, Row[]][]) {
    const have = new Map(existing[entity].map((r) => [r.id as string, r]));
    for (const row of rows) {
      const id = row.id as string;
      const fields = Object.fromEntries(Object.entries(row).filter(([k]) => !META.has(k)));
      const cur = have.get(id);
      if (!cur) {
        changes.push({ entity, id, fields: { ...fields, deleted: false } });
        bump(creates, entity);
        continue;
      }
      const diff = Object.fromEntries(Object.entries(fields).filter(([k, v]) => !same(cur[k], v)));
      if (Object.keys(diff).length) {
        changes.push({ entity, id, fields: diff });
        bump(updates, entity);
      }
    }
  }

  if (mode === "replace") {
    for (const entity of replaceScope) {
      if (entity === "settings" || !IMPORTABLE.has(entity)) continue;
      const keep = new Set((incoming[entity] ?? []).map((r) => r.id as string));
      for (const r of existing[entity]) {
        if (keep.has(r.id as string)) continue;
        changes.push({ entity, id: r.id as string, fields: { deleted: true } });
        bump(deletes, entity);
      }
    }
  }
  return { changes, creates, updates, deletes };
}

// ---------- Hours JSON ----------

export function parseHoursJson(data: unknown): { incoming: Incoming; warnings: string[] } {
  let obj = data;
  if (typeof obj === "string") {
    try {
      obj = JSON.parse(obj);
    } catch {
      throw new ImportError("That file isn't valid JSON.");
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new ImportError("That file isn't an Hours export.");
  const o = obj as Record<string, unknown>;
  const version = o.hours_export_version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) throw new ImportError("That file isn't an Hours export (no hours_export_version).");
  if (version > HOURS_EXPORT_VERSION) throw new ImportError("That export is from a newer version of Hours. Update this server first.");

  const incoming: Incoming = {};
  const warnings: string[] = [];
  for (const entity of IMPORTABLE) {
    const rows = o[entity];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) throw new ImportError(`"${entity}" should be a list.`);
    const seen = new Set<string>();
    incoming[entity] = rows.map((r, i) => {
      if (!r || typeof r !== "object" || Array.isArray(r)) throw new ImportError(`${entity}[${i}] isn't a record.`);
      const id = (r as Row).id;
      if (typeof id !== "string" || !ID_RE.test(id)) throw new ImportError(`${entity}[${i}] has no valid id.`);
      if (seen.has(id)) throw new ImportError(`${entity} has the id ${id} twice.`);
      seen.add(id);
      if (JSON.stringify(r).length > 100_000) throw new ImportError(`${entity}[${i}] is too large.`);
      return r as Row;
    });
  }
  const skipped = SERVER_OWNED.filter((e) => Array.isArray(o[e]) && (o[e] as unknown[]).length);
  if (skipped.length) warnings.push("Google calendars and events come from Google and were not imported.");
  return { incoming, warnings };
}

// ---------- CSV of tasks ----------

const PRIORITIES = new Set(["none", "low", "medium", "high"]);

/** Find a project or category by name, or plan a new one. */
export function nameResolver(existing: Row[], make: (name: string) => Row) {
  const byName = new Map(existing.map((r) => [String(r.name ?? "").trim().toLowerCase(), r.id as string]));
  const created: Row[] = [];
  return {
    created,
    id(name: string): string | null {
      const n = name.trim();
      if (!n) return null;
      const key = n.toLowerCase();
      const hit = byName.get(key);
      if (hit) return hit;
      const row = make(n);
      byName.set(key, row.id as string);
      created.push(row);
      return row.id as string;
    },
  };
}

export function parseTasksCsv(text: string, existing: Existing): { incoming: Incoming; warnings: string[] } {
  const rows = parseCsv(text);
  if (!rows.length) throw new ImportError("That CSV is empty.");
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  if (col("title") < 0) throw new ImportError("That CSV has no title column.");
  const unknown = header.filter((h) => h && !(TASK_CSV_COLUMNS as readonly string[]).includes(h));
  const warnings = unknown.length ? [`Ignored columns: ${unknown.join(", ")}.`] : [];

  const categories = nameResolver(existing.category, (name) => ({ id: newId(), name, colour: "work", default_calendar: null, sync_tasks: "inherit", working_hours: null, quiet_weekends: false, order: Date.now(), archived: false }));
  const projects = nameResolver(existing.project, (name) => ({ id: newId(), name, category: null, calendar_override: null, sync_tasks: "inherit", due_date: null, notes: "", order: Date.now(), archived: false }));
  const liveTasks = new Map(existing.task.map((t) => [t.id as string, t]));
  const tasks: Row[] = [];
  const seen = new Set<string>();

  rows.slice(1).forEach((r, i) => {
    const get = (name: string) => (col(name) >= 0 ? (r[col(name)] ?? "").trim() : undefined);
    const raw = (name: string) => (col(name) >= 0 ? r[col(name)] ?? "" : undefined);
    const title = get("title");
    if (!title) {
      warnings.push(`Row ${i + 2} has no title and was skipped.`);
      return;
    }
    const given = get("id");
    const id = given && ID_RE.test(given) && !seen.has(given) ? given : newId();
    seen.add(id);
    const f: Row = { title };
    const opt = (name: string, ok: (v: string) => boolean, map: (v: string) => unknown = (v) => v) => {
      const v = get(name);
      if (v === undefined) return;
      if (v === "") f[name] = null;
      else if (ok(v)) f[name] = map(v);
      else warnings.push(`Row ${i + 2}: ${name} "${v}" isn't valid and was left empty.`);
    };
    opt("date", (v) => DATE_RE.test(v));
    opt("week", (v) => DATE_RE.test(v));
    opt("start_time", (v) => TIME_RE.test(v));
    opt("due_time", (v) => TIME_RE.test(v));
    opt("duration", (v) => /^\d+$/.test(v), Number);
    opt("recurrence", () => true);
    opt("completed_at", (v) => !Number.isNaN(Date.parse(v)));
    if (raw("notes") !== undefined) f.notes = raw("notes");
    const someday = get("someday");
    if (someday !== undefined) f.someday = /^(true|yes|1)$/i.test(someday);
    const priority = get("priority");
    if (priority !== undefined) f.priority = PRIORITIES.has(priority.toLowerCase()) ? priority.toLowerCase() : "none";
    const tags = get("tags");
    if (tags !== undefined) f.tags = tags.split(/[,;]/).map((t) => t.trim().replace(/^#/, "")).filter(Boolean);
    const cat = get("category");
    if (cat !== undefined) f.category = categories.id(cat);
    const proj = get("project");
    if (proj !== undefined) f.project = projects.id(proj);

    tasks.push(liveTasks.has(id) ? { id, ...f } : { ...newTask({ title }), ...f, id });
  });

  for (const p of projects.created) {
    // A new project picks up the category of the first task that names it.
    const t = tasks.find((x) => x.project === p.id && x.category);
    if (t) p.category = t.category;
  }
  return { incoming: { category: categories.created, project: projects.created, task: tasks }, warnings };
}

// ---------- entry point ----------

const REPLACE_SCOPE: Record<ImportFormat, EntityName[]> = {
  json: [...IMPORTABLE],
  "csv-tasks": ["task"],
  ticktick: ["task", "subtask", "project"],
};

export async function planImport(userId: string, format: ImportFormat, mode: ImportMode, data: unknown) {
  const existing = (await allRecords(userId)) as Existing;
  let parsed: { incoming: Incoming; warnings: string[] };
  if (format === "json") parsed = parseHoursJson(data);
  else {
    if (typeof data !== "string") throw new ImportError("Expected the file's text in data.");
    parsed = format === "csv-tasks" ? parseTasksCsv(data, existing) : parseTickTick(data, existing);
  }
  return { ...planChanges(existing, parsed.incoming, mode, REPLACE_SCOPE[format]), warnings: parsed.warnings };
}

export async function runImport(userId: string, body: Record<string, unknown>): Promise<ImportSummary> {
  const format = body.format as ImportFormat;
  const mode = (body.mode ?? "merge") as ImportMode;
  if (!(format in REPLACE_SCOPE)) throw new ImportError("format must be json, csv-tasks or ticktick.");
  if (mode !== "merge" && mode !== "replace") throw new ImportError("mode must be merge or replace.");
  if (body.data === undefined || body.data === null) throw new ImportError("Nothing to import.");
  const dryRun = body.dry_run !== false;

  const plan = await planImport(userId, format, mode, body.data);
  if (!dryRun && plan.changes.length) {
    await asUser(userId, (tx) => applyChanges(tx, userId, plan.changes.map((c) => ({ ...c, hlc: serverClock.now() }))));
  }
  return { dry_run: dryRun, creates: plan.creates, updates: plan.updates, deletes: plan.deletes, warnings: plan.warnings };
}
