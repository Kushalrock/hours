// A small sheet for a meeting that has started or ended: say whether you attended, or when it
// really ran. Writes the same review record as the daily review. Hours never edits the meeting
// itself; the correction lives only in Hours.

import { useEffect } from "react";
import { Link } from "wouter";
import { formatLongDate, formatTime, nowMinutes, timeFromMinutes, toDateStr } from "@hours/shared";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { planFor } from "../data/time.ts";
import { store, useStoreVersion } from "../data/store.ts";
import { HowItWent } from "./HowItWent.tsx";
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
