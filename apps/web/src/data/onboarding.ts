// Setup tracking. There are two kinds of setup:
//
// - "account": the very first sign-in for an account that has nothing yet. The full flow: Google,
//   categories, the assistant, then this device's own choices.
// - "device": an account that already has data, signing in on this device for the first time.
//   A short flow with only device-local choices (theme, notifications, home time zone, ambient).
//
// Completion is stored per user id in localStorage["hours.onboarded"], so it is per device and per
// person. Each value is { at, kind }; older values are a plain ISO time and count as "account".
// A setup in progress is kept in sessionStorage so it survives the Google sign-in round trip and
// keeps its kind even after the account stops looking new (for example once Google is connected).

import { useSyncExternalStore } from "react";
import { useAuth } from "../app/auth.tsx";
import { useAll } from "./store.ts";

export type OnboardingKind = "account" | "device";

interface Done {
  at: string;
  kind: OnboardingKind;
}

const KEY = "hours.onboarded";
const PROGRESS_KEY = "hours.onboarding.progress";
const listeners = new Set<() => void>();

function parse(raw: string | null): Record<string, Done> {
  let v: unknown = null;
  try {
    v = raw ? JSON.parse(raw) : null;
  } catch {
    return {};
  }
  if (!v || typeof v !== "object") return {};
  const out: Record<string, Done> = {};
  for (const [id, entry] of Object.entries(v as Record<string, unknown>)) {
    if (typeof entry === "string") out[id] = { at: entry, kind: "account" };
    else if (entry && typeof entry === "object" && typeof (entry as Done).at === "string") {
      out[id] = { at: (entry as Done).at, kind: (entry as Done).kind === "device" ? "device" : "account" };
    }
  }
  return out;
}

function readRaw(): string {
  try {
    return localStorage.getItem(KEY) ?? "{}";
  } catch {
    return "{}";
  }
}

// Cached snapshot so useSyncExternalStore sees a stable value between changes.
let snapshot = typeof localStorage === "undefined" ? "{}" : readRaw();

function refresh() {
  snapshot = readRaw();
  for (const l of listeners) l();
}

if (typeof window !== "undefined") window.addEventListener("storage", (e) => e.key === KEY && refresh());

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function isOnboarded(userId: string): boolean {
  return !!parse(readRaw())[userId];
}

/** Which setup this person finished (or skipped) on this device, or null if none yet. */
export function onboardedKind(userId: string): OnboardingKind | null {
  return parse(readRaw())[userId]?.kind ?? null;
}

/**
 * Record that this person finished or skipped setup on this device. A finished account setup
 * already covers this device, so re-running device setup later never downgrades it.
 */
export function markOnboarded(userId: string, kind: OnboardingKind = "account") {
  const map = parse(readRaw());
  const keep: OnboardingKind = map[userId]?.kind === "account" ? "account" : kind;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...map, [userId]: { at: new Date().toISOString(), kind: keep } }));
  } catch {
    /* storage unavailable: setup may show again next time */
  }
  refresh();
}

// ---------- Setup in progress (this tab only) ----------

export interface OnboardingProgress {
  userId: string;
  kind: OnboardingKind;
  step: string;
}

export function readProgress(userId: string): OnboardingProgress | null {
  try {
    const raw = sessionStorage.getItem(PROGRESS_KEY);
    const v = raw ? (JSON.parse(raw) as OnboardingProgress) : null;
    if (v && v.userId === userId && (v.kind === "account" || v.kind === "device") && typeof v.step === "string") return v;
  } catch {
    /* storage unavailable or unreadable */
  }
  return null;
}

export function saveProgress(p: OnboardingProgress) {
  try {
    sessionStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable: setup restarts after the Google round trip */
  }
}

export function clearProgress() {
  try {
    sessionStorage.removeItem(PROGRESS_KEY);
    sessionStorage.removeItem("hours.onboarding.step"); // key used by the first version of setup
  } catch {
    /* storage unavailable */
  }
}

// ---------- Deciding ----------

/**
 * Whether the signed-in person should see setup on this device, and which kind.
 *
 * Nothing is decided until the first pull has finished, so an existing account is never mistaken
 * for a new one. Then: already finished or skipped here, no setup. A setup already in progress in
 * this tab keeps its kind. Otherwise an account with no calendar accounts, tasks, habits or
 * projects gets account setup, and any other account gets device setup.
 */
export function useOnboarding(): { needed: boolean; kind: OnboardingKind | null } {
  const { session, status, firstSyncDone } = useAuth();
  const raw = useSyncExternalStore(subscribe, () => snapshot);
  const accounts = useAll("calendar_account");
  const tasks = useAll("task");
  const habits = useAll("habit");
  const projects = useAll("project");

  if (status !== "ready" || !session || !firstSyncDone) return { needed: false, kind: null };
  if (parse(raw)[session.userId]) return { needed: false, kind: null };
  const inProgress = readProgress(session.userId);
  if (inProgress) return { needed: true, kind: inProgress.kind };
  const fresh = !accounts.length && !tasks.length && !habits.length && !projects.length;
  return { needed: true, kind: fresh ? "account" : "device" };
}

/** Kept for App.tsx: true when some kind of setup should show. */
export function useNeedsOnboarding(): boolean {
  return useOnboarding().needed;
}
