// Assistant routes: provider key, chat, planning jobs and daily usage.
// The model only decides which tools to call; the tools in assistantTools.ts do the work over the
// person's own records and never write. Proposed changes go back to the client as cards.

import { Hono, type Context } from "hono";
import { DEFAULT_AI_FALLBACK, DEFAULT_AI_MODEL, addDays, defaultSettings, localizeEvent, type CalendarEvent, type DateStr, type Settings } from "@hours/shared";
import { validZone } from "./google-map.ts";
import type { Env } from "./app.ts";
import { asUser } from "./db.ts";
import { allRecords } from "./sync.ts";
import { deleteSecret, getSecret, putSecret } from "./crypto.ts";
import {
  AssistantError, OPENROUTER_BASE, assistantError, complete, modelOrder,
  type AiConfig, type ChatMessage, type Provider,
} from "./assistantModel.ts";
import { TOOL_DEFS, runTool, type Proposal, type Records, type ToolCtx } from "./assistantTools.ts";

const SECRET_KIND = "ai";
/** Tool-calling rounds per request, so a confused model cannot loop forever. */
const MAX_ROUNDS = 6;
const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 4000;
/** OpenRouter free models allow this many requests a day (more after buying credit). */
export const OPENROUTER_FREE_DAILY = 50;

export type PlanKind = "find_time" | "plan_inbox" | "reschedule_missed" | "review_summary" | "noticed" | "quick_add" | "command" | "review";
const PLAN_KINDS: PlanKind[] = ["find_time", "plan_inbox", "reschedule_missed", "review_summary", "noticed", "quick_add", "command", "review"];

interface StoredConfig {
  provider: Provider;
  base_url: string;
}

// ---------- key and config ----------

async function loadConfig(userId: string): Promise<StoredConfig> {
  const raw = await getSecret(userId, SECRET_KIND, "config");
  if (raw) {
    try {
      const c = JSON.parse(raw) as Partial<StoredConfig>;
      if (c.provider === "openrouter" || c.provider === "openai_compatible") return { provider: c.provider, base_url: c.base_url ?? "" };
    } catch {
      /* fall through to default */
    }
  }
  return { provider: "openrouter", base_url: OPENROUTER_BASE };
}

async function loadAiConfig(userId: string): Promise<AiConfig> {
  const cfg = await loadConfig(userId);
  const key = await getSecret(userId, SECRET_KIND, "key");
  if (!key) throw assistantError("key_missing", cfg.provider);
  return { ...cfg, key };
}

// ---------- usage ----------

const utcDay = () => new Date().toISOString().slice(0, 10);

export async function bumpUsage(userId: string): Promise<void> {
  await asUser(userId, (tx) => tx`
    INSERT INTO assistant_usage (user_id, day, requests) VALUES (${userId}, ${utcDay()}, 1)
    ON CONFLICT (user_id, day) DO UPDATE SET requests = assistant_usage.requests + 1`);
}

export async function usageToday(userId: string): Promise<{ used: number; limit: number | null; provider: Provider }> {
  const [row] = await asUser(userId, (tx) => tx`
    SELECT requests FROM assistant_usage WHERE user_id = ${userId} AND day = ${utcDay()}`);
  const cfg = await loadConfig(userId);
  return { used: Number(row?.requests ?? 0), limit: cfg.provider === "openrouter" ? OPENROUTER_FREE_DAILY : null, provider: cfg.provider };
}

// ---------- settings and context ----------

export function settingsFrom(data: Records): Settings {
  const s = (data.settings ?? []).find((r) => r.id === "settings") as Partial<Settings> | undefined;
  return { ...defaultSettings(), updated_at: "", ...(s ?? {}) } as Settings;
}

interface ClientContext {
  today: DateStr;
  nowMinute: number;
  /** The device's time zone; meetings are shown to the model in it. */
  tz: string | null;
}

/** Meetings in the asking device's zone (tasks keep their wall-clock times). */
function localized(data: Records, tz: string | null): Records {
  if (!tz) return data;
  return { ...data, event: (data.event ?? []).map((e) => localizeEvent(e as unknown as CalendarEvent, tz) as unknown as (typeof data.event)[number]) };
}

function clientContext(raw: unknown): ClientContext {
  const c = (raw ?? {}) as { today?: unknown; now?: unknown; tz?: unknown };
  const today = typeof c.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(c.today) ? c.today : utcDay();
  let nowMinute = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
  if (typeof c.now === "string" && /^\d{2}:\d{2}$/.test(c.now)) {
    const [h, m] = c.now.split(":").map(Number);
    nowMinute = h! * 60 + m!;
  }
  return { today, nowMinute, tz: validZone(typeof c.tz === "string" ? c.tz : null) };
}

function systemPrompt(data: Records, settings: Settings, ctx: ClientContext): string {
  const cats = (data.category ?? []).filter((c) => !c.archived).map((c) => `${c.name} (id ${c.id})`).join(", ") || "none";
  const projects = (data.project ?? []).filter((p) => !p.archived).map((p) => `${p.name} (id ${p.id})`).join(", ") || "none";
  const weekday = new Date(`${ctx.today}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
  const hh = String(Math.floor(ctx.nowMinute / 60)).padStart(2, "0");
  const mm = String(ctx.nowMinute % 60).padStart(2, "0");
  const privacy = {
    totals: "You see totals, times and categories only, not task titles or notes. Refer to tasks by time, category or project, never invent titles.",
    titles: "You may see task and event titles but not notes.",
    titles_notes: "You may see task and event titles and task notes.",
  }[settings.ai_privacy];
  return [
    "You are the assistant inside Hours, a calm personal planner. Answer in plain, warm, short English. No emoji, no exclamation marks, no lists unless asked.",
    `Today is ${weekday} ${ctx.today}; the local time is ${hh}:${mm}. Dates are YYYY-MM-DD, times HH:MM in 24 hours.`,
    `Categories: ${cats}. Projects: ${projects}.`,
    privacy,
    "Use the tools to look at the person's data; do not guess. You cannot change anything yourself.",
    "To suggest any change, call propose_changes: the person sees cards and confirms. Say briefly what you proposed; do not repeat every card.",
    "Hours never edits or deletes calendar events it did not create (meetings and invitations from others). If asked to move one, say you can't and offer to draft a note with draft_message. Events Hours created for a task (owned_by_hours true, task_id set) are changed through that task.",
    "Plan work only inside a category's working hours and keep quiet weekends quiet. Prefer find_free_slots over guessing gaps.",
  ].join("\n");
}

// ---------- conversation loop ----------

export interface AssistantResult {
  reply: string;
  proposals: Proposal[];
  drafts: string[];
  model: string | null;
}

export async function converse(opts: {
  userId: string;
  data: Records;
  settings: Settings;
  ai: AiConfig;
  job: "quick" | "planning";
  messages: ChatMessage[];
  ctx: ClientContext;
  allowProposals?: boolean;
  tools?: boolean;
  /**
   * Quick jobs only: when the quick model fumbles a tool call (bad arguments, an unknown tool, every
   * proposed change refused) or cannot be used at all, carry on with the planning model.
   */
  escalate?: boolean;
}): Promise<AssistantResult> {
  const { settings } = opts;
  const planning = settings.ai_models.planning || DEFAULT_AI_MODEL;
  const primary = opts.job === "quick" ? settings.ai_models.quick || planning : planning;
  const fallbacks = settings.ai_models.fallbacks?.length ? settings.ai_models.fallbacks : [DEFAULT_AI_FALLBACK];
  let models = modelOrder(primary, fallbacks);
  let escalated = !opts.escalate || primary === planning;
  /** Switch to the planning model once. True when it switched. */
  const escalate = () => {
    if (escalated) return false;
    escalated = true;
    models = modelOrder(planning, fallbacks);
    return true;
  };
  const toolCtx: ToolCtx = {
    data: opts.data,
    tz: opts.ctx.tz,
    privacy: settings.ai_privacy,
    today: opts.ctx.today,
    nowMinute: opts.ctx.nowMinute,
    proposals: [],
    drafts: [],
    allowProposals: opts.allowProposals ?? true,
  };
  const tools = opts.tools === false
    ? []
    : TOOL_DEFS.filter((t) => toolCtx.allowProposals || t.function.name !== "propose_changes");
  const messages: ChatMessage[] = [{ role: "system", content: systemPrompt(opts.data, settings, opts.ctx) }, ...opts.messages];
  let model: string | null = null;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    let res;
    try {
      res = await complete(opts.ai, models, { messages, tools }, () => bumpUsage(opts.userId));
    } catch (e) {
      // The quick model may not exist or may not take tools; the planning model gets one go.
      if (e instanceof AssistantError && (e.code === "model_unavailable" || e.code === "provider_refused") && escalate()) {
        res = await complete(opts.ai, models, { messages, tools }, () => bumpUsage(opts.userId));
      } else {
        throw e;
      }
    }
    model = res.model;
    const calls = res.message.tool_calls ?? [];
    if (!calls.length) {
      return { reply: (res.message.content ?? "").trim(), proposals: toolCtx.proposals, drafts: toolCtx.drafts, model };
    }
    messages.push({ role: "assistant", content: res.message.content ?? null, tool_calls: calls });
    let fumbled = false;
    for (const call of calls) {
      let args: Record<string, unknown> = {};
      let result: unknown;
      try {
        args = JSON.parse(call.function.arguments || "{}");
      } catch {
        result = { error: "The arguments were not valid JSON. Call the tool again with valid JSON." };
      }
      if (!result) {
        try {
          result = runTool(toolCtx, call.function.name, args);
        } catch {
          result = { error: "The tool failed on these arguments." };
        }
      }
      if (toolFumbled(result)) fumbled = true;
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
    }
    if (fumbled) escalate();
  }
  // Ran out of rounds: return what was gathered so far rather than nothing.
  return {
    reply: toolCtx.proposals.length ? "Here is what I found." : "I couldn’t finish that. Try asking in a simpler way.",
    proposals: toolCtx.proposals,
    drafts: toolCtx.drafts,
    model,
  };
}

/** A tool result that shows the model called it wrongly: an error, or every proposed change refused. */
export function toolFumbled(result: unknown): boolean {
  if (!result || typeof result !== "object") return false;
  const r = result as { error?: unknown; shown?: unknown; rejected?: unknown };
  if (typeof r.error === "string") return true;
  return r.shown === 0 && Array.isArray(r.rejected) && r.rejected.length > 0;
}

function cleanMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(-MAX_MESSAGES)
    .filter((m): m is { role: string; content: string } => !!m && typeof m === "object" && typeof (m as { content?: unknown }).content === "string")
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content.slice(0, MAX_MESSAGE_CHARS) }));
}

/** The user message for each planning job. Payload strings come from the person's own client. */
export function planPrompt(kind: PlanKind, body: Record<string, unknown>, ctx: ClientContext): { text: string; job: "quick" | "planning"; allowProposals: boolean; tools: boolean; escalate?: boolean } {
  const str = (v: unknown, max = 1000) => (typeof v === "string" ? v.slice(0, max) : "");
  const date = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : ctx.today;
  const ids = Array.isArray(body.task_ids) ? body.task_ids.filter((x): x is string => typeof x === "string").slice(0, 30) : [];
  switch (kind) {
    case "find_time":
      return {
        text: [
          `Find time on ${date}${body.range ? ` (or later, up to ${addDays(date, 6)})` : ""} for these.`,
          ids.length ? `Existing task ids: ${ids.join(", ")}. Look them up with search_tasks or get_schedule and use kind "schedule".` : "",
          str(body.text) ? `In the person's words: ${str(body.text)}` : "",
          Array.isArray(body.avoid) && body.avoid.length
            ? `They did not like these start times, so suggest different ones: ${body.avoid.filter((x): x is string => typeof x === "string").slice(0, 30).map((x) => x.slice(0, 20)).join(", ")}.`
            : "",
          "Use find_free_slots, avoid overlaps, keep the evening free when you can, then call propose_changes once with every suggestion and a short reason each.",
        ].filter(Boolean).join("\n"),
        job: "planning", allowProposals: true, tools: true,
      };
    case "plan_inbox":
      return {
        text: `Plan my Inbox into the week from ${ctx.today} to ${addDays(ctx.today, 6)}. Use search_tasks with state "inbox", find_free_slots, then propose_changes (kind "schedule") for the ones that fit. Leave the rest in the Inbox and say how many.`,
        job: "planning", allowProposals: true, tools: true,
      };
    case "reschedule_missed":
      return {
        text: `Reschedule my missed tasks. Use search_tasks with state "overdue", find_free_slots from ${ctx.today}, then propose_changes (kind "move") with a short reason each.`,
        job: "planning", allowProposals: true, tools: true,
      };
    case "review_summary": {
      const from = str(body.from, 10) || addDays(ctx.today, -6);
      const to = str(body.to, 10) || ctx.today;
      return {
        text: `Write a short written review of ${from} to ${to}: two or three calm sentences on where the time went, planned versus actual, and habits. Use get_totals and get_habits. No advice unless something stands out.`,
        job: "planning", allowProposals: false, tools: true,
      };
    }
    case "noticed": {
      const from = str(body.from, 10) || addDays(ctx.today, -27);
      return {
        text: `Look at ${from} to ${ctx.today} and name up to three patterns worth noticing, one per line, each under twenty words. Use get_totals and get_habits. If nothing stands out, say so in one line.`,
        job: "planning", allowProposals: false, tools: true,
      };
    }
    case "quick_add":
      return {
        text: `Turn this one line into a single new task and call propose_changes with exactly one change of kind "create": "${str(body.line, 500)}". Use a date and start_time only when the line says so ("at 4" is a start time; an hour from 1 to 7 without am or pm is afternoon). Reply with nothing else.`,
        job: "quick", allowProposals: true, tools: true,
      };
    case "command":
      return { text: commandPrompt(str(body.line, 500), ctx), job: "quick", allowProposals: true, tools: true, escalate: true };
    case "review":
      return { text: reviewPrompt(str(body.line, 800), date, ctx), job: "quick", allowProposals: true, tools: true, escalate: true };
  }
}

/**
 * The daily review's line, scoped to one day: "went to all meetings except the 3 pm one, gym didn't
 * happen, the report took 2 hours, read 30 min, push the landlord thing to tomorrow". Every part becomes
 * a review answer card for that day.
 */
export function reviewPrompt(line: string, date: DateStr, ctx: ClientContext): string {
  return [
    `This is the daily review for ${date}. The person wrote: "${line.replace(/"/g, "'")}"`,
    `First call get_schedule for ${date} to ${date}, get_habits for ${date} to ${date}, and search_tasks if they name a task you cannot see.`,
    `Then call propose_changes once, with every answer in the order written, all for ${date}:`,
    "- Meetings (events): meeting_review with event_id, answer attended, didnt or different_time (with start_time and end_time). 'Went to all meetings except the 3 pm one' means attended for each of that day's meetings and didnt for the 3 pm one.",
    "- Timed tasks: meeting_review with task_id (attended means done, didnt means it did not happen, different_time with the real times).",
    "- Tasks without a time: complete_task when done; 'the report took 2 hours' means log_time with task_id and minutes.",
    "- Habits: habit_log with habit_id: minutes for a takes-time habit ('read 30 min'), count for a counter habit as the day's total, slot for a slots habit.",
    `- 'Push X to tomorrow' or 'move X to Friday': update_task with the new date (tomorrow is ${addDays(date, 1)}).`,
    "- Other work they did: log_time with minutes, a label, and start_time if they said when.",
    "If a part is unclear or matches two items, propose the clear parts and end with one short question about it.",
    `Hours of the day are in the person's time zone; 'today' in their words means ${date}${date === ctx.today ? "" : " (the day being reviewed)"}.`,
    "Reply in one short line. Do not list the cards.",
  ].join("\n");
}

/**
 * The add bar's command line. The model reads everyday language and turns each instruction into one
 * proposal card; Hours validates every card and the person confirms each one.
 */
export function commandPrompt(line: string, ctx: ClientContext): string {
  const tomorrow = addDays(ctx.today, 1);
  return [
    `The person typed this into the add bar: "${line.replace(/"/g, "'")}"`,
    "It is one or more instructions about their own tasks, meetings and time. Handle every instruction, in the order written.",
    `Look things up first with get_schedule (for example ${ctx.today} to ${tomorrow}, wider if a day is named) or search_tasks, and use the ids they return.`,
    "Then call propose_changes once, with one change per instruction, in the same order.",
    "How to read everyday language:",
    "- 'delete', 'cancel' or 'remove' a meeting Hours did not create (owned_by_hours false) means they did not attend it: meeting_review with answer didnt. Add hide_meeting with scope series only when they ask to hide it or say it is gone for good. The reason should say it stays on their Google calendar.",
    "- A meeting Hours created for a task (owned_by_hours true, with task_id): delete means delete_task on that task, move means update_task on it; the calendar follows.",
    "- 'move', 'push' or 'reschedule' a task: update_task with the new date or start_time. 'rename X to Y': update_task title. 'link X to Project': update_task project. 'unlink': project null.",
    "- 'mark X done', 'finished X': complete_task. 'delete X' for a task: delete_task. 'skip X': meeting_review didnt.",
    "- 'I attended X': meeting_review attended. 'X ran from 2 to 4' or 'I did X from 2 to 4' for something planned: meeting_review different_time with start_time and end_time.",
    "- 'I spent two hours on email', 'log 30 minutes on Xeno': log_time with minutes and a short label.",
    "- 'add a task from 3 to 5 for Xeno called pitch deck': create with start_time 15:00, duration 120, project \"Xeno\", title \"Pitch deck\". Pass project or category names as written; Hours matches them and offers to create a missing project.",
    `- Times: an hour without am or pm from 1 to 7 is afternoon, 8 to 11 is morning. 'today' is ${ctx.today}, 'tomorrow' ${tomorrow}; resolve weekday names to the next such day. Meeting times you see are already in the person's time zone.`,
    "If two items match equally, or one part is unclear, do not guess: propose the clear parts and end with one short question about the unclear part.",
    "If there is nothing to change (a plain question), answer it in one short sentence without proposing.",
    "Finally reply in one short line. Do not list the cards; they are shown on their own.",
  ].join("\n");
}

// ---------- routes ----------

/** Assistant failures go back as {error, code}: a calm line and a stable code. Never the key or the provider's reply. */
function fail(c: Context<Env>, e: unknown) {
  if (e instanceof AssistantError) return c.json({ error: e.message, code: e.code }, e.status as 400);
  throw e;
}

async function enabledOr403(c: Context<Env>): Promise<{ data: Records; settings: Settings } | Response> {
  const data = await allRecords(c.get("user").id);
  const settings = settingsFrom(data);
  if (!settings.ai_enabled) return c.json({ error: "The assistant is turned off.", code: "ai_off" }, 403);
  return { data, settings };
}

export function assistantRoutes() {
  const r = new Hono<Env>();

  r.get("/assistant/key", async (c) => {
    const id = c.get("user").id;
    const cfg = await loadConfig(id);
    const key = await getSecret(id, SECRET_KIND, "key");
    return c.json({ provider: cfg.provider, base_url: cfg.base_url, has_key: !!key });
  });

  // PUT is the documented method; POST is accepted too for shells whose CORS rules allow only POST.
  const saveKey = async (c: Context<Env>) => {
    const id = c.get("user").id;
    const body = (await c.req.json().catch(() => ({}))) as { provider?: unknown; base_url?: unknown; key?: unknown };
    const provider: Provider = body.provider === "openai_compatible" ? "openai_compatible" : "openrouter";
    let base = typeof body.base_url === "string" ? body.base_url.trim().replace(/\/+$/, "") : "";
    if (!base && provider === "openrouter") base = OPENROUTER_BASE;
    if (!/^https?:\/\/[^\s]+$/.test(base) || base.length > 300) return c.json({ error: "Use a base URL starting with https://" }, 400);
    await putSecret(id, SECRET_KIND, "config", JSON.stringify({ provider, base_url: base }));
    if (typeof body.key === "string" && body.key.trim()) {
      if (body.key.length > 500) return c.json({ error: "That key looks too long." }, 400);
      await putSecret(id, SECRET_KIND, "key", body.key.trim());
    }
    const key = await getSecret(id, SECRET_KIND, "key");
    return c.json({ provider, base_url: base, has_key: !!key });
  };
  r.put("/assistant/key", saveKey);
  r.post("/assistant/key", saveKey);

  r.delete("/assistant/key", async (c) => {
    const id = c.get("user").id;
    await deleteSecret(id, SECRET_KIND, "key");
    const cfg = await loadConfig(id);
    return c.json({ provider: cfg.provider, base_url: cfg.base_url, has_key: false });
  });

  r.get("/assistant/usage", async (c) => {
    const s = await enabledOr403(c);
    if (s instanceof Response) return s;
    return c.json(await usageToday(c.get("user").id));
  });

  r.post("/assistant/test", async (c) => {
    const s = await enabledOr403(c);
    if (s instanceof Response) return s;
    const id = c.get("user").id;
    try {
      const ai = await loadAiConfig(id);
      const models = modelOrder(
        s.settings.ai_models.quick || s.settings.ai_models.planning || DEFAULT_AI_MODEL,
        s.settings.ai_models.fallbacks?.length ? s.settings.ai_models.fallbacks : [DEFAULT_AI_FALLBACK],
      );
      const res = await complete(ai, models, { messages: [{ role: "user", content: "Reply with the single word: ready" }] }, () => bumpUsage(id));
      return c.json({ ok: true, model: res.model, usage: await usageToday(id) });
    } catch (e) {
      return fail(c, e);
    }
  });

  r.post("/assistant/chat", async (c) => {
    const s = await enabledOr403(c);
    if (s instanceof Response) return s;
    const id = c.get("user").id;
    const body = (await c.req.json().catch(() => ({}))) as { messages?: unknown; context?: unknown };
    const messages = cleanMessages(body.messages);
    if (!messages.length || messages.at(-1)!.role !== "user") return c.json({ error: "Send at least one message." }, 400);
    try {
      const ai = await loadAiConfig(id);
      const ctx = clientContext(body.context);
      const result = await converse({ userId: id, data: localized(s.data, ctx.tz), settings: s.settings, ai, job: "planning", messages, ctx });
      return c.json({ ...result, usage: await usageToday(id) });
    } catch (e) {
      return fail(c, e);
    }
  });

  r.post("/assistant/plan", async (c) => {
    const s = await enabledOr403(c);
    if (s instanceof Response) return s;
    const id = c.get("user").id;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const kind = body.kind as PlanKind;
    if (!PLAN_KINDS.includes(kind)) return c.json({ error: `kind must be one of ${PLAN_KINDS.join(", ")}` }, 400);
    const ctx = clientContext(body.context);
    if ((kind === "command" || kind === "review") && !(typeof body.line === "string" && body.line.trim())) return c.json({ error: "Send the line to act on." }, 400);
    const p = planPrompt(kind, body, ctx);
    try {
      const ai = await loadAiConfig(id);
      const result = await converse({
        userId: id, data: localized(s.data, ctx.tz), settings: s.settings, ai, job: p.job, ctx,
        messages: [...(kind === "command" || kind === "review" ? cleanMessages(body.history).slice(-6) : []), { role: "user", content: p.text }],
        allowProposals: p.allowProposals, tools: p.tools, escalate: p.escalate,
      });
      const notes = kind === "noticed" ? result.reply.split("\n").map((l) => l.replace(/^[-*\d.\s]+/, "").trim()).filter(Boolean).slice(0, 3) : undefined;
      return c.json({ kind, ...result, ...(notes ? { notes } : {}), usage: await usageToday(id) });
    } catch (e) {
      return fail(c, e);
    }
  });

  return r;
}
