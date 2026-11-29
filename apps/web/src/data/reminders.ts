// Reminder engine for the web client. While the app is open it plans upcoming fires from synced
// data (planReminders in @hours/shared), sets a timer for the next one, and when it fires shows a
// system notification (if allowed) and adds it to the list of due reminders. The ambient screen
// shows due reminders as a quiet line instead of a notification.
//
// Native shells (Tauri, Android) should schedule from planReminders directly; this file only covers
// the browser while a tab is open.

import { useEffect, useSyncExternalStore } from "react";
import {
  SNOOZE_MINUTES, hiddenWithProject, meetingCounts, planReminders, reviewPlan, stillDue,
  type PlannedReminder, type ReminderAction, type ReminderRule,
} from "@hours/shared";
import { logHabit, settings, toggleDone } from "./actions.ts";
import { store } from "./store.ts";
import { notificationsPaused } from "./devicePrefs.ts";
import { requestNotificationPermission as nativeRequestPermission, shell } from "../native/bridge.ts";

const MIN = 60_000;
/** How far ahead each plan looks. Re-planned well before it runs out. */
const HORIZON = 6 * 60 * MIN;
/** Longest a single timer waits before re-planning (catches clock changes and sleep). */
const MAX_WAIT = 5 * MIN;
/** Due reminders older than this drop off the list. */
const DUE_TTL = 3 * 60 * MIN;
/** Fires older than this after a long sleep are listed but not notified. */
const NOTIFY_GRACE = 10 * MIN;

type Listener = () => void;

let running = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let replanTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribe: (() => void) | null = null;
let lastChecked = Date.now();
const fired = new Set<string>();
let due: PlannedReminder[] = [];
let upcoming: PlannedReminder[] = [];
let quietViews = 0;
const listeners = new Set<Listener>();

function emit() {
  for (const l of listeners) l();
}

function subscribe(l: Listener) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

function plan(from: number, to: number): PlannedReminder[] {
  const projects = store.map("project");
  return planReminders({
    from,
    to,
    reminders: store.all("reminder") as ReminderRule[],
    // Open tasks left in a finished project are hidden with it, reminders included.
    tasks: store.all("task").filter((t) => !hiddenWithProject(t, projects)),
    habits: store.all("habit"),
    logs: store.all("habit_log"),
    // Declined meetings don't make interval reminders quiet, nor do series hidden from Hours.
    events: store.all("event").filter((e) => meetingCounts(e.response_status)),
    hidden: settings(),
    links: store.all("meeting_link"),
    quietHours: settings().quiet_hours,
    review: reviewPlan(settings(), store.all("day_close")),
  });
}

function closedDates(): string[] {
  return store.all("day_close").map((c) => c.date);
}

/** Where a tapped notification leads: the daily review opens that day's review, the rest open Hours. */
export function reminderPath(f: PlannedReminder): string | null {
  if (f.target_type !== "review") return null;
  // Reviewed already (on any device): a late or repeated notification does not reopen it.
  return closedDates().includes(f.target) ? null : `/close?date=${f.target}`;
}

/** Client-side navigation from outside React (wouter follows pushState plus popstate). */
function openPath(path: string) {
  if (location.pathname + location.search === path) return;
  history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}

/** Fire everything that came due since the last check, then wait for the next one. */
function tick() {
  timer = null;
  if (!running) return;
  const now = Date.now();
  if (store.loaded) {
    const fresh = plan(lastChecked, now).filter((f) => !fired.has(f.key));
    lastChecked = now;
    // After a long sleep several fires of one reminder may be due; keep only the latest of each.
    const latest = new Map<string, PlannedReminder>();
    for (const f of fresh) latest.set(f.reminder, f);
    for (const f of latest.values()) fire(f, now - f.at <= NOTIFY_GRACE);
    for (const f of fresh) fired.add(f.key);
    prune(now);
    upcoming = plan(now, now + HORIZON);
    emit();
  }
  const next = upcoming[0];
  const wait = next ? Math.min(Math.max(next.at - Date.now(), 250), MAX_WAIT) : MAX_WAIT;
  timer = setTimeout(tick, wait);
}

function fire(f: PlannedReminder, notifyNow: boolean) {
  due = [...due.filter((d) => d.reminder !== f.reminder), f];
  // Paused on this device: still listed (the ambient screen shows it quietly), never notified.
  if (notifyNow && quietViews === 0 && !notificationsPaused()) void notify(f);
}

/** Drop due reminders that no longer ask for anything, and old ones. */
function prune(now = Date.now()) {
  const tasks = store.all("task");
  const habits = store.all("habit");
  const logs = store.all("habit_log");
  const closed = closedDates();
  const next = due.filter((f) => now - f.at < DUE_TTL && stillDue(f, tasks, habits, logs, undefined, closed));
  if (next.length !== due.length) due = next;
  if (fired.size > 2000) fired.clear();
}

/** Data changed: re-plan soon (debounced), so a log or a new reminder takes effect at once. */
function onStoreChange() {
  if (replanTimer) return;
  replanTimer = setTimeout(() => {
    replanTimer = null;
    if (!running) return;
    prune();
    if (timer) clearTimeout(timer);
    tick();
  }, 300);
}

function onVisible() {
  if (document.visibilityState === "visible") onStoreChange();
}

/**
 * Start planning and firing reminders while the app is open. Safe to call more than once;
 * returns a function that stops it.
 */
export function startReminders(): () => void {
  running++;
  if (running === 1) {
    lastChecked = Date.now();
    unsubscribe = store.subscribe(onStoreChange);
    document.addEventListener("visibilitychange", onVisible);
    navigator.serviceWorker?.addEventListener?.("message", onWorkerMessage);
    tick();
  }
  return () => {
    running = Math.max(0, running - 1);
    if (running) return;
    if (timer) clearTimeout(timer);
    if (replanTimer) clearTimeout(replanTimer);
    timer = replanTimer = null;
    unsubscribe?.();
    unsubscribe = null;
    document.removeEventListener("visibilitychange", onVisible);
    navigator.serviceWorker?.removeEventListener?.("message", onWorkerMessage);
  };
}

// ---------- Acting on a reminder ----------

/** Carry out a reminder action: +1, Took it, Done, Snooze 30 min, or just dismiss it. */
export function actOnReminder(f: PlannedReminder, action: ReminderAction | "dismiss") {
  if (action === "plus_one" || action === "took_it") {
    const h = store.get("habit", f.target);
    if (h && h.kind !== "duration") logHabit(h, f.slot);
  } else if (action === "done") {
    const t = store.get("task", f.target);
    if (t && !t.completed_at) toggleDone(t);
  } else if (action === "snooze") {
    store.update("reminder", f.reminder, { snoozed_until: new Date(Date.now() + SNOOZE_MINUTES * MIN).toISOString() } as Partial<ReminderRule>);
  }
  due = due.filter((d) => d.key !== f.key);
  emit();
}

export const ACTION_LABELS: Record<ReminderAction, string> = {
  plus_one: "+1",
  took_it: "Took it",
  done: "Done",
  snooze: "Snooze 30 min",
};

// ---------- Notifications ----------

export type NotifyPermission = NotificationPermission | "unsupported";

const NATIVE_KEY = "hours.notify.native";

/** In the Android app the permission is Android's, not the WebView's; remember what it said. */
function nativePermission(): NotifyPermission {
  try {
    const v = localStorage.getItem(NATIVE_KEY);
    return v === "granted" || v === "denied" ? v : "default";
  } catch {
    return "default";
  }
}

export function notificationPermission(): NotifyPermission {
  if (shell() === "android") return nativePermission();
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

const ASKED_KEY = "hours.notify.asked";

/** Whether the quiet in-app prompt was already answered or dismissed on this device. */
export function permissionAsked(): boolean {
  try {
    return localStorage.getItem(ASKED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markPermissionAsked() {
  try {
    localStorage.setItem(ASKED_KEY, "1");
  } catch {
    /* storage unavailable */
  }
  emit();
}

/** Ask for notification permission. Call only from a user gesture (a button in a quiet prompt). */
export async function requestNotificationPermission(): Promise<NotifyPermission> {
  markPermissionAsked();
  if (shell() === "android") {
    // Android 13+ asks once for the app; alarms then show every reminder natively.
    const granted = await nativeRequestPermission().catch(() => false);
    try {
      localStorage.setItem(NATIVE_KEY, granted ? "granted" : "denied");
    } catch {
      /* storage unavailable */
    }
    emit();
    return granted ? "granted" : "denied";
  }
  if (typeof Notification === "undefined") return "unsupported";
  const result = await Notification.requestPermission();
  emit();
  return result;
}

async function notify(f: PlannedReminder) {
  // The Android app shows reminders through native alarms (they work with the app closed too).
  if (shell() === "android") return;
  if (notificationPermission() !== "granted") return;
  const options = { body: f.body, tag: f.key, data: { key: f.key }, silent: false };
  try {
    // A service worker can show buttons on the notification; plain notifications cannot.
    const reg = navigator.serviceWorker?.controller ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) {
      await reg.showNotification(f.title, {
        ...options,
        actions: f.actions.map((a) => ({ action: a, title: ACTION_LABELS[a] })),
      } as NotificationOptions);
      return;
    }
    const n = new Notification(f.title, options);
    n.onclick = () => {
      window.focus();
      n.close();
      const path = reminderPath(f);
      if (path) openPath(path);
    };
  } catch {
    /* notifications blocked or unavailable; the reminder is still listed in the app */
  }
}

/**
 * A service worker that handles `notificationclick` can post
 * `{ type: "hours-reminder", key, action }` back to the page to run the action here.
 */
function onWorkerMessage(e: MessageEvent) {
  const d = e.data as { type?: string; key?: string; action?: string } | null;
  if (!d || d.type !== "hours-reminder" || !d.key) return;
  const f = due.find((x) => x.key === d.key);
  if (!f) return;
  const path = reminderPath(f);
  if (path && (!d.action || d.action === "dismiss" || d.action === "open")) {
    openPath(path);
    return;
  }
  const action = (d.action && d.action in ACTION_LABELS ? d.action : "dismiss") as ReminderAction | "dismiss";
  if (action !== "dismiss") actOnReminder(f, action);
}

// ---------- Hooks ----------

const getDue = () => due;
const getUpcoming = () => upcoming;
const getPermission = () => `${notificationPermission()}:${permissionAsked() ? 1 : 0}`;

/**
 * Reminders that have fired and still ask for something, oldest first.
 * With `quiet`, system notifications are held back while the calling view is shown
 * (the ambient screen shows reminders as a line of text instead).
 */
export function useDueReminders(opts: { quiet?: boolean } = {}): PlannedReminder[] {
  const { quiet = false } = opts;
  useEffect(() => {
    if (!quiet) return;
    quietViews++;
    return () => {
      quietViews--;
    };
  }, [quiet]);
  return useSyncExternalStore(subscribe, getDue);
}

/** Planned fires in the next few hours (for "Next nudge at 3:30 pm"). */
export function useUpcomingReminders(): PlannedReminder[] {
  return useSyncExternalStore(subscribe, getUpcoming);
}

export function useNotificationPermission(): { permission: NotifyPermission; asked: boolean } {
  const v = useSyncExternalStore(subscribe, getPermission);
  const [permission, asked] = v.split(":") as [NotifyPermission, string];
  return { permission, asked: asked === "1" };
}

/** Next planned fire for a habit or task, from a fresh plan (works before the engine starts). */
export function nextFireFor(target: string, now = Date.now()): PlannedReminder | undefined {
  return plan(now, now + 24 * 60 * MIN).find((f) => f.target === target);
}
