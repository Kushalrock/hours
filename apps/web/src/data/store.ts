// Local-first store. Every device works offline against its own copy, persisted in IndexedDB.
// Each local change is applied immediately, stamped with an HLC and queued in the outbox for sync.

import { openDB, type IDBPDatabase } from "idb";
import { useSyncExternalStore } from "react";
import {
  Clock, ENTITY_NAMES, mergeFields, newId,
  type Change, type EntityMap, type EntityName, type HLC, type SyncedRecord,
} from "@hours/shared";

type AnyRec = { id: string; updated_at: HLC; deleted: boolean } & Record<string, unknown>;
type WriteHook = (raw: AnyRec | undefined, view: AnyRec | undefined, fields: Record<string, unknown>) => Record<string, unknown>;
type Listener = () => void;

interface Meta {
  cursor: number;
  clock: HLC | null;
  node: string;
  outbox: Change[];
}

const emptyData = () => new Map<EntityName, Map<string, AnyRec>>(ENTITY_NAMES.map((e) => [e, new Map()]));
const newMeta = (): Meta => ({ cursor: 0, clock: null, node: newId().slice(-8).toLowerCase(), outbox: [] });

export class Store {
  private data = emptyData();
  private clocks = new Map<string, Record<string, HLC>>();
  private cache = new Map<EntityName, AnyRec[]>();
  private listeners = new Set<Listener>();
  private db: IDBPDatabase | null = null;
  private dirty = new Set<string>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  meta: Meta = newMeta();
  clock = new Clock(this.meta.node);
  loaded = false;
  /** Called after each local change so the sync engine can push soon. */
  onLocalChange: (() => void) | null = null;
  /** Fields a newer change from another device overwrote: `${entity}:${id}` → field names. */
  conflicts = new Map<string, string[]>();
  version = 0;
  /** Goes up each time the store is closed, so work begun for one account never lands in the next. */
  session = 0;
  private closing: Promise<void> = Promise.resolve();

  async open(userId: string) {
    await this.closing;
    this.db = await openDB(`hours-${userId}`, 1, {
      upgrade(db) {
        db.createObjectStore("records");
        db.createObjectStore("meta");
      },
    });
    const meta = (await this.db.get("meta", "meta")) as Meta | undefined;
    if (meta) this.meta = meta;
    this.clock = new Clock(this.meta.node, this.meta.clock);
    const tx = this.db.transaction("records");
    let cursor = await tx.store.openCursor();
    while (cursor) {
      const v = cursor.value as { entity: EntityName; rec: AnyRec; clocks: Record<string, HLC> };
      this.data.get(v.entity)?.set(v.rec.id, v.rec);
      this.clocks.set(`${v.entity}:${v.rec.id}`, v.clocks);
      cursor = await cursor.continue();
    }
    this.loaded = true;
    this.emit(ENTITY_NAMES);
  }

  /**
   * Save what is pending and forget everything in memory, including the sync position, so another
   * account can be opened without reloading the page. Listeners are not told: the next open() does
   * that, and until then no screen should redraw from an empty store.
   */
  close(): Promise<void> {
    const db = this.db;
    const saved = this.flush().catch(() => undefined);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.db = null;
    this.data = emptyData();
    this.clocks = new Map();
    this.dirty = new Set();
    this.conflicts = new Map();
    this.meta = newMeta();
    this.clock = new Clock(this.meta.node);
    this.loaded = false;
    this.cache.clear();
    this.transformed.clear();
    this.version++;
    this.session++;
    this.closing = saved.then(() => db?.close());
    return this.closing;
  }

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  private emit(entities: Iterable<EntityName>) {
    for (const e of entities) this.cache.delete(e);
    this.version++;
    for (const l of this.listeners) l();
  }

  private transforms = new Map<EntityName, (r: AnyRec) => AnyRec>();
  private transformed = new Map<string, { src: AnyRec; out: AnyRec }>();

  /**
   * Derive how records of one entity are read, without changing what is stored or synced
   * (used to show meetings in this device's current time zone).
   */
  setTransform(entity: EntityName, fn: ((r: AnyRec) => AnyRec) | null) {
    if (fn) this.transforms.set(entity, fn);
    else this.transforms.delete(entity);
    this.invalidate(entity);
  }

  private writeHooks = new Map<EntityName, WriteHook>();

  /**
   * Adjust fields before they are written (used to keep a task's date, times and zone consistent
   * when it is shown converted to this device's zone). `view` is the record as the app sees it.
   */
  setWriteHook(entity: EntityName, fn: WriteHook | null) {
    if (fn) this.writeHooks.set(entity, fn);
    else this.writeHooks.delete(entity);
  }

  /** Re-derive an entity's records (e.g. after the device's time zone changed). */
  invalidate(entity: EntityName) {
    for (const k of [...this.transformed.keys()]) if (k.startsWith(`${entity}:`)) this.transformed.delete(k);
    this.emit([entity]);
  }

  private view(entity: EntityName, r: AnyRec): AnyRec {
    const fn = this.transforms.get(entity);
    if (!fn) return r;
    const key = `${entity}:${r.id}`;
    const hit = this.transformed.get(key);
    if (hit && hit.src === r) return hit.out;
    const out = fn(r);
    this.transformed.set(key, { src: r, out });
    return out;
  }

  /** The stored record, before any read transform (e.g. a task in its own time zone). */
  getRaw<E extends EntityName>(entity: E, id: string | null | undefined): EntityMap[E] | undefined {
    if (!id) return undefined;
    const r = this.data.get(entity)?.get(id);
    return r && !r.deleted ? (r as unknown as EntityMap[E]) : undefined;
  }

  get<E extends EntityName>(entity: E, id: string | null | undefined): EntityMap[E] | undefined {
    if (!id) return undefined;
    const r = this.data.get(entity)?.get(id);
    return r && !r.deleted ? (this.view(entity, r) as unknown as EntityMap[E]) : undefined;
  }

  /** Live (non-deleted) records. Stable array reference until the entity changes. */
  all<E extends EntityName>(entity: E): EntityMap[E][] {
    let c = this.cache.get(entity);
    if (!c) {
      c = [...this.data.get(entity)!.values()].filter((r) => !r.deleted).map((r) => this.view(entity, r));
      this.cache.set(entity, c);
    }
    return c as unknown as EntityMap[E][];
  }

  map<E extends EntityName>(entity: E): Map<string, EntityMap[E]> {
    return new Map(this.all(entity).map((r) => [r.id, r]));
  }

  /** Create a record. Every field is written so other devices get the whole record. */
  create<E extends EntityName>(entity: E, rec: Omit<EntityMap[E], "updated_at"> & { id?: string }): EntityMap[E] {
    const id = rec.id ?? newId();
    let fields = { ...rec, id, deleted: false } as Record<string, unknown>;
    delete fields.updated_at;
    const hook = this.writeHooks.get(entity);
    if (hook) fields = hook(undefined, undefined, fields);
    this.change(entity, id, fields);
    return this.get(entity, id)!;
  }

  update<E extends EntityName>(entity: E, id: string, fields: Partial<EntityMap[E]>) {
    let f = { ...fields } as Record<string, unknown>;
    delete f.id;
    delete f.updated_at;
    const hook = this.writeHooks.get(entity);
    if (hook) {
      const raw = this.data.get(entity)?.get(id);
      f = hook(raw, raw ? this.view(entity, raw) : undefined, f);
    }
    if (Object.keys(f).length) this.change(entity, id, f);
  }

  remove(entity: EntityName, id: string) {
    this.change(entity, id, { deleted: true });
  }

  /** Several changes as one notification. */
  batch(fn: () => void) {
    // A batch inside a batch joins the outer one, which notifies once at its end.
    if (this.batching) {
      fn();
      return;
    }
    const prev = this.onLocalChange;
    const touched = new Set<EntityName>();
    this.batching = touched;
    try {
      fn();
    } finally {
      this.batching = null;
      this.onLocalChange = prev;
      this.emit(touched);
      this.onLocalChange?.();
    }
  }

  private batching: Set<EntityName> | null = null;

  private change(entity: EntityName, id: string, fields: Record<string, unknown>) {
    const hlc = this.clock.now();
    const key = `${entity}:${id}`;
    const cur = this.data.get(entity)!.get(id);
    const merged = mergeFields(cur ?? {}, this.clocks.get(key) ?? {}, fields, hlc);
    const rec = { ...merged.data, id, updated_at: hlc, deleted: merged.data.deleted === true } as AnyRec;
    this.data.get(entity)!.set(id, rec);
    this.clocks.set(key, merged.clocks);
    this.meta.outbox.push({ entity, id, fields, hlc });
    this.meta.clock = this.clock.last;
    this.markDirty(entity, id);
    if (this.batching) {
      this.batching.add(entity);
      return;
    }
    this.emit([entity]);
    this.onLocalChange?.();
  }

  /** Apply records pulled from the server, then re-apply any local changes not yet pushed. */
  applyRemote(records: SyncedRecord[]) {
    if (!records.length) return;
    const touched = new Set<EntityName>();
    const pending = new Map<string, Change[]>();
    for (const c of this.meta.outbox) {
      const k = `${c.entity}:${c.id}`;
      (pending.get(k) ?? pending.set(k, []).get(k)!).push(c);
    }
    for (const r of records) {
      if (!this.data.has(r.entity)) continue;
      this.clock.receive(r.updated_at);
      const key = `${r.entity}:${r.id}`;
      let data = r.data;
      let clocks = r.clocks;
      for (const c of pending.get(key) ?? []) {
        const m = mergeFields(data, clocks, c.fields, c.hlc);
        data = m.data;
        clocks = m.clocks;
      }
      const updated = Object.values(clocks).reduce((a, b) => (b > a ? b : a), r.updated_at);
      this.data.get(r.entity)!.set(r.id, { ...data, id: r.id, updated_at: updated, deleted: data.deleted === true } as AnyRec);
      this.clocks.set(key, clocks);
      this.markDirty(r.entity, r.id);
      touched.add(r.entity);
    }
    this.meta.clock = this.clock.last;
    this.emit(touched);
  }

  noteConflicts(list: { entity: EntityName; id: string; fields: string[] }[]) {
    for (const c of list) this.conflicts.set(`${c.entity}:${c.id}`, c.fields);
    if (list.length) this.emit(new Set(list.map((c) => c.entity)));
  }

  takeOutbox(max = 500): Change[] {
    return this.meta.outbox.slice(0, max);
  }

  ackOutbox(n: number) {
    this.meta.outbox.splice(0, n);
    this.scheduleFlush();
  }

  setCursor(c: number) {
    this.meta.cursor = c;
    this.scheduleFlush();
  }

  private markDirty(entity: EntityName, id: string) {
    this.dirty.add(`${entity}:${id}`);
    this.scheduleFlush();
  }

  private scheduleFlush() {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => void this.flush(), 150);
  }

  async flush() {
    this.flushTimer = null;
    if (!this.db) return;
    // Held here because close() swaps these out while a write is still under way.
    const { data, clocks, meta } = this;
    const keys = [...this.dirty];
    this.dirty.clear();
    const tx = this.db.transaction(["records", "meta"], "readwrite");
    const recs = tx.objectStore("records");
    for (const k of keys) {
      const [entity, id] = k.split(/:(.*)/s) as [EntityName, string];
      const rec = data.get(entity)?.get(id);
      if (rec) await recs.put({ entity, rec, clocks: clocks.get(k) ?? {} }, k);
    }
    await tx.objectStore("meta").put(meta, "meta");
    await tx.done;
  }

  /** Remove the local copy (sign-out). */
  async wipe(userId: string) {
    await this.close();
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(`hours-${userId}`);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  }
}

export const store = new Store();

/** Live records of one entity. */
export function useAll<E extends EntityName>(entity: E): EntityMap[E][] {
  return useSyncExternalStore(store.subscribe, () => store.all(entity));
}

export function useRecord<E extends EntityName>(entity: E, id: string | null | undefined): EntityMap[E] | undefined {
  return useSyncExternalStore(store.subscribe, () => store.get(entity, id));
}

/** Re-render on any store change; use with derived values computed during render. */
export function useStoreVersion(): number {
  return useSyncExternalStore(store.subscribe, () => store.version);
}
