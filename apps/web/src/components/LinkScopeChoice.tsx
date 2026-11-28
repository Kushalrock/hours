// Asks how widely to link a meeting to a project: this meeting only, its whole Google series,
// or every meeting with the same title. Shown only when a wider choice exists.

import { useState } from "react";
import type { CalendarEvent } from "@hours/shared";
import { linkScopes, type LinkScope } from "../data/projects.ts";

const HINT: Record<LinkScope, (e: CalendarEvent) => string> = {
  series: () => "Includes weeks that were moved and weeks still to come. Cancelled weeks simply drop out.",
  title: (e) => `Any meeting on this calendar named “${e.title.trim()}”, now and later.`,
  one: () => "Only this meeting. The others stay as they are.",
};

function label(scope: LinkScope, e: CalendarEvent): string {
  if (scope === "series") return "Every meeting in this series";
  if (scope === "title") return `Every meeting called “${e.title.trim()}”`;
  return "Just this one";
}

/** Choice of how widely to link. The wider choice is preselected for a series; just this one otherwise. */
export function LinkScopeChoice({
  event,
  target,
  onLink,
  onCancel,
}: {
  event: CalendarEvent;
  /** Where the meeting is going, for the button: "Link to Website". */
  target: string;
  onLink: (scope: LinkScope) => void;
  onCancel: () => void;
}) {
  const scopes = linkScopes(event);
  const [scope, setScope] = useState<LinkScope>(scopes.includes("series") ? "series" : "one");
  const name = `link-scope-${event.id}`;
  return (
    <div role="group" aria-label={`How to link ${event.title}`} style={{ display: "flex", flexDirection: "column", gap: 4, padding: "8px 0 12px", borderBottom: "1px solid var(--rule)" }}>
      {scopes.map((s) => (
        <label key={s} style={{ display: "flex", alignItems: "flex-start", gap: 10, minHeight: 44, padding: "6px 0", cursor: "pointer" }}>
          <input type="radio" name={name} checked={scope === s} onChange={() => setScope(s)} style={{ marginTop: 4, accentColor: "var(--text)" }} />
          <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
            <span style={{ fontSize: 15, color: "var(--text)" }}>{label(s, event)}</span>
            <span style={{ fontSize: 12, color: "var(--quiet)" }}>{HINT[s](event)}</span>
          </span>
        </label>
      ))}
      <span style={{ display: "flex", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
        <button type="button" className="btn primary" onClick={() => onLink(scope)}>{target}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </span>
    </div>
  );
}
