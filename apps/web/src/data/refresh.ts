// "Sync now": send this device's changes, have the server read every Google calendar, then fetch the
// result. Used by pulling down on a page and by the Sync now buttons in Settings.

import { api } from "./api.ts";
import { store } from "./store.ts";
import { sync } from "./sync.ts";

/** "google" means Hours itself is up to date but Google could not be reached; "running" that it is still reading. */
export type RefreshResult = "done" | "offline" | "error" | "google" | "running";

let current: Promise<RefreshResult> | null = null;

/** Pulling again while one is under way joins it. */
export function refreshAll(): Promise<RefreshResult> {
  current ??= refresh().finally(() => {
    current = null;
  });
  return current;
}

async function refresh(): Promise<RefreshResult> {
  // First, so tasks just scheduled here reach Google in the same go.
  await sync.run();
  if (sync.status !== "idle") return sync.status === "offline" ? "offline" : "error";
  if (!store.all("calendar_account").length) return "done";
  let result: RefreshResult = "done";
  try {
    const { status } = await api<{ status: "done" | "failed" | "running" | "not_connected" }>("/google/sync", { method: "POST" });
    if (status === "failed") result = "google";
    else if (status === "running") result = "running";
  } catch {
    result = "google";
  }
  await sync.run();
  if (sync.status !== "idle") return sync.status === "offline" ? "offline" : "error";
  return result;
}
