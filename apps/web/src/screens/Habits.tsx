// Habits: every habit with today's dots, its streak and a one-tap log. Create, edit, reorder, archive.

import { useState } from "react";
import { Link } from "wouter";
import {
  countOn, dayMet, describeBreak, describeRecurrence, describeSchedule, describeTarget, formatTime, habitOn, isPausedOn, isScheduledOn, minutesOn, minutesTarget, numberWord, slotsLogged, streak, today,
  type Habit, type HabitLog, type Task,
} from "@hours/shared";
import { AppShell } from "../components/AppShell.tsx";
import { BreatherLine } from "../components/BreatherSheet.tsx";
import { HabitEditor } from "../components/HabitEditor.tsx";
import { MinutesRing } from "../components/DurationLog.tsx";
import { IconCheck, IconChevronDown, IconChevronRight, IconPlus } from "../components/icons.tsx";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { unlogHabit } from "../data/actions.ts";
import { breakFor, breatherNow, breatherTasks, endBreather, openBreather, pausedTasks, resumeItem } from "../data/breather.ts";
import { moveHabit, quickLog, setArchived } from "../data/habits.ts";
import { store, useAll } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";

export function streakText(h: Habit, n: number, study: boolean): string {
  if (n < 1) return "";
  const weeks = h.schedule.type === "per_week";
  if (study) return `${numberWord(n)} ${weeks ? (n === 1 ? "week" : "weeks") : n === 1 ? "day" : "days"} running`;
  return weeks ? `${n}-week streak` : `${n}-day streak`;
}

export function HabitsScreen() {
  const { now } = useUI();
  const phone = useIsPhone();
  const { study } = useTheme();
  const habits = useAll("habit");
  const logs = useAll("habit_log");
  useAll("category");
  useAll("task");
  useAll("settings");
  const [editing, setEditing] = useState<Habit | "new" | null>(null);
  const [reorder, setReorder] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const day = today(now);

  const active = habits.filter((h) => !h.archived).sort((a, b) => a.order - b.order);
  const archived = habits.filter((h) => h.archived).sort((a, b) => a.order - b.order);
  // Paused habits move to their own section, except while reordering.
  const shown = reorder ? active : active.filter((h) => !isPausedOn(h, day));
  const paused = active.filter((h) => isPausedOn(h, day));
  const pausedRepeats = pausedTasks(day);
  const resting = (breatherNow(day)?.from ?? "9999") <= day;
  const canRest = active.length > 0 || breatherTasks().length > 0;
  const dueToday = active.filter((h) => isScheduledOn(h, day));
  const met = dueToday.filter((h) => dayMet(h, logs, day)).length;
  const summary = dueToday.length
    ? study
      ? `${cap(numberWord(met))} of ${numberWord(dueToday.length)} kept today`
      : `${met} of ${dueToday.length} met today`
    : paused.length ? "Resting today" : "Nothing to keep today";

  return (
    <AppShell>
      <main style={{ display: "flex", flexDirection: "column", gap: phone ? 20 : "2.5rem", maxWidth: 920, width: "100%" }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-end", gap: 16 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <h1
              className="serif"
              style={{ margin: 0, fontSize: phone ? 35 : study ? "clamp(2.75rem, 4.5vw, 3.75rem)" : "clamp(2.5rem, 4vw, 3.5rem)", fontWeight: 300, letterSpacing: study ? "-0.02em" : "-0.03em", lineHeight: 1.05 }}
            >
              Habits
            </h1>
            {active.length > 0 && (
              <p className={study ? "serif" : undefined} style={{ margin: 0, fontSize: phone ? 14 : study ? 19 : 17, fontStyle: study ? "italic" : undefined, color: "var(--quiet)" }}>
                {summary}
              </p>
            )}
            <BreatherLine upcoming />
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {canRest && !breatherNow(day) && (
              <button type="button" className="pill" onClick={() => openBreather()}>Take a breather</button>
            )}
            {resting && <button type="button" className="pill" onClick={() => endBreather(day)}>I’m back</button>}
            {active.length > 1 && (
              <button type="button" className="pill" aria-pressed={reorder} onClick={() => setReorder((r) => !r)}>
                {reorder ? "Done" : "Reorder"}
              </button>
            )}
            <button type="button" className="pill" onClick={() => setEditing("new")}>
              <IconPlus size={16} /> New habit
            </button>
          </div>
        </div>

        {active.length === 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: "18px 0", borderTop: "1px solid var(--rule)", borderBottom: "1px solid var(--rule)" }}>
            <p className={study ? "serif" : undefined} style={{ margin: 0, fontSize: study ? 20 : 18 }}>No habits yet.</p>
            <p className="quiet" style={{ margin: 0, fontSize: 14 }}>
              A counter for things like water (eight a day), or slots for things like meds at 9, 2 and 9.
            </p>
          </div>
        ) : (
          <section aria-label="Habits" style={{ display: "flex", flexDirection: "column" }}>
            {!phone && shown.length > 0 && <p className="label" style={{ marginBottom: "0.75rem" }}>Today</p>}
            {shown.map((h, i) => (
              <HabitRow
                key={h.id}
                habit={h}
                logs={logs}
                day={day}
                phone={phone}
                reorder={reorder}
                first={i === 0}
                last={i === shown.length - 1}
              />
            ))}
            <div style={{ borderTop: study ? "3px double var(--border)" : "1px solid var(--rule)" }} />
          </section>
        )}

        {!reorder && paused.length + pausedRepeats.length > 0 && (
          <section aria-label="Paused" style={{ display: "flex", flexDirection: "column" }}>
            <p className="label" style={{ marginBottom: "0.75rem" }}>Paused</p>
            {paused.map((h) => <PausedRow key={h.id} type="habit" item={h} day={day} name={h.name} meta={describeSchedule(h, study)} />)}
            {pausedRepeats.map((t) => <PausedRow key={t.id} type="task" item={t} day={day} name={t.title} meta={describeRecurrence(t.recurrence)} />)}
            <div style={{ borderTop: "1px solid var(--rule)" }} />
          </section>
        )}

        {archived.length > 0 && (
          <section aria-label="Archived habits" style={{ display: "flex", flexDirection: "column" }}>
            <button
              type="button"
              aria-expanded={showArchived}
              onClick={() => setShowArchived((s) => !s)}
              style={{ display: "flex", alignItems: "center", gap: 6, minHeight: 44, padding: 0, border: "none", background: "transparent", color: "var(--quiet)", cursor: "pointer", fontSize: 14, alignSelf: "flex-start" }}
            >
              {showArchived ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
              {archived.length} archived
            </button>
            {showArchived &&
              archived.map((h) => (
                <div key={h.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 48, borderTop: "1px solid var(--rule)" }}>
                  <span className={study ? "serif" : undefined} style={{ color: "var(--done)", fontSize: study ? 19 : 17, minWidth: 0, overflowWrap: "anywhere" }}>{h.name}</span>
                  <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <button type="button" className="link-btn" style={{ minHeight: 44 }} onClick={() => setEditing(h)}>Edit</button>
                    <button type="button" className="pill" onClick={() => setArchived(h.id, false)}>Bring back</button>
                  </span>
                </div>
              ))}
          </section>
        )}
      </main>
      {editing && <HabitEditor habit={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
    </AppShell>
  );
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A paused habit or recurring task: how long for, a way back, and a log for a habit kept anyway. */
function PausedRow({ type, item, day, name, meta }: { type: "habit" | "task"; item: Habit | Task; day: string; name: string; meta: string }) {
  const { openTask } = useUI();
  const logs = useAll("habit_log");
  const b = breakFor(item, day);
  const habit = type === "habit" ? (item as Habit) : null;
  const title = <span className="serif" style={{ fontSize: 20, color: "var(--done)", overflowWrap: "anywhere" }}>{name}</span>;
  const done = habit ? slotsLogged(logs, habit.id, day) : null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "10px 0", borderTop: "1px solid var(--rule)" }}>
      <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
        {habit ? (
          <Link href={`/habits/${item.id}`} style={{ textDecoration: "none" }}>{title}</Link>
        ) : (
          <button type="button" onClick={() => openTask(item.id)} style={{ border: "none", background: "transparent", padding: 0, textAlign: "left", cursor: "pointer" }}>{title}</button>
        )}
        <span className="quiet" style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{[meta, b ? describeBreak(b, day) : ""].filter(Boolean).join("  ·  ")}</span>
      </span>
      <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button type="button" className="pill" style={{ height: 44 }} aria-label={`Resume ${name}`} onClick={() => resumeItem({ type, id: item.id }, day)}>Resume</button>
        {habit && <LogButton h={habit} met={dayMet(habit, logs, day)} nextSlot={habit.kind === "slots" ? habit.slots.find((s) => !done!.has(s)) : undefined} />}
      </span>
    </div>
  );
}

function HabitRow({
  habit: stored, logs, day, phone, reorder, first, last,
}: { habit: Habit; logs: HabitLog[]; day: string; phone: boolean; reorder: boolean; first: boolean; last: boolean }) {
  const { colour, study } = useTheme();
  const h = habitOn(stored, day);
  const lighter = h !== stored ? breakFor(stored, day) : null;
  const cat = h.category ? store.get("category", h.category) : undefined;
  const fill = cat ? colour(cat.colour) : "var(--text)";
  const scheduled = isScheduledOn(h, day);
  const count = countOn(logs, h.id, day);
  const done = slotsLogged(logs, h.id, day);
  const met = dayMet(h, logs, day);
  const s = streak(stored, logs, day);
  const dots = h.kind === "slots" ? h.slots.map((x) => done.has(x)) : Array.from({ length: Math.max(1, Math.min(h.target, 12)) }, (_, i) => i < count);
  const nextSlot = h.kind === "slots" ? h.slots.find((x) => !done.has(x)) : undefined;
  const mins = minutesOn(logs, h.id, day);
  const progress =
    h.kind === "duration"
      ? mins > 0 ? `${mins} of ${minutesTarget(h)} min` : ""
      : h.kind === "counter"
      ? h.target > 1
        ? study ? `${numberWord(count)} of ${numberWord(h.target)}` : `${count} / ${h.target}`
        : ""
      : nextSlot && done.size > 0
        ? `${formatTime(nextSlot, true)} next`
        : "";
  const meta = [describeTarget(h, study), describeSchedule(h, study)].join("  ·  ");
  const streakLine = streakText(h, s, study);
  const size = study ? 11 : 12;
  const ring = `${study ? 1 : 1.5}px solid var(--open-ring)`;

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: phone ? "minmax(0, 1fr) auto" : "minmax(0, 1.3fr) minmax(0, 1fr) 140px auto",
        alignItems: "center",
        columnGap: phone ? 12 : 24,
        rowGap: 8,
        padding: phone ? "12px 0" : "16px 0",
        borderTop: "1px solid var(--rule)",
      }}
    >
      <Link href={`/habits/${h.id}`} style={{ textDecoration: "none", minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
        <span className="serif" style={{ fontSize: phone ? 20 : study ? 24 : 22, letterSpacing: "-0.01em", color: met ? "var(--done)" : "var(--text)", overflowWrap: "anywhere" }}>
          {h.name}
        </span>
        <span style={{ fontSize: 13, color: "var(--quiet)", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", whiteSpace: "pre-wrap" }}>
          {cat && <span className="dot sm" style={{ background: colour(cat.colour) }} />}
          {meta}
          {lighter && `  ·  lighter ${describeBreak(lighter, day)}`}
          {!scheduled && (isPausedOn(stored, day) ? "  ·  paused" : "  ·  not today")}
        </span>
      </Link>

      {!phone && (
        <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
          <Dots h={h} dots={dots} size={size} fill={fill} ring={ring} />
          {progress && <span className="quiet tabular" style={{ fontSize: 13, whiteSpace: "nowrap" }}>{progress}</span>}
        </div>
      )}
      {!phone && (
        <span className={study ? "serif" : "tabular"} style={{ fontSize: study ? 15 : 13, fontStyle: study ? "italic" : undefined, color: "var(--quiet)" }}>
          {streakLine}
        </span>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 4, justifySelf: "end" }}>
        {reorder ? (
          <>
            <button type="button" className="icon-btn" aria-label={`Move ${h.name} up`} disabled={first} style={{ opacity: first ? 0.35 : 1 }} onClick={() => moveHabit(h.id, -1)}>
              <IconChevronDown size={18} style={{ transform: "rotate(180deg)" }} />
            </button>
            <button type="button" className="icon-btn" aria-label={`Move ${h.name} down`} disabled={last} style={{ opacity: last ? 0.35 : 1 }} onClick={() => moveHabit(h.id, 1)}>
              <IconChevronDown size={18} />
            </button>
          </>
        ) : (
          <LogButton h={h} met={met} nextSlot={nextSlot} />
        )}
      </div>

      {phone && (
        <div style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <Dots h={h} dots={dots} size={size} fill={fill} ring={ring} />
          {(progress || streakLine) && (
            <span className="quiet" style={{ fontSize: 12, whiteSpace: "pre-wrap" }}>{[progress, streakLine].filter(Boolean).join("  ·  ")}</span>
          )}
        </div>
      )}
    </div>
  );
}

function Dots({ h, dots, size, fill, ring }: { h: Habit; dots: boolean[]; size: number; fill: string; ring: string }) {
  const logs = useAll("habit_log");
  if (h.kind === "duration") {
    // Takes time: one ring filled by today's minutes; a tap opens "How long?".
    return (
      <button type="button" aria-label={`Log time for ${h.name}`} onClick={() => quickLog(h)} style={{ border: "none", background: "transparent", padding: 0, cursor: "pointer", display: "inline-flex", minHeight: 24, alignItems: "center" }}>
        <MinutesRing done={minutesOn(logs, h.id, today())} target={minutesTarget(h)} size={size + 4} fill={fill} ring="var(--open-ring)" />
      </button>
    );
  }
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {dots.map((d, i) => (
        <button
          key={i}
          type="button"
          aria-label={d ? `Undo ${h.name} log` : `Log ${h.name}`}
          onClick={() => (d ? unlogHabit(h, h.kind === "slots" ? (h.slots[i] ?? null) : null) : quickLog(h))}
          style={{ width: size, height: size, padding: 0, borderRadius: "50%", cursor: "pointer", background: d ? fill : "transparent", border: d ? "none" : ring, flex: "none" }}
        />
      ))}
    </div>
  );
}

/** One tap to log: +1 for counters, "Took it" for the next slot, a quiet tick when all slots are done. */
function LogButton({ h, met, nextSlot }: { h: Habit; met: boolean; nextSlot?: string }) {
  if (h.kind === "slots" && !nextSlot) {
    return (
      <span role="img" aria-label={`${h.name} done for today`} style={{ width: 44, height: 44, display: "inline-flex", alignItems: "center", justifyContent: "center", color: "var(--done)" }}>
        <IconCheck size={18} />
      </span>
    );
  }
  return (
    <button
      type="button"
      className="pill"
      aria-label={h.kind === "slots" ? `Log ${h.name} for ${formatTime(nextSlot!, true)}` : h.kind === "duration" ? `Log time for ${h.name}` : `Log one ${h.name}`}
      onClick={() => quickLog(h)}
      style={{ height: 44, minWidth: 44, padding: "0 14px", justifyContent: "center", color: met ? "var(--quiet)" : "var(--text)" }}
    >
      {h.kind === "slots" ? "Took it" : h.kind === "duration" ? "Log time" : "+1"}
    </button>
  );
}
