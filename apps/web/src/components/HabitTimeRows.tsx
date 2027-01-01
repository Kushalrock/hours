// "Takes time" habits on Today's Anytime list: "Read · 20 min" (or "Read · 10 of 20 min") with a
// quick log and, when nothing is planned for it yet, "Find a slot": the earliest free gap today,
// shown as a proposal. Keeping it adds a one-off timed task linked to the habit.

import { useState } from "react";
import {
  dayMet, formatDuration, formatTime, habitOn, isScheduledOn, minutesOn, minutesTarget, timeFromMinutes, type DateStr, type Habit, type Placement,
} from "@hours/shared";
import { openDurationLog, useHabitTimer } from "../data/habitTimer.ts";
import { acceptHabitSlot, proposeHabitSlot } from "../data/planning.ts";
import { habitSessions } from "../data/actions.ts";
import { habitInFilter } from "../data/filter.ts";
import { store, useAll } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";
import { useUI } from "../app/ui.tsx";

/** Logged "takes time" sessions on `day` with a known time, for the day line: id, start, end and category colour.
 *  Sessions from a planned block are left out (the block's task is already on the line). */
export function useHabitSessionBlocks(day: DateStr, filter: string): { id: string; start: number; end: number; colour: string | null }[] {
  const habits = useAll("habit");
  useAll("habit_log");
  useAll("time_entry");
  return habits
    .filter((h) => h.kind === "duration" && habitInFilter(filter, h))
    .flatMap((h) => {
      const colour = h.category ? (store.get("category", h.category)?.colour ?? null) : null;
      return habitSessions(h.id, day)
        .filter((s) => !s.fromTask && s.start != null && s.end != null && s.end > s.start)
        .map((s) => ({ id: `habit-${s.id}`, start: s.start!, end: s.end!, colour }));
    });
}

/** Unmet "takes time" habits scheduled on `day`, in habit order, matching the category filter. */
export function useOpenTimeHabits(day: DateStr, filter: string): Habit[] {
  const habits = useAll("habit");
  const logs = useAll("habit_log");
  return habits
    .filter((h) => h.kind === "duration" && !h.archived && isScheduledOn(h, day) && !dayMet(h, logs, day) && habitInFilter(filter, h))
    .sort((a, b) => a.order - b.order);
}

export function HabitTimeRows({ habits, day, phone }: { habits: Habit[]; day: DateStr; phone?: boolean }) {
  return (
    <>
      {habits.map((h) => (
        <HabitTimeRow key={h.id} habit={h} day={day} phone={phone} />
      ))}
    </>
  );
}

function HabitTimeRow({ habit: h, day, phone }: { habit: Habit; day: DateStr; phone?: boolean }) {
  const { colour, study } = useTheme();
  const { now } = useUI();
  const logs = useAll("habit_log");
  const tasks = useAll("task");
  const timer = useHabitTimer();
  const [proposal, setProposal] = useState<Placement | null | "none">(null);
  const done = minutesOn(logs, h.id, day);
  const target = minutesTarget(habitOn(h, day));
  const cat = h.category ? store.get("category", h.category) : undefined;
  const planned = tasks.find((t) => t.habit === h.id && t.date === day && t.start_time && !t.completed_at);
  const running = timer?.habit === h.id;
  const amount = done > 0 ? `${done} of ${target} min` : `${target} min`;
  const span = (p: Placement) => `${formatTime(timeFromMinutes(p.start))}–${formatTime(timeFromMinutes(p.end), true)}`;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: phone ? "12px 0" : "6px 0", borderTop: phone ? "1px solid var(--rule)" : undefined }}>
      <div className={study ? "serif" : undefined} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, fontSize: study ? 19 : 17 }}>
        <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
          <span style={{ color: cat ? colour(cat.colour) : undefined }}>{h.name}</span>
          <span className="quiet" style={{ fontSize: 14 }}>  ·  {running ? "timer running" : amount}</span>
          {planned && <span className="quiet" style={{ fontSize: 14 }}>  ·  planned at {formatTime(planned.start_time!, true)}</span>}
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 4, flex: "none" }}>
          {!planned && proposal == null && (
            <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 44, padding: "0 6px" }} onClick={() => setProposal(proposeHabitSlot(h, now) ?? "none")}>
              Find a slot
            </button>
          )}
          <button type="button" className="pill" style={{ height: 36, fontSize: 13, padding: "0 14px" }} aria-label={`Log time for ${h.name}`} onClick={() => openDurationLog(h)}>
            Log
          </button>
        </span>
      </div>
      {proposal === "none" && (
        <p className="quiet" style={{ margin: 0, fontSize: 13 }}>
          No free {formatDuration(target - done)} left today.{" "}
          <button type="button" className="link-btn" style={{ fontSize: 13 }} onClick={() => setProposal(null)}>OK</button>
        </p>
      )}
      {proposal && proposal !== "none" && (
        <div className="proposal" style={{ ["--cat" as string]: cat ? colour(cat.colour) : undefined, gap: 12, flexWrap: "wrap" }}>
          <span style={{ fontSize: 15 }}>
            {h.name} <span className="quiet">at {span(proposal)}, today only</span>
          </span>
          <span style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn" onClick={() => setProposal(null)}>Not now</button>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                acceptHabitSlot(h, proposal);
                setProposal(null);
              }}
            >
              Keep
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
