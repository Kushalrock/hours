// Entity shapes shared by every client and the server.
// Every syncable record carries id (ULID), updated_at (HLC string) and deleted (soft delete).

/** Local calendar date, `YYYY-MM-DD`. */
export type DateStr = string;
/** Local wall-clock time, `HH:MM` (24 h). */
export type TimeStr = string;
/** Hybrid logical clock value, see hlc.ts. Sortable as a string. */
export type HLC = string;

export interface SyncBase {
  id: string;
  updated_at: HLC;
  deleted: boolean;
}

export type SyncMode = "two_way" | "from_google" | "to_google" | "off";
export type TriState = "on" | "off" | "inherit";
export type Priority = "none" | "low" | "medium" | "high";

export interface WorkingHours {
  /** 0 = Sunday … 6 = Saturday */
  days: number[];
  start: TimeStr;
  end: TimeStr;
}

export interface CalendarAccount extends SyncBase {
  google_email: string;
}

export interface Calendar extends SyncBase {
  account: string;
  google_id: string;
  name: string;
  colour: string;
  sync_mode: SyncMode;
  visible: boolean;
  /** Category that owns this calendar (at most one). Its events take the category's colour and hours. */
  category: string | null;
}

export interface Category extends SyncBase {
  name: string;
  /** Colour key or hex. Keys `work` / `personal` resolve through the active theme. */
  colour: string;
  /** One of the calendars this category owns (Calendar.category === id); must be two_way or to_google. */
  default_calendar: string | null;
  sync_tasks: TriState;
  working_hours: WorkingHours | null;
  quiet_weekends: boolean;
  order: number;
  /** Retired. Hidden from filter pills, pickers and Today; its hours stay in Review. */
  archived: boolean;
  /** When it was retired (ISO). Null or missing for categories archived before retiring existed. */
  retired_at?: string | null;
}

export interface Project extends SyncBase {
  name: string;
  category: string | null;
  calendar_override: string | null;
  sync_tasks: TriState;
  due_date: DateStr | null;
  notes: string;
  order: number;
  /** Finished. The flag kept its old name so earlier data keeps working. */
  archived: boolean;
  /** When it was finished (ISO). Null or missing for projects archived before finishing existed. */
  finished_at?: string | null;
}

export interface Task extends SyncBase {
  title: string;
  notes: string;
  /** Explicitly parked. Only meaningful when date and week are empty. */
  someday: boolean;
  /** Monday of the week for "this week" tasks with no day. */
  week: DateStr | null;
  date: DateStr | null;
  start_time: TimeStr | null;
  due_time: TimeStr | null;
  /**
   * Zone `date`/`start_time`/`due_time` are in (IANA). Timed tasks get the zone of the device they
   * were created on and shift with it when you travel (4 pm in Kolkata shows as 7:30 pm in Tokyo).
   * Null means floating: the same clock time wherever you are.
   */
  time_zone?: string | null;
  /** Minutes. */
  duration: number | null;
  project: string | null;
  category: string | null;
  priority: Priority;
  tags: string[];
  sync_to_calendar: TriState;
  calendar: string | null;
  google_event_id: string | null;
  /** RFC 5545 RRULE body, e.g. `FREQ=WEEKLY;BYDAY=MO`. `X-AFTER-DONE` marks "every N days after done". */
  recurrence: string | null;
  completed_at: string | null;
  carried_over_from: DateStr | null;
  order: number;
  /**
   * A "takes time" habit this task was planned for (Find time on Today). Completing the task logs
   * the habit with the task's duration; un-completing removes that log. Absent on older records.
   */
  habit?: string | null;
  /** Recurring tasks: when it is paused (always mode "pause"). Carried to the next occurrence. */
  breaks?: Break[];
  /** What the last breather did with it, offered again next time. */
  breather_choice?: BreakChoice | null;
}

export interface Subtask extends SyncBase {
  task: string;
  title: string;
  done: boolean;
  order: number;
}

/**
 * - relative / absolute: task reminders.
 * - interval: counter habits, every `offset` minutes inside window_start..window_end.
 * - slot_follow_up: slot habits, at each slot (plus an optional follow-up `offset` minutes later).
 * - daily: "takes time" habits, one nudge a day at `window_start` (`HH:MM`, wall clock), skipped
 *   once the day's minutes are met. `offset`, `time` and `window_end` are unused.
 */
export type ReminderKind = "relative" | "absolute" | "interval" | "slot_follow_up" | "daily";

export interface Reminder extends SyncBase {
  target_type: "task" | "habit";
  target: string;
  kind: ReminderKind;
  /** Minutes before start (relative), minutes between (interval) or minutes after slot (follow-up). */
  offset: number | null;
  /** ISO datetime for absolute reminders. */
  time: string | null;
  /** Interval window start; for "daily" reminders, the time of day it fires. */
  window_start: TimeStr | null;
  window_end: TimeStr | null;
  repeat_until_done: boolean;
  quiet_in_meetings: boolean;
}

export interface MeetingLink extends SyncBase {
  /** A single meeting. Empty when the link covers a whole series or a title. */
  google_event_id: string;
  calendar: string;
  /** The project. Empty on a single-meeting link that keeps this one meeting out of its series' project. */
  project: string;
  /** Google `recurringEventId`: links every meeting in the series, including moved ones and future weeks. */
  series_id?: string | null;
  /** Links every meeting on `calendar` with exactly this title (repeating meetings that aren't a Google series). */
  match_title?: string | null;
}

/** Google event mirrored into Hours (read-only unless Hours created it). */
export interface CalendarEvent extends SyncBase {
  calendar: string;
  google_event_id: string;
  title: string;
  /** First day. */
  date: DateStr;
  /** Last day for events that run past midnight or span several days; null means the same day as `date`. */
  end_date: DateStr | null;
  start_time: TimeStr | null;
  /** End time on `end_date` (or on `date` when end_date is null). */
  end_time: TimeStr | null;
  all_day: boolean;
  owned_by_hours: boolean;
  /** Exact start and end instants (ISO, UTC) of timed events. Each device shows them in its own time zone. */
  start_at?: string | null;
  end_at?: string | null;
  /** Google `recurringEventId` for meetings that belong to a series. */
  recurring_event_id?: string | null;
  /**
   * Your answer to the invitation: accepted meetings count as attended unless the daily review says
   * otherwise; declined ones are hidden and never count. Null for events with no guests (your own).
   */
  response_status?: "accepted" | "declined" | "tentative" | "needsAction" | null;
}

export type HabitSchedule =
  | { type: "daily" }
  | { type: "weekdays"; days: number[] }
  | { type: "per_week"; times: number };

/**
 * - counter: logged by taps; `target` taps a day.
 * - slots: logged at set times (`slots`).
 * - duration ("takes time"): logged in minutes; `target` is the daily minimum in minutes.
 */
export type HabitKind = "counter" | "slots" | "duration";

/** What a break asks of a habit. Only the fields that differ from usual are set. */
export interface BreakChoice {
  /** "keep" appears only in remembered choices, never in a break. */
  mode: "keep" | "pause" | "lighter";
  /** Lighter taps or minutes a day. */
  target?: number;
  /** The set times kept. */
  slots?: TimeStr[];
  /** Fewer days, or fewer times a week. */
  schedule?: HabitSchedule;
}

/** Days when a habit or recurring task is paused or asks for less. See breaks.ts. */
export interface Break extends BreakChoice {
  id: string;
  mode: "pause" | "lighter";
  from: DateStr;
  /** Last day, inclusive. Null: until ended by hand. */
  to: DateStr | null;
  /** The breather that made it, or null for a break on this one habit or task. */
  breather: string | null;
}

export interface Habit extends SyncBase {
  name: string;
  category: string | null;
  kind: HabitKind;
  /** Taps a day (counter), number of slots (slots) or minutes a day (duration). */
  target: number;
  slots: TimeStr[];
  schedule: HabitSchedule;
  order: number;
  archived: boolean;
  /** First day the habit counts (shown, asked about, streaks). Null/missing: the day it was created. */
  start_date?: DateStr | null;
  /** Past, current and planned breaks. Past ones stay, so history keeps its own targets. */
  breaks?: Break[];
  /** What the last breather did with it, offered again next time. */
  breather_choice?: BreakChoice | null;
}

export interface HabitLog extends SyncBase {
  habit: string;
  logged_at: string;
  date: DateStr;
  count: number;
  slot: TimeStr | null;
  /**
   * Minutes spent ("takes time" habits). Count stays 1. Absent on older logs and on other kinds,
   * which then count as 0 minutes.
   */
  minutes?: number | null;
  /** Task whose completion made this log (a Find time block), so un-completing removes it. */
  task?: string | null;
}

export interface TimeEntry extends SyncBase {
  task: string | null;
  project: string | null;
  category: string | null;
  /** ISO datetimes. */
  start: string;
  end: string | null;
  source: "planned" | "timer" | "added";
  reviewed: boolean;
  /** For planned/added entries without a task. */
  label: string | null;
  /** Planned block marked as not happened in Close the day. */
  skipped: boolean;
}

export interface DayClose extends SyncBase {
  date: DateStr;
  closed_at: string;
}

export interface EntryPointRule {
  entry: "command_bar" | "add_bar" | "quick_add" | "widget" | "voice";
  days: number[];
  start: TimeStr;
  end: TimeStr;
  category: string | null;
  project: string | null;
}

/** One per user; id is always "settings". */
export interface Settings extends SyncBase {
  default_calendar: string | null;
  default_category: string | null;
  default_project: string | null;
  undated_goes_to: "inbox" | "today";
  default_duration: number;
  default_reminder: number | null;
  sync_new_tasks: boolean;
  entry_point_rules: EntryPointRule[];
  quiet_hours: { start: TimeStr; end: TimeStr } | null;
  completed_event: "mark_done" | "delete";
  ai_enabled: boolean;
  ai_privacy: "totals" | "titles" | "titles_notes";
  ai_models: { quick: string; planning: string; fallbacks: string[] };
  /** Show the floating assistant button on every screen (when the assistant is on). Unset means on. */
  ai_bubble?: boolean;
  close_day_prompt: "every_evening" | "when_off" | "never";
  /** Daily review notification time, `HH:MM` (default 23:00). */
  review_time?: string;
  /** When the daily review corrects a task's time, also move its Google event (two-way / to-Google calendars). */
  review_updates_calendar?: boolean;
  /**
   * Time zone of the device you last actively used (IANA name). Tasks keep wall-clock times; this is
   * the zone they are written to Google in, so they follow you when you travel. Null until first set.
   */
  time_zone?: string | null;
  summaries: { morning: boolean; evening: boolean; sunday_review: boolean };
  /** The latest breather. Over once `to` has passed; null when ended by hand. */
  breather?: { id: string; from: DateStr; to: DateStr | null } | null;
  /**
   * Google series (`recurringEventId`) hidden from Hours: their meetings no longer show or count.
   * Only Hours changes; the meetings stay in Google.
   */
  hidden_series?: string[];
  /** Meetings hidden from Hours by exact title on one calendar (repeating meetings that aren't a series). */
  hidden_titles?: { calendar: string; title: string }[];
}

export interface EntityMap {
  calendar_account: CalendarAccount;
  calendar: Calendar;
  category: Category;
  project: Project;
  task: Task;
  subtask: Subtask;
  reminder: Reminder;
  meeting_link: MeetingLink;
  event: CalendarEvent;
  habit: Habit;
  habit_log: HabitLog;
  time_entry: TimeEntry;
  day_close: DayClose;
  settings: Settings;
}

export type EntityName = keyof EntityMap;

export const ENTITY_NAMES: EntityName[] = [
  "calendar_account",
  "calendar",
  "category",
  "project",
  "task",
  "subtask",
  "reminder",
  "meeting_link",
  "event",
  "habit",
  "habit_log",
  "time_entry",
  "day_close",
  "settings",
];

/** Entities only the server writes (clients treat them as read-only). */
export const SERVER_OWNED: EntityName[] = ["calendar_account", "calendar", "event"];
