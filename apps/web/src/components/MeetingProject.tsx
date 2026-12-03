// Which project a meeting belongs to, picked like a task's: the meeting's category's projects first,
// then the others, or "No project" (the meeting then counts for its category only). Used in the
// meeting sheet and in the daily review. Linking only changes Hours; the Google event stays as it is.
// For a repeating meeting it asks whether the choice covers this one or every one.

import { useState } from "react";
import { isFinished, linkFor, linkKind, type CalendarEvent } from "@hours/shared";
import { eventCategory } from "../data/day.ts";
import { linkMeeting, linkScopes, unlinkMeeting, unlinkOneMeeting } from "../data/projects.ts";
import { store, useAll } from "../data/store.ts";
import { LinkScopeChoice } from "./LinkScopeChoice.tsx";

export function MeetingProject({ event, compact = false }: { event: CalendarEvent; compact?: boolean }) {
  const links = useAll("meeting_link");
  const projects = useAll("project");
  useAll("category");
  const [pending, setPending] = useState<string | null>(null);

  const link = linkFor(event, links);
  const current = link && store.get("project", link.project) ? link.project : "";
  const category = eventCategory(event);
  const open = projects.filter((p) => !isFinished(p) || p.id === current).sort((a, b) => a.name.localeCompare(b.name));
  const own = open.filter((p) => p.category === category);
  const others = open.filter((p) => p.category !== category);
  const catName = category ? store.get("category", category)?.name : null;
  const wide = link && current && linkKind(link) !== "single" ? linkKind(link) : null;

  const choose = (value: string) => {
    setPending(null);
    if (value === current) return;
    if (value === "") {
      if (!link) return;
      if (wide) setPending("");
      else unlinkMeeting(link.id);
      return;
    }
    if (linkScopes(event).length > 1) setPending(value);
    else linkMeeting(event, value, "one");
  };

  const pendingName = pending ? store.get("project", pending)?.name : null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <label style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: compact ? 13 : 14 }}>
        <span className="quiet">Project</span>
        <select
          className="input"
          aria-label={`Project for ${event.title || "this meeting"}`}
          value={pending ?? current}
          onChange={(e) => choose(e.target.value)}
          style={{ flex: compact ? "0 1 260px" : "1 1 220px", minWidth: 0, height: compact ? 36 : 44, fontSize: compact ? 13 : 14 }}
        >
          <option value="">{catName ? `No project (${catName} only)` : "No project"}</option>
          {own.length > 0 && (
            <optgroup label={catName ?? "Projects"}>
              {own.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </optgroup>
          )}
          {others.length > 0 && (
            <optgroup label="Other projects">
              {others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </optgroup>
          )}
        </select>
      </label>
      {wide && pending === null && (
        <span className="quiet" style={{ fontSize: 12 }}>
          {wide === "series" ? "Set for every meeting in this series." : `Set for every meeting called “${event.title.trim()}”.`}
        </span>
      )}
      {pending === "" && (
        <div role="group" aria-label="Which meetings" style={{ display: "flex", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
          <button type="button" className="btn" onClick={() => { unlinkOneMeeting(event); setPending(null); }}>Just this one</button>
          <button type="button" className="btn" onClick={() => { if (link) unlinkMeeting(link.id); setPending(null); }}>
            {wide === "series" ? "Every meeting in the series" : "Every meeting with this name"}
          </button>
          <button type="button" className="btn" style={{ border: "none" }} onClick={() => setPending(null)}>Cancel</button>
        </div>
      )}
      {pending && pendingName && (
        <LinkScopeChoice
          event={event}
          target={`Link to ${pendingName}`}
          onLink={(scope) => { linkMeeting(event, pending, scope); setPending(null); }}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}
