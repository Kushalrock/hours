// Sessions of a "takes time" habit on one day: "8:00 – 8:20 · 20 m", each with Change and Remove,
// and "Add a session" with how long and when (just finished, or the time it started).
// Used by the "How long?" sheet (Today and Habits), the habit's own page and the daily review,
// so a day can hold any number of sessions (20 m this morning, 20 m tonight) and each can be fixed later.

import { useState } from "react";
import { formatDuration, formatTime, minutesOf, nowMinutes, timeFromMinutes, today, type DateStr, type Habit } from "@hours/shared";
import { habitSessions, logHabitMinutes, removeHabitLog, updateHabitSession } from "../data/actions.ts";
import { useAll } from "../data/store.ts";
import { MinutesPicker } from "./DurationLog.tsx";

const clock = (m: number) => formatTime(timeFromMinutes(m), true);

/** "Just finished" (ends now) or the time it started. Past days have no "just now"; without a time the session ends at the review time. */
function StartChoice({ day, value, onChange }: { day: DateStr; value: string | null; onChange: (v: string | null) => void }) {
  const isToday = day === today();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 14 }}>
      <span className="quiet">When</span>
      {isToday && (
        <button type="button" className="pill" style={{ height: 36 }} aria-pressed={value === null} onClick={() => onChange(null)}>
          Just finished
        </button>
      )}
      <span className="quiet">{isToday ? "or started at" : "Started at"}</span>
      <input
        type="time"
        className="input"
        aria-label="Start time"
        style={{ width: 130, height: 36 }}
        value={value ?? ""}
        max={isToday ? timeFromMinutes(nowMinutes()) : undefined}
        onChange={(e) => onChange(e.target.value || null)}
      />
    </div>
  );
}

function SessionRow({ habit, day, s, height }: { habit: Habit; day: DateStr; s: ReturnType<typeof habitSessions>[number]; height: number }) {
  const [editing, setEditing] = useState(false);
  const [start, setStart] = useState<string | null>(s.start != null ? timeFromMinutes(s.start) : null);
  const when = s.fromTask ? "from a planned block" : s.start != null && s.end != null ? `${clock(s.start)} – ${clock(s.end)}` : "";
  return (
    <li style={{ display: "flex", flexDirection: "column", gap: 8, padding: "4px 0" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, fontSize: 14 }}>
        <span>
          {formatDuration(s.minutes)} {when && <span className="quiet">{when}</span>}
        </span>
        {!s.fromTask && (
          <span style={{ display: "flex", gap: 12 }}>
            <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 44 }} aria-expanded={editing} onClick={() => setEditing((e) => !e)}>
              {editing ? "Done" : "Change"}
            </button>
            <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 44 }} onClick={() => removeHabitLog(s.id)} aria-label={`Remove ${formatDuration(s.minutes)} session`}>
              Remove
            </button>
          </span>
        )}
      </div>
      {editing && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingLeft: 12, borderLeft: "2px solid var(--rule)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 14 }}>
            <span className="quiet">Started</span>
            <input
              type="time"
              className="input"
              aria-label="Start time"
              style={{ width: 130, height: 36 }}
              value={start ?? ""}
              onChange={(e) => {
                setStart(e.target.value || null);
                if (e.target.value) updateHabitSession(habit, s.id, day, s.minutes, minutesOf(e.target.value));
              }}
            />
          </div>
          <MinutesPicker
            label={`How long this ${habit.name} session took`}
            prompt="Took"
            selected={s.minutes}
            height={height}
            onPick={(m) => updateHabitSession(habit, s.id, day, m, start ? minutesOf(start) : null)}
          />
        </div>
      )}
    </li>
  );
}

export function HabitSessions({
  habit, day, height = 44, onAdded, addPrompt, addOpen,
}: {
  habit: Habit;
  day: DateStr;
  height?: number;
  onAdded?: () => void;
  addPrompt?: string;
  /** Show the add controls straight away (the "How long?" sheet). Default: only when there are no sessions yet. */
  addOpen?: boolean;
}) {
  useAll("habit_log");
  useAll("time_entry");
  const sessions = habitSessions(habit.id, day);
  const isToday = day === today();
  const [start, setStart] = useState<string | null>(null);
  const [adding, setAdding] = useState(addOpen ?? sessions.length === 0);
    const add = (m: number) => {
    const endMin = start ? minutesOf(start) + m : undefined;
    logHabitMinutes(habit, m, day, endMin);
    setStart(null);
    if (!addOpen) setAdding(false);
    onAdded?.();
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {sessions.length > 0 && (
        <ul aria-label={`${habit.name} sessions`} style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column" }}>
          {sessions.map((s) => (
            <SessionRow key={s.id} habit={habit} day={day} s={s} height={height} />
          ))}
        </ul>
      )}
      {adding ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {sessions.length > 0 && <span className="quiet" style={{ fontSize: 13 }}>Another session adds to the day.</span>}
          <StartChoice day={day} value={start} onChange={setStart} />
          <MinutesPicker label={`How long ${habit.name} took`} prompt={addPrompt ?? (isToday && !start ? "Took" : "For")} height={height} onPick={add} />
        </div>
      ) : (
        <button type="button" className="link-btn" style={{ alignSelf: "flex-start", fontSize: 14, minHeight: 44 }} onClick={() => setAdding(true)}>
          Add a session
        </button>
      )}
    </div>
  );
}
