// Create or edit a habit: name, category, kind (counter, at set times, takes time), target, slot
// times or daily minutes, schedule, and for "takes time" an optional daily reminder time.
// Also the small on/off switch used by habit reminder settings.

import { useEffect, useState, type ReactNode } from "react";
import { habitStartDate, addDays, today, type Habit, type HabitSchedule } from "@hours/shared";
import { DEFAULT_DAILY_TIME, cleanDraft, createHabit, habitRule, setArchived, setDailyReminder, updateHabit, type HabitDraft } from "../data/habits.ts";
import { useAll } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";
import { IconClose, IconPlus } from "./icons.tsx";

// Monday first, as the week is shown everywhere else.
const WEEKDAYS: { d: number; short: string; name: string }[] = [
  { d: 1, short: "M", name: "Monday" },
  { d: 2, short: "T", name: "Tuesday" },
  { d: 3, short: "W", name: "Wednesday" },
  { d: 4, short: "T", name: "Thursday" },
  { d: 5, short: "F", name: "Friday" },
  { d: 6, short: "S", name: "Saturday" },
  { d: 0, short: "S", name: "Sunday" },
];

function draftOf(h?: Habit): HabitDraft {
  return h
    ? { name: h.name, category: h.category, kind: h.kind, target: h.target, slots: [...h.slots], schedule: h.schedule, start_date: h.start_date ?? habitStartDate(h) }
    : // After 6 pm a new habit starts tomorrow, so tonight's review doesn't count it as missed.
      { name: "", category: null, kind: "counter", target: 1, slots: ["09:00"], schedule: { type: "daily" }, start_date: new Date().getHours() >= 18 ? addDays(today(), 1) : today() };
}

export function HabitEditor({ habit, onClose, onSaved }: { habit?: Habit; onClose: () => void; onSaved?: (h: Habit) => void }) {
  const [d, setD] = useState<HabitDraft>(() => draftOf(habit));
  // "Takes time" only: the daily reminder time, or "" for none.
  const [remindAt, setRemindAt] = useState<string>(() => (habit?.kind === "duration" ? (habitRule(habit)?.window_start ?? "") : ""));
  const { colour, study } = useTheme();
  const cats = useAll("category").filter((c) => !c.archived).sort((a, b) => a.order - b.order);
  const set = (p: Partial<HabitDraft>) => setD((x) => ({ ...x, ...p }));
  const setSchedule = (s: HabitSchedule) => set({ schedule: s });
  const canSave = d.name.trim().length > 0 && (d.kind !== "slots" || d.slots.some(Boolean));

  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [onClose]);

  const save = () => {
    if (!canSave) return;
    let saved: Habit;
    if (habit) {
      updateHabit(habit.id, d);
      saved = { ...habit, ...cleanDraft(d) };
    } else {
      saved = createHabit(d);
    }
    // The daily reminder belongs to "takes time" habits only; switching kind removes it.
    setDailyReminder({ id: saved.id, kind: "duration" }, d.kind === "duration" && remindAt ? remindAt : null);
    onSaved?.(saved);
    onClose();
  };

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={habit ? `Edit ${habit.name}` : "New habit"} className="dialog" style={{ padding: "1.75rem 1.75rem 1.5rem" }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2 className="serif" style={{ margin: 0, fontSize: study ? 30 : 26, fontWeight: 300, letterSpacing: "-0.01em" }}>
              {habit ? "Edit habit" : "New habit"}
            </h2>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <IconClose />
            </button>
          </div>

          <label className="field">
            <span>Name</span>
            <input className="input" autoFocus value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="Water, Meds, Read…" />
          </label>

          <Row label="Category">
            <button type="button" className="pill" aria-pressed={!d.category} onClick={() => set({ category: null })}>None</button>
            {cats.map((c) => (
              <button key={c.id} type="button" className="pill" aria-pressed={d.category === c.id} onClick={() => set({ category: c.id })}>
                <span className="dot" style={{ background: colour(c.colour) }} />
                {c.name}
              </button>
            ))}
          </Row>

          <Row label="Kind">
            <button type="button" className="pill" aria-pressed={d.kind === "counter"} onClick={() => set({ kind: "counter", target: d.kind === "duration" ? 1 : d.target })}>Counter</button>
            <button type="button" className="pill" aria-pressed={d.kind === "slots"} onClick={() => set({ kind: "slots", slots: d.slots.length ? d.slots : ["09:00"] })}>At set times</button>
            <button type="button" className="pill" aria-pressed={d.kind === "duration"} onClick={() => set({ kind: "duration", target: d.kind === "duration" ? d.target : 20 })}>Takes time</button>
          </Row>

          {d.kind === "duration" ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-end" }}>
              <label className="field" style={{ width: 200 }}>
                <span>Minutes a day, at least</span>
                <input className="input tabular" type="number" min={1} max={600} step={1} value={d.target} onChange={(e) => set({ target: Number(e.target.value) })} />
              </label>
              <div className="field">
                <span>Daily reminder</span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                  <button type="button" className="pill" aria-pressed={!remindAt} onClick={() => setRemindAt("")}>None</button>
                  {remindAt ? (
                    <input className="input tabular" type="time" aria-label="Reminder time" value={remindAt} style={{ width: 130 }} onChange={(e) => setRemindAt(e.target.value)} />
                  ) : (
                    <button type="button" className="pill" onClick={() => setRemindAt(DEFAULT_DAILY_TIME)}>At a time</button>
                  )}
                </div>
              </div>
              <p className="quiet" style={{ margin: 0, fontSize: 13, flexBasis: "100%" }}>
                Less than this shows as partly done. A reminder is skipped once the day’s minutes are in.
              </p>
            </div>
          ) : d.kind === "counter" ? (
            <label className="field" style={{ maxWidth: 220 }}>
              <span>Target per day</span>
              <input className="input tabular" type="number" min={1} max={99} value={d.target} onChange={(e) => set({ target: Number(e.target.value) })} />
            </label>
          ) : (
            <div className="field">
              <span>Times</span>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                {d.slots.map((s, i) => (
                  <span key={i} style={{ display: "inline-flex", alignItems: "center" }}>
                    <input
                      className="input tabular"
                      type="time"
                      aria-label={`Time ${i + 1}`}
                      value={s}
                      style={{ width: 130 }}
                      onChange={(e) => set({ slots: d.slots.map((x, j) => (j === i ? e.target.value : x)) })}
                    />
                    {d.slots.length > 1 && (
                      <button type="button" className="icon-btn" aria-label={`Remove time ${i + 1}`} onClick={() => set({ slots: d.slots.filter((_, j) => j !== i) })}>
                        <IconClose size={16} />
                      </button>
                    )}
                  </span>
                ))}
                <button type="button" className="pill" onClick={() => set({ slots: [...d.slots, "12:00"] })}>
                  <IconPlus size={16} /> Add a time
                </button>
              </div>
            </div>
          )}

          {/* New habits pick a start; existing ones can move theirs (earlier days then count, later days are hidden). */}
          {(
            <Row label="Starts">
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                {[
                  ["Today", today()],
                  ["Tomorrow", addDays(today(), 1)],
                ].map(([label, date]) => (
                  <button key={label} type="button" className="pill" aria-pressed={d.start_date === date} onClick={() => set({ start_date: date })}>
                    {label}
                  </button>
                ))}
                <input
                  type="date"
                  className="input"
                  aria-label="Start on a date"
                  style={{ width: 170, height: 38 }}
                  min={habit ? undefined : today()}
                  value={d.start_date ?? (habit ? habitStartDate(habit) ?? today() : today())}
                  onChange={(e) => e.target.value && set({ start_date: e.target.value })}
                />
              </div>
            </Row>
          )}
          <Row label="Schedule">
            <button type="button" className="pill" aria-pressed={d.schedule.type === "daily"} onClick={() => setSchedule({ type: "daily" })}>Every day</button>
            <button
              type="button"
              className="pill"
              aria-pressed={d.schedule.type === "weekdays"}
              onClick={() => setSchedule({ type: "weekdays", days: d.schedule.type === "weekdays" ? d.schedule.days : [1, 2, 3, 4, 5] })}
            >
              Chosen days
            </button>
            <button
              type="button"
              className="pill"
              aria-pressed={d.schedule.type === "per_week"}
              onClick={() => setSchedule({ type: "per_week", times: d.schedule.type === "per_week" ? d.schedule.times : 3 })}
            >
              Times a week
            </button>
          </Row>

          {d.schedule.type === "weekdays" && (
            <div role="group" aria-label="Days" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {WEEKDAYS.map((w) => {
                const days = d.schedule.type === "weekdays" ? d.schedule.days : [];
                const on = days.includes(w.d);
                return (
                  <button
                    key={w.d}
                    type="button"
                    className="pill"
                    aria-label={w.name}
                    aria-pressed={on}
                    style={{ width: 44, height: 44, padding: 0, justifyContent: "center" }}
                    onClick={() => setSchedule({ type: "weekdays", days: on ? days.filter((x) => x !== w.d) : [...days, w.d] })}
                  >
                    {w.short}
                  </button>
                );
              })}
            </div>
          )}
          {d.schedule.type === "per_week" && (
            <label className="field" style={{ maxWidth: 220 }}>
              <span>Times a week</span>
              <input
                className="input tabular"
                type="number"
                min={1}
                max={7}
                value={d.schedule.times}
                onChange={(e) => setSchedule({ type: "per_week", times: Number(e.target.value) })}
              />
            </label>
          )}

          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12, paddingTop: 8, borderTop: "1px solid var(--rule)" }}>
            {habit ? (
              <button
                type="button"
                className="link-btn"
                style={{ minHeight: 44 }}
                onClick={() => {
                  setArchived(habit.id, !habit.archived);
                  onClose();
                }}
              >
                {habit.archived ? "Bring back" : "Archive"}
              </button>
            ) : (
              <span />
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="btn" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn primary" disabled={!canSave}>{habit ? "Save" : "Add habit"}</button>
            </div>
          </div>
        </form>
      </div>
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span>{label}</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>{children}</div>
    </div>
  );
}

/** On/off switch. The whole row is the touch target, so it stays at least 44 px high. */
export function SwitchRow({ label, checked, onChange, hint, last }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string; last?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 16,
        minHeight: 48,
        width: "100%",
        padding: 0,
        border: "none",
        borderTop: "1px solid var(--rule)",
        borderBottom: last ? "1px solid var(--rule)" : undefined,
        background: "transparent",
        cursor: "pointer",
        textAlign: "left",
      }}
    >
      <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: 15 }}>{label}</span>
        {hint && <span className="quiet" style={{ fontSize: 13 }}>{hint}</span>}
      </span>
      <span
        aria-hidden="true"
        style={{
          flex: "none",
          width: 40,
          height: 24,
          borderRadius: 999,
          position: "relative",
          background: checked ? "var(--accent-rule)" : "transparent",
          border: checked ? "none" : "1.5px solid var(--open-ring)",
        }}
      >
        <span
          style={{
            position: "absolute",
            top: checked ? 3 : 1.5,
            left: checked ? 19 : 1.5,
            width: 18,
            height: 18,
            borderRadius: "50%",
            background: checked ? "var(--ground)" : "var(--open-ring)",
          }}
        />
      </span>
    </button>
  );
}
