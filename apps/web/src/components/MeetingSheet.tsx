// A small sheet for a meeting that has started or ended: say whether you attended, or when it
// really ran. Writes the same review record as the daily review. Hours never edits the meeting
// itself; the correction lives only in Hours. When the meeting's link still points to a finished
// project, a quiet line offers to reopen it, move the meeting elsewhere, or unlink it.

import { useEffect, useState } from "react";
import { Link } from "wouter";
import { formatLongDate, formatTime, isFinished, linkFor, nowMinutes, timeFromMinutes, toDateStr, type CalendarEvent } from "@hours/shared";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { projectsIn, relinkFromFinished, reopenProject, sortedCategories } from "../data/projects.ts";
import { planFor } from "../data/time.ts";
import { store, useStoreVersion } from "../data/store.ts";
import { HowItWent } from "./HowItWent.tsx";
import { MeetingProject } from "./MeetingProject.tsx";
import { IconClose } from "./icons.tsx";

export function MeetingSheet() {
  const { meeting, openMeeting, now } = useUI();
  const phone = useIsPhone();
  useStoreVersion();
  const close = () => openMeeting(null);

  useEffect(() => {
    if (!meeting) return;
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape") openMeeting(null);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [meeting, openMeeting]);

  if (!meeting) return null;
  const event = store.get("event", meeting.id);
  // Multi-day meetings use "<id>@<date>" refs after their first day.
  const plan = event ? (planFor(meeting.date, event.id) ?? planFor(meeting.date, `${event.id}@${meeting.date}`)) : null;
  if (!event) return null;
  const cal = store.get("calendar", event.calendar);
  const started = !!plan && (meeting.date < toDateStr(now) || (meeting.date === toDateStr(now) && plan.start <= nowMinutes(now)));

  return (
    <>
      <div className="scrim" onClick={close} />
      <section className="dialog" role="dialog" aria-modal="true" aria-label="Meeting" style={{ padding: phone ? "20px 20px 28px" : "28px 32px", display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            <h2 className="serif" style={{ margin: 0, fontSize: phone ? 24 : 28, fontWeight: 300, letterSpacing: "-0.02em", overflowWrap: "anywhere" }}>{event.title || "Untitled meeting"}</h2>
            <span className="quiet" style={{ fontSize: 14 }}>
              {[
                formatLongDate(meeting.date),
                plan ? `${formatTime(timeFromMinutes(plan.start))}–${formatTime(timeFromMinutes(plan.end % 1440), true)}` : null,
                cal?.name,
              ].filter(Boolean).join("  ·  ")}
            </span>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <IconClose size={18} />
          </button>
        </div>
        <FinishedLink event={event} date={meeting.date} />
        <MeetingProject event={event} />
        {plan && started ? (
          <>
            <span className="label" style={{ fontSize: 12 }}>How it went</span>
            <HowItWent plan={plan} big={phone} />
          </>
        ) : (
          <p className="quiet" style={{ margin: 0 }}>{plan ? "You can say how it went once it has started." : "This meeting isn’t counted on this day."}</p>
        )}
        <Link href={`/close?date=${meeting.date}`} onClick={close} className="quiet" style={{ fontSize: 14 }}>
          Review this day
        </Link>
      </section>
    </>
  );
}

/**
 * Safety net for meetings still linked to a finished project. Meetings before the finish date were kept
 * with the project on purpose (their hours), so the line shows only from the day it finished.
 */
function FinishedLink({ event, date }: { event: CalendarEvent; date: string }) {
  const [moving, setMoving] = useState(false);
  const link = linkFor(event, store.all("meeting_link"));
  const project = link ? store.get("project", link.project) : undefined;
  const finishedOn = project?.finished_at ? toDateStr(new Date(project.finished_at)) : null;
  if (!link || !project || !isFinished(project) || (finishedOn && date < finishedOn)) return null;
  const others = [...sortedCategories().map((c) => c.id), null].flatMap((c) => projectsIn(c));
  return (
    <div role="group" aria-label="Linked project" style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 0", borderTop: "1px solid var(--rule)", borderBottom: "1px solid var(--rule)" }}>
      <span style={{ fontSize: 15 }}>
        This used to belong to {project.name} <span className="quiet">(finished)</span>
      </span>
      <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <button type="button" className="btn" onClick={() => reopenProject(project.id)}>Reopen {project.name}</button>
        {others.length > 0 && (
          <button type="button" className="btn" aria-expanded={moving} onClick={() => setMoving((m) => !m)}>Move it</button>
        )}
        <button type="button" className="btn" onClick={() => relinkFromFinished(link.id, null)}>Unlink</button>
      </span>
      {moving && (
        <select
          className="input"
          aria-label="Move this meeting to"
          defaultValue=""
          onChange={(e) => {
            if (!e.target.value) return;
            relinkFromFinished(link.id, e.target.value);
            setMoving(false);
          }}
          style={{ maxWidth: 320 }}
        >
          <option value="" disabled>Choose a project</option>
          {others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )}
      {link.series_id || link.match_title ? (
        <span className="quiet" style={{ fontSize: 12 }}>Applies to the whole series from today on. Earlier meetings stay with {project.name}.</span>
      ) : null}
    </div>
  );
}
