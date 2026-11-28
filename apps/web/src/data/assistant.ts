// Assistant client: provider key, chat, planning jobs and usage, plus applying confirmed proposals.
// The server runs the model and its tools; this file only sends requests and, after the person
// confirms a card, writes the change to the local store like any other edit.

import { deviceTimeZone,
  SETTINGS_ID, assistantErrorView, countOn, dayName, formatTime, fromDateStr, isAssistantErrorCode, isoAt, minutesOf, newId, newTask, newTimeEntry,
  nowMinutes, slotsLogged, taskCategory, timeFromMinutes, toDateStr, withHiddenSeries, withHiddenTitle,
  type AssistantErrorView, type DateStr, type Task,
} from "@hours/shared";
import { ApiError, api } from "./api.ts";
import { deleteTask, logHabit, setHabitMinutes, settings, toggleDone, unlogHabit } from "./actions.ts";
import { createProject } from "./projects.ts";
import { store, useRecord } from "./store.ts";
import { sync } from "./sync.ts";
import { answerPlan, planFor, retimePlan, setUntimedMinutes } from "./time.ts";

export type Provider = "openrouter" | "openai_compatible";
export const OPENROUTER_BASE = "https://openrouter.ai/api/v1";

export type ProposalKind =
  | "create" | "move" | "schedule"
  | "update_task" | "delete_task" | "complete_task"
  | "meeting_review" | "hide_meeting" | "log_time" | "create_project" | "habit_log";

/** Task fields an update_task card changes (project and category are ids). */
export interface TaskFields {
  title?: string;
  date?: DateStr | null;
  start_time?: string | null;
  duration?: number | null;
  due_time?: string | null;
  project?: string | null;
  category?: string | null;
  notes?: string;
  priority?: Task["priority"];
}

/** A change the assistant suggests. Mirrors `Proposal` in apps/server/src/assistantTools.ts. */
export interface Proposal {
  id: string;
  kind: ProposalKind;
  task_id: string | null;
  title: string;
  date: DateStr | null;
  start_time: string | null;
  duration: number | null;
  category: string | null;
  project: string | null;
  reason: string;
  event_id?: string | null;
  answer?: "attended" | "didnt" | "different_time" | null;
  end_time?: string | null;
  scope?: "this" | "series" | null;
  series_id?: string | null;
  calendar?: string | null;
  fields?: TaskFields | null;
  minutes?: number | null;
  /** A project to create first ("No project called Xeno. Create it?"). Cleared when the person says no. */
  new_project?: { name: string; category: string | null } | null;
  /** Client only: the project the person chose not to create (so the card can offer it again). */
  declined_project?: { name: string; category: string | null } | null;
  stays_in_google?: boolean;
  /** Clashes with another card in the same batch. */
  conflict?: string | null;
  /** habit_log: the habit, and the day's minutes (takes time), total count (counter) or one slot. */
  habit_id?: string | null;
  count?: number | null;
  slot?: string | null;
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

export type PlanKind = "find_time" | "plan_inbox" | "reschedule_missed" | "review_summary" | "noticed" | "quick_add" | "command" | "review";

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
 * One line from the add bar, command bar or quick add, handled as instructions. `history` carries an
 * earlier exchange (for answering the assistant's question).
 */
export function command(line: string, history: ChatTurn[] = []): Promise<AssistantReply> {
  return plan("command", { line, history: history.slice(-6) });
}

/** The daily review's line for one day: every part comes back as a review answer card for `date`. */
export function reviewCommand(date: DateStr, line: string): Promise<AssistantReply> {
  return plan("review", { date, line });
}

/** What went wrong with an assistant request, in calm words with the next step. */
export function assistantFailure(e: unknown): AssistantErrorView {
  if (e instanceof ApiError) {
    if (e.status === 0) return assistantErrorView("offline");
    const code = e.body.code;
    if (isAssistantErrorCode(code)) return assistantErrorView(code, lastProvider);
    if (e.status === 403) return assistantErrorView("ai_off");
    if (e.status === 429) return assistantErrorView("rate_limited", lastProvider);
  }
  return assistantErrorView("provider_down");
}

/** The provider last seen in usage replies, so error wording can name it. */
let lastProvider: Provider = "openrouter";
export function noteProvider(p: Provider | undefined) {
  if (p) lastProvider = p;
}

/** Turn the assistant off on every device (an action offered on some failures). */
export function turnOffAssistant() {
  if (store.get("settings", SETTINGS_ID)) store.update("settings", SETTINGS_ID, { ai_enabled: false });
}

/** Start the chat screen with this exchange, so "Continue in chat" picks up where the add bar left off. */
export const CHAT_STORE_KEY = "hours.chat";
export function seedChat(turns: { role: "user" | "assistant"; content: string; proposals?: Proposal[] }[]) {
  try {
    const now = Date.now();
    const rows = turns.map((t, i) => ({ id: `${t.role === "user" ? "u" : "a"}${now + i}`, ...t }));
    sessionStorage.setItem(CHAT_STORE_KEY, JSON.stringify(rows));
  } catch {
    /* storage unavailable: the chat simply starts empty */
  }
}

/**
 * The server reads Settings from synced records. If the person has just switched the assistant on
 * or changed a model, push first and retry once so the request sees the new settings.
 */
async function withFreshSettings<T>(fn: () => Promise<T>): Promise<T> {
  try {
    const r = await fn();
    noteProvider((r as { usage?: Usage } | null)?.usage?.provider);
    return r;
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 403 || !settings().ai_enabled) throw e;
    await sync.run();
    return fn();
  }
}

// ---------- proposals ----------

/** Fields that put a task on a day (and off any week or someday list). */
function onDay(date: DateStr | null | undefined) {
  return date ? { date, week: null, someday: false, carried_over_from: null } : {};
}

/** The review plan for a meeting or timed task on a day, using the same refs the daily review uses. */
function reviewPlan(p: Proposal) {
  if (!p.date) return null;
  if (p.event_id) {
    const e = store.get("event", p.event_id);
    if (!e) return null;
    return planFor(p.date, p.date === e.date ? e.id : `${e.id}@${p.date}`);
  }
  return p.task_id ? planFor(p.date, p.task_id) : null;
}

/**
 * Apply one confirmed proposal to the local store, through the same helpers the rest of the app
 * uses (the daily review's answers, task actions, hiding meetings, projects). Returns the id of the
 * record it touched, or null when there was nothing left to change. Google meetings Hours did not
 * create are never edited: their answers and hiding live only in Hours.
 */
export function applyProposal(p: Proposal): string | null {
  let result: string | null = null;
  store.batch(() => {
    // "No project called Xeno. Create it?" was accepted: make it first and use it.
    let project = p.project;
    let category = p.category;
    if (p.new_project && p.kind !== "create_project") {
      const made = createProject(p.new_project.name, p.new_project.category ?? category ?? null);
      project = made.id;
      category = made.category ?? category;
    }
    const when = {
      ...onDay(p.date),
      ...(p.start_time ? { start_time: p.start_time } : {}),
      ...(p.duration ? { duration: p.duration } : {}),
    };
    const task = p.task_id ? store.get("task", p.task_id) : undefined;

    switch (p.kind) {
      case "create": {
        result = store.create("task", newTask({ title: p.title, category, project, ...when })).id;
        return;
      }
      case "move":
      case "schedule": {
        if (!task) return;
        store.update("task", task.id, when as Partial<Task>);
        result = task.id;
        return;
      }
      case "update_task": {
        if (!task) return;
        const f = { ...(p.fields ?? {}) } as Partial<Task>;
        if (p.new_project) {
          f.project = project;
          if (!task.category && category) f.category = category;
        }
        if (f.date) Object.assign(f, onDay(f.date));
        if (f.date === null) Object.assign(f, { start_time: null });
        store.update("task", task.id, f);
        result = task.id;
        return;
      }
      case "delete_task": {
        if (!task) return;
        deleteTask(task.id);
        result = task.id;
        return;
      }
      case "complete_task": {
        if (!task) return;
        if (!task.completed_at) toggleDone(task);
        result = task.id;
        return;
      }
      case "meeting_review": {
        const plan = reviewPlan(p);
        if (!plan) return;
        if (p.answer === "different_time" && p.start_time && p.end_time) {
          // retimePlan moves a task too when Settings.review_updates_calendar is on.
          retimePlan(plan, minutesOf(p.start_time), minutesOf(p.end_time));
        } else {
          answerPlan(plan, p.answer === "didnt" ? "no" : "yes");
        }
        result = plan.ref;
        return;
      }
      case "hide_meeting": {
        const e = p.event_id ? store.get("event", p.event_id) : undefined;
        if (!e) return;
        if (p.scope === "series") {
          const s = settings();
          const fields = e.recurring_event_id
            ? { hidden_series: withHiddenSeries(s.hidden_series, e.recurring_event_id) }
            : { hidden_titles: withHiddenTitle(s.hidden_titles, e.calendar, e.title) };
          if (store.get("settings", SETTINGS_ID)) store.update("settings", SETTINGS_ID, fields);
        } else {
          // Just this one: the same as "Didn't attend" in the daily review.
          const plan = reviewPlan({ ...p, date: p.date ?? e.date });
          if (!plan) return;
          answerPlan(plan, "no");
        }
        result = e.id;
        return;
      }
      case "log_time": {
        const minutes = Math.max(1, Math.round(p.minutes ?? p.duration ?? 0));
        const day = p.date ?? toDateStr(new Date());
        // Time for a task without a time on that day is the daily review's "How long?" answer.
        if (task && !(task.start_time && task.date === day)) {
          if (!task.completed_at) toggleDone(task);
          setUntimedMinutes(task.id, day, minutes);
          result = task.id;
          return;
        }
        const now = new Date();
        const endDefault = day === toDateStr(now) ? nowMinutes(now) : 18 * 60;
        const start = p.start_time ? minutesOf(p.start_time) : Math.max(0, endDefault - minutes);
        const cat = category ?? (project ? store.get("project", project)?.category ?? null : null)
          ?? (task ? taskCategory(task, store.map("project")) : null);
        result = store.create("time_entry", newTimeEntry({
          id: newId(), source: "added", reviewed: true, label: p.title, task: task?.id ?? null, project, category: cat,
          start: isoAt(day, start), end: isoAt(day, start + minutes),
        })).id;
        return;
      }
      case "create_project": {
        result = createProject(p.title, p.category).id;
        return;
      }
      case "habit_log": {
        const h = p.habit_id ? store.get("habit", p.habit_id) : undefined;
        const day = p.date ?? toDateStr(new Date());
        if (!h) return;
        if (h.kind === "duration") setHabitMinutes(h, day, p.minutes ?? null);
        else if (h.kind === "counter") {
          // The card holds the day's total: log or un-log the difference.
          const want = Math.max(0, Math.round(p.count ?? 0));
          let have = countOn(store.all("habit_log"), h.id, day);
          for (; have < want; have++) logHabit(h, null, day);
          for (; have > want; have--) unlogHabit(h, null, day);
        } else if (p.slot && !slotsLogged(store.all("habit_log"), h.id, day).has(p.slot)) {
          logHabit(h, p.slot, day);
        }
        result = h.id;
        return;
      }
    }
  });
  return result;
}

/** The daily review row a confirmed card answers: a meeting or task plan ref, a task id or a habit id. */
export function answeredRow(p: Proposal): string | null {
  if (p.kind === "habit_log") return p.habit_id ?? null;
  if (p.event_id) {
    const e = store.get("event", p.event_id);
    return e && p.date && p.date !== e.date ? `${e.id}@${p.date}` : p.event_id;
  }
  return p.task_id;
}

export function applyAll(ps: Proposal[]) {
  store.batch(() => {
    for (const p of ps) applyProposal(p);
  });
}

/** Short label for the confirm button of one card. */
export function proposalVerb(p: Proposal): string {
  if (p.kind === "habit_log") return "Log it";
  if (p.kind === "create" || p.kind === "create_project") return "Add";
  return "Do it";
}

/** Day and time words: "Mon 30 Nov", plus "7:00 pm" when given. */
function dayWords(date: DateStr | null | undefined, start?: string | null): string {
  const parts: string[] = [];
  if (date) {
    const d = fromDateStr(date);
    parts.push(`${dayName(date, true)} ${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "short" })}`);
  }
  if (start) parts.push(formatTime(start, true));
  return parts.join(", ");
}

function minutesWords(m: number): string {
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/** What the card will do, in one plain line ("Didn't attend", "Move to Mon 30 Nov, 7:00 pm"). */
export function proposalAction(p: Proposal): string {
  const projectName = (id: string | null | undefined) => (id ? store.get("project", id)?.name : undefined);
  const categoryName = (id: string | null | undefined) => (id ? store.get("category", id)?.name : undefined);
  switch (p.kind) {
    case "create": {
      const where = projectName(p.project) ?? categoryName(p.category);
      return where ? `New task in ${where}` : "New task";
    }
    case "move":
    case "schedule":
      return `Move to ${dayWords(p.date, p.start_time) || "a new time"}`;
    case "update_task": {
      const f = p.fields ?? {};
      const bits: string[] = [];
      if (f.title) bits.push(`Rename to “${f.title}”`);
      if (f.date !== undefined || f.start_time !== undefined) {
        bits.push(f.date === null ? "Take off its day" : `Move to ${dayWords(f.date ?? p.date, f.start_time ?? null) || "a new time"}`);
      }
      if (f.duration) bits.push(`${minutesWords(f.duration)} long`);
      if (f.due_time !== undefined) bits.push(f.due_time ? `Due by ${formatTime(f.due_time, true)}` : "No deadline");
      if (f.project !== undefined) bits.push(f.project ? `Link to ${projectName(f.project) ?? "project"}` : "Unlink from its project");
      if (f.category !== undefined && f.project === undefined) bits.push(f.category ? `Move to ${categoryName(f.category) ?? "category"}` : "No category");
      if (f.priority) bits.push(f.priority === "none" ? "No priority" : `${f.priority[0]!.toUpperCase()}${f.priority.slice(1)} priority`);
      if (f.notes !== undefined) bits.push("Update notes");
      if (p.new_project) bits.push(`Link to ${p.new_project.name}`);
      return bits.join(" · ") || "Update task";
    }
    case "delete_task":
      return "Delete this task";
    case "complete_task":
      return "Mark done";
    case "meeting_review":
      if (p.answer === "didnt") return p.event_id ? "Didn’t attend" : "Didn’t happen";
      if (p.answer === "different_time" && p.start_time && p.end_time) return `Happened ${formatTime(p.start_time)}–${formatTime(p.end_time, true)}`;
      return p.event_id ? "Attended" : "Done";
    case "hide_meeting":
      return p.scope === "series" ? "Hide every meeting in this series from Hours" : "Hide this one from Hours";
    case "log_time": {
      const where = projectName(p.project) ?? categoryName(p.category) ?? p.new_project?.name;
      return `Log ${minutesWords(p.minutes ?? p.duration ?? 0)}${where ? ` for ${where}` : ""}`;
    }
    case "create_project": {
      const cat = categoryName(p.category);
      return cat ? `New project in ${cat}` : "New project";
    }
    case "habit_log": {
      const h = p.habit_id ? store.get("habit", p.habit_id) : undefined;
      if (p.slot) return `Done at ${formatTime(p.slot, true)}`;
      if (p.count != null) return h ? `${p.count} of ${h.target}` : `${p.count}`;
      return `${minutesWords(p.minutes ?? 0)} for the day`;
    }
  }
}

/** A quiet line explaining what stays untouched, or what else happens. */
export function proposalNote(p: Proposal): string | null {
  if (p.stays_in_google) return "Only Hours changes. The meeting stays on your Google calendar.";
  const t = p.task_id ? store.get("task", p.task_id) : undefined;
  if (p.kind === "delete_task" && t?.google_event_id) return "Its calendar event is removed too.";
  if ((p.kind === "update_task" || p.kind === "move" || p.kind === "schedule") && t?.google_event_id) return "Its calendar event moves with it.";
  return null;
}

/** The title to show on a card: the live task title for existing tasks. */
export function proposalTitle(p: Proposal): string {
  if (p.habit_id) return store.get("habit", p.habit_id)?.name ?? p.title;
  if (p.task_id) return store.get("task", p.task_id)?.title ?? p.title;
  if (p.event_id) return store.get("event", p.event_id)?.title ?? p.title;
  return p.title;
}

/** Category id for colouring a card: the proposal's, or the task's or its project's. */
export function proposalCategory(p: Proposal): string | null {
  if (p.category) return p.category;
  if (p.event_id) {
    const e = store.get("event", p.event_id);
    return e ? store.get("calendar", e.calendar)?.category ?? null : null;
  }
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
