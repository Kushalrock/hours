// Sync engine: push the outbox, pull everything newer than the cursor. Runs on change (debounced),
// on focus, when the network returns, and every 30 seconds.

import type { PullResponse, PushResponse } from "@hours/shared";
import { api, ApiError } from "./api.ts";
import { store } from "./store.ts";

type Status = "idle" | "syncing" | "offline" | "error";

class SyncEngine {
  status: Status = "idle";
  lastSynced: Date | null = null;
  private running = false;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<() => void>();
  onSignedOut: (() => void) | null = null;
  onMustChangePassword: (() => void) | null = null;

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  private set(s: Status) {
    this.status = s;
    for (const l of this.listeners) l();
  }

  start() {
    store.onLocalChange = () => this.soon();
    window.addEventListener("focus", this.onWake);
    window.addEventListener("online", this.onWake);
    document.addEventListener("visibilitychange", this.onWake);
    this.interval = setInterval(() => void this.run(), 30_000);
    void this.run();
  }

  stop() {
    store.onLocalChange = null;
    window.removeEventListener("focus", this.onWake);
    window.removeEventListener("online", this.onWake);
    document.removeEventListener("visibilitychange", this.onWake);
    if (this.interval) clearInterval(this.interval);
    if (this.timer) clearTimeout(this.timer);
  }

  private onWake = () => {
    if (document.visibilityState !== "hidden") void this.run();
  };

  soon() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), 400);
  }

  async run(): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    this.set("syncing");
    try {
      // Push in batches.
      for (;;) {
        const batch = store.takeOutbox();
        if (!batch.length) break;
        const res = await api<PushResponse>("/sync/push", { body: { changes: batch } });
        store.ackOutbox(batch.length);
        store.noteConflicts(res.overwritten);
      }
      // Pull until caught up.
      for (;;) {
        const res = await api<PullResponse>(`/sync/pull?cursor=${store.meta.cursor}`);
        store.applyRemote(res.records);
        store.setCursor(res.cursor);
        if (!res.more) break;
      }
      await store.flush();
      this.lastSynced = new Date();
      this.set("idle");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) this.onSignedOut?.();
      else if (e instanceof ApiError && e.status === 403 && e.body.must_change_password) this.onMustChangePassword?.();
      this.set(e instanceof ApiError && e.status === 0 ? "offline" : "error");
    } finally {
      this.running = false;
      if (this.again) {
        this.again = false;
        void this.run();
      }
    }
  }
}

export const sync = new SyncEngine();
