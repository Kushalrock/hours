// The app-wide filter (Today, Week, Inbox): "all", a category id, or "project:<id>".
// A project filter shows that project's tasks and linked meetings; habits belong to categories,
// so they are hidden under a project filter.

import type { Habit } from "@hours/shared";

const PROJECT = "project:";

export const projectFilter = (id: string) => `${PROJECT}${id}`;

/** The project a filter names, or null for "all" and category filters. */
export function filterProject(filter: string): string | null {
  return filter.startsWith(PROJECT) ? filter.slice(PROJECT.length) : null;
}

/** Whether something with this category and project passes the filter. */
export function inFilter(filter: string, category: string | null | undefined, project: string | null | undefined): boolean {
  if (filter === "all") return true;
  const p = filterProject(filter);
  return p ? project === p : category === filter;
}

export function habitInFilter(filter: string, h: Habit): boolean {
  return filter === "all" || (!filterProject(filter) && h.category === filter);
}
