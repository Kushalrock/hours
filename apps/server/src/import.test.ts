// Pure tests for CSV, ICS, crypto, import planning and TickTick parsing.
import { describe, expect, test } from "bun:test";
import { ENTITY_NAMES, newTask, type EntityName, type Task } from "@hours/shared";
import { csvLines, parseCsv, tasksIcs } from "./export.ts";
import { parseHoursJson, parseTasksCsv, planChanges, type Existing } from "./import.ts";
import { parseTickTick, tickTickRepeat } from "./import-ticktick.ts";
import { decrypt, encrypt, signToken, verifyToken } from "./crypto.ts";

const empty = (): Existing => Object.fromEntries(ENTITY_NAMES.map((e) => [e, []])) as unknown as Existing;

describe("csv", () => {
  test("round trip with quotes, commas and newlines", () => {
    const rows = [["a", "b,c", 'say "hi"', "line1\nline2", ""]];
    expect(parseCsv(csvLines(rows))).toEqual(rows.map((r) => r.map(String)));
  });
});

describe("ics", () => {
  test("timed tasks only, floating times, escaped text, folded lines", () => {
    const t = { ...newTask({ title: "Call; Ana, re: plan", date: "2026-11-27", start_time: "23:30", duration: 60, recurrence: "FREQ=WEEKLY;BYDAY=FR", notes: "x".repeat(200) }), updated_at: "" } as Task;
    const u = { ...newTask({ title: "No time", date: "2026-11-27" }), updated_at: "" } as Task;
    const ics = tasksIcs([t, u], 30, new Date("2026-11-27T00:00:00Z"));
    expect(ics).toContain("DTSTART:20261127T233000");
    expect(ics).toContain("DTEND:20261128T003000");
    expect(ics).toContain("SUMMARY:Call\\; Ana\\, re: plan");
    expect(ics).toContain("RRULE:FREQ=WEEKLY;BYDAY=FR");
    expect(ics).not.toContain("No time");
    expect(ics.split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
  });
});

describe("crypto", () => {
  process.env.SECRET_KEY ??= Buffer.alloc(32, 7).toString("base64");
  test("encrypt and decrypt, bound to context", () => {
    const sealed = encrypt("refresh-token", "u1\ngoogle\na1");
    expect(sealed).not.toContain("refresh-token");
    expect(decrypt(sealed, "u1\ngoogle\na1")).toBe("refresh-token");
    expect(() => decrypt(sealed, "u2\ngoogle\na1")).toThrow();
  });
  test("signed tokens expire and resist tampering", () => {
    const t = signToken({ u: "user1" }, 60);
    expect(verifyToken<{ u: string }>(t)?.u).toBe("user1");
    expect(verifyToken(t.slice(0, -2) + "xx")).toBeNull();
    expect(verifyToken(signToken({ u: "x" }, -1))).toBeNull();
  });
});

describe("import planning", () => {
  test("json version checks", () => {
    expect(() => parseHoursJson({})).toThrow();
    expect(() => parseHoursJson({ hours_export_version: 99 })).toThrow(/newer/);
    expect(() => parseHoursJson("{nope")).toThrow();
    expect(parseHoursJson({ hours_export_version: 1, task: [{ id: "t1", title: "A" }], event: [{ id: "e" }] }).warnings).toHaveLength(1);
  });

  test("merge and replace", () => {
    const existing = empty();
    existing.task = [{ id: "t1", title: "A", tags: [] }, { id: "t2", title: "B" }];
    existing.settings = [{ id: "settings", default_duration: 30 }];
    const incoming = { task: [{ id: "t1", title: "A2", tags: [] }, { id: "t3", title: "C" }] };
    const merge = planChanges(existing, incoming, "merge", ["task", "settings"] as EntityName[]);
    expect(merge.creates).toEqual({ task: 1 });
    expect(merge.updates).toEqual({ task: 1 });
    expect(merge.deletes).toEqual({});
    expect(merge.changes.find((c) => c.id === "t1")!.fields).toEqual({ title: "A2" });
    const replace = planChanges(existing, incoming, "replace", ["task", "settings"] as EntityName[]);
    expect(replace.deletes).toEqual({ task: 1 });
  });

  test("csv tasks: names resolve to existing or new projects", () => {
    const existing = empty();
    existing.project = [{ id: "p1", name: "Thesis" }];
    const csv = "title,date,start_time,project,category,tags,priority\nRead,2026-11-27,09:00,thesis,Work,\"a, b\",high\nWrite,bad-date,,New one,Work,,\n";
    const { incoming, warnings } = parseTasksCsv(csv, existing);
    expect(incoming.task![0]).toMatchObject({ title: "Read", project: "p1", tags: ["a", "b"], priority: "high", start_time: "09:00" });
    expect(incoming.project).toHaveLength(1);
    expect(incoming.category).toHaveLength(1);
    expect(incoming.task![1]!.date).toBeNull();
    expect(warnings.some((w) => w.includes("bad-date"))).toBe(true);
  });
});

describe("ticktick", () => {
  const backup = [
    '"Date: 2026-11-27+0000"',
    '"Version: 7.1"',
    '"Status: \n0 Normal\n1 Completed\n2 Archived"',
    '"Folder Name","List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","Is Floating","Column Name","Column Order","View Mode","taskId","parentId"',
    '"","Thesis","Draft chapter","CHECKLIST","writing, deep","Some notes\n▫Outline\n▪Sources","Y","2026-11-27T09:00:00+0000","2026-11-27T10:30:00+0000","","RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=FR","5","0","2026-11-01T00:00:00+0000","","1","Europe/London","false","false","","","list","abc123",""',
    '"","Inbox","Buy milk","TEXT","","","N","2026-11-28T00:00:00+0000","","","","0","2","","2026-11-28T08:00:00+0000","2","UTC","true","false","","","list","def456",""',
    '"","Thesis","Nested","TEXT","","","N","","","","","0","0","","","3","UTC","false","false","","","list","ghi789","abc123"',
  ].join("\n");

  test("lists, tags, times, repeat, checklist and nested items", () => {
    const { incoming } = parseTickTick(backup, empty());
    expect(incoming.project).toHaveLength(1);
    const draft = incoming.task!.find((t) => t.title === "Draft chapter")!;
    expect(draft).toMatchObject({
      id: "tt_abc123", date: "2026-11-27", start_time: "09:00", duration: 90, priority: "high",
      tags: ["writing", "deep"], recurrence: "FREQ=WEEKLY;INTERVAL=1;BYDAY=FR", notes: "Some notes", project: incoming.project![0]!.id,
    });
    const milk = incoming.task!.find((t) => t.title === "Buy milk")!;
    expect(milk).toMatchObject({ project: null, date: "2026-11-28", start_time: null });
    expect(milk.completed_at).toBe("2026-11-28T08:00:00.000Z");
    expect(incoming.subtask!.map((s) => [s.title, s.done])).toEqual([["Outline", false], ["Sources", true], ["Nested", false]]);
  });

  test("repeat rules", () => {
    expect(tickTickRepeat("RRULE:FREQ=DAILY;INTERVAL=2")).toBe("FREQ=DAILY;INTERVAL=2");
    expect(tickTickRepeat("ERULE:NAME=CUSTOM")).toBeNull();
  });

  test("rejects other files", () => {
    expect(() => parseTickTick("a,b\n1,2", empty())).toThrow();
  });
});
