// Habit detail: today's count with a big +1 (one button per slot, or minutes and a timer for "takes time"), a month of dots, the streak,
// and the habit's reminder settings. Design: design/designs/PhoneHabit.html (Study).

import { useState, type CSSProperties, type ReactNode } from "react";
import { Link, useParams } from "wouter";
import {
  addDays, bestStreak, breakDates, countOn, describeBreak, describeSchedule, describeTarget, formatDuration, formatTime, fromDateStr, habitOn, minutesOn, minutesTarget,
  monthCells, monthName, numberWord, slotsLogged, streak, today, toDateStr, toTimeStr,
  type Habit, type MonthCell, type ReminderRule,
} from "@hours/shared";
import { AppShell } from "../components/AppShell.tsx";
import { HabitEditor, SwitchRow } from "../components/HabitEditor.tsx";
import { IconChevronLeft, IconChevronRight, IconMore } from "../components/icons.tsx";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { unlogHabit } from "../data/actions.ts";
import { breakFor, openBreather, removeHabitBreak, resumeItem } from "../data/breather.ts";
import { DEFAULT_DAILY_TIME, habitRule, quickLog, setDailyReminder, setHabitReminderOn, toggleSlot, updateRule } from "../data/habits.ts";
import { MinutesRing, TimerControl } from "../components/DurationLog.tsx";
import { HabitSessions } from "../components/HabitSessions.tsx";
import { nextFireFor, requestNotificationPermission, useNotificationPermission } from "../data/reminders.ts";
import { useAll, useRecord } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const WEEK_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

export function HabitDetailScreen() {
  const { id = "" } = useParams<{ id: string }>();
  const habit = useRecord("habit", id);
  const [editing, setEditing] = useState(false);
  const phone = useIsPhone();
  const { study } = useTheme();

  if (!habit) {
    return (
      <AppShell>
        <main style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <p className="quiet" style={{ margin: 0 }}>This habit is not here any more.</p>
          <Link href="/habits">Back to habits</Link>
        </main>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <main style={{ display: "flex", flexDirection: "column", gap: phone ? 18 : "2.25rem", maxWidth: 680, width: "100%" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Link
            href="/habits"
            style={{ minHeight: 44, marginLeft: -6, display: "flex", alignItems: "center", gap: 4, textDecoration: "none", fontSize: 13, letterSpacing: study ? "0.12em" : "0.04em", textTransform: "uppercase", color: "var(--quiet)" }}
          >
            <IconChevronLeft size={18} /> Habits
          </Link>
          <button type="button" className="icon-btn" aria-label="Edit habit" onClick={() => setEditing(true)}>
            <IconMore />
          </button>
        </div>
        <Header habit={habit} />
        <BreakRow habit={habit} />
        <TodaySection habit={habit} />
        <MonthSection habit={habit} />
        <ReminderSection habit={habit} />
      </main>
      {editing && <HabitEditor habit={habit} onClose={() => setEditing(false)} />}
    </AppShell>
  );
}

function Header({ habit: h }: { habit: Habit }) {
  const phone = useIsPhone();
  const { study } = useTheme();
  const cat = useRecord("category", h.category);
  const meta = [describeTarget(h, study), describeSchedule(h, study), cat?.name].filter(Boolean).join("  ·  ");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <h1 className="serif" style={{ margin: 0, fontSize: phone ? 46 : "clamp(3rem, 5vw, 4.25rem)", fontWeight: 300, lineHeight: 1, letterSpacing: study ? "-0.02em" : "-0.03em", overflowWrap: "anywhere" }}>
        {h.name}
      </h1>
      <p style={{ margin: 0, fontSize: 13, color: "var(--quiet)", whiteSpace: "pre-wrap" }}>
        {meta}
        {h.archived && "  ·  archived"}
      </p>
    </div>
  );
}

/** Pause this habit on its own, or see and end what is on or planned for it. */
function BreakRow({ habit: h }: { habit: Habit }) {
  const { now } = useUI();
  const { study } = useTheme();
  const day = today(now);
  if (h.archived) return null;
  const b = breakFor(h, day);
  const e = habitOn(h, day);
  const asked = b?.mode === "lighter" && b.from <= day ? `  ·  ${[describeTarget(e, study), describeSchedule(e, study)].join(", ")}` : "";
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 44 }}>
      <span className="quiet" style={{ fontSize: 14, whiteSpace: "pre-wrap" }}>
        {b ? `${b.mode === "pause" ? "Paused" : "Lighter"} ${describeBreak(b, day)}${asked}` : ""}
      </span>
      {b ? (
        <button type="button" className="pill" style={{ height: 44 }} onClick={() => resumeItem({ type: "habit", id: h.id }, day)}>{b.from > day ? "Call it off" : b.mode === "pause" ? "Resume" : "Back to usual"}</button>
      ) : (
        <button type="button" className="pill" style={{ height: 44 }} onClick={() => openBreather({ type: "habit", id: h.id })}>Pause</button>
      )}
    </div>
  );
}

function useFill(h: Habit): string {
  const { colour } = useTheme();
  const cat = useRecord("category", h.category);
  return cat ? colour(cat.colour) : "var(--text)";
}

/** Takes time: today's minutes against the target, quick picks, the timer, and undo for the last log. */
function DurationToday({ habit: h }: { habit: Habit }) {
  const { now } = useUI();
  const { study } = useTheme();
  const logs = useAll("habit_log");
  useAll("reminder");
  const fill = useFill(h);
  const day = today(now);
  const mins = minutesOn(logs, h.id, day);
  const target = minutesTarget(h);
  const next = nextFireFor(h.id, now.getTime());
  const nudge = next && toDateStr(new Date(next.at)) === day ? `Reminder at ${formatTime(toTimeStr(new Date(next.at)), true)}` : "";
  return (
    <section
      aria-label="Today"
      style={{ display: "flex", flexDirection: "column", gap: 14, padding: "16px 0", borderTop: "1px solid var(--accent-rule)", borderBottom: "1px solid var(--rule)" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
        <MinutesRing done={mins} target={target} size={28} fill={fill} ring="var(--open-ring)" />
        <span className="serif" style={{ fontSize: 30, fontWeight: 300 }}>
          {formatDuration(mins)}{" "}
          {study ? <em className="quiet">of {formatDuration(target)}</em> : <span className="quiet">of {formatDuration(target)}</span>}
        </span>
      </div>
      <HabitSessions habit={h} day={day} addOpen />
      <TimerControl habit={h} />
      {nudge && <span style={{ fontSize: 12, color: "var(--quiet)" }}>{nudge}</span>}
    </section>
  );
}

function TodaySection({ habit: h }: { habit: Habit }) {
  const { now } = useUI();
  const e = habitOn(h, today(now));
  if (e.kind === "duration") return <DurationToday habit={e} />;
  return <CountToday habit={e} />;
}

function CountToday({ habit: h }: { habit: Habit }) {
  const { now } = useUI();
  const { study } = useTheme();
  const logs = useAll("habit_log");
  useAll("reminder");
  const fill = useFill(h);
  const day = today(now);
  const count = countOn(logs, h.id, day);
  const done = slotsLogged(logs, h.id, day);
  const slots = h.kind === "slots";
  const have = slots ? done.size : count;
  const want = slots ? h.slots.length : h.target;
  const dots = slots ? h.slots.map((s) => done.has(s)) : Array.from({ length: Math.max(1, Math.min(h.target, 12)) }, (_, i) => i < count);
  const next = nextFireFor(h.id, now.getTime());
  const nudge = next && toDateStr(new Date(next.at)) === day
    ? `${slots ? "Next reminder" : "Next nudge"} at ${formatTime(toTimeStr(new Date(next.at)), true)}`
    : "";
  const ring = "1.5px solid var(--open-ring)";

  let headline: ReactNode;
  if (!slots && h.target <= 1) {
    headline = count > 0 ? (count > 1 ? `Done, ${study ? numberWord(count) : count} times` : "Done today") : "Not yet today";
  } else {
    headline = (
      <>
        {study ? cap(numberWord(have)) : have}{" "}
        {study ? <em className="quiet">of {numberWord(want)}</em> : <span className="quiet">of {want}</span>}
      </>
    );
  }

  return (
    <section
      aria-label="Today"
      style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, padding: "16px 0", borderTop: "1px solid var(--accent-rule)", borderBottom: "1px solid var(--rule)", flexWrap: slots ? "wrap" : undefined }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
        <span className="serif" style={{ fontSize: 30, fontWeight: 300 }}>{headline}</span>
        <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {dots.map((d, i) => (
            <button
              key={i}
              type="button"
              aria-label={d ? `Undo ${h.name} log` : `Log ${h.name}`}
              onClick={() => (d ? unlogHabit(h, slots ? (h.slots[i] ?? null) : null) : slots ? toggleSlot(h, h.slots[i]!) : quickLog(h))}
              style={{ width: 12, height: 12, padding: 0, borderRadius: "50%", cursor: "pointer", background: d ? fill : "transparent", border: d ? "none" : ring }}
            />
          ))}
        </span>
        {nudge && <span style={{ fontSize: 12, color: "var(--quiet)" }}>{nudge}</span>}
      </div>
      {slots ? (
        <div role="group" aria-label="Times" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {h.slots.map((s) => (
            <button key={s} type="button" className="pill" aria-pressed={done.has(s)} style={{ height: 44 }} onClick={() => toggleSlot(h, s)}>
              {formatTime(s, true)}
            </button>
          ))}
        </div>
      ) : (
        <button
          type="button"
          aria-label={`Log one ${h.name}`}
          onClick={() => quickLog(h)}
          style={{ width: 72, height: 72, flex: "none", borderRadius: "50%", border: "none", background: "var(--text)", color: "var(--ground)", fontSize: 20, fontWeight: 500, cursor: "pointer" }}
        >
          +1
        </button>
      )}
    </section>
  );
}

function MonthSection({ habit: h }: { habit: Habit }) {
  const { now } = useUI();
  const { study } = useTheme();
  const logs = useAll("habit_log");
  const fill = useFill(h);
  const day = today(now);
  const [month, setMonth] = useState(day);
  const cells = monthCells(h, logs, month, day);
  const s = streak(h, logs, day);
  const best = bestStreak(h, logs, day);
  const weeks = h.schedule.type === "per_week";
  const unit = (n: number) => (weeks ? (n === 1 ? "week" : "weeks") : n === 1 ? "day" : "days");
  const streakLine = s > 0 ? `${study ? cap(numberWord(s)) : s} ${unit(s)} in a row` : study ? "Not yet begun" : "No streak yet";
  const metCount = cells.filter((c) => c?.state === "met").length;
  const pastCount = cells.filter((c) => c && c.state !== "future" && c.state !== "paused").length;
  const d0 = fromDateStr(month);
  const first = toDateStr(new Date(d0.getFullYear(), d0.getMonth(), 1));
  const label = `${monthName(month)} ${d0.getFullYear()}`;
  const last = toDateStr(new Date(d0.getFullYear(), d0.getMonth() + 1, 0));
  const over = (h.breaks ?? []).filter((b): b is typeof b & { to: string } => b.to != null && b.to < day && b.to >= first && b.from <= last).sort((a, b) => a.from.localeCompare(b.from));
  const t0 = fromDateStr(day);
  const atCurrent = first === toDateStr(new Date(t0.getFullYear(), t0.getMonth(), 1));

  return (
    <section aria-label={label} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
        <span className="serif" style={{ fontStyle: study ? "italic" : undefined, fontSize: 19 }}>{streakLine}</span>
        {best > 0 && <span style={{ fontSize: 12, color: "var(--quiet)" }}>Best: {best}</span>}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: "6px 0", justifyItems: "center", fontSize: 11, color: "var(--quiet)", letterSpacing: "0.08em" }}>
        {WEEK_LETTERS.map((l, i) => <span key={i}>{l}</span>)}
      </div>
      <div
        role="img"
        aria-label={`${label}: target met on ${metCount} of ${pastCount} days so far`}
        style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: "6px 0", justifyItems: "center" }}
      >
        {cells.map((c, i) => <span key={i} style={cellStyle(c, fill)}>{c?.day ?? ""}</span>)}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <p style={{ margin: 0, fontSize: 12, color: "var(--quiet)", display: "flex", gap: 14, alignItems: "center" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 5 }}><span style={{ width: 8, height: 8, borderRadius: "50%", background: fill }} />met</span>
          <span style={{ display: "flex", alignItems: "center", gap: 5 }}><span style={{ width: 8, height: 8, borderRadius: "50%", border: `1.5px solid ${fill}` }} />partly</span>
          {cells.some((c) => c?.state === "paused") && (
            <span style={{ display: "flex", alignItems: "center", gap: 5 }}><span style={{ width: 8, height: 8, borderRadius: "50%", border: "1px solid var(--border)" }} />paused</span>
          )}
          <span>{label}</span>
        </p>
        <span style={{ display: "flex" }}>
          <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => setMonth(addDays(first, -1))}>
            <IconChevronLeft size={18} />
          </button>
          <button type="button" className="icon-btn" aria-label="Next month" disabled={atCurrent} style={{ opacity: atCurrent ? 0.35 : 1 }} onClick={() => setMonth(addDays(first, 40))}>
            <IconChevronRight size={18} />
          </button>
        </span>
      </div>
      {over.map((b) => (
        <div key={b.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 44, fontSize: 13 }}>
          <span className="quiet">{b.mode === "pause" ? "Paused" : "Lighter"} {breakDates(b, day)}</span>
          <button type="button" className="link-btn" style={{ minHeight: 44 }} aria-label={`Remove ${breakDates(b, day)}`} onClick={() => removeHabitBreak(h.id, b.id)}>Remove</button>
        </div>
      ))}
    </section>
  );
}

function cellStyle(c: MonthCell | null, fill: string): CSSProperties {
  const base: CSSProperties = {
    width: 30, height: 30, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: 11, fontVariantNumeric: "tabular-nums", color: "var(--quiet)",
  };
  if (!c) return base;
  const ring: CSSProperties = c.today ? { boxShadow: "0 0 0 3px var(--ground), 0 0 0 4px var(--text)" } : {};
  switch (c.state) {
    case "met": return { ...base, ...ring, background: fill, color: "var(--ground)", fontWeight: 500 };
    case "partly": return { ...base, ...ring, border: `1.5px solid ${fill}`, color: "var(--text)" };
    case "future": return { ...base, border: "1px dashed var(--border)" };
    case "paused": return { ...base, ...ring, border: "1px solid var(--border)" };
    case "off": return { ...base, ...ring, opacity: 0.6 };
    default: return { ...base, ...ring, color: c.today ? "var(--text)" : "var(--quiet)" };
  }
}

const INTERVALS = [30, 45, 60, 90, 120, 180];

function ReminderSection({ habit: h }: { habit: Habit }) {
  useAll("reminder");
  const { study } = useTheme();
  const rule = habitRule(h);
  const on = !!rule;
  const counter = h.kind === "counter";
  const rowStyle: CSSProperties = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 48, borderTop: "1px solid var(--rule)", flexWrap: "wrap" };
  const set = (f: Partial<ReminderRule>) => rule && updateRule(rule.id, f);
  const windowText = rule ? `${formatTime(rule.window_start ?? "09:00", true)} – ${formatTime(rule.window_end ?? "21:00", true)}` : "";

  return (
    <section aria-label="Reminders" style={{ display: "flex", flexDirection: "column" }}>
      <span className="label" style={{ paddingBottom: 6 }}>Reminders</span>
      {h.kind === "duration" ? (
        <>
          <SwitchRow
            label="Remind me once a day"
            hint={rule ? "Skipped once the day’s minutes are in." : undefined}
            checked={on}
            onChange={(v) => setDailyReminder(h, v ? DEFAULT_DAILY_TIME : null)}
            last={!on}
          />
          {rule && (
            <div style={{ ...rowStyle, borderBottom: "1px solid var(--rule)" }}>
              <span style={{ fontSize: 15 }}>At</span>
              <input
                className="input tabular"
                type="time"
                aria-label="Reminder time"
                style={{ width: 120, height: 40 }}
                value={rule.window_start ?? DEFAULT_DAILY_TIME}
                onChange={(e) => e.target.value && setDailyReminder(h, e.target.value)}
              />
            </div>
          )}
        </>
      ) : counter ? (
        <>
          <SwitchRow
            label={rule ? `Every ${minutesWords(rule.offset ?? 90)}` : "Remind me through the day"}
            hint={on ? windowText : undefined}
            checked={on}
            onChange={(v) => setHabitReminderOn(h, v)}
            last={!on}
          />
          {rule && (
            <>
              <div style={rowStyle}>
                <span style={{ fontSize: 15 }}>How often</span>
                <select className="input" aria-label="How often" style={{ width: 170, height: 40 }} value={rule.offset ?? 90} onChange={(e) => set({ offset: Number(e.target.value) })}>
                  {INTERVALS.map((m) => <option key={m} value={m}>Every {minutesWords(m)}</option>)}
                </select>
              </div>
              <div style={rowStyle}>
                <span style={{ fontSize: 15 }}>Between</span>
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input className="input tabular" type="time" aria-label="From" style={{ width: 120, height: 40 }} value={rule.window_start ?? "09:00"} onChange={(e) => e.target.value && set({ window_start: e.target.value })} />
                  <span className="quiet">to</span>
                  <input className="input tabular" type="time" aria-label="To" style={{ width: 120, height: 40 }} value={rule.window_end ?? "21:00"} onChange={(e) => e.target.value && set({ window_end: e.target.value })} />
                </span>
              </div>
              <SwitchRow label="Skip right after a log" checked={rule.skip_after_log ?? true} onChange={(v) => set({ skip_after_log: v })} />
              <SwitchRow label="Quiet during meetings" checked={rule.quiet_in_meetings} onChange={(v) => set({ quiet_in_meetings: v })} />
              <SwitchRow
                label={`Stop once I hit ${study || h.target <= 20 ? numberWord(h.target) : h.target}`}
                checked={rule.stop_when_met ?? true}
                onChange={(v) => set({ stop_when_met: v })}
                last
              />
            </>
          )}
        </>
      ) : (
        <>
          <SwitchRow label="Remind me at each time" checked={on} onChange={(v) => setHabitReminderOn(h, v)} last={!on} />
          {rule && (
            <div style={{ ...rowStyle, borderBottom: "1px solid var(--rule)" }}>
              <span style={{ fontSize: 15 }}>Follow up if not logged</span>
              <span role="group" aria-label="Follow up" style={{ display: "flex", gap: 6 }}>
                {[0, 15, 30].map((m) => (
                  <button key={m} type="button" className="pill" aria-pressed={(rule.offset ?? 0) === m} onClick={() => set({ offset: m || null })}>
                    {m ? `${m} min` : "Off"}
                  </button>
                ))}
              </span>
            </div>
          )}
        </>
      )}
      {on && <PermissionHint />}
    </section>
  );
}

function minutesWords(m: number): string {
  if (m === 60) return "hour";
  if (m === 90) return "90 minutes";
  if (m % 60 === 0) return `${m / 60} hours`;
  return `${m} minutes`;
}

function PermissionHint() {
  const { permission } = useNotificationPermission();
  if (permission === "granted") return null;
  if (permission === "default") {
    return (
      <button type="button" className="link-btn" style={{ alignSelf: "flex-start", minHeight: 44, fontSize: 13 }} onClick={() => void requestNotificationPermission()}>
        Show reminders as notifications on this device
      </button>
    );
  }
  return (
    <p className="quiet" style={{ margin: "10px 0 0", fontSize: 13 }}>
      Notifications are off in this browser, so reminders appear inside Hours while it is open.
    </p>
  );
}
