// TickTick backup CSV (Settings > Backup in TickTick) → Hours records.
// Lists become projects, tags carry over, dates and times are read in each task's time zone,
// repeat rules become RRULE bodies, child tasks and checklist items become subtasks.
// Ids are derived from TickTick's task ids, so importing the same backup again updates instead of duplicating.

import { createHash } from "node:crypto";
import { newTask, type Priority } from "@hours/shared";
import { parseCsv } from "./export.ts";
import { localParts } from "./google-map.ts";
import { ImportError, nameResolver, type Existing, type Incoming } from "./import.ts";

const PRIORITY: Record<string, Priority> = { "0": "none", "1": "low", "3": "medium", "5": "high" };
const CHECK_OPEN = /^\s*[▫☐□]\s*/;
const CHECK_DONE = /^\s*[▪☑■✓✔]\s*/;

/** TickTick writes offsets as `+0000`; make them ISO (`+00:00`). */
export function tickTickInstant(s: string): Date | null {
  const v = s.trim();
  if (!v) return null;
  const d = new Date(v.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** `RRULE:FREQ=WEEKLY;BYDAY=MO` → `FREQ=WEEKLY;BYDAY=MO`. Unsupported rules return null. */
export function tickTickRepeat(s: string): string | null {
  const v = s.trim().replace(/^RRULE:/i, "");
  if (!/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)\b/i.test(v)) return null;
  return v.split(";").filter((p) => /^[A-Z-]+=[^;]+$/i.test(p) && !/^(DTSTART|TT_)/i.test(p)).join(";").toUpperCase();
}

const shortHash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 24);

function safeZone(tz: string): string {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

export function parseTickTick(text: string, existing: Existing): { incoming: Incoming; warnings: string[] } {
  const rows = parseCsv(text);
  const headerAt = rows.findIndex((r) => r.includes("Title") && r.includes("List Name"));
  if (headerAt < 0) throw new ImportError("That isn't a TickTick backup (no Title and List Name columns).");
  const header = rows[headerAt]!;
  const warnings: string[] = [];
  const projects = nameResolver(existing.project, (name) => ({
    id: `ttp_${shortHash(name.toLowerCase())}`, name, category: null, calendar_override: null, sync_tasks: "inherit",
    due_date: null, notes: "", order: Date.now(), archived: false,
  }));
  const liveTasks = new Set(existing.task.map((t) => t.id as string));
  const tasks: Record<string, unknown>[] = [];
  const subtasks: Record<string, unknown>[] = [];
  let unsupportedRepeats = 0;

  rows.slice(headerAt + 1).forEach((r, i) => {
    const get = (name: string) => (r[header.indexOf(name)] ?? "").trim();
    const title = get("Title");
    const ttId = get("taskId") || shortHash(`${i}\n${title}`);
    if (!title) return;
    const id = `tt_${ttId}`.slice(0, 64);
    const done = get("Status") === "1" || get("Status") === "2";
    const parent = get("parentId");
    if (parent) {
      subtasks.push({ id: `tts_${ttId}`.slice(0, 64), task: `tt_${parent}`.slice(0, 64), title, done, order: Number(get("Order")) || i, deleted: false });
      return;
    }

    const tz = safeZone(get("Timezone") || "UTC");
    const allDay = /^true$/i.test(get("Is All Day"));
    const start = tickTickInstant(get("Start Date"));
    const due = tickTickInstant(get("Due Date"));
    const first = start ?? due;
    const f: Record<string, unknown> = {
      title,
      date: null,
      start_time: null,
      duration: null,
      priority: PRIORITY[get("Priority")] ?? "none",
      tags: get("Tags").split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean),
      completed_at: done ? (tickTickInstant(get("Completed Time")) ?? new Date()).toISOString() : null,
      project: /^inbox$/i.test(get("List Name")) ? null : projects.id(get("List Name")),
    };
    if (first) {
      const local = localParts(first, tz);
      f.date = local.date;
      if (!allDay) {
        f.start_time = local.time;
        if (start && due && due > start) f.duration = Math.round((due.getTime() - start.getTime()) / 60_000);
      }
    }
    const repeat = get("Repeat");
    if (repeat) {
      f.recurrence = tickTickRepeat(repeat);
      if (!f.recurrence) unsupportedRepeats++;
    }

    // Checklist lines become subtasks; everything else stays as notes.
    const notes: string[] = [];
    let n = 0;
    for (const line of get("Content").split(/\r?\n/)) {
      if (CHECK_OPEN.test(line) || CHECK_DONE.test(line)) {
        subtasks.push({
          id: `tts_${ttId}_${n}`.slice(0, 64), task: id, title: line.replace(CHECK_OPEN, "").replace(CHECK_DONE, "").trim(),
          done: CHECK_DONE.test(line), order: n++, deleted: false,
        });
      } else notes.push(line);
    }
    f.notes = notes.join("\n").trim();

    tasks.push(liveTasks.has(id) ? { id, ...f } : { ...newTask({ title }), ...f, id, order: Number(get("Order")) || Date.now() + i });
  });

  const taskIds = new Set([...tasks.map((t) => t.id), ...liveTasks]);
  const orphans = subtasks.filter((s) => !taskIds.has(s.task as string));
  if (orphans.length) warnings.push(`${orphans.length} nested items had no parent task and were skipped.`);
  if (unsupportedRepeats) warnings.push(`${unsupportedRepeats} repeat rules couldn't be read and were left off.`);
  return {
    incoming: { project: projects.created, task: tasks, subtask: subtasks.filter((s) => taskIds.has(s.task as string)) },
    warnings,
  };
}
