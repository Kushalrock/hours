// Google Calendar sync for one user: events in (incremental), tasks out, two-way for events Hours created,
// push-notification channels. Runs from the webhook, the 5-minute poll (jobs.ts) and after connecting.
// Hours only edits events listed in google_task_events, i.e. events it created itself.

import {
  defaultSettings, newId, shouldSync, targetCalendar, type Calendar, type Category, type Change, type Project, type Settings, type Task,
} from "@hours/shared";
import { asUser, sql } from "./db.ts";
import { serverWrite } from "./sync.ts";
import { deleteSecret, getSecret, hmac, putSecret, safeEqual } from "./crypto.ts";
import {
  GoogleError, deleteEvent, googleConfigured, insertEvent, listCalendars, listEvents, patchEvent, refreshAccessToken, revokeToken, stopChannel,
  watchEvents, webhookUrl, type GCalendar,
} from "./google-api.ts";
import {
  calendarRecordId, changedFields, decideTimeChange, eventBody, eventRecordId, eventSnapshot, eventToRecord, hlcMs, pickDefaultCalendar, planTaskPush,
  taskSnapshot, taskTimeFromSnapshot, todayIn, unscheduledFields, validZone, type EventSnapshot, type GEvent, type TaskEventLink,
} from "./google-map.ts";

export const REFRESH_KIND = "google_refresh";
const FULL_SYNC_DAYS_BACK = 30;
const CALENDAR_LIST_EVERY_MS = 60 * 60_000;
const CHANNEL_RENEW_BEFORE_MS = 24 * 60 * 60_000;
const WRITE_CHUNK = 1000;

interface Rec {
  id: string;
  data: Record<string, unknown>;
  clocks: Record<string, string>;
  deleted: boolean;
}
type Records = Record<string, Map<string, Rec>>;

interface AccountRow {
  account_id: string;
  email: string;
  time_zone: string;
  calendars_checked_at: Date | null;
}

interface CalState {
  calendar_id: string;
  account_id: string;
  google_id: string;
  sync_token: string | null;
  channel_id: string | null;
  channel_resource_id: string | null;
  channel_expires_at: Date | null;
}

interface LinkRow extends TaskEventLink {
  task_id: string;
}

const log = (msg: string, e?: unknown) => {
  const detail = e instanceof GoogleError ? ` (${e.status}${e.reason ? `, ${e.reason}` : ""})` : e instanceof Error ? ` (${e.message})` : "";
  console.warn(`[google] ${msg}${detail}`);
};

// ---------- records and state ----------

async function loadRecords(userId: string, entities: string[]): Promise<Records> {
  const rows = await asUser(userId, (tx) => tx`
    SELECT entity, id, data, clocks, deleted FROM records WHERE user_id = ${userId} AND entity IN ${tx(entities)}`);
  const out: Records = Object.fromEntries(entities.map((e) => [e, new Map<string, Rec>()]));
  for (const r of rows) out[r.entity]!.set(r.id, { id: r.id, data: r.data, clocks: r.clocks, deleted: r.deleted });
  return out;
}

const live = (m: Map<string, Rec> | undefined) => [...(m?.values() ?? [])].filter((r) => !r.deleted);
const asEntity = <T>(r: Rec) => ({ ...r.data, id: r.id, deleted: r.deleted }) as T;

async function writeChanges(userId: string, changes: Omit<Change, "hlc">[]) {
  for (let i = 0; i < changes.length; i += WRITE_CHUNK) await serverWrite(userId, changes.slice(i, i + WRITE_CHUNK));
}

export async function accountsOf(userId: string): Promise<AccountRow[]> {
  return asUser(userId, (tx) => tx`SELECT account_id, email, time_zone, calendars_checked_at FROM google_accounts WHERE user_id = ${userId}`);
}

async function calStates(userId: string): Promise<Map<string, CalState>> {
  const rows: CalState[] = await asUser(userId, (tx) => tx`SELECT * FROM google_calendar_state WHERE user_id = ${userId}`);
  return new Map(rows.map((r) => [r.calendar_id, r]));
}

async function links(userId: string): Promise<LinkRow[]> {
  return asUser(userId, (tx) => tx`SELECT task_id, calendar_id, google_event_id, snapshot FROM google_task_events WHERE user_id = ${userId}`);
}

async function saveLink(userId: string, l: LinkRow) {
  await asUser(userId, (tx) => tx`
    INSERT INTO google_task_events (user_id, task_id, calendar_id, google_event_id, snapshot)
    VALUES (${userId}, ${l.task_id}, ${l.calendar_id}, ${l.google_event_id}, ${l.snapshot})
    ON CONFLICT (user_id, task_id) DO UPDATE SET
      calendar_id = EXCLUDED.calendar_id, google_event_id = EXCLUDED.google_event_id, snapshot = EXCLUDED.snapshot`);
}

async function dropLink(userId: string, taskId: string) {
  await asUser(userId, (tx) => tx`DELETE FROM google_task_events WHERE user_id = ${userId} AND task_id = ${taskId}`);
}

/** Forget the sync token so the next run does a full listing (used when a calendar's mode changes). */
export async function resetCalendarSync(userId: string, calendarId: string) {
  await asUser(userId, (tx) => tx`UPDATE google_calendar_state SET sync_token = NULL WHERE user_id = ${userId} AND calendar_id = ${calendarId}`);
}

/** Soft-delete every mirrored event of one calendar (mode turned to To Google or Off, or calendar removed). */
export async function clearCalendarEvents(userId: string, calendarId: string) {
  const recs = await loadRecords(userId, ["event"]);
  const changes = live(recs.event)
    .filter((r) => r.data.calendar === calendarId)
    .map((r) => ({ entity: "event" as const, id: r.id, fields: { deleted: true } }));
  await writeChanges(userId, changes);
}

// ---------- access tokens ----------

const accessCache = new Map<string, { token: string; exp: number }>();

export function rememberAccessToken(userId: string, accountId: string, token: string, expiresIn: number) {
  accessCache.set(`${userId}\n${accountId}`, { token, exp: Date.now() + expiresIn * 1000 });
}

async function accessToken(userId: string, accountId: string): Promise<string> {
  const key = `${userId}\n${accountId}`;
  const hit = accessCache.get(key);
  if (hit && hit.exp - 60_000 > Date.now()) return hit.token;
  const refresh = await getSecret(userId, REFRESH_KIND, accountId);
  if (!refresh) throw new Error("No Google sign-in stored for this account");
  const t = await refreshAccessToken(refresh);
  rememberAccessToken(userId, accountId, t.access_token, t.expires_in);
  return t.access_token;
}

// ---------- connect ----------

/** After OAuth: store the account, its encrypted refresh token and its calendars. */
export async function saveConnection(
  userId: string,
  c: { email: string; accessToken: string; expiresIn: number; refreshToken?: string },
): Promise<string> {
  const recs = await loadRecords(userId, ["calendar_account"]);
  const existing = [...recs.calendar_account!.values()].find((r) => String(r.data.google_email).toLowerCase() === c.email.toLowerCase());
  const accountId = existing?.id ?? newId();
  if (c.refreshToken) await putSecret(userId, REFRESH_KIND, accountId, c.refreshToken);
  else if (!(await getSecret(userId, REFRESH_KIND, accountId))) throw new Error("Google did not grant offline access");
  rememberAccessToken(userId, accountId, c.accessToken, c.expiresIn);
  await serverWrite(userId, [{ entity: "calendar_account", id: accountId, fields: { google_email: c.email, deleted: false } }]);
  await asUser(userId, (tx) => tx`
    INSERT INTO google_accounts (user_id, account_id, email) VALUES (${userId}, ${accountId}, ${c.email})
    ON CONFLICT (user_id, account_id) DO UPDATE SET email = EXCLUDED.email`);
  await refreshCalendarList(userId, accountId, c.accessToken);
  await ensureDefaultCalendar(userId);
  return accountId;
}

/**
 * Settings › New tasks › Default calendar is required once Google is connected. Fill it when it is empty or
 * points to a calendar that is gone or cannot take tasks. A valid choice is never overwritten.
 * Does nothing before the device has created settings (first-run setup creates them).
 */
export async function ensureDefaultCalendar(userId: string) {
  const recs = await loadRecords(userId, ["calendar", "settings"]);
  const st = recs.settings!.get("settings");
  if (!st || st.deleted) return;
  const accounts = await accountsOf(userId);
  const calendars = [...recs.calendar!.values()].map((r) => ({
    id: r.id, google_id: String(r.data.google_id ?? ""), account: String(r.data.account ?? ""), sync_mode: String(r.data.sync_mode ?? ""), deleted: r.deleted,
  }));
  const pick = pickDefaultCalendar(st.data.default_calendar as string | null | undefined, calendars, accounts);
  if (pick) await serverWrite(userId, [{ entity: "settings", id: "settings", fields: { default_calendar: pick } }]);
}

/** Fields for a new or changed calendar record from Google's calendar list. */
export function calendarFields(g: GCalendar, accountId: string, existing: Record<string, unknown> | undefined, existingDeleted: boolean) {
  const fields: Record<string, unknown> = {
    account: accountId,
    google_id: g.id,
    name: g.summaryOverride || g.summary || g.id,
    colour: g.backgroundColor ?? "",
  };
  if (!existing || existingDeleted) {
    const writable = g.accessRole === "owner" || g.accessRole === "writer";
    Object.assign(fields, { sync_mode: writable ? "two_way" : "from_google", visible: true, category: null, deleted: false });
  }
  return fields;
}

async function refreshCalendarList(userId: string, accountId: string, token: string) {
  const list = (await listCalendars(token)).filter((g) => !g.deleted);
  const tz = list.find((g) => g.primary)?.timeZone ?? list[0]?.timeZone ?? "UTC";
  const recs = await loadRecords(userId, ["calendar"]);
  const changes: Omit<Change, "hlc">[] = [];
  const seen = new Set<string>();
  for (const g of list) {
    const id = calendarRecordId(accountId, g.id);
    seen.add(id);
    const ex = recs.calendar!.get(id);
    const fields = changedFields(ex && !ex.deleted ? ex.data : undefined, calendarFields(g, accountId, ex?.data, !ex || ex.deleted));
    if (ex && !ex.deleted) delete fields.deleted;
    if (Object.keys(fields).length) changes.push({ entity: "calendar", id, fields });
    await asUser(userId, (tx) => tx`
      INSERT INTO google_calendar_state (user_id, calendar_id, account_id, google_id)
      VALUES (${userId}, ${id}, ${accountId}, ${g.id}) ON CONFLICT (user_id, calendar_id) DO NOTHING`);
  }
  // Calendars no longer in the account (unsubscribed or deleted in Google).
  for (const r of live(recs.calendar)) {
    if (r.data.account !== accountId || seen.has(r.id)) continue;
    changes.push({ entity: "calendar", id: r.id, fields: { deleted: true } });
    await clearCalendarEvents(userId, r.id);
    await asUser(userId, (tx) => tx`DELETE FROM google_calendar_state WHERE user_id = ${userId} AND calendar_id = ${r.id}`);
  }
  await writeChanges(userId, changes);
  await asUser(userId, (tx) => tx`
    UPDATE google_accounts SET time_zone = ${tz}, calendars_checked_at = now() WHERE user_id = ${userId} AND account_id = ${accountId}`);
}

// ---------- events in ----------

const pullsEvents = (mode: unknown) => mode === "two_way" || mode === "from_google";

async function fetchEvents(token: string, st: CalState, tz: string): Promise<{ items: GEvent[]; full: boolean; next?: string }> {
  let syncToken = st.sync_token;
  for (let attempt = 0; attempt < 2; attempt++) {
    const items: GEvent[] = [];
    let pageToken: string | undefined;
    let next: string | undefined;
    try {
      do {
        const page = await listEvents(token, st.google_id, {
          syncToken,
          pageToken,
          timeZone: tz,
          timeMin: new Date(Date.now() - FULL_SYNC_DAYS_BACK * 86_400_000).toISOString(),
        });
        items.push(...page.items);
        pageToken = page.nextPageToken;
        next = page.nextSyncToken ?? next;
      } while (pageToken);
      return { items, full: !syncToken, next };
    } catch (e) {
      // 410 Gone: the sync token expired. Start over with a full listing.
      if (e instanceof GoogleError && e.status === 410 && syncToken) {
        syncToken = null;
        continue;
      }
      throw e;
    }
  }
  throw new Error("Could not list events");
}

async function pullCalendar(
  userId: string, cal: Rec, st: CalState, token: string, tz: string, recs: Records, linkRows: LinkRow[], settings: Settings,
) {
  const { items, full, next } = await fetchEvents(token, st, tz);
  // Dates of meetings are stored in the zone you are in now; devices re-localise from exact instants.
  const userTz = validZone(settings.time_zone) ?? tz;
  const twoWay = cal.data.sync_mode === "two_way";
  const byEvent = new Map(linkRows.filter((l) => l.calendar_id === cal.id).map((l) => [l.google_event_id, l]));
  const changes: Omit<Change, "hlc">[] = [];
  const seen = new Set<string>();
  const today = todayIn(userTz);

  for (const ev of items) {
    const rid = eventRecordId(cal.id, ev.id);
    const stored = recs.event!.get(rid);
    const rec = eventToRecord(ev, cal.id, userTz);
    const link = byEvent.get(ev.id);
    if (!rec) {
      if (stored && !stored.deleted) changes.push({ entity: "event", id: rid, fields: { deleted: true } });
      if (link) {
        // Deleted in Google: the task goes back to Today, anytime. It is never deleted.
        const task = recs.task!.get(link.task_id);
        if (twoWay && task && !task.deleted) changes.push({ entity: "task", id: link.task_id, fields: unscheduledFields(today) });
        await dropLink(userId, link.task_id);
      }
      continue;
    }
    seen.add(rid);
    const diff = changedFields(stored?.data ? { ...stored.data, deleted: stored.deleted } : undefined, rec);
    if (Object.keys(diff).length) changes.push({ entity: "event", id: rid, fields: diff });

    if (!link || !twoWay) continue;
    // Read Hours' own event in the zone it was written in, so a zone change alone is not a "move".
    const linkTz = link.snapshot.tz ?? tz;
    const read = eventSnapshot(ev, linkTz);
    const google = read ? { ...read, tz: linkTz } : null;
    const taskRec = recs.task!.get(link.task_id);
    if (!google || !taskRec || taskRec.deleted) continue;
    const task = asEntity<Task>(taskRec);
    const decision = decideTimeChange({
      last: link.snapshot,
      google,
      googleUpdatedMs: ev.updated ? Date.parse(ev.updated) : Date.now(),
      task: taskSnapshot(task, settings),
      taskChangedMs: Math.max(hlcMs(taskRec.clocks.date), hlcMs(taskRec.clocks.start_time), hlcMs(taskRec.clocks.duration)),
    });
    if (decision === "google") {
      // Moved in Google: the new time is in the zone the event was written in.
      const zoneField = task.time_zone ? { time_zone: linkTz } : {};
      changes.push({ entity: "task", id: link.task_id, fields: { ...taskTimeFromSnapshot(google), ...zoneField } });
      const snapshot: EventSnapshot = { ...link.snapshot, start: google.start, end: google.end };
      await saveLink(userId, { ...link, snapshot });
      link.snapshot = snapshot;
    }
  }

  if (full) {
    for (const r of live(recs.event)) {
      if (r.data.calendar === cal.id && !seen.has(r.id)) changes.push({ entity: "event", id: r.id, fields: { deleted: true } });
    }
  }
  await writeChanges(userId, changes);
  if (next) {
    await asUser(userId, (tx) => tx`
      UPDATE google_calendar_state SET sync_token = ${next} WHERE user_id = ${userId} AND calendar_id = ${cal.id}`);
  }
}

// ---------- push channels ----------

export function channelToken(userId: string, channelId: string): string {
  return `${userId}.${hmac(`channel\n${userId}\n${channelId}`)}`;
}

/** Validate a webhook's channel token. Returns the user id or null. */
export function userFromChannelToken(token: string, channelId: string): string | null {
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;
  const userId = token.slice(0, dot);
  try {
    return safeEqual(token, channelToken(userId, channelId)) ? userId : null;
  } catch {
    return null;
  }
}

export async function channelBelongsTo(userId: string, channelId: string): Promise<boolean> {
  const [row] = await asUser(userId, (tx) => tx`
    SELECT 1 AS ok FROM google_calendar_state WHERE user_id = ${userId} AND channel_id = ${channelId}`);
  return !!row;
}

async function ensureChannels(userId: string, token: string, calendars: Rec[], states: Map<string, CalState>) {
  const address = webhookUrl();
  for (const cal of calendars) {
    const st = states.get(cal.id);
    if (!st) continue;
    const want = !!address && !cal.deleted && pullsEvents(cal.data.sync_mode);
    const fresh = st.channel_expires_at && new Date(st.channel_expires_at).getTime() - CHANNEL_RENEW_BEFORE_MS > Date.now();
    if (want && st.channel_id && fresh) continue;
    if (!want && !st.channel_id) continue;
    try {
      let id: string | null = null;
      let resource: string | null = null;
      let expires: Date | null = null;
      if (want) {
        id = newId();
        const ch = await watchEvents(token, st.google_id, { id, token: channelToken(userId, id), address: address! });
        resource = ch.resourceId;
        expires = ch.expiration ? new Date(Number(ch.expiration)) : new Date(Date.now() + 7 * 86_400_000);
      }
      if (st.channel_id && st.channel_resource_id) await stopChannel(token, st.channel_id, st.channel_resource_id);
      await asUser(userId, (tx) => tx`
        UPDATE google_calendar_state SET channel_id = ${id}, channel_resource_id = ${resource}, channel_expires_at = ${expires}
        WHERE user_id = ${userId} AND calendar_id = ${cal.id}`);
    } catch (e) {
      log("Could not set up change notifications for a calendar", e);
    }
  }
}

// ---------- tasks out ----------

function syncContext(recs: Records) {
  const settingsRec = recs.settings!.get("settings");
  const settings = { ...defaultSettings(), ...(settingsRec && !settingsRec.deleted ? settingsRec.data : {}) } as Settings;
  return {
    settings,
    projects: new Map(live(recs.project).map((r) => [r.id, asEntity<Project>(r)])),
    categories: new Map(live(recs.category).map((r) => [r.id, asEntity<Category>(r)])),
    calendars: new Map(live(recs.calendar).map((r) => [r.id, asEntity<Calendar>(r)])),
  };
}

async function pushTasks(userId: string, recs: Records, accounts: AccountRow[], tokens: Map<string, string>) {
  const ctx = syncContext(recs);
  const linkRows = await links(userId);
  const byTask = new Map(linkRows.map((l) => [l.task_id, l]));
  const tzOf = new Map(accounts.map((a) => [a.account_id, a.time_zone]));
  // Older links have no zone: they were written in their account's zone.
  for (const l of linkRows) {
    if (l.snapshot.tz) continue;
    const c = ctx.calendars.get(l.calendar_id);
    const accTz = c ? tzOf.get(c.account) : undefined;
    if (accTz) l.snapshot = { ...l.snapshot, tz: accTz };
  }
  const taskChanges: Omit<Change, "hlc">[] = [];

  const calInfo = (calId: string) => {
    const c = ctx.calendars.get(calId) ?? (recs.calendar!.get(calId) ? asEntity<Calendar>(recs.calendar!.get(calId)!) : undefined);
    const token = c ? tokens.get(c.account) : undefined;
    return c && token ? { google: c.google_id, token, tz: tzOf.get(c.account) ?? "UTC" } : null;
  };

  const create = async (task: Task, calId: string, snapshot: EventSnapshot) => {
    const info = calInfo(calId);
    if (!info) return;
    const saved = { ...snapshot, tz: snapshot.tz ?? info.tz };
    const ev = await insertEvent(info.token, info.google, eventBody(saved, task.id, info.tz));
    await saveLink(userId, { task_id: task.id, calendar_id: calId, google_event_id: ev.id, snapshot: saved });
    taskChanges.push({ entity: "task", id: task.id, fields: { google_event_id: ev.id } });
  };
  const remove = async (task: Task | undefined, taskId: string, calId: string, eventId: string) => {
    const info = calInfo(calId);
    if (info) await deleteEvent(info.token, info.google, eventId);
    else if (ctx.calendars.has(calId)) return; // Account sign-in failed this run; try again next time.
    await dropLink(userId, taskId);
    if (task && !task.deleted && task.google_event_id) taskChanges.push({ entity: "task", id: taskId, fields: { google_event_id: null } });
  };

  const ids = new Set([...recs.task!.keys(), ...byTask.keys()]);
  for (const id of ids) {
    const rec = recs.task!.get(id);
    const link = byTask.get(id);
    if (!rec) {
      if (link) await remove(undefined, id, link.calendar_id, link.google_event_id).catch((e) => log("Could not remove an event", e));
      continue;
    }
    const task = asEntity<Task>(rec);
    if (!link && (task.deleted || !task.date || !task.start_time)) continue;
    const wanted = !task.deleted && shouldSync(task, ctx);
    const target = wanted ? targetCalendar(task, ctx) : null;
    const plan = planTaskPush(task, wanted, target && calInfo(target) ? target : null, link, ctx.settings);
    try {
      if (plan.kind === "create") await create(task, plan.calendar, plan.snapshot);
      else if (plan.kind === "delete") await remove(task, id, plan.calendar, plan.eventId);
      else if (plan.kind === "move") {
        await remove(task, id, plan.from, plan.eventId);
        await create(task, plan.to, plan.snapshot);
      } else if (plan.kind === "update") {
        const info = calInfo(plan.calendar);
        if (!info) continue;
        try {
          const saved = { ...plan.snapshot, tz: plan.snapshot.tz ?? info.tz };
          await patchEvent(info.token, info.google, plan.eventId, eventBody(saved, id, info.tz));
          await saveLink(userId, { ...link!, snapshot: saved });
        } catch (e) {
          // Gone from Google without us seeing it (e.g. a To Google calendar): create it again.
          if (e instanceof GoogleError && (e.status === 404 || e.status === 410)) await create(task, plan.calendar, plan.snapshot);
          else throw e;
        }
      }
    } catch (e) {
      log("Could not update a task's event", e);
    }
  }
  await writeChanges(userId, taskChanges);
}

// ---------- one user ----------

const SYNC_ENTITIES = ["calendar", "task", "project", "category", "settings", "event"];

/** False when an account could not be signed in to or a calendar could not be read. */
async function runSync(userId: string): Promise<boolean> {
  const relist = relistNext.delete(userId);
  const accounts = await accountsOf(userId);
  if (!accounts.length) return true;
  let ok = true;
  const tokens = new Map<string, string>();
  for (const acc of accounts) {
    try {
      const token = await accessToken(userId, acc.account_id);
      tokens.set(acc.account_id, token);
      const checked = acc.calendars_checked_at ? new Date(acc.calendars_checked_at).getTime() : 0;
      if (relist || Date.now() - checked > CALENDAR_LIST_EVERY_MS) await refreshCalendarList(userId, acc.account_id, token);
    } catch (e) {
      ok = false;
      log(`Could not sign in to Google for ${acc.email}`, e);
    }
  }
  try {
    await ensureDefaultCalendar(userId);
  } catch (e) {
    log("Could not set the default calendar", e);
  }
  const fresh = await accountsOf(userId);
  let recs = await loadRecords(userId, SYNC_ENTITIES);
  const states = await calStates(userId);
  const settings = syncContext(recs).settings;
  const linkRows = await links(userId);

  for (const acc of fresh) {
    const token = tokens.get(acc.account_id);
    if (!token) continue;
    const cals = [...recs.calendar!.values()].filter((r) => r.data.account === acc.account_id);
    for (const cal of cals) {
      const st = states.get(cal.id);
      if (cal.deleted || !st || !pullsEvents(cal.data.sync_mode)) continue;
      try {
        await pullCalendar(userId, cal, st, token, acc.time_zone, recs, linkRows, settings);
      } catch (e) {
        ok = false;
        log("Could not read events for a calendar", e);
      }
    }
    await ensureChannels(userId, token, cals, states);
  }

  recs = await loadRecords(userId, SYNC_ENTITIES);
  await pushTasks(userId, recs, fresh, tokens);
  return ok;
}

const running = new Map<string, Promise<boolean>>();
const again = new Set<string>();
/** Users whose next run also reads the list of calendars, not only their events. */
const relistNext = new Set<string>();

/**
 * Sync one user now. Concurrent calls for the same user coalesce into one follow-up run. Resolves
 * to whether the last run reached every calendar. `relist` also looks for new calendars, which is
 * otherwise done once an hour.
 */
export function syncUser(userId: string, opts: { relist?: boolean } = {}): Promise<boolean> {
  if (opts.relist) relistNext.add(userId);
  const cur = running.get(userId);
  if (cur) {
    again.add(userId);
    return cur;
  }
  const p = (async () => {
    try {
      let ok: boolean;
      do {
        again.delete(userId);
        ok = await runSync(userId);
      } while (again.has(userId));
      return ok;
    } catch (e) {
      log("Sync failed", e);
      return false;
    } finally {
      running.delete(userId);
    }
  })();
  running.set(userId, p);
  return p;
}

// ---------- disconnect ----------

export interface DisconnectResult {
  calendars: number;
  events_removed_from_google: number;
}

/**
 * Disconnect one Google account: stop push channels, optionally delete the events Hours created in
 * Google, revoke the sign-in, forget all server-side state, and soft-delete the account, its calendars
 * and their mirrored events. Tasks are kept; references to the removed calendars are cleared.
 * Runs in the user's sync queue so it never overlaps a sync.
 */
export async function disconnectAccount(userId: string, accountId: string, opts: { removeEvents?: boolean } = {}): Promise<DisconnectResult | null> {
  // Wait for any sync in progress, then hold the queue so no new sync starts mid-way.
  while (running.get(userId)) await running.get(userId);
  let release!: (ok: boolean) => void;
  const hold = new Promise<boolean>((r) => (release = r));
  running.set(userId, hold);
  try {
    const recs = await loadRecords(userId, ["calendar_account", "calendar", "event", "task", "project", "category", "settings"]);
    const account = recs.calendar_account!.get(accountId);
    if (!account || account.deleted) return null;
    const calIds = new Set([...recs.calendar!.values()].filter((r) => r.data.account === accountId).map((r) => r.id));
    const states = [...(await calStates(userId)).values()].filter((st) => st.account_id === accountId || calIds.has(st.calendar_id));
    const accountLinks = (await links(userId)).filter((l) => calIds.has(l.calendar_id));
    const refresh = await getSecret(userId, REFRESH_KIND, accountId);

    // Google side: best effort. A revoked or expired sign-in must not block disconnecting.
    let removed = 0;
    let token: string | null = null;
    try {
      token = await accessToken(userId, accountId);
    } catch (e) {
      log("Could not sign in to Google while disconnecting", e);
    }
    if (token) {
      for (const st of states) {
        if (st.channel_id && st.channel_resource_id) await stopChannel(token, st.channel_id, st.channel_resource_id);
      }
      if (opts.removeEvents) {
        for (const l of accountLinks) {
          const cal = recs.calendar!.get(l.calendar_id);
          const googleCal = cal ? String(cal.data.google_id) : null;
          if (!googleCal) continue;
          try {
            await deleteEvent(token, googleCal, l.google_event_id);
            removed++;
          } catch (e) {
            log("Could not remove an event Hours created", e);
          }
        }
      }
    }
    if (refresh) await revokeToken(refresh);
    accessCache.delete(`${userId}\n${accountId}`);

    // Server-only state.
    await deleteSecret(userId, REFRESH_KIND, accountId);
    await asUser(userId, async (tx) => {
      if (calIds.size) {
        await tx`DELETE FROM google_task_events WHERE user_id = ${userId} AND calendar_id IN ${tx([...calIds])}`;
        await tx`DELETE FROM google_calendar_state WHERE user_id = ${userId} AND calendar_id IN ${tx([...calIds])}`;
      }
      await tx`DELETE FROM google_calendar_state WHERE user_id = ${userId} AND account_id = ${accountId}`;
      await tx`DELETE FROM google_accounts WHERE user_id = ${userId} AND account_id = ${accountId}`;
    });

    // Synced records.
    const changes: Omit<Change, "hlc">[] = [{ entity: "calendar_account", id: accountId, fields: { deleted: true } }];
    for (const id of calIds) changes.push({ entity: "calendar", id, fields: { deleted: true } });
    for (const e of live(recs.event)) if (calIds.has(String(e.data.calendar))) changes.push({ entity: "event", id: e.id, fields: { deleted: true } });
    const linkedTasks = new Set(accountLinks.map((l) => l.task_id));
    for (const t of live(recs.task)) {
      const f: Record<string, unknown> = {};
      if (linkedTasks.has(t.id)) f.google_event_id = null;
      if (t.data.calendar && calIds.has(String(t.data.calendar))) f.calendar = null;
      if (Object.keys(f).length) changes.push({ entity: "task", id: t.id, fields: f });
    }
    for (const p of live(recs.project)) {
      if (p.data.calendar_override && calIds.has(String(p.data.calendar_override))) changes.push({ entity: "project", id: p.id, fields: { calendar_override: null } });
    }
    for (const c of live(recs.category)) {
      if (c.data.default_calendar && calIds.has(String(c.data.default_calendar))) changes.push({ entity: "category", id: c.id, fields: { default_calendar: null } });
    }
    for (const st of live(recs.settings)) {
      if (st.data.default_calendar && calIds.has(String(st.data.default_calendar))) changes.push({ entity: "settings", id: st.id, fields: { default_calendar: null } });
    }
    await writeChanges(userId, changes);
    return { calendars: calIds.size, events_removed_from_google: removed };
  } finally {
    running.delete(userId);
    release(true);
  }
}

const pending = new Map<string, ReturnType<typeof setTimeout>>();

/** Schedule a sync shortly (webhooks often arrive in bursts). */
export function requestSync(userId: string, delayMs = 2000) {
  if (!googleConfigured() || pending.has(userId)) return;
  pending.set(userId, setTimeout(() => {
    pending.delete(userId);
    void syncUser(userId);
  }, delayMs));
}

/** Polling fallback: sync every user with a connected Google account. */
export async function syncAllUsers() {
  if (!googleConfigured()) return;
  const users: { id: string }[] = await sql`SELECT id FROM users`;
  for (const u of users) {
    if ((await accountsOf(u.id)).length) await syncUser(u.id);
  }
}
