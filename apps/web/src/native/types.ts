// Types shared by the web app and the native shells (apps/desktop, apps/android).
// Keep in step with apps/android/.../widget/Snapshot.kt and reminders/Reminders.kt.

export type NativeShell = "tauri" | "android" | "dream" | "web";

/** A button on a reminder notification. Android shows at most three. */
export type ReminderAction = "plus_one" | "took_it" | "done" | "snooze";

/** One reminder to schedule as an exact alarm on this device. */
export interface NativeReminder {
  /** Stable id, for example `${taskId}:${atIso}`. Scheduling replaces the whole list each time. */
  id: string;
  /** Epoch milliseconds. Reminders in the past are dropped. */
  at: number;
  title: string;
  body?: string;
  /** Buttons to show; default ["done", "snooze"]. */
  actions?: ReminderAction[];
  /** Returned unchanged with any action, e.g. { taskId } or { habitId, slot }. */
  data?: Record<string, unknown>;
}

/**
 * Something the person did outside the web app: a notification button or a widget tap.
 * "snooze" has already been rescheduled natively (30 minutes); it is reported for bookkeeping.
 */
export interface NativeAction {
  id: string;
  type: ReminderAction | string;
  source: "notification" | "widget";
  /** Epoch ms when it happened. */
  at: number;
  reminderId?: string;
  taskId?: string;
  habitId?: string;
  data?: Record<string, unknown>;
}

/** Category colour for widgets: a known key ("work", "personal"), or explicit light/dark hex. */
export interface WidgetTint {
  category?: string;
  colour?: string;
  colourDark?: string;
}

export interface WidgetAgendaItem extends WidgetTint {
  id: string;
  title: string;
  /** "3:30", or "any" for anytime tasks. */
  time: string;
  /** Epoch ms of the start, used to show "in 1 h 16 m". */
  startsAt?: number;
  /** Second line for the next item, e.g. the project name. */
  subtitle?: string;
  done?: boolean;
  /** The next thing; drawn larger, italic, in its category colour. */
  next?: boolean;
}

export interface WidgetHabit extends WidgetTint {
  id: string;
  name: string;
  kind: "counter" | "slots" | "weekly";
  /** Logged today (or this week for weekly). */
  done: number;
  /** Dots are drawn when target is 1..8; otherwise `label` or "done of target". */
  target: number;
  /** e.g. "12 days" for a streak-only habit. */
  label?: string;
}

/** Everything the home-screen widgets draw. Push a new one whenever today's data changes. */
export interface WidgetSnapshot {
  /** Local date YYYY-MM-DD this snapshot describes; widgets ask to open the app when it is stale. */
  date: string;
  /** "Friday" */
  dayName: string;
  /** "27 Nov" */
  dateLabel: string;
  /** The day summarised as a sentence (Today widget). */
  sentence?: string;
  done: number;
  total: number;
  /** In display order; a handful of items is enough. */
  agenda: WidgetAgendaItem[];
  /** "1 more anytime · 4 done earlier" */
  agendaMore?: string;
  next?: (WidgetTint & { title: string; time: string; startsAt?: number; then?: string }) | null;
  /** Day line: positions are fractions of the visible day, 0..1. */
  dayLine?: { now: number; blocks: (WidgetTint & { start: number; end: number })[] };
  habits: WidgetHabit[];
}

export interface AmbientPrefs {
  startOnLaunch?: boolean;
  startOnCharge?: boolean;
}

export interface SpeechResult {
  text: string;
  alternatives: string[];
}
