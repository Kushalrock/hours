// "How it went" for one planned block: Attended / Didn't / Different time for a meeting, Done /
// Didn't happen / Different time for a task. Used by the daily review, the task panel and the
// meeting sheet; all three write the same review record (see data/time.ts).

import { useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { formatDuration, formatTime, minutesOf, storedAnswer, currentAnswer, timeFromMinutes, type ReviewAnswer, type TimePlan } from "@hours/shared";
import { answerPlan, clearAnswer, retimePlan } from "../data/time.ts";
import { store, useStoreVersion } from "../data/store.ts";

const SNAP = 5;
const hm = (min: number) => formatTime(timeFromMinutes(((min % 1440) + 1440) % 1440), true);

export function answerLabels(kind: TimePlan["kind"]): Record<ReviewAnswer, string> {
  return kind === "event"
    ? { yes: "Attended", no: "Didn’t attend", moved: "Different time" }
    : { yes: "Done", no: "Didn’t happen", moved: "Different time" };
}

/** Three single-tap answers, plus a start/end editor (drag or type) for "Different time". */
export function HowItWent({ plan, compact, big }: { plan: TimePlan; compact?: boolean; big?: boolean }) {
  useStoreVersion();
  const entries = store.all("time_entry");
  const stored = storedAnswer(plan, entries);
  const answer = currentAnswer(plan, entries);
  const [editing, setEditing] = useState(false);
  const labels = answerLabels(plan.kind);
  const pillStyle = { height: big ? 44 : compact ? 32 : 36, fontSize: compact ? 13 : 14, padding: compact ? "0 12px" : undefined };

  const pick = (a: ReviewAnswer) => {
    if (a === "moved") {
      setEditing((e) => !e);
      return;
    }
    setEditing(false);
    // Tapping the stored answer again takes it back.
    if (stored?.answer === a) clearAnswer(plan);
    else answerPlan(plan, a);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
      <div role="group" aria-label={`How ${plan.title || "it"} went`} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {(["yes", "no", "moved"] as ReviewAnswer[]).map((a) => (
          <button
            key={a}
            type="button"
            className="pill"
            aria-pressed={a === "moved" ? answer === "moved" || editing : answer === a}
            style={{ ...pillStyle, borderStyle: answer === a && !stored && a !== "moved" ? "dashed" : undefined }}
            title={answer === a && !stored ? "Assumed; tap to confirm" : undefined}
            onClick={() => pick(a)}
          >
            {labels[a]}
            {a === "moved" && stored?.answer === "moved" && !editing ? `  ${hm(stored.start)}–${hm(stored.end)}` : ""}
          </button>
        ))}
      </div>
      {editing && (
        <SpanEditor
          start={stored?.answer === "moved" ? stored.start : plan.start}
          end={stored?.answer === "moved" ? stored.end : plan.end}
          plan={plan}
          onSave={(s, e) => {
            retimePlan(plan, s, e);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      )}
    </div>
  );
}

/** Start and end of a block, by dragging either end on a small track or typing the times. */
export function SpanEditor({
  start: s0, end: e0, plan, onSave, onCancel,
}: { start: number; end: number; plan: Pick<TimePlan, "start" | "end" | "kind">; onSave: (start: number, end: number) => void; onCancel: () => void }) {
  const [start, setStart] = useState(s0);
  const [end, setEnd] = useState(e0);
  const [drag, setDrag] = useState<"start" | "end" | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const from = Math.max(0, Math.floor((Math.min(plan.start, start) - 120) / 60) * 60);
  const to = Math.min(26 * 60, Math.ceil((Math.max(plan.end, end) + 120) / 60) * 60);
  const pct = (m: number) => ((m - from) / (to - from)) * 100;

  const minuteAt = (x: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.round((from + ((x - r.left) / r.width) * (to - from)) / SNAP) * SNAP;
  };
  const set = (which: "start" | "end", m: number) => {
    if (which === "start") setStart(Math.max(from, Math.min(end - SNAP, m)));
    else setEnd(Math.min(to, Math.max(start + SNAP, m)));
  };
  const handle = (which: "start" | "end") => ({
    onPointerDown: (e: RPointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag(which);
    },
    onPointerMove: (e: RPointerEvent<HTMLButtonElement>) => {
      if (drag === which) set(which, minuteAt(e.clientX));
    },
    onPointerUp: () => setDrag(null),
    onPointerCancel: () => setDrag(null),
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
      const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? SNAP : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -SNAP : 0;
      if (!step) return;
      e.preventDefault();
      set(which, (which === "start" ? start : end) + step);
    },
  });
  const knob = (which: "start" | "end", at: number) => (
    <button
      type="button"
      role="slider"
      aria-label={which === "start" ? "Started" : "Ended"}
      aria-valuemin={from}
      aria-valuemax={to}
      aria-valuenow={at}
      aria-valuetext={hm(at)}
      {...handle(which)}
      style={{
        position: "absolute", left: `calc(${pct(at)}% - 12px)`, top: -9, width: 24, height: 44, padding: 0, border: "none",
        background: "transparent", cursor: "ew-resize", touchAction: "none", display: "flex", alignItems: "center", justifyContent: "center",
      }}
    >
      <span style={{ width: 4, height: 26, borderRadius: 2, background: "var(--text)", display: "block" }} />
    </button>
  );
  const timeInput = (label: string, v: number, which: "start" | "end") => (
    <label className="field" style={{ width: 130 }}>
      <span>{label}</span>
      <input
        className="input"
        type="time"
        value={timeFromMinutes(((v % 1440) + 1440) % 1440)}
        onChange={(e) => {
          if (!e.target.value) return;
          let m = minutesOf(e.target.value);
          if (which === "end" && m <= start) m += 1440;
          set(which, m);
        }}
      />
    </label>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: "4px 0" }}>
      <div ref={track} style={{ position: "relative", height: 26, margin: "0 12px" }}>
        <div style={{ position: "absolute", left: 0, right: 0, top: 12, height: 1, background: "var(--rule)" }} />
        <div
          aria-hidden="true"
          style={{ position: "absolute", left: `${pct(plan.start)}%`, width: `${pct(plan.end) - pct(plan.start)}%`, top: 4, height: 18, borderRadius: 6, border: "1px dashed var(--open-ring)" }}
        />
        <div
          aria-hidden="true"
          style={{ position: "absolute", left: `${pct(start)}%`, width: `${Math.max(0.5, pct(end) - pct(start))}%`, top: 4, height: 18, borderRadius: 6, background: "var(--text)", opacity: 0.35 }}
        />
        {knob("start", start)}
        {knob("end", end)}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 12 }}>
        {timeInput("Started", start, "start")}
        {timeInput("Ended", end, "end")}
        <span className="quiet" style={{ fontSize: 13, paddingBottom: 12 }}>{formatDuration(end - start)}</span>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn primary" onClick={() => onSave(start, end)}>Save time</button>
        <button type="button" className="pill" onClick={onCancel}>Cancel</button>
      </div>
      {plan.kind === "event" && <p className="quiet" style={{ margin: 0, fontSize: 13 }}>Kept in Hours only; your calendar is not changed.</p>}
    </div>
  );
}
