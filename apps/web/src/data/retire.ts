// Retiring a category and bringing it back. The guided page in Settings › Categories collects the
// answers; this file applies them. Calendars are server-owned, so stopping or disconnecting them goes
// through the API. Google events are never edited: stopping a calendar only stops Hours syncing it.

import { SETTINGS_ID, accountOnlyIn, finishedWith, type Calendar, type Category } from "@hours/shared";
import { settings } from "./actions.ts";
import { finishProject } from "./projects.ts";
import { store } from "./store.ts";
import { disconnectGoogle, patchCalendar } from "../screens/settings/google.ts";

export type CalendarChoice = "stop" | "disconnect" | "keep";

export interface RetirePlan {
  /** Step 1: finish every project in it, or move them all to another category. */
  projects: { action: "finish" } | { action: "move"; category: string };
  /** Step 2: by calendar id. "disconnect" applies to the whole account and is only valid when it is offered. */
  calendars: Record<string, CalendarChoice>;
  /** Step 3: the new default calendar when the old one belonged to this category (null for none). */
  defaultCalendar: string | null;
  /** Step 4: habits and tasks without a project in it. */
  loose: { action: "leave" } | { action: "move"; category: string };
}

/** Live projects in a category (finished ones are left alone). */
export function categoryProjects(categoryId: string) {
  return store.all("project").filter((p) => p.category === categoryId && !p.archived).sort((a, b) => a.order - b.order);
}

/** Habits and open tasks without a project in a category. */
export function looseItems(categoryId: string) {
  return {
    habits: store.all("habit").filter((h) => h.category === categoryId && !h.archived),
    tasks: store.all("task").filter((t) => t.category === categoryId && !t.project && !t.completed_at),
  };
}

/** Calendars owned by a category, grouped by Google account, with whether the account may be disconnected. */
export function calendarsByAccount(categoryId: string): { accountId: string; email: string; calendars: Calendar[]; canDisconnect: boolean }[] {
  const all = store.all("calendar");
  const mine = all.filter((c) => c.category === categoryId);
  const accounts = [...new Set(mine.map((c) => c.account))];
  return accounts.map((a) => ({
    accountId: a,
    email: store.get("calendar_account", a)?.google_email ?? "A Google account",
    calendars: mine.filter((c) => c.account === a).sort((x, y) => x.name.localeCompare(y.name)),
    canDisconnect: accountOnlyIn(all, a, categoryId),
  }));
}

/** Other calendars that could become the default: Two-way or To Google, not owned by this category. */
export function defaultCalendarOptions(categoryId: string): Calendar[] {
  return store
    .all("calendar")
    .filter((c) => c.category !== categoryId && (c.sync_mode === "two_way" || c.sync_mode === "to_google"))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Whether the user's default calendar is one of this category's calendars (step 3 is needed). */
export function ownsDefaultCalendar(categoryId: string): boolean {
  const id = settings().default_calendar;
  return !!id && store.get("calendar", id)?.category === categoryId;
}

/**
 * Retire a category. Local changes (projects, habits, tasks, default calendar, the category itself) are
 * made first in one batch; then calendars are stopped or disconnected on the server. Returns messages for
 * any calendar step that failed, so the page can say what still needs doing.
 */
export async function retireCategory(category: Category, plan: RetirePlan): Promise<string[]> {
  const at = new Date().toISOString();
  store.batch(() => {
    for (const p of categoryProjects(category.id)) {
      if (plan.projects.action === "move") store.update("project", p.id, { category: plan.projects.category });
      // Finished together, stamped with the retire time so "Bring back" can offer them again.
      else finishProject(p.id, { tasks: "leave", links: {} }, at);
    }
    if (plan.loose.action === "move") {
      const to = plan.loose.category;
      const { habits, tasks } = looseItems(category.id);
      for (const h of habits) store.update("habit", h.id, { category: to });
      for (const t of tasks) store.update("task", t.id, { category: to });
    }
    if (ownsDefaultCalendar(category.id)) store.update("settings", SETTINGS_ID, { default_calendar: plan.defaultCalendar });
    store.update("category", category.id, { archived: true, retired_at: at });
  });

  const errors: string[] = [];
  const groups = calendarsByAccount(category.id);
  for (const g of groups) {
    const disconnect = g.canDisconnect && g.calendars.some((c) => plan.calendars[c.id] === "disconnect");
    if (disconnect) {
      try {
        await disconnectGoogle(g.accountId, false);
      } catch {
        errors.push(`Couldn’t disconnect ${g.email}. You can do it from Settings › Calendars.`);
      }
      continue;
    }
    for (const c of g.calendars) {
      if (plan.calendars[c.id] !== "stop" || c.sync_mode === "off") continue;
      try {
        await patchCalendar(c.id, { sync_mode: "off" });
      } catch {
        errors.push(`Couldn’t stop syncing ${c.name}. You can turn it off in Settings › Calendars.`);
      }
    }
  }
  return errors;
}

/** Projects that were finished when this category was retired. */
export function projectsRetiredWith(category: Category): string[] {
  return finishedWith(store.all("project"), category.id, category.retired_at);
}

/** Bring a retired category back, optionally reopening the projects finished with it. Calendars stay as they are. */
export function bringBackCategory(category: Category, reopen: boolean) {
  const ids = reopen ? projectsRetiredWith(category) : [];
  store.batch(() => {
    store.update("category", category.id, { archived: false, retired_at: null });
    for (const id of ids) store.update("project", id, { archived: false, finished_at: null });
  });
}
