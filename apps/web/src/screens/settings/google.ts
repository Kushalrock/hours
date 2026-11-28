// Calendar actions that go through the server, because calendars are server-owned records.

import type { Calendar, SyncMode } from "@hours/shared";
import { api, isNativeShell } from "../../data/api.ts";
import { sync } from "../../data/sync.ts";

export type CalendarPatch = Partial<Pick<Calendar, "sync_mode" | "visible" | "category">>;

/**
 * Start connecting a Google account. The server returns the Google consent URL; the person comes
 * back to Hours when it finishes. Returns an error message when Google is not set up on the server.
 */
export async function connectGoogle(): Promise<string | null> {
  try {
    const { url } = await api<{ url: string }>("/google/connect");
    if (!url) return "Google isn’t set up on this server.";
    if (isNativeShell()) window.open(url, "_blank");
    else window.location.assign(url);
    return null;
  } catch {
    return "Google isn’t set up on this server.";
  }
}

/** Change a calendar's sync mode, visibility or owning category on the server, then pull the new record. */
export async function patchCalendar(id: string, fields: CalendarPatch): Promise<void> {
  await api(`/calendars/${encodeURIComponent(id)}`, { method: "PATCH", body: fields });
  await sync.run();
}

/**
 * Disconnect a Google account: the server revokes Hours' access and removes the account's calendars
 * and events from Hours. Tasks stay. With `removeEvents`, events Hours created in Google are deleted too.
 */
export async function disconnectGoogle(accountId: string, removeEvents: boolean): Promise<{ calendars: number; events_removed_from_google: number }> {
  const res = await api<{ calendars: number; events_removed_from_google: number }>(
    `/google/accounts/${encodeURIComponent(accountId)}${removeEvents ? "?remove_events=1" : ""}`,
    { method: "DELETE" },
  );
  await sync.run();
  return res;
}

export const SYNC_MODES: { value: SyncMode; label: string; note: string }[] = [
  { value: "two_way", label: "Two-way", note: "Events come in; tasks you put on the calendar go out; changes flow both ways" },
  { value: "from_google", label: "From Google", note: "Events show in Hours; nothing is written back" },
  { value: "to_google", label: "To Google", note: "Hours writes tasks there; its other events stay out of Hours" },
  { value: "off", label: "Off", note: "Ignored completely" },
];
