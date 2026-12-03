// Assistant tests. The model endpoint is always a fake: modelDeps.fetch is swapped per test.
// Tool and model-client tests are pure; route tests need the dev database and skip without it.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { defaultSettings, newCategory, newHabit, newProject, newTask, type EntityName } from "@hours/shared";
import { AssistantError, MAX_ATTEMPTS, complete, modelDeps, type AiConfig } from "./assistantModel.ts";
import { runTool, type Proposal, type Records, type ToolCtx } from "./assistantTools.ts";
import { toolFumbled } from "./assistant.ts";

if (!process.env.SECRET_KEY) process.env.SECRET_KEY = Buffer.alloc(32, 7).toString("base64");

const realFetch = modelDeps.fetch;

type Reply = { status?: number; message?: Record<string, unknown> };
/** Fake chat-completions endpoint: answers from a queue and records each request. */
function fakeModel(replies: Reply[]) {
  const calls: { url: string; body: any; auth: string }[] = [];
  modelDeps.fetch = async (url, init) => {
    const body = JSON.parse(String(init.body));
    calls.push({ url, body, auth: String((init.headers as Record<string, string>).authorization) });
    const r = replies.shift() ?? { message: { content: "ok" } };
    if (r.status && r.status !== 200) return new Response(JSON.stringify({ error: { message: "busy" } }), { status: r.status });
    return Response.json({ choices: [{ message: { role: "assistant", ...r.message } }] });
  };
  return calls;
}

const toolCall = (name: string, args: unknown, id = "c1") => ({
  content: null,
  tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }],
});

function records(partial: Partial<Records>): Records {
  const all = ["calendar_account", "calendar", "category", "project", "task", "subtask", "reminder", "meeting_link", "event", "habit", "habit_log", "time_entry", "day_close", "settings"] as EntityName[];
  return Object.fromEntries(all.map((e) => [e, (partial[e] ?? []) as Record<string, unknown>[]])) as Records;
}

const work = { ...newCategory({ name: "Work", working_hours: { days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" } }), id: "cat-work" };
const slides = { ...newTask({ title: "Finish Q4 slides", notes: "secret note", date: "2026-11-30", start_time: "10:00", duration: 60, category: "cat-work" }), id: "t-slides" };
const inbox = { ...newTask({ title: "Call the dentist", duration: 15 }), id: "t-dentist" };
const meeting = { id: "e-vendor", calendar: "c1", google_event_id: "g1", title: "Vendor call", date: "2026-11-30", start_time: "13:00", end_time: "14:00", all_day: false, owned_by_hours: false, deleted: false };

function ctx(privacy: ToolCtx["privacy"]): ToolCtx {
  return {
    data: records({ category: [work], task: [slides, inbox], event: [meeting] } as unknown as Partial<Records>),
    privacy, today: "2026-11-30", nowMinute: 8 * 60, proposals: [], drafts: [], allowProposals: true,
  };
}

describe("tools", () => {
  test("totals count meetings, done tasks and logged work like the Review screen", () => {
    const xeno = { ...newProject({ name: "Xeno Internal", category: "cat-work" }), id: "p-xeno" };
    const done = { ...slides, completed_at: "2026-11-30T05:00:00.000Z" };
    const cal = { id: "c1", category: "cat-work", visible: true, deleted: false };
    // Logged at 23:30 UTC on the 29th: the 30th in Asia/Kolkata. Turned into a task in Xeno.
    const logged = { ...newTask({ title: "Work", date: "2026-11-30", project: "p-xeno" }), id: "t-logged" };
    const entry = { id: "te1", source: "added", task: "t-logged", project: null, category: null, label: null, start: "2026-11-29T23:30:00.000Z", end: "2026-11-30T00:30:00.000Z", skipped: false, reviewed: true, deleted: false };
    const c: ToolCtx = {
      data: records({ category: [work], project: [xeno], calendar: [cal], task: [done, logged], event: [meeting], time_entry: [entry] } as unknown as Partial<Records>),
      tz: "Asia/Kolkata", privacy: "titles", today: "2026-12-01", nowMinute: 9 * 60, proposals: [], drafts: [], allowProposals: true,
    };
    const out = runTool(c, "get_totals", { range: { from: "2026-11-30", to: "2026-11-30" }, group_by: "category" }) as { groups: { group: string; actual_hours: number; planned_hours: number }[] };
    // Slides 1 h (done) + vendor call 1 h + logged 1 h.
    expect(out.groups).toEqual([{ group: "Work", planned_hours: 2, actual_hours: 3 }]);
    const byProject = runTool(c, "get_totals", { range: { from: "2026-11-30", to: "2026-11-30" }, group_by: "project" }) as { groups: { group: string; actual_hours: number }[] };
    expect(byProject.groups.find((g) => g.group === "Xeno Internal")?.actual_hours).toBe(1);
  });

  test("totals privacy hides titles and notes", () => {
    const out = JSON.stringify(runTool(ctx("totals"), "get_schedule", { range: { from: "2026-11-30", to: "2026-11-30" } }));
    expect(out).not.toContain("Finish Q4 slides");
    expect(out).not.toContain("Vendor call");
    expect(out).not.toContain("secret note");
    expect(out).toContain("Work");
    const search = JSON.stringify(runTool(ctx("totals"), "search_tasks", { query: "dentist" }));
    expect(search).toContain("t-dentist");
    expect(search).not.toContain("Call the dentist");
  });

  test("titles privacy shows titles but not notes; titles_notes shows both", () => {
    const t = JSON.stringify(runTool(ctx("titles"), "get_schedule", { range: { from: "2026-11-30", to: "2026-11-30" } }));
    expect(t).toContain("Finish Q4 slides");
    expect(t).not.toContain("secret note");
    const tn = JSON.stringify(runTool(ctx("titles_notes"), "get_schedule", { range: { from: "2026-11-30", to: "2026-11-30" } }));
    expect(tn).toContain("secret note");
  });

  test("find_free_slots respects working hours, tasks and meetings", () => {
    const r = runTool(ctx("totals"), "find_free_slots", { range: { from: "2026-11-30", to: "2026-11-30" }, duration: 60, category: "Work" }) as { slots: { start: string; end: string }[] };
    expect(r.slots).toEqual([
      { date: "2026-11-30", start: "09:00", end: "10:00", minutes: 60 },
      { date: "2026-11-30", start: "11:00", end: "13:00", minutes: 120 },
      { date: "2026-11-30", start: "14:00", end: "17:00", minutes: 180 },
    ] as never);
  });

  test("propose_changes never writes, validates, and refuses events", () => {
    const c = ctx("totals");
    const r = runTool(c, "propose_changes", {
      changes: [
        { kind: "schedule", task_id: "t-dentist", date: "2026-11-30", start_time: "12:15", reason: "right after brunch" },
        { kind: "create", title: "Exo focus block", date: "2026-12-01", start_time: "09:00", duration: 120, category: "Work", reason: "clear morning" },
        { kind: "move", task_id: "e-vendor", date: "2026-12-02", start_time: "15:00", reason: "x" },
        { kind: "create", reason: "no title" },
      ],
    }) as { shown: number; rejected: { reason: string }[] };
    expect(r.shown).toBe(2);
    expect(r.rejected[0]!.reason).toContain("never edits");
    expect(c.proposals[0]).toMatchObject({ kind: "schedule", task_id: "t-dentist", title: "Call the dentist", start_time: "12:15" });
    expect(c.proposals[1]).toMatchObject({ kind: "create", category: "cat-work", duration: 120 });
    // The data object is untouched.
    expect((c.data.task.find((t) => t.id === "t-dentist") as { start_time: unknown }).start_time).toBeNull();
  });
});

// ---------- command proposals ----------

const xenoCat = { ...newCategory({ name: "Xeno" }), id: "cat-xeno" };
const launch = { ...newProject({ name: "Launch plan", category: "cat-work" }), id: "proj-launch" };
const gym = { ...newTask({ title: "Gym", date: "2026-11-30", start_time: "18:00", duration: 60 }), id: "t-gym" };
const focus = { ...newTask({ title: "Focus block", date: "2026-11-30", start_time: "15:00", duration: 60, google_event_id: "g-focus" }), id: "t-focus" };
const ownedEvent = { id: "e-focus", calendar: "c1", google_event_id: "g-focus", title: "Focus block", date: "2026-11-30", start_time: "15:00", end_time: "16:00", all_day: false, owned_by_hours: true, deleted: false };
const standup = { id: "e-standup", calendar: "c1", google_event_id: "g2", title: "Standup", date: "2026-11-30", start_time: "09:30", end_time: "09:45", all_day: false, owned_by_hours: false, recurring_event_id: "series-standup", response_status: "accepted", deleted: false };
const cal = { id: "c1", account: "a1", google_id: "x", name: "Work calendar", colour: "#000", sync_mode: "two_way", visible: true, category: "cat-work", deleted: false };

function cmdCtx(): ToolCtx {
  return {
    data: records({
      category: [work, xenoCat], project: [launch], task: [slides, inbox, gym, focus], event: [meeting, ownedEvent, standup], calendar: [cal],
    } as unknown as Partial<Records>),
    privacy: "titles_notes", today: "2026-11-30", nowMinute: 8 * 60, proposals: [], drafts: [], allowProposals: true,
  };
}
const propose = (c: ToolCtx, changes: unknown[]) => runTool(c, "propose_changes", { changes }) as { shown: number; rejected: { index: number; reason: string }[]; conflicts?: string[] };

describe("command proposals", () => {
  test("get_schedule gives meetings their calendar, response, series and owning task", () => {
    const r = runTool(cmdCtx(), "get_schedule", { range: { from: "2026-11-30", to: "2026-11-30" } }) as { items: Record<string, unknown>[] };
    const su = r.items.find((i) => i.id === "e-standup")!;
    expect(su).toMatchObject({ calendar: "Work calendar", response_status: "accepted", series_id: "series-standup", owned_by_hours: false, task_id: null, start: "09:30" });
    expect(r.items.find((i) => i.id === "e-focus")).toMatchObject({ owned_by_hours: true, task_id: "t-focus" });
    expect(r.items.find((i) => i.id === "t-slides")).toMatchObject({ category: "Work", duration: 60 });
  });

  test("a meeting Hours did not create gets a review answer, never an edit or delete", () => {
    const c = cmdCtx();
    const r = propose(c, [
      { kind: "delete_task", event_id: "e-vendor", reason: "x" },
      { kind: "update_task", task_id: "e-vendor", fields: { start_time: "15:00" }, reason: "x" },
      { kind: "move", task_id: "e-vendor", start_time: "15:00", reason: "x" },
      { kind: "complete_task", task_id: "e-vendor", reason: "x" },
      { kind: "meeting_review", event_id: "e-vendor", answer: "didnt", reason: "stays in Google" },
    ]);
    expect(r.shown).toBe(1);
    expect(r.rejected.map((x) => x.index)).toEqual([0, 1, 2, 3]);
    for (const x of r.rejected) expect(x.reason).toContain("never edits or deletes");
    expect(c.proposals).toHaveLength(1);
    expect(c.proposals[0]).toMatchObject({ kind: "meeting_review", event_id: "e-vendor", answer: "didnt", date: "2026-11-30", stays_in_google: true, title: "Vendor call" });
    expect(c.proposals.some((p) => p.kind === "delete_task" || p.kind === "update_task")).toBe(false);
  });

  test("an event Hours created for a task is changed through the task", () => {
    const c = cmdCtx();
    const r = propose(c, [
      { kind: "delete_task", event_id: "e-focus", reason: "x" },
      { kind: "update_task", task_id: "e-focus", fields: { start_time: "16:00" }, reason: "x" },
      { kind: "hide_meeting", event_id: "e-focus", scope: "this", reason: "x" },
    ]);
    expect(r.shown).toBe(2);
    expect(c.proposals[0]).toMatchObject({ kind: "delete_task", task_id: "t-focus" });
    expect(c.proposals[1]).toMatchObject({ kind: "update_task", task_id: "t-focus", fields: { start_time: "16:00" } });
    expect(r.rejected[0]!.reason).toContain("delete_task");
  });

  test("unknown ids are rejected for every kind that needs one", () => {
    const c = cmdCtx();
    const r = propose(c, [
      { kind: "update_task", task_id: "nope", fields: { title: "x" }, reason: "x" },
      { kind: "delete_task", task_id: "nope", reason: "x" },
      { kind: "complete_task", task_id: "nope", reason: "x" },
      { kind: "meeting_review", event_id: "nope", answer: "attended", reason: "x" },
      { kind: "hide_meeting", event_id: "nope", scope: "series", reason: "x" },
      { kind: "move", task_id: "nope", date: "2026-12-01", reason: "x" },
      { kind: "rewrite", reason: "x" },
    ]);
    expect(r.shown).toBe(0);
    expect(r.rejected).toHaveLength(7);
    expect(c.proposals).toHaveLength(0);
    expect(toolFumbled(r)).toBe(true);
  });

  test("review answers, hiding, completing, logging and updates validate their fields", () => {
    const c = cmdCtx();
    const r = propose(c, [
      { kind: "meeting_review", event_id: "e-standup", answer: "different_time", start_time: "09:40", end_time: "10:00", reason: "x" },
      { kind: "meeting_review", event_id: "e-standup", answer: "different_time", start_time: "10:00", reason: "x" },
      { kind: "meeting_review", task_id: "t-gym", answer: "didnt", reason: "x" },
      { kind: "hide_meeting", event_id: "e-standup", scope: "series", reason: "x" },
      { kind: "complete_task", task_id: "t-dentist", reason: "x" },
      { kind: "log_time", minutes: 120, label: "Email", project: "launch", reason: "x" },
      { kind: "log_time", label: "Email", reason: "x" },
      { kind: "update_task", task_id: "t-slides", fields: { title: "Q4 slides v2", priority: "urgent", category: "Xeno" }, reason: "x" },
      { kind: "update_task", task_id: "t-slides", fields: { priority: "urgent" }, reason: "x" },
    ]);
    expect(r.rejected.map((x) => x.index)).toEqual([1, 6, 8]);
    const [diff, skip, hide, done, log, upd] = c.proposals as Proposal[];
    expect(diff).toMatchObject({ kind: "meeting_review", answer: "different_time", start_time: "09:40", end_time: "10:00" });
    expect(skip).toMatchObject({ kind: "meeting_review", task_id: "t-gym", answer: "didnt", date: "2026-11-30" });
    expect(hide).toMatchObject({ kind: "hide_meeting", scope: "series", series_id: "series-standup", stays_in_google: true });
    expect(done).toMatchObject({ kind: "complete_task", task_id: "t-dentist" });
    expect(log).toMatchObject({ kind: "log_time", minutes: 120, title: "Email", project: "proj-launch", category: "cat-work", date: "2026-11-30" });
    expect(upd!.fields).toEqual({ title: "Q4 slides v2", category: "cat-xeno" });
  });

  test("project names are matched loosely, fall back to a category, or offer a new project", () => {
    const c = cmdCtx();
    propose(c, [
      { kind: "create", title: "Pitch deck", date: "2026-11-30", start_time: "15:00", end_time: "17:00", project: "Xeno", reason: "x" },
      { kind: "create", title: "Outline", project: "launch", reason: "x" },
      { kind: "create", title: "Brief", project: "Orbit", category: "Work", reason: "x" },
    ]);
    expect(c.proposals[0]).toMatchObject({ project: null, category: "cat-xeno", duration: 120, new_project: null });
    expect(c.proposals[1]).toMatchObject({ project: "proj-launch", category: "cat-work" });
    expect(c.proposals[2]).toMatchObject({ project: null, category: "cat-work", new_project: { name: "Orbit", category: "cat-work" } });
  });

  test("habit_log validates by habit kind", () => {
    const read = { ...newHabit({ name: "Read", kind: "duration", target: 20 }), id: "h-read" };
    const water = { ...newHabit({ name: "Water", kind: "counter", target: 8 }), id: "h-water" };
    const pills = { ...newHabit({ name: "Pills", kind: "slots", target: 2, slots: ["08:00", "20:00"] }), id: "h-pills" };
    const c = cmdCtx();
    (c.data.habit as unknown[]).push(read, water, pills);
    const r = propose(c, [
      { kind: "habit_log", habit_id: "h-read", date: "2026-11-29", minutes: 30, reason: "x" },
      { kind: "habit_log", habit_id: "h-water", count: 6, reason: "x" },
      { kind: "habit_log", habit_id: "h-pills", slot: "20:00", reason: "x" },
      { kind: "habit_log", habit_id: "h-pills", slot: "12:00", reason: "x" },
      { kind: "habit_log", habit_id: "h-read", reason: "x" },
      { kind: "habit_log", habit_id: "nope", minutes: 5, reason: "x" },
    ]);
    expect(r.rejected.map((x) => x.index)).toEqual([3, 4, 5]);
    expect(c.proposals.map((p) => [p.habit_id, p.minutes ?? p.count ?? p.slot, p.date])).toEqual([
      ["h-read", 30, "2026-11-29"], ["h-water", 6, "2026-11-30"], ["h-pills", "20:00", "2026-11-30"],
    ]);
    const habits = runTool(c, "get_habits", { range: { from: "2026-11-30", to: "2026-11-30" } }) as { habits: { id: string }[] };
    expect(habits.habits.map((h) => h.id)).toEqual(["h-read", "h-water", "h-pills"]);
  });

  test("proposals in one batch that fill the same time are flagged", () => {
    const c = cmdCtx();
    const r = propose(c, [
      { kind: "move", task_id: "t-gym", date: "2026-11-30", start_time: "15:30", reason: "x" },
      { kind: "create", title: "Pitch deck", date: "2026-11-30", start_time: "15:00", duration: 120, reason: "x" },
      { kind: "create", title: "Call Ma", date: "2026-11-30", start_time: "19:00", duration: 30, reason: "x" },
    ]);
    expect(r.conflicts).toHaveLength(1);
    expect(c.proposals[1]!.conflict).toContain("Overlaps “Gym”");
    expect(c.proposals[0]!.conflict).toContain("Pitch deck");
    expect(c.proposals[2]!.conflict).toBeNull();
  });
});

describe("model client", () => {
  const cfg: AiConfig = { provider: "openrouter", base_url: "https://example.test/v1", key: "sk-test" };
  afterAll(() => { modelDeps.fetch = realFetch; });

  test("falls back on 429 and 5xx in order, counting each request", async () => {
    const calls = fakeModel([{ status: 429 }, { status: 503 }, { message: { content: "hello" } }]);
    let counted = 0;
    const r = await complete(cfg, ["a", "b", "c"], { messages: [{ role: "user", content: "hi" }] }, async () => { counted++; });
    expect(r.model).toBe("c");
    expect(r.message.content).toBe("hello");
    expect(calls.map((c) => c.body.model)).toEqual(["a", "b", "c"]);
    expect(calls[0]!.url).toBe("https://example.test/v1/chat/completions");
    expect(calls[0]!.auth).toBe("Bearer sk-test");
    expect(counted).toBe(3);
  });

  test("retries are capped", async () => {
    const calls = fakeModel([{ status: 500 }, { status: 500 }, { status: 500 }, { status: 500 }, { status: 500 }]);
    await expect(complete(cfg, ["a", "b", "c", "d", "e"], { messages: [] })).rejects.toThrow("didn’t answer");
    expect(calls.length).toBe(MAX_ATTEMPTS);
  });

  test("a rejected key is reported without the key", async () => {
    fakeModel([{ status: 401 }]);
    const err = await complete(cfg, ["a"], { messages: [] }).catch((e: Error) => e);
    expect(String((err as Error).message)).not.toContain("sk-test");
    expect((err as AssistantError).code).toBe("key_refused");
    expect((err as Error).message).toBe("Your OpenRouter key was refused. Check it in Settings › Assistant.");
  });

  test("provider failures map to stable codes without the provider's text", async () => {
    const raw = (status: number, message: string) => {
      modelDeps.fetch = async () => new Response(JSON.stringify({ error: { message } }), { status });
    };
    const codeOf = async (models = ["a"]) => {
      const e = await complete(cfg, models, { messages: [] }).catch((x: AssistantError) => x);
      expect(e).toBeInstanceOf(AssistantError);
      expect((e as Error).message).not.toContain("sk-test");
      expect((e as Error).message).not.toContain("SECRET-DETAIL");
      return (e as AssistantError).code;
    };
    raw(429, "free-models-per-day SECRET-DETAIL");
    expect(await codeOf(["a", "b"])).toBe("rate_limited");
    raw(404, "No endpoints found SECRET-DETAIL");
    expect(await codeOf()).toBe("model_unavailable");
    raw(400, "x/y is not a valid model ID SECRET-DETAIL");
    expect(await codeOf()).toBe("model_unavailable");
    raw(503, "down SECRET-DETAIL");
    expect(await codeOf(["a", "b", "c"])).toBe("provider_down");
    raw(400, "bad messages SECRET-DETAIL");
    expect(await codeOf()).toBe("provider_refused");
    modelDeps.fetch = async () => { throw new Error("network SECRET-DETAIL"); };
    expect(await codeOf()).toBe("provider_down");
  });

  test("an unavailable model falls through to the next one", async () => {
    let n = 0;
    modelDeps.fetch = async () => (n++ === 0
      ? new Response(JSON.stringify({ error: { message: "No endpoints found" } }), { status: 404 })
      : Response.json({ choices: [{ message: { role: "assistant", content: "hi" } }] }));
    const r = await complete(cfg, ["gone", "here"], { messages: [] });
    expect(r.model).toBe("here");
  });
});

// ---------- routes (need Postgres) ----------

const { sql } = await import("./db.ts");
let up = true;
try {
  await sql`SELECT 1`;
} catch {
  up = false;
}
const d = up ? describe : describe.skip;

d("assistant routes", async () => {
  const { migrate } = await import("./migrate.ts");
  const { createApp } = await import("./app.ts");
  const { createUser, removeUser } = await import("./accounts.ts");
  const { serverWrite } = await import("./sync.ts");
  const app = createApp();
  const EMAIL = `ai-${Date.now()}@test.local`;
  let tok = "";
  let userId = "";

  async function call(path: string, init: { method?: string; body?: unknown } = {}) {
    const res = await app.request(`/api${path}`, {
      method: init.method ?? (init.body ? "POST" : "GET"),
      headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as any };
  }

  async function setSettings(fields: Record<string, unknown>) {
    await serverWrite(userId, [{ entity: "settings", id: "settings", fields: { ...defaultSettings(), ...fields } }]);
  }

  beforeAll(async () => {
    await migrate();
    const u = await createUser(EMAIL);
    userId = u.user.id;
    const s = await app.request("/api/auth/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: u.password }) });
    tok = ((await s.json()) as any).token;
    const ch = await call("/auth/password", { body: { current_password: u.password, new_password: "correct horse battery" } });
    expect(ch.status).toBe(200);
    await serverWrite(userId, [
      { entity: "category", id: work.id, fields: { ...work } },
      { entity: "task", id: inbox.id, fields: { ...inbox } },
      { entity: "event", id: meeting.id, fields: { ...meeting } },
    ]);
  });
  afterAll(async () => {
    modelDeps.fetch = realFetch;
    await removeUser(EMAIL);
  });
  beforeEach(() => { modelDeps.fetch = realFetch; });

  test("AI off returns 403", async () => {
    await setSettings({ ai_enabled: false });
    expect((await call("/assistant/chat", { body: { messages: [{ role: "user", content: "hi" }] } })).status).toBe(403);
    expect((await call("/assistant/plan", { body: { kind: "plan_inbox" } })).status).toBe(403);
    expect((await call("/assistant/usage")).status).toBe(403);
  });

  test("key is write-only", async () => {
    let r = await call("/assistant/key");
    expect(r.json).toEqual({ provider: "openrouter", base_url: "https://openrouter.ai/api/v1", has_key: false });
    r = await call("/assistant/key", { method: "PUT", body: { provider: "openai_compatible", base_url: "https://example.test/v1/", key: "sk-secret-123" } });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ provider: "openai_compatible", base_url: "https://example.test/v1", has_key: true });
    r = await call("/assistant/key");
    expect(JSON.stringify(r.json)).not.toContain("sk-secret");
    expect(r.json.has_key).toBe(true);
    const [row] = await sql`SELECT value FROM secrets WHERE user_id = ${userId} AND kind = 'ai' AND key = 'key'`.catch(() => [undefined]);
    if (row) expect(String(row.value)).not.toContain("sk-secret");
    r = await call("/assistant/key", { method: "DELETE" });
    expect(r.json.has_key).toBe(false);
    await call("/assistant/key", { method: "PUT", body: { provider: "openai_compatible", base_url: "https://example.test/v1", key: "sk-secret-123" } });
  });

  test("chat runs tools on the server and returns proposals without writing", async () => {
    await setSettings({ ai_enabled: true, ai_privacy: "totals", ai_models: { quick: "small", planning: "big", fallbacks: ["spare"] } });
    const calls = fakeModel([
      { status: 429 },
      { message: toolCall("search_tasks", { query: "dentist" }) },
      { message: toolCall("propose_changes", { changes: [{ kind: "schedule", task_id: "t-dentist", date: "2026-11-30", start_time: "12:15", duration: 15, reason: "after brunch" }] }, "c2") },
      { message: { content: "I found a spot after brunch." } },
    ]);
    const r = await call("/assistant/chat", { body: { messages: [{ role: "user", content: "When can I call the dentist?" }], context: { today: "2026-11-30", now: "08:00" } } });
    expect(r.status).toBe(200);
    expect(r.json.reply).toBe("I found a spot after brunch.");
    expect(r.json.proposals).toHaveLength(1);
    expect(r.json.proposals[0]).toMatchObject({ kind: "schedule", task_id: "t-dentist", title: "Call the dentist" });
    expect(calls.map((c) => c.body.model)).toEqual(["big", "spare", "big", "big"]);
    // Tool results sent back to the model carry no titles under "totals".
    const toolMsgs = calls.at(-1)!.body.messages.filter((m: any) => m.role === "tool").map((m: any) => m.content).join("");
    expect(toolMsgs).toContain("t-dentist");
    expect(toolMsgs).not.toContain("Call the dentist");
    // Nothing was written.
    const { allRecords } = await import("./sync.ts");
    const data = await allRecords(userId);
    expect((data.task.find((t) => t.id === "t-dentist") as any).start_time).toBeNull();
    const u = await call("/assistant/usage");
    expect(u.json.used).toBeGreaterThanOrEqual(4);
    expect(u.json.limit).toBeNull();
  });

  test("plan quick_add uses the quick model", async () => {
    const calls = fakeModel([
      { message: toolCall("propose_changes", { changes: [{ kind: "create", title: "Buy Ma’s gift", reason: "from your line" }] }) },
      { message: { content: "" } },
    ]);
    const r = await call("/assistant/plan", { body: { kind: "quick_add", line: "something for ma gift", context: { today: "2026-11-30" } } });
    expect(r.status).toBe(200);
    expect(calls[0]!.body.model).toBe("small");
    expect(r.json.proposals[0]).toMatchObject({ kind: "create", title: "Buy Ma’s gift" });
  });

  test("command: one line with three instructions gives three cards in order, nothing written", async () => {
    await serverWrite(userId, [
      { entity: "task", id: gym.id, fields: { ...gym } },
    ]);
    await setSettings({ ai_enabled: true, ai_privacy: "titles_notes", ai_models: { quick: "small", planning: "big", fallbacks: ["spare"] } });
    const calls = fakeModel([
      { message: toolCall("get_schedule", { range: { from: "2026-11-30", to: "2026-11-30" } }) },
      {
        message: toolCall("propose_changes", {
          changes: [
            { kind: "meeting_review", event_id: "e-vendor", date: "2026-11-30", answer: "didnt", reason: "Marked as not attended; it stays on your Google calendar." },
            { kind: "update_task", task_id: "t-gym", fields: { start_time: "19:00" }, reason: "Moved to 7 pm." },
            { kind: "create", title: "Pitch deck", date: "2026-11-30", start_time: "15:00", duration: 120, project: "Xeno", reason: "For Xeno." },
          ],
        }, "c2"),
      },
      { message: { content: "Three changes, ready when you are." } },
    ]);
    const r = await call("/assistant/plan", {
      body: { kind: "command", line: "I didn't attend the 1 pm meeting, move gym to 7, and add a task 3 to 5 for Xeno called pitch deck", context: { today: "2026-11-30", now: "12:00" } },
    });
    expect(r.status).toBe(200);
    expect(r.json.proposals.map((p: any) => p.kind)).toEqual(["meeting_review", "update_task", "create"]);
    expect(r.json.proposals[0]).toMatchObject({ event_id: "e-vendor", answer: "didnt", stays_in_google: true });
    expect(r.json.proposals[1]).toMatchObject({ task_id: "t-gym", fields: { start_time: "19:00" } });
    expect(r.json.proposals[2]).toMatchObject({ title: "Pitch deck", start_time: "15:00", duration: 120, new_project: { name: "Xeno" } });
    expect(r.json.proposals.every((p: any) => !p.conflict)).toBe(true);
    // The quick model handles commands; the line reaches the model.
    expect(calls[0]!.body.model).toBe("small");
    expect(calls[0]!.body.messages.at(-1).content).toContain("move gym to 7");
    const { allRecords } = await import("./sync.ts");
    const data = await allRecords(userId);
    expect((data.task.find((t) => t.id === "t-gym") as any).start_time).toBe("18:00");
    expect(data.time_entry.length).toBe(0);
  });

  test("command: a fumbled tool call moves on to the planning model", async () => {
    const calls = fakeModel([
      { message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "propose_changes", arguments: "{not json" } }] } },
      { message: toolCall("propose_changes", { changes: [{ kind: "complete_task", task_id: "t-dentist", reason: "Done." }] }, "c2") },
      { message: { content: "Marked done." } },
    ]);
    const r = await call("/assistant/plan", { body: { kind: "command", line: "mark the dentist call done", context: { today: "2026-11-30" } } });
    expect(r.status).toBe(200);
    expect(calls.map((c) => c.body.model)).toEqual(["small", "big", "big"]);
    expect(r.json.proposals[0]).toMatchObject({ kind: "complete_task", task_id: "t-dentist" });
  });

  test("command needs a line, and provider failures come back with a code", async () => {
    expect((await call("/assistant/plan", { body: { kind: "command", line: "  " } })).status).toBe(400);
    modelDeps.fetch = async () => new Response(JSON.stringify({ error: { message: "nope" } }), { status: 401 });
    const r = await call("/assistant/plan", { body: { kind: "command", line: "delete the 1 pm meeting" } });
    expect(r.status).toBe(400);
    expect(r.json).toEqual({ error: "Your provider key was refused. Check it in Settings › Assistant.", code: "key_refused" });
    await setSettings({ ai_enabled: false });
    const off = await call("/assistant/plan", { body: { kind: "command", line: "delete the 1 pm meeting" } });
    expect(off.json.code).toBe("ai_off");
    await setSettings({ ai_enabled: true });
  });

  test("review: a multi-part line becomes review answers for that day", async () => {
    const read = { ...newHabit({ name: "Read", kind: "duration", target: 20 }), id: "h-read" };
    const report = { ...newTask({ title: "Write the report", date: "2026-11-30" }), id: "t-report" };
    const landlord = { ...newTask({ title: "Email the landlord", date: "2026-11-30" }), id: "t-landlord" };
    await serverWrite(userId, [
      { entity: "habit", id: read.id, fields: { ...read } },
      { entity: "task", id: report.id, fields: { ...report } },
      { entity: "task", id: landlord.id, fields: { ...landlord } },
    ]);
    const calls = fakeModel([
      { message: toolCall("get_schedule", { range: { from: "2026-11-30", to: "2026-11-30" } }) },
      { message: toolCall("get_habits", { range: { from: "2026-11-30", to: "2026-11-30" } }, "c2") },
      {
        message: toolCall("propose_changes", {
          changes: [
            { kind: "meeting_review", event_id: "e-vendor", answer: "didnt", reason: "The 1 pm one." },
            { kind: "meeting_review", task_id: "t-gym", answer: "didnt", reason: "Gym didn't happen." },
            { kind: "log_time", task_id: "t-report", minutes: 120, reason: "The report took two hours." },
            { kind: "habit_log", habit_id: "h-read", minutes: 30, reason: "Read for half an hour." },
            { kind: "update_task", task_id: "t-landlord", fields: { date: "2026-12-01" }, reason: "Pushed to tomorrow." },
          ],
        }, "c3"),
      },
      { message: { content: "Five answers for today." } },
    ]);
    const r = await call("/assistant/plan", {
      body: {
        kind: "review", date: "2026-11-30", context: { today: "2026-11-30", now: "21:00" },
        line: "missed the 1 pm meeting, gym didn't happen, the report took 2 hours, read 30 min, push the landlord thing to tomorrow",
      },
    });
    expect(r.status).toBe(200);
    expect(r.json.proposals.map((p: any) => p.kind)).toEqual(["meeting_review", "meeting_review", "log_time", "habit_log", "update_task"]);
    expect(r.json.proposals.every((p: any) => p.date === "2026-11-30" || p.kind === "update_task")).toBe(true);
    expect(r.json.proposals[2]).toMatchObject({ task_id: "t-report", minutes: 120, title: "Write the report" });
    expect(r.json.proposals[3]).toMatchObject({ habit_id: "h-read", minutes: 30, title: "Read" });
    expect(r.json.proposals[4]).toMatchObject({ task_id: "t-landlord", fields: { date: "2026-12-01" } });
    const prompt = calls[0]!.body.messages.at(-1).content as string;
    expect(prompt).toContain("daily review for 2026-11-30");
    expect(prompt).toContain("push the landlord thing");
    expect((await call("/assistant/plan", { body: { kind: "review", date: "2026-11-30", line: "" } })).status).toBe(400);
  });

  test("bad plan kind is rejected", async () => {
    expect((await call("/assistant/plan", { body: { kind: "rewrite_everything" } })).status).toBe(400);
  });
});
