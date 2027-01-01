// Connects the web app to the desktop (Tauri) and Android (Capacitor) shells. Every call is a no-op
// in a plain browser, so this is safe to mount everywhere.

import { useEffect } from "react";
import {
  countOn, dayName, minutesOn, minutesTarget, daySentence, formatTime, habitOn, isScheduledOn, nowMinutes, slotsLogged, timeFromMinutes, toDateStr,
  type DayItem,
} from "@hours/shared";
import {
  onNativeAction, onOpenCommandBar, scheduleNativeReminders, setNotificationsPaused, shell, updateWidgets,
  type NativeReminder, type WidgetSnapshot,
} from "../native/bridge.ts";
import { logHabit, toggleDone } from "../data/actions.ts";
import { buildDay, markPastEvents } from "../data/day.ts";
import { useUpcomingReminders } from "../data/reminders.ts";
import { usePausedUntil } from "../data/devicePrefs.ts";
import { useZoneWatch } from "../data/timezone.ts";
import { store, useStoreVersion } from "../data/store.ts";
import { openQuickAdd } from "../components/QuickAddSheet.tsx";
import { useTheme } from "../theme/theme.tsx";
import { useUI } from "./ui.tsx";

const NATIVE_ACTIONS = { plus_one: "plus_one", took_it: "took_it", done: "done", snooze: "snooze" } as const;

function widgetSnapshot(colour: (c: string | null | undefined) => string): WidgetSnapshot {
  const now = new Date();
  const day = toDateStr(now);
  const nowMin = nowMinutes(now);
  const items = markPastEvents(buildDay(day), nowMin);
  // A meeting that has ended is behind you for the sentence, but it is not shown as done.
  const sentenceItems: DayItem[] = items.map((i) => ({ id: i.id, title: i.title, start: i.start, category: i.colour, done: i.done || !!i.past, kind: i.kind }));
  const next = items.find((i) => !i.done && !i.past && i.start != null && i.end! > nowMin);
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const at = (m: number) => startOfDay.getTime() + m * 60_000;
  const from = 7 * 60;
  const to = 23 * 60;
  const frac = (m: number) => Math.min(1, Math.max(0, (m - from) / (to - from)));
  const logs = store.all("habit_log");
  const open = items.filter((i) => !i.done && !i.past);
  const shown = open.slice(0, 6);
  const doneCount = items.filter((i) => i.done || i.past).length;
  return {
    date: day,
    dayName: dayName(day),
    dateLabel: `${now.getDate()} ${now.toLocaleDateString("en-GB", { month: "short" })}`,
    sentence: daySentence(sentenceItems, nowMin).map((s) => s.text).join(""),
    done: doneCount,
    total: items.length,
    agenda: shown.map((i) => ({
      id: i.id,
      title: i.title,
      time: i.start != null ? formatTime(timeFromMinutes(i.start)) : "any",
      startsAt: i.start != null ? at(i.start) : undefined,
      subtitle: i.projectName ?? undefined,
      next: i.id === next?.id,
      colour: i.colour ? colour(i.colour) : undefined,
      category: i.category ?? undefined,
    })),
    agendaMore: [open.length > shown.length ? `${open.length - shown.length} more` : "", doneCount ? `${doneCount} done earlier` : ""].filter(Boolean).join(" · ") || undefined,
    next: next
      ? { title: next.title, time: formatTime(timeFromMinutes(next.start!)), startsAt: at(next.start!), then: items.find((i) => i.start != null && i.start > next.start! && !i.done)?.title, colour: next.colour ? colour(next.colour) : undefined }
      : null,
    dayLine: {
      now: frac(nowMin),
      blocks: items.filter((i) => i.start != null).map((i) => ({ start: frac(i.start!), end: frac(i.end!), colour: i.colour ? colour(i.colour) : undefined })),
    },
    habits: store
      .all("habit")
      .filter((h) => !h.archived && isScheduledOn(h, day))
      .sort((a, b) => a.order - b.order)
      .map((h) => habitOn(h, day))
      .map((h) => {
        const tint = h.category ? colour(store.get("category", h.category)?.colour) : undefined;
        if (h.kind === "duration") {
          // Minutes need the "How long?" picker, so the row shows progress as text (target 0) and a
          // tap opens the app instead of queueing a +1.
          const m = minutesOn(logs, h.id, day);
          const target = minutesTarget(h);
          return { id: h.id, name: h.name, kind: "counter" as const, done: 0, target: 0, label: m >= target ? `${m} min, done` : m > 0 ? `${m} of ${target} min` : `${target} min`, colour: tint };
        }
        return {
          id: h.id,
          name: h.name,
          kind: h.schedule.type === "per_week" ? ("weekly" as const) : h.kind,
          done: h.kind === "slots" ? slotsLogged(logs, h.id, day).size : countOn(logs, h.id, day),
          target: h.kind === "slots" ? h.slots.length : h.target,
          colour: tint,
        };
      }),
  };
}

export function NativeHost() {
  const { setCommandOpen } = useUI();
  const { colour } = useTheme();
  const version = useStoreVersion();
  const upcoming = useUpcomingReminders();
  const native = shell() !== "web";
  const paused = usePausedUntil();
  // Android: the background job and alarm receiver honour this device's pause too.
  useEffect(() => void setNotificationsPaused(paused), [paused]);
  useZoneWatch();

  // Desktop: the OS-wide Ctrl/Cmd+K shortcut.
  useEffect(() => onOpenCommandBar(() => setCommandOpen(true)), [setCommandOpen]);

  // Notification and widget buttons.
  useEffect(
    () =>
      onNativeAction((a) => {
        const taskId = a.taskId ?? (a.data?.taskId as string | undefined);
        const habitId = a.habitId ?? (a.data?.habitId as string | undefined);
        if (a.type === NATIVE_ACTIONS.done && taskId) {
          const t = store.get("task", taskId);
          if (t && !t.completed_at) toggleDone(t);
        } else if ((a.type === NATIVE_ACTIONS.plus_one || a.type === NATIVE_ACTIONS.took_it) && habitId) {
          const h = store.get("habit", habitId);
          // "Takes time" habits are logged in minutes from the app, never by a bare +1.
          if (h && h.kind !== "duration") logHabit(h, (a.data?.slot as string | undefined) ?? null, toDateStr(new Date(a.at)));
        }
        // Snooze is rescheduled by the shell itself.
      }),
    [],
  );

  // Quick add from widgets and the launcher shortcut (hours://add → #add), also while the app is open.
  // The daily review notification opens hours://close?date=… → #close-YYYY-MM-DD.
  useEffect(() => {
    const openClose = () => {
      const m = /^#close(?:-(\d{4}-\d{2}-\d{2}))?$/.exec(location.hash);
      if (m) {
        // A review notification for a day that was already reviewed (here or on another device)
        // just opens Hours. The review stays reachable from Today and Review to do it again.
        if (m[1] && store.get("day_close", `close-${m[1]}`)) {
          history.replaceState(null, "", location.pathname + location.search);
          return;
        }
        history.replaceState(null, "", m[1] ? `/close?date=${m[1]}` : "/close");
        dispatchEvent(new PopStateEvent("popstate"));
      }
    };
    const on = () => {
      if (location.hash.startsWith("#add")) openQuickAdd();
      openClose();
    };
    // The page may have loaded with the hash already set.
    openClose();
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  // Android: hand the planned reminders to exact alarms so they fire with the app closed.
  useEffect(() => {
    if (!native) return;
    // Paused on this device: hand the shell an empty list, which cancels its alarms.
    const list: NativeReminder[] = (paused ? [] : upcoming).map((f) => ({
      id: f.key,
      at: f.at,
      title: f.title,
      body: f.body,
      actions: f.actions,
      data:
        f.target_type === "task" ? { taskId: f.target }
        : f.target_type === "review" ? { open: `/close?date=${f.target}`, date: f.target }
        : { habitId: f.target, slot: f.slot },
    }));
    void scheduleNativeReminders(list);
  }, [upcoming, native, paused]);

  // Android: refresh the home-screen widgets when today's data changes (debounced).
  useEffect(() => {
    if (!native) return;
    const t = setTimeout(() => void updateWidgets(widgetSnapshot(colour)), 1000);
    return () => clearTimeout(t);
  }, [version, colour, native]);

  return null;
}
