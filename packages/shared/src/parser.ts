// Quick-add parser: chrono date parsing plus Hours' own grammar.
// Turns one line into task fields and chips. Typed parts become solid chips; defaults become dashed chips.

import * as chrono from "chrono-node";
import type { DateStr, Priority, Project, Settings, Task, TimeStr } from "./types.ts";
import { addDays, mondayOf, timeFromMinutes, toDateStr, minutesOf } from "./time.ts";

export type ChipKind =
  | "date"
  | "time"
  | "due"
  | "duration"
  | "week"
  | "someday"
  | "recurrence"
  | "tag"
  | "project"
  | "category"
  | "priority"
  | "reminder";

export interface Chip {
  kind: ChipKind;
  label: string;
  /** `typed` = solid chip, `default` = dashed chip. */
  source: "typed" | "default";
}

export interface ParsedTask {
  title: string;
  fields: Partial<Task>;
  /** Minutes before start, from `remind 15m`. */
  reminder: number | null;
  chips: Chip[];
  /** Project text after `/` that matched nothing. */
  unmatchedProject: string | null;
  /** True when nothing structured was found and the line has signs of a request (for AI fallback). */
  looksUnparsed: boolean;
}

export interface ParseContext {
  now?: Date;
  projects?: Pick<Project, "id" | "name" | "category" | "archived" | "deleted">[];
}

const DAY_CODES: Record<string, string> = {
  mon: "MO", monday: "MO", tue: "TU", tues: "TU", tuesday: "TU", wed: "WE", wednesday: "WE",
  thu: "TH", thur: "TH", thurs: "TH", thursday: "TH", fri: "FR", friday: "FR",
  sat: "SA", saturday: "SA", sun: "SU", sunday: "SU",
};

const DAY_LABEL: Record<string, string> = { MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" };

/** Hour without am/pm: 1–7 → pm, 8–11 → am, 12 → noon. */
function guessHour(h: number, mer: string | undefined): number {
  if (mer) {
    const pm = mer.toLowerCase().startsWith("p");
    if (h === 12) return pm ? 12 : 0;
    return pm ? h + 12 : h;
  }
  if (h >= 13) return h;
  if (h >= 1 && h <= 7) return h + 12;
  return h;
}

function toTime(h: string, m: string | undefined, mer: string | undefined): TimeStr {
  return timeFromMinutes(guessHour(Number(h), mer) * 60 + Number(m ?? 0));
}

export function fmtChipTime(t: TimeStr): string {
  const mins = minutesOf(t);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}

export function fmtChipDate(d: DateStr, now: Date): string {
  const t = toDateStr(now);
  if (d === t) return "Today";
  if (d === addDays(t, 1)) return "Tomorrow";
  const date = new Date(`${d}T12:00:00`);
  const diff = (date.getTime() - now.getTime()) / 86400000;
  const wd = date.toLocaleDateString("en-GB", { weekday: "short" });
  if (diff > 0 && diff < 7) return wd;
  return `${wd} ${date.getDate()} ${date.toLocaleDateString("en-GB", { month: "short" })}`;
}

function fuzzyProject(q: string, projects: ParseContext["projects"]) {
  const list = (projects ?? []).filter((p) => !p.deleted && !p.archived);
  const s = q.toLowerCase();
  return (
    list.find((p) => p.name.toLowerCase() === s) ??
    list.find((p) => p.name.toLowerCase().startsWith(s)) ??
    list.find((p) => p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(s))) ??
    list.find((p) => p.name.toLowerCase().includes(s)) ??
    list.find((p) => isSubsequence(s, p.name.toLowerCase()))
  );
}

function isSubsequence(a: string, b: string): boolean {
  let i = 0;
  for (const ch of b) if (ch === a[i]) i++;
  return i === a.length;
}

export function parseQuickAdd(line: string, ctx: ParseContext = {}): ParsedTask {
  const now = ctx.now ?? new Date();
  const todayStr = toDateStr(now);
  let text = ` ${line.trim()} `;
  const fields: Partial<Task> = {};
  const chips: Chip[] = [];
  let reminder: number | null = null;
  let unmatchedProject: string | null = null;

  const take = (re: RegExp, fn: (m: RegExpMatchArray) => void) => {
    const m = text.match(re);
    if (m) {
      fn(m);
      text = text.replace(m[0], " ");
    }
    return !!m;
  };

  // Tags: #health
  const tags: string[] = [];
  text = text.replace(/(^|\s)#([\p{L}\p{N}_-]+)/gu, (_, sp, tag) => {
    tags.push(tag.toLowerCase());
    return sp;
  });
  if (tags.length) {
    fields.tags = tags;
    for (const t of tags) chips.push({ kind: "tag", label: `#${t}`, source: "typed" });
  }

  // Project: /exo
  take(/(?:^|\s)\/([\p{L}\p{N}_-]+)/u, (m) => {
    const p = fuzzyProject(m[1]!, ctx.projects);
    if (p) {
      fields.project = p.id;
      if (p.category) fields.category = p.category;
      chips.push({ kind: "project", label: p.name, source: "typed" });
    } else {
      unmatchedProject = m[1]!;
    }
  });

  // Priority: !high !med !low !! !!!
  take(/(?:^|\s)(!{1,3}|!(?:high|hi|h|medium|med|m|low|lo|l))(?=\s)/i, (m) => {
    const v = m[1]!.toLowerCase();
    let p: Priority = "medium";
    if (v === "!!" || v === "!!!" || /^!(high|hi|h)$/.test(v)) p = "high";
    else if (/^!(low|lo|l)$/.test(v)) p = "low";
    fields.priority = p;
    chips.push({ kind: "priority", label: p === "high" ? "High" : p === "low" ? "Low" : "Medium", source: "typed" });
  });

  // Reminder: remind 15m / remind 1h / remind 30 min
  take(/\sremind(?:\s+me)?\s+(\d+)\s*(m|min|mins|minutes|h|hr|hrs|hours?)\b(?:\s+before)?/i, (m) => {
    const n = Number(m[1]);
    reminder = /^h/i.test(m[2]!) ? n * 60 : n;
    chips.push({ kind: "reminder", label: `Remind ${reminder >= 60 && reminder % 60 === 0 ? `${reminder / 60} h` : `${reminder} min`} before`, source: "typed" });
  });

  // Recurrence
  take(/\severy\s+(\d+)\s+days?\s+after\s+(?:done|completion|completed)\b/i, (m) => {
    fields.recurrence = `FREQ=DAILY;INTERVAL=${m[1]};X-AFTER-DONE=1`;
    chips.push({ kind: "recurrence", label: `Every ${m[1]} days after done`, source: "typed" });
  }) ||
    take(/\severy\s+(weekday|weekdays|workday|workdays)\b/i, () => {
      fields.recurrence = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
      chips.push({ kind: "recurrence", label: "Every weekday", source: "typed" });
    }) ||
    take(/\severy\s+((?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*(?:\s*(?:,|and|&)\s*(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*)*)\b/i, (m) => {
      const days = m[1]!.toLowerCase().split(/\s*(?:,|and|&)\s*/).map((d) => DAY_CODES[d]).filter(Boolean) as string[];
      fields.recurrence = `FREQ=WEEKLY;BYDAY=${days.join(",")}`;
      chips.push({ kind: "recurrence", label: `Every ${days.map((d) => DAY_LABEL[d]).join(", ")}`, source: "typed" });
      // First occurrence: next matching day (today counts).
      if (!fields.date) {
        const codes = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
        for (let i = 0; i < 7; i++) {
          const d = addDays(todayStr, i);
          if (days.includes(codes[new Date(`${d}T12:00:00`).getDay()]!)) { fields.date = d; break; }
        }
      }
    }) ||
    take(/\severy\s+(\d+)\s+(day|week|month|year)s?\b/i, (m) => {
      const freq = { day: "DAILY", week: "WEEKLY", month: "MONTHLY", year: "YEARLY" }[m[2]!.toLowerCase()]!;
      fields.recurrence = `FREQ=${freq};INTERVAL=${m[1]}`;
      chips.push({ kind: "recurrence", label: `Every ${m[1]} ${m[2]!.toLowerCase()}s`, source: "typed" });
    }) ||
    take(/\s(?:every\s+day|daily)\b/i, () => {
      fields.recurrence = "FREQ=DAILY";
      chips.push({ kind: "recurrence", label: "Every day", source: "typed" });
    }) ||
    take(/\s(?:every\s+week|weekly)\b/i, () => {
      fields.recurrence = "FREQ=WEEKLY";
      chips.push({ kind: "recurrence", label: "Every week", source: "typed" });
    }) ||
    take(/\s(?:every\s+month|monthly)\b/i, () => {
      fields.recurrence = "FREQ=MONTHLY";
      chips.push({ kind: "recurrence", label: "Every month", source: "typed" });
    });

  // Someday / this week
  take(/\ssomeday\b/i, () => {
    fields.someday = true;
    chips.push({ kind: "someday", label: "Someday", source: "typed" });
  });
  take(/\s(?:this|next)\s+week\b/i, (m) => {
    const next = /next/i.test(m[0]);
    fields.week = next ? addDays(mondayOf(todayStr), 7) : mondayOf(todayStr);
    chips.push({ kind: "week", label: next ? "Next week" : "This week", source: "typed" });
  });

  // Duration: for 90 min / for 1h / for 1.5 hours / for 1h30
  take(/\sfor\s+(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?)\s*(?:(\d+)\s*(?:m|min|mins)?)?(?=\s)/i, (m) => {
    fields.duration = Math.round(Number(m[1]) * 60 + Number(m[3] ?? 0));
  }) ||
    take(/\sfor\s+(\d+)\s*(m|min|mins|minutes)(?=\s)/i, (m) => {
      fields.duration = Number(m[1]);
    });

  // Time range: 10-11:30, 10am-11:30am, 10 to 11
  take(/\s(?:at\s+|from\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?\s*(?:-|–|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?(?=\s)/i, (m) => {
    const endMer = m[6];
    const startMer = m[3] ?? (endMer && Number(m[1]) <= Number(m[4]) ? endMer : undefined);
    const start = toTime(m[1]!, m[2], startMer);
    let end = toTime(m[4]!, m[5], endMer);
    if (minutesOf(end) <= minutesOf(start)) end = timeFromMinutes(minutesOf(end) + 12 * 60);
    fields.start_time = start;
    fields.duration = minutesOf(end) - minutesOf(start);
  });

  // "by 6" deadline
  take(/\sby\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?(?=\s)/i, (m) => {
    fields.due_time = toTime(m[1]!, m[2], m[3]);
  }) ||
    take(/\sby\s+(noon|midday|midnight|eod|end of day)\b/i, (m) => {
      const w = m[1]!.toLowerCase();
      fields.due_time = w === "midnight" ? "23:59" : w.startsWith("e") ? "18:00" : "12:00";
    });

  // "at 4" start time
  if (!fields.start_time) {
    take(/\s(?:at|@)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?(?=\s)/i, (m) => {
      fields.start_time = toTime(m[1]!, m[2], m[3]);
    }) ||
      take(/\s(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?=\s)/i, (m) => {
        fields.start_time = toTime(m[1]!, m[2], m[3]);
      }) ||
      take(/\s(\d{1,2}):(\d{2})(?=\s)/, (m) => {
        fields.start_time = toTime(m[1]!, m[2], undefined);
      }) ||
      take(/\sat\s+(noon|midday)\b/i, () => {
        fields.start_time = "12:00";
      });
  }

  // Dates through chrono (today, tomorrow, fri, next monday, 3 dec, in 2 days…)
  if (!fields.date) {
    const results = chrono.en.GB.parse(text, now, { forwardDate: true });
    for (const r of results) {
      const s = r.start;
      const hasDay = s.isCertain("day") || s.isCertain("weekday") || /\b(today|tonight|tomorrow|tmrw|tmr)\b/i.test(r.text);
      if (!hasDay) continue;
      fields.date = toDateStr(s.date());
      if (!fields.start_time && !fields.due_time && s.isCertain("hour")) {
        fields.start_time = timeFromMinutes(s.get("hour")! * 60 + (s.get("minute") ?? 0));
      }
      text = text.replace(r.text, " ");
      break;
    }
    if (!fields.date) take(/\s(tmrw|tmr|tom)\b/i, () => (fields.date = addDays(todayStr, 1)));
  }

  // A time or deadline with no date means today.
  if ((fields.start_time || fields.due_time) && !fields.date && !fields.week) {
    fields.date = todayStr;
    // "at 9" when it's already 2 pm today: if am-guessed time has passed, keep the date; callers may move it.
  }

  if (fields.date) {
    fields.week = null;
    fields.someday = false;
    chips.unshift({ kind: "date", label: fmtChipDate(fields.date, now), source: "typed" });
  }
  if (fields.start_time) {
    const lbl = fields.duration
      ? `${fmtChipTime(fields.start_time)} – ${fmtChipTime(timeFromMinutes(minutesOf(fields.start_time) + fields.duration))}`
      : fmtChipTime(fields.start_time);
    chips.splice(fields.date ? 1 : 0, 0, { kind: "time", label: lbl, source: "typed" });
  } else if (fields.duration) {
    chips.push({ kind: "duration", label: `${fields.duration} min`, source: "typed" });
  }
  if (fields.due_time) chips.splice(fields.date ? 1 : 0, 0, { kind: "due", label: `By ${fmtChipTime(fields.due_time)}`, source: "typed" });

  const title = text.replace(/\s+/g, " ").trim();
  const structured = chips.length > 0;
  const looksUnparsed = !structured && /\b(when|find|plan|move|schedule|reschedule|what|how|can i|fit)\b/i.test(line);

  return { title, fields, reminder, chips, unmatchedProject, looksUnparsed };
}

export type EntryPoint = "command_bar" | "add_bar" | "quick_add" | "widget" | "voice";

export interface DefaultsContext {
  settings: Settings;
  /** Filled in by where you added from (a project page, a category page, a day in Week). */
  place?: { project?: string; category?: string; date?: DateStr };
  entry?: EntryPoint;
  now?: Date;
  projects?: Map<string, Pick<Project, "id" | "name" | "category">>;
  categories?: Map<string, { id: string; name: string }>;
}

/**
 * Apply defaults, strongest first: what you typed → where you added from → entry-point rules → settings.
 * Returns task fields plus dashed chips for anything filled in.
 */
export function applyDefaults(p: ParsedTask, ctx: DefaultsContext): { fields: Partial<Task>; chips: Chip[]; reminder: number | null } {
  const f: Partial<Task> = { ...p.fields };
  const chips = [...p.chips];
  const now = ctx.now ?? new Date();
  const s = ctx.settings;
  const dflt = (kind: ChipKind, label: string) => chips.push({ kind, label, source: "default" });

  // 2. Place
  if (ctx.place) {
    if (!f.project && ctx.place.project) {
      f.project = ctx.place.project;
      const proj = ctx.projects?.get(ctx.place.project);
      if (proj) dflt("project", proj.name);
      if (!f.category && proj?.category) f.category = proj.category;
    }
    if (!f.category && ctx.place.category) {
      f.category = ctx.place.category;
      const c = ctx.categories?.get(ctx.place.category);
      if (c) dflt("category", c.name);
    }
    if (!f.date && !f.week && !f.someday && ctx.place.date) {
      f.date = ctx.place.date;
      dflt("date", fmtChipDate(ctx.place.date, now));
    }
  }

  // 3. Entry-point rules
  if (ctx.entry && !f.category && !f.project) {
    const dow = now.getDay();
    const mins = now.getHours() * 60 + now.getMinutes();
    const rule = s.entry_point_rules.find(
      (r) => r.entry === ctx.entry && r.days.includes(dow) && mins >= minutesOf(r.start) && mins < minutesOf(r.end),
    );
    if (rule) {
      if (rule.project) {
        f.project = rule.project;
        const proj = ctx.projects?.get(rule.project);
        if (proj) dflt("project", proj.name);
        if (proj?.category) f.category = proj.category;
      }
      if (!f.category && rule.category) {
        f.category = rule.category;
        const c = ctx.categories?.get(rule.category);
        if (c) dflt("category", c.name);
      }
    }
  }

  // 4. Settings
  if (!f.project && !f.category && s.default_category) {
    f.category = s.default_category;
    const c = ctx.categories?.get(s.default_category);
    if (c) dflt("category", c.name);
    if (s.default_project) {
      const proj = ctx.projects?.get(s.default_project);
      if (proj && proj.category === s.default_category) {
        f.project = s.default_project;
        dflt("project", proj.name);
      }
    }
  }
  if (!f.date && !f.week && !f.someday && s.undated_goes_to === "today") {
    f.date = toDateStr(now);
    dflt("date", "Today");
  }
  if (f.start_time && !f.duration) {
    f.duration = s.default_duration;
    dflt("duration", `${s.default_duration} min`);
  }
  let reminder = p.reminder;
  if (f.start_time && reminder == null && s.default_reminder != null) {
    reminder = s.default_reminder;
    dflt("reminder", `Remind ${s.default_reminder} min before`);
  }
  return { fields: f, chips, reminder };
}
