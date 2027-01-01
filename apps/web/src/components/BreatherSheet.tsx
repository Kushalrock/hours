// The breather sheet: dates, then Keep, Lighter or Pause for every habit and recurring task.
// The same sheet pauses a single habit or task. Also the quiet line shown while a breather is on.

import { useEffect, useState, type ReactNode } from "react";
import {
  canLighten, describeBreak, describeRecurrence, describeSchedule, describeTarget, formatTime, suggestLighter, toDateStr, today,
  type BreakChoice, type Habit, type Task,
} from "@hours/shared";
import { useIsPhone, useUI } from "../app/ui.tsx";
import {
  breatherHabits, breatherNow, breatherTasks, choiceFor, endBreather, openBreather, startBreak, startBreather, useBreatherSheet, useResumeTasks,
  type Target,
} from "../data/breather.ts";
import { store, useAll } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";
import { IconClose } from "./icons.tsx";

const WEEKDAYS: [number, string, string][] = [
  [1, "M", "Monday"], [2, "T", "Tuesday"], [3, "W", "Wednesday"], [4, "T", "Thursday"], [5, "F", "Friday"], [6, "S", "Saturday"], [0, "S", "Sunday"],
];

/** Mounted once. Renders the sheet when open, and brings recurring tasks back when a pause ends. */
export function BreatherHost() {
  const { now } = useUI();
  const sheet = useBreatherSheet();
  useResumeTasks(toDateStr(now));
  if (!sheet) return null;
  const close = () => openBreather(null);
  return sheet === "breather" ? <BreatherSheet onClose={close} /> : <SinglePause target={sheet} onClose={close} />;
}

function Sheet({ title, onClose, onSave, children, foot }: { title: string; onClose: () => void; onSave: () => void; children: ReactNode; foot: ReactNode }) {
  const { study } = useTheme();
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [onClose]);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={title} className="dialog" style={{ padding: "1.75rem 1.75rem 1.5rem" }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSave();
          }}
          style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2 className="serif" style={{ margin: 0, fontSize: study ? 30 : 26, fontWeight: 300, letterSpacing: "-0.01em", overflowWrap: "anywhere" }}>{title}</h2>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <IconClose />
            </button>
          </div>
          {children}
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12, paddingTop: 8 }}>{foot}</div>
        </form>
      </div>
    </>
  );
}

function Dates({ from, to, onFrom, onTo }: { from: string; to: string | null; onFrom: (d: string) => void; onTo: (d: string | null) => void }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-end" }}>
      <label className="field" style={{ width: 170 }}>
        <span>From</span>
        <input type="date" className="input" value={from} onChange={(e) => e.target.value && onFrom(e.target.value)} />
      </label>
      <div className="field">
        <span>Last day</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <button type="button" className="pill" style={{ height: 44 }} aria-pressed={to == null} onClick={() => onTo(null)}>Until I’m back</button>
          <input type="date" className="input" aria-label="Last day" style={{ width: 170 }} min={from} value={to ?? ""} onChange={(e) => onTo(e.target.value || null)} />
        </div>
      </div>
      {from < today() && <p className="quiet" style={{ margin: 0, flexBasis: "100%", fontSize: 13 }}>{isOver(to) ? "These days are already over. Streaks are put back, and today stays as usual." : "Days already gone count too, so streaks are put back."}</p>}
    </div>
  );
}

const isOver = (to: string | null) => to != null && to < today();
/** An end before the start cannot be saved. Both may be in the past. */
const datesOk = (from: string, to: string | null) => to == null || to >= from;

function BreatherSheet({ onClose }: { onClose: () => void }) {
  const [cur] = useState(() => breatherNow());
  const [habits] = useState(breatherHabits);
  const [tasks] = useState(breatherTasks);
  const [from, setFrom] = useState(cur?.from ?? today());
  const [to, setTo] = useState<string | null>(cur?.to ?? null);
  const [choices, setChoices] = useState<Record<string, BreakChoice>>(() =>
    Object.fromEntries([...habits, ...tasks].map((x) => [x.id, choiceFor(x, cur?.id ?? null)])),
  );
  const set = (id: string, c: BreakChoice) => setChoices((all) => ({ ...all, [id]: c }));
  const any = Object.values(choices).some((c) => c.mode !== "keep");
  const ok = any && datesOk(from, to);

  return (
    <Sheet
      title={cur ? "Your breather" : "Take a breather"}
      onClose={onClose}
      onSave={() => {
        if (!ok) return;
        startBreather(from, to, choices);
        onClose();
      }}
      foot={
        <>
          {cur ? (
            <button type="button" className="link-btn" style={{ minHeight: 44 }} onClick={() => { endBreather(); onClose(); }}>
              {cur.from > today() ? "Call it off" : "I’m back"}
            </button>
          ) : <span />}
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={!ok}>{cur || isOver(to) ? "Save" : "Start"}</button>
          </div>
        </>
      }
    >
      <p className="quiet" style={{ margin: 0, fontSize: 14, lineHeight: 1.45 }}>
        Away, unwell or just stretched. Streaks wait for you.
      </p>
      <Dates from={from} to={to} onFrom={setFrom} onTo={setTo} />
      {habits.length > 0 && (
        <section aria-label="Habits">
          <p className="label" style={{ paddingBottom: 8 }}>Habits</p>
          {habits.map((h) => <HabitChoice key={h.id} h={h} c={choices[h.id]!} onChange={(c) => set(h.id, c)} />)}
        </section>
      )}
      {tasks.length > 0 && (
        <section aria-label="Recurring tasks">
          <p className="label" style={{ paddingBottom: 8 }}>Recurring tasks</p>
          {tasks.map((t) => (
            <ChoiceRow key={t.id} name={t.title} meta={describeRecurrence(t.recurrence)} modes={["keep", "pause"]} c={choices[t.id]!} onChange={(c) => set(t.id, c)} />
          ))}
        </section>
      )}
      {!habits.length && !tasks.length && <p className="quiet" style={{ margin: 0 }}>No habits or recurring tasks to pause yet.</p>}
    </Sheet>
  );
}

/** Pause one habit or recurring task, for example the gym while an injury heals. */
function SinglePause({ target, onClose }: { target: Target; onClose: () => void }) {
  const [rec] = useState(() => store.get(target.type, target.id) as Habit | Task | undefined);
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState<string | null>(null);
  const [c, setC] = useState<BreakChoice>({ mode: "pause" });
  if (!rec) return null;
  const habit = target.type === "habit" ? (rec as Habit) : null;
  const name = habit ? habit.name : (rec as Task).title;
  const ok = datesOk(from, to);
  return (
    <Sheet
      title={`Pause ${name}`}
      onClose={onClose}
      onSave={() => {
        if (!ok) return;
        startBreak(target, c, from, to);
        onClose();
      }}
      foot={
        <>
          <span />
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={!ok}>{c.mode === "lighter" ? "Lighten" : "Pause"}</button>
          </div>
        </>
      }
    >
      <Dates from={from} to={to} onFrom={setFrom} onTo={setTo} />
      {habit && canLighten(habit) && <HabitChoice h={habit} c={c} onChange={setC} modes={["pause", "lighter"]} />}
    </Sheet>
  );
}

const LABELS = { keep: "Keep", lighter: "Lighter", pause: "Pause" } as const;
type Mode = BreakChoice["mode"];

function ChoiceRow({ name, meta, modes, c, onChange, children }: { name: string; meta: string; modes: Mode[]; c: BreakChoice; onChange: (c: BreakChoice) => void; children?: ReactNode }) {
  const phone = useIsPhone();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "12px 0", borderTop: "1px solid var(--rule)" }}>
      <div style={{ display: "flex", flexDirection: phone ? "column" : "row", justifyContent: "space-between", alignItems: phone ? "flex-start" : "center", gap: phone ? 8 : 16 }}>
        <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
          <span className="serif" style={{ fontSize: 19, overflowWrap: "anywhere", color: c.mode === "pause" ? "var(--done)" : "var(--text)" }}>{name}</span>
          <span className="quiet" style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{meta}</span>
        </span>
        <span role="group" aria-label={name} style={{ display: "flex", gap: 6, flex: "none" }}>
          {modes.map((m) => (
            <button key={m} type="button" className="pill" style={{ height: 44 }} aria-pressed={c.mode === m} onClick={() => c.mode !== m && onChange({ mode: m })}>{LABELS[m]}</button>
          ))}
        </span>
      </div>
      {children}
    </div>
  );
}

function HabitChoice({ h, c, onChange, modes = ["keep", "lighter", "pause"] }: { h: Habit; c: BreakChoice; onChange: (c: BreakChoice) => void; modes?: Mode[] }) {
  const shown = canLighten(h) ? modes : modes.filter((m) => m !== "lighter");
  return (
    <ChoiceRow
      name={h.name}
      meta={[describeTarget(h), describeSchedule(h)].join("  ·  ")}
      modes={shown}
      c={c}
      onChange={(n) => onChange(n.mode === "lighter" ? suggestLighter(h) : n)}
    >
      {c.mode === "lighter" && <LighterEditor h={h} c={c} onChange={onChange} />}
    </ChoiceRow>
  );
}

function Stepper({ label, value, max, step = 1, onChange }: { label: string; value: number; max: number; step?: number; onChange: (n: number) => void }) {
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 14 }}>
      <input
        className="input tabular"
        type="number"
        min={1}
        max={max}
        step={step}
        value={value}
        style={{ width: 84 }}
        onChange={(e) => onChange(Math.min(max, Math.max(1, Math.round(Number(e.target.value)) || 1)))}
      />
      <span className="quiet">{label}</span>
    </label>
  );
}

/** Only what can go down is offered: the amount, the set times, the days or the times a week. */
function LighterEditor({ h, c, onChange }: { h: Habit; c: BreakChoice; onChange: (c: BreakChoice) => void }) {
  const set = (p: Partial<BreakChoice>) => onChange({ ...c, ...p });
  const slots = c.slots ?? h.slots;
  const schedule = c.schedule ?? h.schedule;
  const allowed = h.schedule.type === "weekdays" ? h.schedule.days : [0, 1, 2, 3, 4, 5, 6];
  const days = schedule.type === "weekdays" ? schedule.days : allowed;
  const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "10px 20px", alignItems: "center" }}>
      {h.kind !== "slots" && h.target > 1 && (
        <Stepper label={h.kind === "duration" ? "minutes a day" : "a day"} value={c.target ?? h.target} max={h.target} onChange={(n) => set({ target: n < h.target ? n : undefined })} />
      )}
      {h.kind === "slots" && h.slots.length > 1 && (
        <span role="group" aria-label="Times to keep" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {h.slots.map((s) => (
            <button
              key={s}
              type="button"
              className="pill"
              style={{ height: 44 }}
              aria-pressed={slots.includes(s)}
              onClick={() => {
                const next = toggle(slots, s).sort();
                if (next.length) set({ slots: next.length < h.slots.length ? next : undefined });
              }}
            >
              {formatTime(s, true)}
            </button>
          ))}
        </span>
      )}
      {h.schedule.type === "per_week" ? (
        h.schedule.times > 1 && (
          <Stepper
            label="times a week"
            value={schedule.type === "per_week" ? schedule.times : h.schedule.times}
            max={h.schedule.times}
            onChange={(n) => set({ schedule: h.schedule.type === "per_week" && n < h.schedule.times ? { type: "per_week", times: n } : undefined })}
          />
        )
      ) : (
        <span role="group" aria-label="Days to keep" style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {WEEKDAYS.filter(([d]) => allowed.includes(d)).map(([d, short, name]) => (
            <button
              key={d}
              type="button"
              className="pill"
              style={{ width: 44, height: 44, padding: 0, justifyContent: "center" }}
              aria-label={name}
              aria-pressed={days.includes(d)}
              onClick={() => {
                const next = toggle(days, d);
                if (next.length) set({ schedule: next.length < allowed.length ? { type: "weekdays", days: next } : undefined });
              }}
            >
              {short}
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

/** "Breather until 12 Jan": one quiet line that opens the sheet. Nothing when there is none. */
export function BreatherLine({ upcoming = false }: { upcoming?: boolean }) {
  const { now } = useUI();
  const { study } = useTheme();
  useAll("settings");
  const day = toDateStr(now);
  const b = breatherNow(day);
  if (!b || (!upcoming && b.from > day)) return null;
  return (
    <button
      type="button"
      className={study ? "serif" : undefined}
      onClick={() => openBreather()}
      style={{ alignSelf: "flex-start", minHeight: 44, padding: 0, border: "none", background: "transparent", cursor: "pointer", textAlign: "left", fontSize: study ? 17 : 14, fontStyle: study ? "italic" : undefined, color: "var(--quiet)" }}
    >
      Breather {describeBreak(b, day)}
    </button>
  );
}
