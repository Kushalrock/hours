// Sync protocol shared by client and server.
// Devices push field-level changes stamped with an HLC and pull everything newer than a cursor.
// The server keeps the latest value per field (last writer wins by HLC).

import type { EntityName, HLC } from "./types.ts";

export interface Change {
  entity: EntityName;
  id: string;
  /** Changed fields only. `deleted: true` is a soft delete. */
  fields: Record<string, unknown>;
  hlc: HLC;
}

export interface PushRequest {
  changes: Change[];
}

export interface PushResponse {
  /** Server cursor after applying the push. */
  cursor: number;
  /** Fields the server rejected because a newer value already existed. */
  overwritten: { entity: EntityName; id: string; fields: string[] }[];
}

export interface SyncedRecord {
  entity: EntityName;
  id: string;
  data: Record<string, unknown>;
  /** Per-field HLC. */
  clocks: Record<string, HLC>;
  updated_at: HLC;
  deleted: boolean;
}

export interface PullResponse {
  records: SyncedRecord[];
  cursor: number;
  more: boolean;
}

/**
 * Merge field changes into a record using per-field LWW.
 * Returns the fields that were applied and the ones a newer value beat.
 */
export function mergeFields(
  data: Record<string, unknown>,
  clocks: Record<string, HLC>,
  fields: Record<string, unknown>,
  hlc: HLC,
): { data: Record<string, unknown>; clocks: Record<string, HLC>; applied: string[]; rejected: string[] } {
  const nextData = { ...data };
  const nextClocks = { ...clocks };
  const applied: string[] = [];
  const rejected: string[] = [];
  for (const [k, v] of Object.entries(fields)) {
    if (k === "id" || k === "updated_at") continue;
    const cur = nextClocks[k];
    if (!cur || hlc > cur) {
      nextData[k] = v;
      nextClocks[k] = hlc;
      applied.push(k);
    } else if (hlc < cur) {
      rejected.push(k);
    }
  }
  return { data: nextData, clocks: nextClocks, applied, rejected };
}
