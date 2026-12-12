// Sync engine: field-level LWW merge on push, cursor-based pull.
// Writes for one user are serialised with an advisory lock so `seq` commits in order and pulls never skip rows.

import { Clock, ENTITY_NAMES, SERVER_OWNED, mergeFields, type Change, type EntityName, type HLC, type PullResponse, type PushResponse, type SyncedRecord } from "@hours/shared";
import { asUser, type Tx } from "./db.ts";

const ENTITIES = new Set<string>(ENTITY_NAMES);
const MAX_CHANGES = 2000;
const PULL_LIMIT = 1000;

/** Server's own clock for changes it makes (Google sync, carry-over jobs, imports). */
export const serverClock = new Clock("server");

export class SyncError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export function validateChanges(raw: unknown, allowServerOwned = false): Change[] {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { changes?: unknown }).changes)) {
    throw new SyncError("Expected { changes: [] }");
  }
  const changes = (raw as { changes: unknown[] }).changes;
  if (changes.length > MAX_CHANGES) throw new SyncError(`At most ${MAX_CHANGES} changes per push`);
  return changes.map((c, i) => {
    const ch = c as Partial<Change>;
    if (!ch || typeof ch.entity !== "string" || !ENTITIES.has(ch.entity)) throw new SyncError(`changes[${i}].entity invalid`);
    if (!allowServerOwned && SERVER_OWNED.includes(ch.entity as EntityName)) throw new SyncError(`changes[${i}].entity is server-owned`);
    if (typeof ch.id !== "string" || ch.id.length < 1 || ch.id.length > 64) throw new SyncError(`changes[${i}].id invalid`);
    if (typeof ch.hlc !== "string" || !/^\d{13}-[0-9a-f]{4}-[\w-]{1,64}$/.test(ch.hlc)) throw new SyncError(`changes[${i}].hlc invalid`);
    if (!ch.fields || typeof ch.fields !== "object" || Array.isArray(ch.fields)) throw new SyncError(`changes[${i}].fields invalid`);
    if (JSON.stringify(ch.fields).length > 100_000) throw new SyncError(`changes[${i}] too large`);
    return ch as Change;
  });
}

async function lockUser(tx: Tx, userId: string) {
  await tx`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
}

export async function applyChanges(tx: Tx, userId: string, changes: Change[]): Promise<PushResponse["overwritten"]> {
  await lockUser(tx, userId);
  const overwritten: PushResponse["overwritten"] = [];
  for (const ch of changes) {
    serverClock.receive(ch.hlc);
    const [row] = await tx`
      SELECT data, clocks, updated_at FROM records
      WHERE user_id = ${userId} AND entity = ${ch.entity} AND id = ${ch.id} FOR UPDATE`;
    const merged = mergeFields(row?.data ?? {}, row?.clocks ?? {}, ch.fields, ch.hlc);
    if (merged.rejected.length) overwritten.push({ entity: ch.entity, id: ch.id, fields: merged.rejected });
    if (!merged.applied.length && row) continue;
    const updatedAt: HLC = !row || ch.hlc > row.updated_at ? ch.hlc : row.updated_at;
    const deleted = merged.data.deleted === true;
    await tx`
      INSERT INTO records (user_id, entity, id, data, clocks, updated_at, deleted)
      VALUES (${userId}, ${ch.entity}, ${ch.id}, ${merged.data}, ${merged.clocks}, ${updatedAt}, ${deleted})
      ON CONFLICT (user_id, entity, id) DO UPDATE SET
        data = EXCLUDED.data, clocks = EXCLUDED.clocks, updated_at = EXCLUDED.updated_at,
        deleted = EXCLUDED.deleted, seq = nextval('records_seq')`;
  }
  return overwritten;
}

export async function push(userId: string, changes: Change[]): Promise<PushResponse> {
  return asUser(userId, async (tx) => {
    const overwritten = await applyChanges(tx, userId, changes);
    const [c] = await tx`SELECT COALESCE(MAX(seq), 0)::bigint AS cursor FROM records WHERE user_id = ${userId}`;
    return { cursor: Number(c.cursor), overwritten };
  });
}

/** Server-side writes (Google sync, jobs). Stamps changes with the server clock. */
export async function serverWrite(userId: string, changes: Omit<Change, "hlc">[]): Promise<void> {
  const stamped = changes.map((c) => ({ ...c, hlc: serverClock.now() }));
  await asUser(userId, (tx) => applyChanges(tx, userId, stamped));
}

export async function pull(userId: string, cursor: number, limit = PULL_LIMIT): Promise<PullResponse> {
  return asUser(userId, async (tx) => {
    const rows = await tx`
      SELECT entity, id, data, clocks, updated_at, deleted, seq FROM records
      WHERE user_id = ${userId} AND seq > ${cursor}
      ORDER BY seq ASC LIMIT ${limit + 1}`;
    const more = rows.length > limit;
    const page = more ? rows.slice(0, limit) : rows;
    const records: SyncedRecord[] = page.map((r: SyncedRecord & { seq: string }) => ({
      entity: r.entity, id: r.id, data: r.data, clocks: r.clocks, updated_at: r.updated_at, deleted: r.deleted,
    }));
    const last = page.at(-1) as { seq: string } | undefined;
    return { records, cursor: last ? Number(last.seq) : cursor, more };
  });
}

/** All live records for a user, grouped by entity (export, assistant tools). */
export async function allRecords(userId: string, includeDeleted = false): Promise<Record<EntityName, Record<string, unknown>[]>> {
  return asUser(userId, tx => readRecords(tx, userId, includeDeleted));
}

export async function readRecords(tx: Tx, userId: string, includeDeleted = false): Promise<Record<EntityName, Record<string, unknown>[]>> {
    const rows = includeDeleted
      ? await tx`SELECT entity, id, data FROM records WHERE user_id = ${userId}`
      : await tx`SELECT entity, id, data FROM records WHERE user_id = ${userId} AND deleted = FALSE`;
    const out = Object.fromEntries(ENTITY_NAMES.map((e) => [e, [] as Record<string, unknown>[]])) as Record<EntityName, Record<string, unknown>[]>;
    for (const r of rows) out[r.entity as EntityName]?.push({ ...r.data, id: r.id });
    return out;
}
