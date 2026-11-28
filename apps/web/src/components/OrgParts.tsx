// Small pieces shared by the Projects, Project detail and Category detail screens.

import type { ReactNode } from "react";
import { Link } from "wouter";
import type { Task, TriState } from "@hours/shared";
import { toggleDone } from "../data/actions.ts";
import { whenLabel } from "../data/projects.ts";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { useTheme } from "../theme/theme.tsx";
import { IconArrowLeft } from "./icons.tsx";
import { SoftCircle } from "./SoftCircle.tsx";

/** On/off switch. A real button with role="switch" and a 44 px tall target. */
export function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      style={{ border: "none", background: "transparent", padding: 0, height: 44, display: "inline-flex", alignItems: "center", cursor: "pointer", flex: "none" }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 44,
          height: 26,
          borderRadius: 999,
          background: on ? "var(--text)" : "transparent",
          border: on ? "1px solid var(--text)" : "1px solid var(--border)",
          position: "relative",
          display: "block",
        }}
      >
        <span
          style={{
            position: "absolute",
            top: 2,
            left: on ? 20 : 2,
            width: 20,
            height: 20,
            borderRadius: "50%",
            background: on ? "var(--ground)" : "var(--open-ring)",
          }}
        />
      </span>
    </button>
  );
}

/** On / Off / Inherit as three small pills. `inheritLabel` explains what inherit resolves to. */
export function TriToggle({ value, onChange, inheritLabel, label }: { value: TriState; onChange: (v: TriState) => void; inheritLabel: string; label: string }) {
  const opts: { v: TriState; text: string }[] = [
    { v: "on", text: "On" },
    { v: "off", text: "Off" },
    { v: "inherit", text: inheritLabel },
  ];
  return (
    <div role="group" aria-label={label} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {opts.map((o) => (
        <button key={o.v} type="button" className="pill" aria-pressed={value === o.v} onClick={() => onChange(o.v)} style={{ height: 34, fontSize: 13, padding: "0 12px" }}>
          {o.text}
        </button>
      ))}
    </div>
  );
}

/** Thin progress bar with "n of m done" under it. Category colour fills the done part. */
export function Progress({ done, total, colour }: { done: number; total: number; colour: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <span style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
      <span
        role="img"
        aria-label={`${done} of ${total} done`}
        style={{ height: 3, borderRadius: 2, background: "var(--rule)", position: "relative", overflow: "hidden", display: "block" }}
      >
        <span style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${pct}%`, background: colour }} />
      </span>
      <span style={{ fontSize: 12, color: "var(--quiet)" }}>{total ? `${done} of ${total} done` : "No tasks yet"}</span>
    </span>
  );
}

/** Section heading: uppercase tracked label with an optional rule under it. */
export function SectionLabel({ children, ruled, right }: { children: ReactNode; ruled?: boolean; right?: ReactNode }) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "baseline",
        gap: 12,
        paddingBottom: 8,
        borderBottom: ruled ? "1px solid var(--border)" : undefined,
      }}
    >
      <span className="label" style={{ display: "flex", alignItems: "center", gap: 8 }}>{children}</span>
      {right}
    </div>
  );
}

/** "Projects" back link used at the top of detail screens. */
export function BackLink({ href = "/projects", children = "Projects" }: { href?: string; children?: ReactNode }) {
  const { study } = useTheme();
  return (
    <Link
      href={href}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        height: 44,
        fontSize: study ? 13 : 15,
        letterSpacing: study ? "0.12em" : undefined,
        textTransform: study ? "uppercase" : undefined,
        color: "var(--quiet)",
        textDecoration: "none",
      }}
    >
      <IconArrowLeft size={18} />
      {children}
    </Link>
  );
}

/** One task: title, when, soft circle. Opens the task panel on click. `readOnly` (finished projects) leaves out the circle. */
export function TaskLine({ task, day, last, size, readOnly }: { task: Task; day: string; last?: boolean; size?: number; readOnly?: boolean }) {
  const { study } = useTheme();
  const { openTask } = useUI();
  const phone = useIsPhone();
  const done = !!task.completed_at;
  return (
    <div
      onClick={() => openTask(task.id)}
      style={{
        display: "grid",
        gridTemplateColumns: phone ? "minmax(0, 1fr) 44px" : "minmax(0, 1fr) 160px 44px",
        gap: phone ? 8 : 16,
        alignItems: "center",
        padding: "4px 0",
        borderTop: "1px solid var(--rule)",
        borderBottom: last ? "1px solid var(--rule)" : undefined,
        cursor: "pointer",
      }}
    >
      <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
        <span
          className={study ? "serif" : undefined}
          style={{ fontSize: size ?? (study ? 21 : 19), color: done ? "var(--done)" : "var(--text)", overflowWrap: "anywhere" }}
        >
          {task.title}
        </span>
        {phone && <span style={{ fontSize: 12, color: "var(--quiet)" }}>{whenLabel(task, day)}</span>}
      </span>
      {!phone && <span style={{ fontSize: 13, color: "var(--quiet)", textAlign: "right" }}>{whenLabel(task, day)}</span>}
      {readOnly ? <span aria-hidden="true" /> : <SoftCircle done={done} small label={task.title} onToggle={() => toggleDone(task)} />}
    </div>
  );
}

/** Focus the add bar on the page (header "Add task" buttons). */
export function focusAddBar() {
  const input = document.querySelector<HTMLInputElement>(".addbar input");
  if (!input) return;
  input.scrollIntoView({ block: "center", behavior: "smooth" });
  input.focus({ preventScroll: true });
}

/** Setting row: label (with optional hint) on the left, control on the right. Wraps on phones. */
export function SettingRow({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "8px 16px", minHeight: 50, padding: "6px 0", borderBottom: "1px solid var(--rule)" }}>
      <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
        <span style={{ fontSize: 16 }}>{label}</span>
        {hint && <span style={{ fontSize: 12, color: "var(--quiet)" }}>{hint}</span>}
      </div>
      {children}
    </div>
  );
}
