// Integration: export and import round trips against the dev database. Skipped when Postgres is down.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Clock, defaultSettings, newCategory, newProject, newTask, newTimeEntry } from "@hours/shared";
import { sql } from "./db.ts";
import { migrate } from "./migrate.ts";
import { createApp } from "./app.ts";
import { createUser, removeUser } from "./accounts.ts";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backupUser } from "./backup.ts";

let up = true;
try {
  await sql`SELECT 1`;
} catch {
  up = false;
}
const d = up ? describe : describe.skip;
const app = createApp();
const EMAIL = `import-${Date.now()}@test.local`;
const clock = new Clock("test-import");

async function call(path: string, init: { method?: string; body?: unknown; token?: string } = {}) {
  const res = await app.request(`/api${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: { "content-type": "application/json", ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}

d("export and import", () => {
  let tok = "";
  const cat = newCategory({ name: "Work" });
  const proj = newProject({ name: "Thesis, part 1", category: cat.id });
  const t1 = newTask({ title: 'Write "intro"', date: "2026-11-27", start_time: "09:00", duration: 90, project: proj.id, tags: ["deep", "writing"], notes: "line1\nline2" });
  const t2 = newTask({ title: "Inbox thing" });
  const entry = newTimeEntry({ start: "2026-11-27T09:00:00.000Z", end: "2026-11-27T10:00:00.000Z", task: t1.id });

  const push = (changes: { entity: string; id: string; fields: Record<string, unknown> }[]) =>
    call("/sync/push", { token: tok, body: { changes: changes.map((c) => ({ ...c, hlc: clock.now() })) } });

  beforeAll(async () => {
    await migrate();
    const { password } = await createUser(EMAIL);
    const s = await call("/auth/sign-in", { body: { email: EMAIL, password } });
    tok = s.json.token;
    await call("/auth/password", { token: tok, body: { current_password: password, new_password: "correct horse battery" } });
    const r = await push([
      { entity: "category", id: cat.id, fields: cat },
      { entity: "project", id: proj.id, fields: proj },
      { entity: "task", id: t1.id, fields: t1 },
      { entity: "task", id: t2.id, fields: t2 },
      { entity: "time_entry", id: entry.id, fields: entry },
      { entity: "settings", id: "settings", fields: defaultSettings() },
    ]);
    expect(r.status).toBe(200);
  });

  afterAll(async () => {
    await removeUser(EMAIL);
  });

  test("json export then import is a no-op, and restores deleted records", async () => {
    const exp = await call("/export?format=json", { token: tok });
    expect(exp.json.hours_export_version).toBe(1);
    expect(exp.json.task).toHaveLength(2);
    expect(exp.json.event).toBeUndefined();
    expect(JSON.stringify(exp.json)).not.toMatch(/password|token_hash/);

    const dry = await call("/import", { token: tok, body: { format: "json", mode: "replace", data: exp.json, dry_run: true } });
    expect(dry.status).toBe(200);
    expect(dry.json).toMatchObject({ dry_run: true, creates: {}, updates: {}, deletes: {} });

    await push([{ entity: "task", id: t2.id, fields: { deleted: true } }]);
    await push([{ entity: "task", id: "extra", fields: { ...newTask({ title: "Extra" }), id: "extra" } }]);

    const plan = await call("/import", { token: tok, body: { format: "json", mode: "replace", data: JSON.stringify(exp.json), dry_run: true } });
    expect(plan.json).toMatchObject({ creates: { task: 1 }, updates: {}, deletes: { task: 1 } });
    // Dry run changed nothing.
    expect((await call("/export?format=json", { token: tok })).json.task).toHaveLength(2);

    const applied = await call("/import", { token: tok, body: { format: "json", mode: "replace", data: exp.json, dry_run: false } });
    expect(applied.json.dry_run).toBe(false);
    const after = await call("/export?format=json", { token: tok });
    expect(after.json.task.map((t: any) => t.id).sort()).toEqual([t1.id, t2.id].sort());
    expect(after.json.task.find((t: any) => t.id === t1.id)).toMatchObject({ title: t1.title, tags: t1.tags, notes: t1.notes });
  });

  test("json import validates the version", async () => {
    const r = await call("/import", { token: tok, body: { format: "json", mode: "merge", data: { hours_export_version: 7 }, dry_run: true } });
    expect(r.status).toBe(400);
    const r2 = await call("/import", { token: tok, body: { format: "json", mode: "merge", data: { task: [] }, dry_run: true } });
    expect(r2.status).toBe(400);
  });

  test("csv tasks round trip", async () => {
    const csv = await call("/export?format=csv-tasks", { token: tok });
    expect(csv.status).toBe(200);
    expect(csv.text.split("\r\n")[0]).toBe("id,title,state,date,start_time,due_time,duration,week,someday,project,category,priority,tags,notes,recurrence,completed_at");
    expect(csv.text).toContain('"Thesis, part 1"');
    const same = await call("/import", { token: tok, body: { format: "csv-tasks", mode: "merge", data: csv.text, dry_run: true } });
    expect(same.json).toMatchObject({ creates: {}, updates: {}, deletes: {} });

    const edited = csv.text.replace("Inbox thing", "\"Inbox thing, renamed\"") + "new-row,Brand new,,2026-11-30,,,,,,New project,,low,,,,\r\n";
    const r = await call("/import", { token: tok, body: { format: "csv-tasks", mode: "merge", data: edited, dry_run: false } });
    expect(r.json).toMatchObject({ creates: { task: 1, project: 1 }, updates: { task: 1 } });
    const after = await call("/export?format=json", { token: tok });
    expect(after.json.task.find((t: any) => t.id === t2.id).title).toBe("Inbox thing, renamed");
    expect(after.json.task.find((t: any) => t.id === "new-row")).toMatchObject({ date: "2026-11-30", priority: "low" });
  });

  test("time csv and ics", async () => {
    const time = await call("/export?format=csv-time", { token: tok });
    const lines = time.text.trim().split("\r\n");
    expect(lines[0]).toBe("start,end,source,task,project,category,tags");
    expect(lines[1]).toBe('2026-11-27T09:00:00.000Z,2026-11-27T10:00:00.000Z,timer,"Write ""intro""","Thesis, part 1",Work,"deep, writing"');
    const ics = await call("/export?format=ics", { token: tok });
    expect(ics.text).toContain("BEGIN:VCALENDAR");
    expect(ics.text).toContain("DTSTART:20261127T090000");
    expect(ics.text).toContain("DTEND:20261127T103000");
    const bad = await call("/export?format=xml", { token: tok });
    expect(bad.status).toBe(400);
  });

  test("ticktick import is idempotent", async () => {
    const backup = [
      '"Folder Name","List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","Is Floating","Column Name","Column Order","View Mode","taskId","parentId"',
      '"","Garden","Plant bulbs","TEXT","outside","","N","2026-11-29T10:00:00+0000","","","","1","0","","","1","UTC","false","false","","","list","tt1",""',
    ].join("\n");
    const first = await call("/import", { token: tok, body: { format: "ticktick", mode: "merge", data: backup, dry_run: false } });
    expect(first.json).toMatchObject({ creates: { task: 1, project: 1 } });
    const again = await call("/import", { token: tok, body: { format: "ticktick", mode: "merge", data: backup, dry_run: true } });
    expect(again.json).toMatchObject({ creates: {}, updates: {} });
  });

  test("nightly backup writes the export and keeps the last 30", async () => {
    const [{ id }] = await sql`SELECT id FROM users WHERE email = ${EMAIL}`;
    const root = await mkdtemp(join(tmpdir(), "hours-backup-"));
    try {
      const dir = join(root, id);
      await backupUser(root, id, "2026-01-01");
      for (let i = 1; i <= 31; i++) await writeFile(join(dir, `hours-2025-10-${String(i).padStart(2, "0")}.json`), "{}");
      const file = await backupUser(root, id, "2026-11-27");
      const files = (await readdir(dir)).sort();
      expect(files).toHaveLength(30);
      expect(files.at(-1)).toBe("hours-2026-11-27.json");
      expect(files[0]).toBe("hours-2025-10-04.json");
      const body = await readFile(file, "utf8");
      expect(JSON.parse(body).hours_export_version).toBe(1);
      expect(body).not.toMatch(/password|token|secret/i);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
