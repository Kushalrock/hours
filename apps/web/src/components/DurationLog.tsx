// Logging "takes time" habits: the "How long?" quick picks (15 m, 20 m, 30 m, 45 m, 1 h, Other),
// the start/stop timer, a small progress ring for minutes, and the sheet any screen can open with
// openDurationLog(habit). DurationLogHost renders that sheet once for the whole app.

import { useEffect, useState } from "react";
import { formatDuration, formatTime, minutesOn, minutesTarget, nowMinutes, timeFromMinutes, today, type DateStr, type Habit, type HabitLog } from "@hours/shared";
import { logHabitMinutes, removeHabitLog } from "../data/actions.ts";
import {
  cancelHabitTimer, closeDurationLog, elapsedMinutes, startHabitTimer, stopHabitTimer, useDurationSheet, useHabitTimer,
} from "../data/habitTimer.ts";
import { useAll, useRecord } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";
import { IconClose } from "./icons.tsx";

export const QUICK_MINUTES = [15, 20, 30, 45, 60];

/** "45", "45m", "1h", "1h30", "1.5h", "1:30" to minutes. */
export function parseMinutes(s: string): number | null {
  const t = s.trim().toLowerCase();
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d{1,2}):(\d{2})$/))) return Number(m[1]) * 60 + Number(m[2]) || null;
  if ((m = t.match(/^(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?\s*(?:(\d{1,2})\s*m?(?:in)?)?$/))) return Math.round(Number(m[1]) * 60 + Number(m[2] ?? 0)) || null;
  if ((m = t.match(/^(\d+)\s*(?:m|min|mins|minutes)?$/))) return Number(m[1]) || null;
  return null;
}

/** "20 min" for a habit not started today, "10 of 20 min" once something is logged. */
export function minutesLabel(h: Habit, logs: HabitLog[], day: DateStr): string {
  const done = minutesOn(logs, h.id, day);
  const target = minutesTarget(h);
  return done > 0 ? `${done} of ${target} min` : `${target} min`;
}

/** Re-render every `ms` while mounted (for a running timer). */
function useTick(ms: number, on: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [ms, on]);
}

/** Quick picks plus "Other". `selected` marks the current answer (the daily review). */
export function MinutesPicker({
  label, prompt, selected, onPick, height = 36,
}: { label: string; prompt?: string; selected?: number | null; onPick: (minutes: number) => void; height?: number }) {
  const [other, setOther] = useState(false);
  const [text, setText] = useState("");
  const custom = selected != null && selected > 0 && !QUICK_MINUTES.includes(selected);
  const pill = { height };
  const parsed = parseMinutes(text);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div role="group" aria-label={label} style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
        {prompt && <span className="quiet" style={{ fontSize: 14, marginRight: 4 }}>{prompt}</span>}
        {QUICK_MINUTES.map((m) => (
          <button key={m} type="button" className="pill" style={pill} aria-pressed={selected === m} onClick={() => onPick(m)}>
            {m === 60 ? "1 h" : `${m} m`}
          </button>
        ))}
        <button type="button" className="pill" style={pill} aria-pressed={other || custom} aria-expanded={other} onClick={() => setOther((o) => !o)}>
          {custom ? formatDuration(selected!) : "Other"}
        </button>
      </div>
      {other && (
        <form
          style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!parsed) return;
            onPick(parsed);
            setOther(false);
            setText("");
          }}
        >
          <label className="field" style={{ width: 160 }}>
            <span>Minutes, or 1h30</span>
            <input className="input" autoFocus value={text} onChange={(e) => setText(e.target.value)} inputMode="text" />
          </label>
          <button type="submit" className="btn" disabled={!parsed}>Save</button>
        </form>
      )}
    </div>
  );
}

/** Start / stop for the habit timer, with the elapsed time while it runs. */
export function TimerControl({ habit, onStopped }: { habit: Habit; onStopped?: (minutes: number) => void }) {
  const timer = useHabitTimer();
  const running = timer?.habit === habit.id;
  const other = timer && !running ? timer.habit : null;
  const otherHabit = useRecord("habit", other);
  useTick(15_000, running);
  if (running) {
    const m = elapsedMinutes(timer!);
    return (
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <span className="tabular" aria-live="polite" style={{ fontSize: 15 }}>
          Timer running  ·  {m < 1 ? "under a minute" : formatDuration(m)}
        </span>
        <button type="button" className="btn" onClick={() => onStopped?.(stopHabitTimer())}>Stop and log</button>
        <button type="button" className="link-btn" style={{ minHeight: 44 }} onClick={cancelHabitTimer}>Discard</button>
      </div>
    );
  }
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
      <button type="button" className="btn" onClick={() => startHabitTimer(habit)}>Start a timer</button>
      {otherHabit && <span className="quiet" style={{ fontSize: 13 }}>Stops and logs {otherHabit.name} first.</span>}
    </div>
  );
}

/** A thin ring filled by minutes logged against the target. Colours come from the caller (theme). */
export function MinutesRing({ done, target, size = 14, fill, ring }: { done: number; target: number; size?: number; fill: string; ring: string }) {
  const stroke = size <= 14 ? 1.75 : 2.5;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, target > 0 ? done / target : 0));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" style={{ flex: "none" }}>
      <circle cx={size / 2} cy={size / 2} r={r} fill={frac >= 1 ? fill : "none"} stroke={frac >= 1 ? fill : ring} strokeWidth={stroke} />
      {frac > 0 && frac < 1 && (
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={fill} strokeWidth={stroke}
          strokeDasharray={`${c * frac} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} strokeLinecap="round"
        />
      )}
    </svg>
  );
}

/** The "How long?" sheet, opened with openDurationLog(habit). Mounted once in App. */
export function DurationLogHost() {
  const id = useDurationSheet();
  const h = useRecord("habit", id);
  const logs = useAll("habit_log");
  const { study } = useTheme();
  useEffect(() => {
    if (!id) return;
    const on = (e: KeyboardEvent) => e.key === "Escape" && closeDurationLog();
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [id]);
  if (!id || !h) return null;
  const day = today();
  const done = minutesOn(logs, h.id, day);
  const target = minutesTarget(h);
  // Each log is one session (20 min this morning, 20 tonight); they add up to the day's minutes.
  const sessions = logs
    .filter((l) => l.habit === h.id && l.date === day && !l.deleted && (l.minutes ?? 0) > 0)
    .sort((a, b) => (a.logged_at < b.logged_at ? -1 : 1));
  return (
    <>
      <div className="scrim" onClick={closeDurationLog} />
      <div role="dialog" aria-modal="true" aria-label={`${h.name}, how long?`} className="dialog" style={{ padding: "1.5rem 1.5rem 1.25rem", display: "flex", flexDirection: "column", gap: "1.1rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <h2 className="serif" style={{ margin: 0, fontSize: study ? 28 : 24, fontWeight: 300 }}>{h.name}  ·  how long?</h2>
            <span className="quiet" style={{ fontSize: 13 }}>
              {done > 0 ? `${formatDuration(done)} of ${formatDuration(target)} today` : `${formatDuration(target)} a day`}
            </span>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={closeDurationLog}>
            <IconClose />
          </button>
        </div>
        {sessions.length > 0 && (
          <ul aria-label="Today's sessions" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 2 }}>
            {sessions.map((l) => (
              <li key={l.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, fontSize: 14 }}>
                <span>
                  {formatDuration(l.minutes ?? 0)}{" "}
                  <span className="quiet">
                    {l.task ? "from a planned block" : `logged ${formatTime(timeFromMinutes(nowMinutes(new Date(l.logged_at))), true)}`}
                  </span>
                </span>
                {/* A block's minutes go away by un-ticking the block, so its task stays consistent. */}
                {!l.task && (
                  <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 44 }} onClick={() => removeHabitLog(l.id)} aria-label={`Remove ${formatDuration(l.minutes ?? 0)} session`}>
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {done > 0 && <span className="quiet" style={{ fontSize: 13, marginBottom: -8 }}>Another session adds to today.</span>}
        <MinutesPicker
          label={`How long ${h.name} took`}
          height={44}
          onPick={(m) => {
            logHabitMinutes(h, m, day);
            closeDurationLog();
          }}
        />
        <div style={{ borderTop: "1px solid var(--rule)", paddingTop: "1rem" }}>
          <TimerControl habit={h} onStopped={() => closeDurationLog()} />
        </div>
      </div>
    </>
  );
}
