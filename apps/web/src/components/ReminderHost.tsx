// Mount once in App. Starts the reminder engine, offers notification permission from a quiet
// in-app line (never on load: only once reminders exist), and, when system notifications are not
// allowed, lists due reminders as quiet lines with their actions. Hidden on the ambient screen,
// which shows reminders its own way.

import { useEffect } from "react";
import { useLocation } from "wouter";
import { useIsPhone } from "../app/ui.tsx";
import { useAll } from "../data/store.ts";
import {
  ACTION_LABELS, actOnReminder, markPermissionAsked, requestNotificationPermission, startReminders,
  useDueReminders, useNotificationPermission,
} from "../data/reminders.ts";
import { IconClose } from "./icons.tsx";
import { usePausedUntil } from "../data/devicePrefs.ts";

export { startReminders };

export function ReminderHost() {
  useEffect(() => startReminders(), []);
  const [loc] = useLocation();
  const phone = useIsPhone();
  const reminders = useAll("reminder");
  const due = useDueReminders();
  const { permission, asked } = useNotificationPermission();
  const paused = usePausedUntil();

  // Ambient shows reminders its own way; a paused device stays silent.
  if (loc.startsWith("/ambient") || loc.startsWith("/onboarding") || loc.startsWith("/close") || paused) return null;

  const showPrompt = permission === "default" && !asked && reminders.length > 0;
  const showDue = permission !== "granted" ? due.slice(-3) : [];
  if (!showPrompt && !showDue.length) return null;

  return (
    <aside
      aria-label="Reminders"
      aria-live="polite"
      style={{
        position: "fixed",
        zIndex: 30,
        right: phone ? "calc(12px + var(--sar))" : "calc(24px + var(--sar))",
        left: phone ? "calc(12px + var(--sal))" : undefined,
        // Top corner on every size, so it never covers the add bar at the bottom.
        top: phone ? "calc(12px + var(--sat))" : "calc(84px + var(--sat))",
        width: phone ? undefined : 420,
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      {showDue.map((f) => (
        <div key={f.key} style={lineStyle}>
          <div style={{ minWidth: 0, flex: "1 1 auto", display: "flex", flexDirection: "column", gap: 2 }}>
            <span style={{ fontSize: 15, overflowWrap: "anywhere" }}>{f.title}</span>
            {f.body && <span className="quiet" style={{ fontSize: 13 }}>{f.body}</span>}
          </div>
          {f.actions.map((a) => (
            <button key={a} type="button" className="pill" style={{ height: 36, fontSize: 13, padding: "0 12px" }} onClick={() => actOnReminder(f, a)}>
              {a === "snooze" ? "Later" : ACTION_LABELS[a]}
            </button>
          ))}
          <button type="button" className="icon-btn" aria-label="Dismiss reminder" onClick={() => actOnReminder(f, "dismiss")}>
            <IconClose size={16} />
          </button>
        </div>
      ))}
      {showPrompt && (
        <div style={lineStyle}>
          <span style={{ fontSize: 14, flex: "1 1 auto", minWidth: 0 }}>Show reminders as notifications on this device?</span>
          <button type="button" className="pill" style={{ height: 36, fontSize: 13 }} onClick={() => void requestNotificationPermission()}>
            Allow
          </button>
          <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 44, padding: "0 6px" }} onClick={markPermissionAsked}>
            Not now
          </button>
        </div>
      )}
    </aside>
  );
}

const lineStyle = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "8px 8px 8px 18px",
  borderRadius: 20,
  background: "var(--surface)",
  border: "1px solid var(--border)",
} as const;
