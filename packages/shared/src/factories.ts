// Record factories with brief defaults.

import { ulid } from "ulid";
import type { Category, Habit, Project, Settings, Subtask, Task, TimeEntry } from "./types.ts";

export const newId = (): string => ulid();

type Base = "id" | "updated_at" | "deleted";

export function newTask(p: Partial<Task> & { title: string }): Omit<Task, "updated_at"> {
  return {
    id: newId(),
    deleted: false,
    notes: "",
    someday: false,
    week: null,
    date: null,
    start_time: null,
    due_time: null,
    duration: null,
    project: null,
    category: null,
    priority: "none",
    tags: [],
    sync_to_calendar: "inherit",
    calendar: null,
    google_event_id: null,
    recurrence: null,
    completed_at: null,
    carried_over_from: null,
    order: Date.now(),
    ...p,
  };
}

export function newCategory(p: Partial<Category> & { name: string }): Omit<Category, "updated_at"> {
  return {
    id: newId(),
    deleted: false,
    colour: "work",
    default_calendar: null,
    sync_tasks: "inherit",
    working_hours: null,
    quiet_weekends: false,
    order: Date.now(),
    archived: false,
    ...p,
  };
}

export function newProject(p: Partial<Project> & { name: string }): Omit<Project, "updated_at"> {
  return {
    id: newId(),
    deleted: false,
    category: null,
    calendar_override: null,
    sync_tasks: "inherit",
    due_date: null,
    notes: "",
    order: Date.now(),
    archived: false,
    ...p,
  };
}

export function newSubtask(p: Partial<Subtask> & { task: string; title: string }): Omit<Subtask, "updated_at"> {
  return { id: newId(), deleted: false, done: false, order: Date.now(), ...p };
}

export function newHabit(p: Partial<Habit> & { name: string }): Omit<Habit, "updated_at"> {
  return {
    id: newId(),
    deleted: false,
    category: null,
    kind: "counter",
    target: 1,
    slots: [],
    schedule: { type: "daily" },
    order: Date.now(),
    archived: false,
    ...p,
  };
}

export function newTimeEntry(p: Partial<TimeEntry> & { start: string }): Omit<TimeEntry, "updated_at"> {
  return {
    id: newId(),
    deleted: false,
    task: null,
    project: null,
    category: null,
    end: null,
    source: "timer",
    reviewed: false,
    label: null,
    skipped: false,
    ...p,
  };
}

export const SETTINGS_ID = "settings";

/** Free OpenRouter models used until the person picks their own (both support tool calling). */
export const DEFAULT_AI_MODEL = "nvidia/nemotron-3.5-super-vl:free";
export const DEFAULT_AI_FALLBACK = "nvidia/nemotron-3.5-lightning:free";

export function defaultSettings(): Omit<Settings, "updated_at"> {
  return {
    id: SETTINGS_ID,
    deleted: false,
    default_calendar: null,
    default_category: null,
    default_project: null,
    undated_goes_to: "inbox",
    default_duration: 30,
    default_reminder: 15,
    sync_new_tasks: false,
    entry_point_rules: [],
    quiet_hours: null,
    completed_event: "mark_done",
    ai_enabled: false,
    ai_privacy: "totals",
    ai_models: { quick: DEFAULT_AI_MODEL, planning: DEFAULT_AI_MODEL, fallbacks: [DEFAULT_AI_FALLBACK] },
    close_day_prompt: "every_evening",
    review_time: "23:00",
    review_updates_calendar: true,
    time_zone: null,
    summaries: { morning: false, evening: false, sunday_review: false },
  };
}

export type NewRecord<T> = Omit<T, Base> & Partial<Pick<T & { id: string; deleted: boolean }, "id" | "deleted">>;
