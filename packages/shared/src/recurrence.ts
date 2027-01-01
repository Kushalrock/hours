// Recurring tasks. Completing one creates the next occurrence.

import { RRule } from "rrule";
import type { DateStr, Task } from "./types.ts";
import { addDays, fromDateStr, toDateStr } from "./time.ts";


/** Next occurrence date after `from` (exclusive) for a task's RRULE. */
export function nextOccurrence(rule: string, anchor: DateStr, from: DateStr, completedOn?: DateStr): DateStr | null {
  const parts = Object.fromEntries(rule.split(";").map((p) => p.split("=") as [string, string]));
  if (parts["X-AFTER-DONE"]) {
    const n = Number(parts.INTERVAL ?? 1);
    const base = completedOn ?? from;
    const unit = parts.FREQ;
    if (unit === "WEEKLY") return addDays(base, 7 * n);
    if (unit === "MONTHLY") {
      const d = fromDateStr(base);
      d.setMonth(d.getMonth() + n);
      return toDateStr(d);
    }
    return addDays(base, n);
  }
  const clean = rule.split(";").filter((p) => !p.startsWith("X-")).join(";");
  const opts = RRule.parseString(clean);
  const a = fromDateStr(anchor);
  opts.dtstart = new Date(Date.UTC(a.getFullYear(), a.getMonth(), a.getDate(), 12));
  const r = new RRule(opts);
  const f = fromDateStr(from);
  const after = r.after(new Date(Date.UTC(f.getFullYear(), f.getMonth(), f.getDate(), 23, 59)), false);
  if (!after) return null;
  return `${after.getUTCFullYear()}-${String(after.getUTCMonth() + 1).padStart(2, "0")}-${String(after.getUTCDate()).padStart(2, "0")}`;
}

/** Fields for the next occurrence when `t` is completed or skipped. */
export function nextTaskFields(t: Task, completedOn: DateStr): Partial<Task> | null {
  if (!t.recurrence) return null;
  const anchor = t.date ?? completedOn;
  const date = nextOccurrence(t.recurrence, anchor, t.date ?? completedOn, completedOn);
  if (!date) return null;
  return {
    title: t.title,
    notes: t.notes,
    date,
    start_time: t.start_time,
    due_time: t.due_time,
    duration: t.duration,
    project: t.project,
    category: t.category,
    priority: t.priority,
    tags: t.tags,
    sync_to_calendar: t.sync_to_calendar,
    calendar: t.calendar,
    recurrence: t.recurrence,
    // Breaks still to come or under way follow the task; ones already over are done with.
    ...(t.breaks?.length ? { breaks: t.breaks.filter((b) => b.to == null || b.to >= completedOn) } : {}),
    ...(t.breather_choice ? { breather_choice: t.breather_choice } : {}),
  };
}

export function describeRecurrence(rule: string | null): string {
  if (!rule) return "Does not repeat";
  const parts = Object.fromEntries(rule.split(";").map((p) => p.split("=") as [string, string]));
  const n = Number(parts.INTERVAL ?? 1);
  if (parts["X-AFTER-DONE"]) return `Every ${n} day${n === 1 ? "" : "s"} after done`;
  const names: Record<string, string> = { MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" };
  if (parts.BYDAY === "MO,TU,WE,TH,FR") return "Every weekday";
  if (parts.BYDAY) return `Every ${parts.BYDAY.split(",").map((d) => names[d] ?? d).join(", ")}`;
  const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[parts.FREQ ?? "DAILY"] ?? "day";
  return n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
}
