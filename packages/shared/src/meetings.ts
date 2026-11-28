// Which project link applies to a calendar event. Pure, so the web app, widgets and tests agree.

import type { CalendarEvent, MeetingLink } from "./types.ts";

type EventKey = Pick<CalendarEvent, "google_event_id" | "calendar" | "title"> & { recurring_event_id?: string | null };
type LinkKey = Pick<MeetingLink, "google_event_id" | "calendar" | "deleted"> & { series_id?: string | null; match_title?: string | null };

/** Titles compare case-insensitively with surrounding spaces ignored. */
export function sameTitle(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = a.trim().toLowerCase();
  return x !== "" && x === b.trim().toLowerCase();
}

/** What kind of link this is: one meeting, a whole Google series, or every meeting with a title. */
export function linkKind(l: LinkKey): "single" | "series" | "title" {
  if (l.series_id) return "series";
  if (l.match_title) return "title";
  return "single";
}

/**
 * The link that applies to an event, most specific first:
 * 1. a link to this exact meeting (same Google event id; same calendar preferred),
 * 2. a link to its series (`series_id` equals the event's `recurring_event_id`),
 * 3. a title link on the same calendar.
 */
export function linkFor<L extends LinkKey>(event: EventKey, links: readonly L[]): L | null {
  const live = links.filter((l) => !l.deleted);
  const exact = live.filter((l) => !!l.google_event_id && l.google_event_id === event.google_event_id);
  const single = exact.find((l) => l.calendar === event.calendar) ?? exact[0];
  if (single) return single;
  if (event.recurring_event_id) {
    const series = live.filter((l) => l.series_id === event.recurring_event_id);
    const s = series.find((l) => l.calendar === event.calendar) ?? series[0];
    if (s) return s;
  }
  return live.find((l) => l.calendar === event.calendar && sameTitle(l.match_title, event.title)) ?? null;
}
