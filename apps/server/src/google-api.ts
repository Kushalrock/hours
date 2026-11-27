// Minimal Google OAuth and Calendar v3 REST client (plain fetch, no SDK).
// Tokens are passed in by callers and never logged; errors carry only the HTTP status and Google's reason.

import type { GEvent } from "./google-map.ts";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";
const API = "https://www.googleapis.com/calendar/v3";

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
];

export class GoogleError extends Error {
  constructor(public status: number, public reason: string) {
    super(`Google request failed (${status}${reason ? `, ${reason}` : ""})`);
  }
}

export function googleConfigured(): boolean {
  return !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET;
}

export function publicUrl(): string {
  return (process.env.PUBLIC_URL ?? "http://localhost:8787").replace(/\/+$/, "");
}

export function redirectUri(): string {
  return `${publicUrl()}/api/google/callback`;
}

/** Push notifications need a public HTTPS address. */
export function webhookUrl(): string | null {
  const base = publicUrl();
  return base.startsWith("https://") ? `${base}/api/google/webhook` : null;
}

export function consentUrl(state: string): string {
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `${AUTH_URL}?${q}`;
}

async function reasonOf(res: Response): Promise<string> {
  try {
    const j = (await res.json()) as { error?: string | { errors?: { reason?: string }[]; status?: string } };
    if (typeof j.error === "string") return j.error;
    return j.error?.errors?.[0]?.reason ?? j.error?.status ?? "";
  } catch {
    return "";
  }
}

export interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
}

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID ?? "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      ...params,
    }),
  });
  if (!res.ok) throw new GoogleError(res.status, await reasonOf(res));
  return (await res.json()) as TokenResponse;
}

export function exchangeCode(code: string): Promise<TokenResponse> {
  return tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });
}

export function refreshAccessToken(refreshToken: string): Promise<TokenResponse> {
  return tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
}

export async function revokeToken(token: string): Promise<void> {
  await fetch(REVOKE_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  }).catch(() => undefined);
}

async function call<T>(token: string, method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new GoogleError(res.status, await reasonOf(res));
  if (res.status === 204) return null as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

export async function userEmail(token: string): Promise<string> {
  const j = await call<{ email?: string }>(token, "GET", USERINFO_URL);
  return j?.email ?? "";
}

export interface GCalendar {
  id: string;
  summary?: string;
  summaryOverride?: string;
  backgroundColor?: string;
  accessRole?: string;
  primary?: boolean;
  timeZone?: string;
  deleted?: boolean;
}

export async function listCalendars(token: string): Promise<GCalendar[]> {
  const out: GCalendar[] = [];
  let pageToken: string | undefined;
  do {
    const q = new URLSearchParams({ maxResults: "250", showDeleted: "false" });
    if (pageToken) q.set("pageToken", pageToken);
    const j = await call<{ items?: GCalendar[]; nextPageToken?: string }>(token, "GET", `${API}/users/me/calendarList?${q}`);
    out.push(...(j.items ?? []));
    pageToken = j.nextPageToken;
  } while (pageToken);
  return out;
}

const cal = (id: string) => `${API}/calendars/${encodeURIComponent(id)}`;

export interface EventPage {
  items: GEvent[];
  nextPageToken?: string;
  nextSyncToken?: string;
}

/** One page of events. With `syncToken`, an incremental page; otherwise a full listing from `timeMin`. */
export function listEvents(
  token: string,
  calendarId: string,
  opts: { syncToken?: string | null; timeMin?: string; pageToken?: string; timeZone: string },
): Promise<EventPage> {
  const q = new URLSearchParams({ singleEvents: "true", maxResults: "2500", timeZone: opts.timeZone });
  if (opts.syncToken) q.set("syncToken", opts.syncToken);
  else {
    q.set("showDeleted", "false");
    if (opts.timeMin) q.set("timeMin", opts.timeMin);
  }
  if (opts.pageToken) q.set("pageToken", opts.pageToken);
  return call<EventPage>(token, "GET", `${cal(calendarId)}/events?${q}`).then((p) => ({ ...p, items: p.items ?? [] }));
}

export function insertEvent(token: string, calendarId: string, body: unknown): Promise<GEvent> {
  return call<GEvent>(token, "POST", `${cal(calendarId)}/events`, body);
}

export function patchEvent(token: string, calendarId: string, eventId: string, body: unknown): Promise<GEvent> {
  return call<GEvent>(token, "PATCH", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`, body);
}

export function getEvent(token: string, calendarId: string, eventId: string): Promise<GEvent> {
  return call<GEvent>(token, "GET", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`);
}

/** Delete an event. Already gone (404 / 410) counts as success. */
export async function deleteEvent(token: string, calendarId: string, eventId: string): Promise<void> {
  try {
    await call<null>(token, "DELETE", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`);
  } catch (e) {
    if (e instanceof GoogleError && (e.status === 404 || e.status === 410)) return;
    throw e;
  }
}

export interface Channel {
  id: string;
  resourceId: string;
  expiration?: string;
}

export function watchEvents(token: string, calendarId: string, channel: { id: string; token: string; address: string }): Promise<Channel> {
  return call<Channel>(token, "POST", `${cal(calendarId)}/events/watch`, {
    id: channel.id,
    type: "web_hook",
    address: channel.address,
    token: channel.token,
  });
}

export async function stopChannel(token: string, id: string, resourceId: string): Promise<void> {
  await call<null>(token, "POST", `${API}/channels/stop`, { id, resourceId }).catch(() => undefined);
}
