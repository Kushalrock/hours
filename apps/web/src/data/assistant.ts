// Assistant client: provider key, chat, planning jobs and usage, plus applying confirmed proposals.
// The server runs the model and its tools; this file only sends requests and, after the person
// confirms a card, writes the change to the local store like any other edit.

import { deviceTimeZone,
  SETTINGS_ID, dayName, formatTime, fromDateStr, minutesOf, newTask, nowMinutes, timeFromMinutes, toDateStr,
  type DateStr, type Task,
} from "@hours/shared";
import { ApiError, api } from "./api.ts";
import { settings } from "./actions.ts";
import { store, useRecord } from "./store.ts";
import { sync } from "./sync.ts";

export type Provider = "openrouter" | "openai_compatible";
export const OPENROUTER_BASE = "https://openrouter.ai/api/v1";

/** A change the assistant suggests. Mirrors `Proposal` in apps/server/src/assistantTools.ts. */
export interface Proposal {
  id: string;
  kind: "create" | "move" | "schedule";
  task_id: string | null;
  title: string;
  date: DateStr | null;
  start_time: string | null;
  duration: number | null;
  category: string | null;
  project: string | null;
  reason: string;
}

export interface KeyInfo {
  provider: Provider;
  base_url: string;
  has_key: boolean;
}

export interface Usage {
  used: number;
  /** Daily free-request limit, or null when the provider has no known limit. */
  limit: number | null;
  provider: Provider;
}

export interface AssistantReply {
  reply: string;
  proposals: Proposal[];
  drafts: string[];
  model: string | null;
  usage: Usage;
  notes?: string[];
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export type PlanKind = "find_time" | "plan_inbox" | "reschedule_missed" | "review_summary" | "noticed" | "quick_add";

/** True when the assistant is switched on in Settings. Every AI-only control checks this. */
export function useAiEnabled(): boolean {
  const s = useRecord("settings", SETTINGS_ID);
  return (s ?? settings()).ai_enabled;
}

/** Today's date and local time, so the server plans in the person's own day. */
export function clientContext(now = new Date()) {
  return { today: toDateStr(now), now: timeFromMinutes(nowMinutes(now)), tz: deviceTimeZone() };
}

// ---------- requests ----------

export const getKey = () => api<KeyInfo>("/assistant/key");
// POST is accepted by the server as well as PUT; native shells only allow GET, POST, PATCH and DELETE.
export const saveKey = (body: { provider: Provider; base_url: string; key?: string }) => api<KeyInfo>("/assistant/key", { method: "POST", body });
export const deleteKey = () => api<KeyInfo>("/assistant/key", { method: "DELETE" });
export const getUsage = () => api<Usage>("/assistant/usage");
export const testConnection = () => withFreshSettings(() => api<{ ok: true; model: string; usage: Usage }>("/assistant/test", { body: {} }));

export function chat(messages: ChatTurn[]): Promise<AssistantReply> {
  return withFreshSettings(() => api<AssistantReply>("/assistant/chat", { body: { messages, context: clientContext() } }));
}

export function plan(kind: PlanKind, payload: Record<string, unknown> = {}): Promise<AssistantReply> {
  return withFreshSettings(() => api<AssistantReply>("/assistant/plan", { body: { kind, ...payload, context: clientContext() } }));
}

/**
 * The server reads Settings from synced records. If the person has just switched the assistant on
 * or changed a model, push first and retry once so the request sees the new settings.
 */
async function withFreshSettings<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 403 || !settings().ai_enabled) throw e;
    await sync.run();
    return fn();
  }
}

// ---------- proposals ----------

/** Apply one confirmed proposal to the local store. Returns the task id it touched. */
export function applyProposal(p: Proposal): string | null {
  const when = {
    ...(p.date ? { date: p.date, week: null, someday: false, carried_over_from: null } : {}),
    ...(p.start_time ? { start_time: p.start_time } : {}),
    ...(p.duration ? { duration: p.duration } : {}),
  };
  if (p.kind === "create") {
    const t = store.create("task", newTask({ title: p.title, category: p.category, project: p.project, ...when }));
    return t.id;
  }
  if (!p.task_id || !store.get("task", p.task_id)) return null;
  store.update("task", p.task_id, when as Partial<Task>);
  return p.task_id;
}

export function applyAll(ps: Proposal[]) {
  store.batch(() => {
    for (const p of ps) applyProposal(p);
  });
}

/** The title to show on a card: the live task title for existing tasks. */
export function proposalTitle(p: Proposal): string {
  if (p.task_id) return store.get("task", p.task_id)?.title ?? p.title;
  return p.title;
}

/** Category id for colouring a card: the proposal's, or the task's or its project's. */
export function proposalCategory(p: Proposal): string | null {
  if (p.category) return p.category;
  const t = p.task_id ? store.get("task", p.task_id) : undefined;
  const projectId = p.project ?? t?.project ?? null;
  return t?.category ?? (projectId ? store.get("project", projectId)?.category ?? null : null);
}

/** "Mon 30 Nov, 9:00–11:00", or just the day when there is no time. */
export function proposalWhen(p: Pick<Proposal, "date" | "start_time" | "duration">): string {
  const parts: string[] = [];
  if (p.date) {
    const d = fromDateStr(p.date);
    parts.push(`${dayName(p.date, true)} ${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "short" })}`);
  }
  if (p.start_time) {
    const start = minutesOf(p.start_time);
    const end = start + (p.duration ?? (settings().default_duration || 30));
    parts.push(`${formatTime(p.start_time)}–${formatTime(timeFromMinutes(end))}`);
  }
  return parts.join(", ");
}
