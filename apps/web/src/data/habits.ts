// Habit actions: create, edit, archive, reorder, and the reminder settings attached to a habit.
// Logging itself lives in actions.ts (logHabit / unlogHabit).

import {
  DEFAULT_INTERVAL, DEFAULT_WINDOW, habitOn, newHabit, newId, slotsLogged, today,
  type Habit, type ReminderRule,
} from "@hours/shared";
import { logHabit, unlogHabit } from "./actions.ts";
import { openDurationLog } from "./habitTimer.ts";
import { store } from "./store.ts";

export type HabitDraft = Pick<Habit, "name" | "category" | "kind" | "target" | "slots" | "schedule"> & { start_date?: string | null };

/** Keep a draft consistent: sorted unique slots, sane targets, at least one weekday. */
export function cleanDraft(d: HabitDraft): HabitDraft {
  const slots = [...new Set(d.slots.filter(Boolean))].sort();
  let schedule = d.schedule;
  if (schedule.type === "weekdays" && schedule.days.length === 0) schedule = { type: "daily" };
  if (schedule.type === "per_week") schedule = { type: "per_week", times: Math.min(7, Math.max(1, Math.round(schedule.times) || 1)) };
  return {
    name: d.name.trim(),
    category: d.category || null,
    kind: d.kind,
    target:
      d.kind === "slots" ? Math.max(1, slots.length)
      : d.kind === "duration" ? Math.min(600, Math.max(1, Math.round(d.target) || 20))
      : Math.min(99, Math.max(1, Math.round(d.target) || 1)),
    slots: d.kind === "slots" ? slots : [],
    schedule,
    ...(d.start_date !== undefined ? { start_date: d.start_date } : {}),
  };
}

export function createHabit(d: HabitDraft): Habit {
  const clean = cleanDraft(d);
  const last = store.all("habit").reduce((m, h) => Math.max(m, h.order), 0);
  return store.create("habit", newHabit({ ...clean, order: last + 1 }));
}

export function updateHabit(id: string, d: HabitDraft) {
  store.update("habit", id, cleanDraft(d));
}

export function setArchived(id: string, archived: boolean) {
  store.update("habit", id, { archived });
}

/** Move a habit one place up (-1) or down (+1) among the active habits. */
export function moveHabit(id: string, dir: -1 | 1) {
  const list = store.all("habit").filter((h) => !h.archived).sort((a, b) => a.order - b.order);
  const i = list.findIndex((h) => h.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  const reordered = [...list];
  [reordered[i], reordered[j]] = [reordered[j]!, reordered[i]!];
  store.batch(() => {
    reordered.forEach((h, n) => {
      if (h.order !== n + 1) store.update("habit", h.id, { order: n + 1 });
    });
  });
}

/** One quick log: +1 for counters, the next open slot for slot habits, "How long?" for takes-time habits. */
export function quickLog(h: Habit) {
  if (h.kind === "duration") {
    openDurationLog(h);
    return;
  }
  if (h.kind === "slots") {
    const done = slotsLogged(store.all("habit_log"), h.id, today());
    const next = habitOn(h, today()).slots.find((s) => !done.has(s));
    if (next) logHabit(h, next);
    return;
  }
  logHabit(h);
}

/** Log or unlog one slot. */
export function toggleSlot(h: Habit, slot: string) {
  const done = slotsLogged(store.all("habit_log"), h.id, today());
  if (done.has(slot)) unlogHabit(h, slot);
  else logHabit(h, slot);
}

// ---------- Reminder settings ----------

export function habitReminders(habitId: string): ReminderRule[] {
  return store.all("reminder").filter((r) => r.target_type === "habit" && r.target === habitId) as ReminderRule[];
}

/** The habit's interval rule (counters), slot rule (slot habits) or daily rule (takes time), if any. */
export function habitRule(h: Pick<Habit, "id" | "kind">): ReminderRule | undefined {
  const kind = h.kind === "counter" ? "interval" : h.kind === "duration" ? "daily" : "slot_follow_up";
  return habitReminders(h.id).find((r) => r.kind === kind);
}

export const DEFAULT_DAILY_TIME = "19:00";

/**
 * The single daily reminder of a "takes time" habit: `time` (HH:MM) sets it, null removes it.
 * Stored as a reminder with kind "daily" and the time in window_start.
 */
export function setDailyReminder(h: Pick<Habit, "id" | "kind">, time: string | null) {
  const existing = habitRule(h);
  if (!time) {
    if (existing) store.remove("reminder", existing.id);
    return;
  }
  if (existing) {
    if (existing.window_start !== time) store.update("reminder", existing.id, { window_start: time, snoozed_until: null } as Partial<ReminderRule>);
    return;
  }
  const rule: Omit<ReminderRule, "updated_at"> = {
    id: newId(), deleted: false, target_type: "habit", target: h.id, kind: "daily", offset: null, time: null,
    window_start: time, window_end: null, repeat_until_done: false, quiet_in_meetings: false, snoozed_until: null,
  };
  store.create("reminder", rule);
}

/** Turn the habit's reminder on with sensible defaults, or off (removes the rule). */
export function setHabitReminderOn(h: Habit, on: boolean) {
  const existing = habitRule(h);
  if (!on) {
    if (existing) store.remove("reminder", existing.id);
    return;
  }
  if (existing) return;
  if (h.kind === "duration") {
    setDailyReminder(h, DEFAULT_DAILY_TIME);
    return;
  }
  const counter = h.kind === "counter";
  const rule: Omit<ReminderRule, "updated_at"> = {
    id: newId(),
    deleted: false,
    target_type: "habit",
    target: h.id,
    kind: counter ? "interval" : "slot_follow_up",
    offset: counter ? DEFAULT_INTERVAL : null,
    time: null,
    window_start: counter ? DEFAULT_WINDOW.start : null,
    window_end: counter ? DEFAULT_WINDOW.end : null,
    repeat_until_done: false,
    quiet_in_meetings: false,
    skip_after_log: true,
    stop_when_met: true,
    snoozed_until: null,
  };
  store.create("reminder", rule);
}

export function updateRule(id: string, fields: Partial<ReminderRule>) {
  store.update("reminder", id, fields);
}
