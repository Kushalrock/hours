// Assistant tests. The model endpoint is always a fake: modelDeps.fetch is swapped per test.
// Tool and model-client tests are pure; route tests need the dev database and skip without it.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { defaultSettings, newCategory, newTask, type EntityName } from "@hours/shared";
import { MAX_ATTEMPTS, complete, modelDeps, type AiConfig } from "./assistantModel.ts";
import { runTool, type Records, type ToolCtx } from "./assistantTools.ts";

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
    expect(r.rejected[0]!.reason).toContain("never edits events");
    expect(c.proposals[0]).toMatchObject({ kind: "schedule", task_id: "t-dentist", title: "Call the dentist", start_time: "12:15" });
    expect(c.proposals[1]).toMatchObject({ kind: "create", category: "cat-work", duration: 120 });
    // The data object is untouched.
    expect((c.data.task.find((t) => t.id === "t-dentist") as { start_time: unknown }).start_time).toBeNull();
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
    await expect(complete(cfg, ["a", "b", "c", "d", "e"], { messages: [] })).rejects.toThrow("busy");
    expect(calls.length).toBe(MAX_ATTEMPTS);
  });

  test("a rejected key is reported without the key", async () => {
    fakeModel([{ status: 401 }]);
    const err = await complete(cfg, ["a"], { messages: [] }).catch((e: Error) => e);
    expect(String((err as Error).message)).not.toContain("sk-test");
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

  test("bad plan kind is rejected", async () => {
    expect((await call("/assistant/plan", { body: { kind: "rewrite_everything" } })).status).toBe(400);
  });
});
