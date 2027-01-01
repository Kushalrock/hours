// Task detail. Desktop: right-side panel (design/designs/TaskDetail.html).
// Phone: bottom sheet (design/designs/PhoneTaskSheet.html). Every field of a task lives here:
// title, notes, when, project and category, priority, tags, recurrence, reminders, calendar sync,
// steps, a simple timer, and delete. A quiet note shows when another device changed it.

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useLocation } from "wouter";
import {
  describeBreak, describeRecurrence, formatDuration, formatTime, instantOf, isPausedOn, sameZone, zoneCity, zonedParts, taskCategory, today, type Priority, type Reminder, type Subtask, type Task,
  type TimeEntry,
} from "@hours/shared";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { SoftCircle } from "../components/SoftCircle.tsx";
import { IconChevronDown, IconClose, IconMore, IconPause, IconPlay } from "../components/icons.tsx";
import { deleteTask, toggleDone, updateTask } from "../data/actions.ts";
import { breakFor, openBreather, resumeItem } from "../data/breather.ts";
import { store, useAll, useRecord, useStoreVersion } from "../data/store.ts";
import {
  addAbsoluteReminder, addRelativeReminder, addStep, afterDoneRule, calendarStatus, clockText, deleteStep,
  moveStep, moveToTomorrow, offsetLabel, recurrencePresets, reminderLabel, remindersOf, removeReminder,
  renameStep, runningTimer, setCalendarSync, setRepeatUntilDone, setTime, skipToNext, startTimer, stopTimer,
  subtasksOf, toggleStep, trackedMinutes, whenChoice, whenFields, whenLabel, type WhenChoice,
} from "../data/tasks.ts";
import { useTheme } from "../theme/theme.tsx";
import { currentZone } from "../data/timezone.ts";
import { HowItWent } from "../components/HowItWent.tsx";
import { planFor } from "../data/time.ts";
import "../components/capture.css";

type Editor = "when" | "place" | "priority" | "tags" | "repeat" | "reminder" | null;

export function TaskPanel() {
  const { taskId, openTask } = useUI();
  const task = useRecord("task", taskId);
  const phone = useIsPhone();
  if (!taskId || !task) return null;
  const close = () => openTask(null);
  return (
    <>
      <div className="scrim" onClick={close} />
      {phone ? (
        <section className="sheet tp" aria-label="Task" role="dialog" aria-modal="true">
          <div className="sheet-handle" aria-hidden="true" />
          <TaskBody key={task.id} task={task} phone onClose={close} />
        </section>
      ) : (
        <aside className="panel tp" aria-label="Task" role="dialog" aria-modal="true">
          <TaskBody key={task.id} task={task} phone={false} onClose={close} />
        </aside>
      )}
    </>
  );
}

/** Local draft for a text field, written to the store on blur or when the panel closes. */
function useDraft(value: string, commit: (v: string) => void) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const latest = useRef({ draft, value, commit });
  latest.current = { draft, value, commit };
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);
  useEffect(
    () => () => {
      const l = latest.current;
      if (l.draft !== l.value) l.commit(l.draft);
    },
    [],
  );
  return {
    value: draft,
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(e.target.value),
    onFocus: () => {
      focused.current = true;
    },
    onBlur: () => {
      focused.current = false;
      if (draft !== value) commit(draft);
    },
  };
}

/**
 * For a timed task on today or an earlier day: Done / Didn't happen / Different time, written to
 * the same review record as the daily review. Hidden until the task's time has started.
 */
function HowItWentRow({ t }: { t: Task }) {
  const { now } = useUI();
  if (!t.date || !t.start_time || t.date > today()) return null;
  const plan = planFor(t.date, t.id);
  if (!plan) return null;
  if (t.date === today() && plan.start > now.getHours() * 60 + now.getMinutes()) return null;
  return (
    <section className="tp-section" aria-label="How it went" style={{ gap: 8 }}>
      <span className="label">How it went</span>
      <HowItWent plan={plan} compact />
    </section>
  );
}

const PRIORITY_LABEL: Record<Priority, string> = { none: "No priority", low: "Low priority", medium: "Medium priority", high: "High priority" };

function TaskBody({ task: t, phone, onClose }: { task: Task; phone: boolean; onClose: () => void }) {
  const { openTask, commandOpen } = useUI();
  const { colour } = useTheme();
  const [, navigate] = useLocation();
  useStoreVersion(); // conflicts live outside the record maps
  const projects = useAll("project");
  const categories = useAll("category");
  const allSteps = useAll("subtask");
  const allReminders = useAll("reminder");
  const entries = useAll("time_entry");
  const [editor, setEditor] = useState<Editor>(null);
  const [more, setMore] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [conflictSeen, setConflictSeen] = useState(false);

  // Escape closes an open picker first, then the panel. The command bar handles its own Escape.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || commandOpen) return;
      if (editor) setEditor(null);
      else onClose();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [editor, commandOpen, onClose]);

  const title = useDraft(t.title, (v) => {
    const s = v.trim();
    if (s && s !== t.title) updateTask(t.id, { title: s });
  });
  const notes = useDraft(t.notes, (v) => {
    if (v !== t.notes) updateTask(t.id, { notes: v });
  });

  const project = projects.find((p) => p.id === t.project);
  const catId = taskCategory(t, store.map("project"));
  const category = categories.find((c) => c.id === catId);
  const steps = subtasksOf(t.id, allSteps);
  const reminders = remindersOf(t.id, allReminders);
  const conflict = store.conflicts.get(`task:${t.id}`);
  const done = !!t.completed_at;
  const toggle = (e: Editor) => setEditor((cur) => (cur === e ? null : e));

  return (
    <>
      <div className="tp-head">
        <span className="tp-where">
          {category && <span className="dot" style={{ background: colour(category.colour) }} />}
          <button
            type="button"
            className="link-btn"
            style={{ textDecoration: "none", minHeight: 32 }}
            aria-expanded={editor === "place"}
            title="Change project or category"
            onClick={() => toggle("place")}
          >
            {project?.name ?? (category ? "No project" : "No project or category")}
          </button>
          {category && (
            <>
              <span aria-hidden="true">·</span>
              <a
                href={`/categories/${category.id}`}
                style={{ color: "var(--quiet)", textDecoration: "none", minHeight: 32, display: "inline-flex", alignItems: "center" }}
                onClick={(e) => {
                  e.preventDefault();
                  onClose();
                  navigate(`/categories/${category.id}`);
                }}
              >
                {category.name}
              </a>
            </>
          )}
        </span>
        {!phone && (
          <button type="button" className="icon-btn" aria-label="Close" style={{ marginRight: -10 }} onClick={onClose}>
            <IconClose />
          </button>
        )}
      </div>

      {conflict && !conflictSeen && (
        <p className="tp-conflict" role="status" style={{ margin: 0 }}>
          <span>Changed on another device{conflict.length ? ` · ${conflict.map(fieldName).join(", ")}` : ""}</span>
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              store.conflicts.delete(`task:${t.id}`);
              setConflictSeen(true);
            }}
          >
            Got it
          </button>
        </p>
      )}

      <div className="tp-title-row">
        <SoftCircle done={done} label={t.title} onToggle={() => toggleDone(t)} />
        <textarea
          className={`tp-title serif${done ? " done" : ""}`}
          aria-label="Title"
          rows={1}
          {...title}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              (e.target as HTMLTextAreaElement).blur();
            }
          }}
        />
      </div>

      <div className="tp-pills">
        <button type="button" className="fpill" aria-expanded={editor === "when"} onClick={() => toggle("when")}>
          {whenLabel(t)}
        </button>
        {t.duration ? (
          <button type="button" className="fpill" aria-expanded={editor === "when"} onClick={() => toggle("when")}>
            {formatDuration(t.duration)}
          </button>
        ) : null}
        <button type="button" className={`fpill${t.priority === "none" ? " add" : ""}`} aria-expanded={editor === "priority"} onClick={() => toggle("priority")}>
          {t.priority === "none" ? "+ Priority" : phone ? PRIORITY_LABEL[t.priority].replace(" priority", "") : PRIORITY_LABEL[t.priority]}
        </button>
        {t.tags.map((tag) => (
          <button key={tag} type="button" className="fpill quiet" aria-expanded={editor === "tags"} onClick={() => toggle("tags")}>
            #{tag}
          </button>
        ))}
        {t.tags.length === 0 && (
          <button type="button" className="fpill add" aria-expanded={editor === "tags"} onClick={() => toggle("tags")}>
            + Tag
          </button>
        )}
        <button type="button" className={`fpill${t.recurrence ? "" : " add"}`} aria-expanded={editor === "repeat"} onClick={() => toggle("repeat")}>
          {t.recurrence ? `${describeRecurrence(t.recurrence)}${isPausedOn(t, today()) ? ", paused" : ""}` : "+ Repeat"}
        </button>
      </div>

      {editor === "when" && <WhenEditor t={t} />}
      {editor === "place" && <PlaceEditor t={t} />}
      {editor === "priority" && <PriorityEditor t={t} />}
      {editor === "tags" && <TagsEditor t={t} />}
      {editor === "repeat" && <RepeatEditor t={t} onSkipped={(id) => openTask(id)} />}

      <CalendarRow t={t} />

      <HowItWentRow t={t} />

      <section className="tp-section" aria-label="Steps" style={{ gap: 0 }}>
        <span className="label" style={{ paddingBottom: 4 }}>
          Steps{steps.length ? ` · ${steps.filter((s) => s.done).length} of ${steps.length}` : ""}
        </span>
        {steps.map((s, i) => (
          <StepRow key={s.id} s={s} first={i === 0} last={i === steps.length - 1} />
        ))}
        <AddStep taskId={t.id} />
      </section>

      <section className="tp-section" aria-label="Reminders">
        <span className="label">Reminders</span>
        <div className="tp-pills">
          {reminders.map((r) => (
            <ReminderChip key={r.id} r={r} />
          ))}
          <button type="button" className="fpill add" style={{ height: 34 }} aria-expanded={editor === "reminder"} onClick={() => toggle("reminder")}>
            + Add
          </button>
        </div>
        {editor === "reminder" && <ReminderEditor t={t} onDone={() => setEditor(null)} />}
      </section>

      <section className="tp-section" aria-label="Notes">
        <label className="label" htmlFor={`notes-${t.id}`}>Notes</label>
        <textarea id={`notes-${t.id}`} className="tp-notes" placeholder="Add a note" {...notes} />
      </section>

      <Actions
        t={t}
        phone={phone}
        entries={entries}
        more={more}
        setMore={setMore}
        confirmDelete={confirmDelete}
        setConfirmDelete={setConfirmDelete}
        onDelete={() => {
          deleteTask(t.id);
          onClose();
        }}
        onSkip={() => openTask(skipToNext(t))}
      />
    </>
  );
}

function fieldName(f: string): string {
  const names: Record<string, string> = {
    start_time: "start time", due_time: "deadline", sync_to_calendar: "calendar", completed_at: "done", carried_over_from: "carry-over",
  };
  return names[f] ?? f.replace(/_/g, " ");
}

// ---------- Pickers ----------

const WHEN_CHOICES: { key: WhenChoice; label: string }[] = [
  { key: "inbox", label: "Inbox" },
  { key: "today", label: "Today" },
  { key: "tomorrow", label: "Tomorrow" },
  { key: "this_week", label: "This week" },
  { key: "someday", label: "Someday" },
];

const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240];

function WhenEditor({ t }: { t: Task }) {
  const choice = whenChoice(t);
  const durations = t.duration && !DURATIONS.includes(t.duration) ? [...DURATIONS, t.duration].sort((a, b) => a - b) : DURATIONS;
  return (
    <div className="picker" role="group" aria-label="When">
      <div className="picker-row">
        {WHEN_CHOICES.map((c) => (
          <button key={c.key} type="button" className="pill" aria-pressed={choice === c.key} onClick={() => updateTask(t.id, whenFields(c.key))}>
            {c.label}
          </button>
        ))}
        <label className="picker-row" style={{ gap: 6 }}>
          <span className="sr-only">Date</span>
          <input
            type="date"
            className="input"
            value={t.date ?? ""}
            onChange={(e) => updateTask(t.id, e.target.value ? whenFields("date", e.target.value) : whenFields("inbox"))}
          />
        </label>
      </div>
      <div className="picker-row">
        <label className="field">
          <span>At</span>
          <input type="time" className="input" value={t.start_time ?? ""} onChange={(e) => setTime(t, "start_time", e.target.value)} />
        </label>
        <label className="field">
          <span>By</span>
          <input type="time" className="input" value={t.due_time ?? ""} onChange={(e) => setTime(t, "due_time", e.target.value)} />
        </label>
        <label className="field">
          <span>For</span>
          <select
            className="input"
            value={t.duration ?? ""}
            onChange={(e) => updateTask(t.id, { duration: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">No length</option>
            {durations.map((d) => (
              <option key={d} value={d}>{formatDuration(d)}</option>
            ))}
          </select>
        </label>
      </div>
      {t.date && (t.start_time || t.due_time) && <ZoneEditor t={t} />}
    </div>
  );
}

const FLOATING = "__floating__";

/**
 * Which time zone a timed task's time belongs to. By default it's the zone you created it in, and it
 * shifts when you travel. Floating keeps the same clock time anywhere. Picking another zone means
 * "the time shown is in that zone" (e.g. a call at 4 pm Tokyo time while you're at home).
 */
function ZoneEditor({ t }: { t: Task }) {
  const raw = store.getRaw("task", t.id);
  const here = currentZone();
  const zone = (raw?.time_zone as string | null | undefined) ?? null;
  const zones = useMemo(() => {
    let list: string[] = [];
    try {
      list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
    } catch {
      list = [];
    }
    const extra = [here, zone].filter((z): z is string => !!z && !list.includes(z));
    return [...extra, ...list];
  }, [here, zone]);
  const anchor = t.start_time ?? t.due_time!;
  // What the shown time is over there, when the task belongs to another zone.
  const thereTime = zone && !sameZone(zone, here) ? zonedParts(instantOf(t.date!, anchor, here), zone).time : null;

  const pick = (value: string) => {
    if (value === FLOATING) {
      store.update("task", t.id, { time_zone: null, date: t.date, start_time: t.start_time, due_time: t.due_time });
      return;
    }
    // Keep the clock time on screen and say it belongs to the chosen zone.
    store.update("task", t.id, { time_zone: value, date: t.date, start_time: t.start_time, due_time: t.due_time });
  };

  return (
    <div className="picker-row" style={{ alignItems: "flex-end" }}>
      <label className="field" style={{ flex: "1 1 240px", minWidth: 0 }}>
        <span>Time zone</span>
        <select className="input" value={zone ?? FLOATING} onChange={(e) => pick(e.target.value)}>
          <option value={FLOATING}>Floating: same clock time anywhere</option>
          {zones.map((z) => (
            <option key={z} value={z}>
              {zoneCity(z)}{sameZone(z, here) ? " (here)" : ""} · {z}
            </option>
          ))}
        </select>
      </label>
      <span className="quiet" style={{ fontSize: 13, flex: "1 1 200px", paddingBottom: 12 }}>
        {zone === null
          ? "Stays at this clock time wherever you are."
          : thereTime
            ? `${formatTime(thereTime, true)} in ${zoneCity(zone)}. Shown here in your time.`
            : "Moves with the clock if you travel to another time zone."}
      </span>
    </div>
  );
}

function PlaceEditor({ t }: { t: Task }) {
  const projects = useAll("project").filter((p) => !p.archived || p.id === t.project);
  const categories = useAll("category").filter((c) => !c.archived || c.id === t.category);
  return (
    <div className="picker" role="group" aria-label="Project and category">
      <div className="picker-row">
        <label className="field" style={{ flex: "1 1 160px" }}>
          <span>Project</span>
          <select
            className="input"
            style={{ width: "100%" }}
            value={t.project ?? ""}
            onChange={(e) => {
              const p = projects.find((x) => x.id === e.target.value);
              updateTask(t.id, { project: p?.id ?? null, category: p?.category ?? t.category });
            }}
          >
            <option value="">No project</option>
            {[...projects].sort((a, b) => a.order - b.order).map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </label>
        <label className="field" style={{ flex: "1 1 160px" }}>
          <span>Category</span>
          <select className="input" style={{ width: "100%" }} value={t.category ?? ""} onChange={(e) => updateTask(t.id, { category: e.target.value || null })}>
            <option value="">{t.project ? "From the project" : "No category"}</option>
            {[...categories].sort((a, b) => a.order - b.order).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

function PriorityEditor({ t }: { t: Task }) {
  const list: Priority[] = ["none", "low", "medium", "high"];
  return (
    <div className="picker picker-row" role="group" aria-label="Priority" style={{ flexDirection: "row" }}>
      {list.map((p) => (
        <button key={p} type="button" className="pill" aria-pressed={t.priority === p} onClick={() => updateTask(t.id, { priority: p })}>
          {p === "none" ? "None" : p[0]!.toUpperCase() + p.slice(1)}
        </button>
      ))}
    </div>
  );
}

function TagsEditor({ t }: { t: Task }) {
  const [text, setText] = useState("");
  const add = () => {
    const tags = text.split(/[\s,]+/).map((s) => s.replace(/^#/, "").toLowerCase()).filter(Boolean);
    const next = [...new Set([...t.tags, ...tags])];
    if (next.length !== t.tags.length) updateTask(t.id, { tags: next });
    setText("");
  };
  return (
    <div className="picker" role="group" aria-label="Tags">
      {t.tags.length > 0 && (
        <div className="picker-row">
          {t.tags.map((tag) => (
            <span key={tag} className="tp-chip">
              #{tag}
              <button type="button" className="icon-btn" aria-label={`Remove tag ${tag}`} onClick={() => updateTask(t.id, { tags: t.tags.filter((x) => x !== tag) })}>
                <IconClose size={14} />
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        className="input"
        style={{ width: "100%" }}
        placeholder="Add a tag and press Enter"
        aria-label="Add a tag"
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") add();
        }}
        onBlur={() => text.trim() && add()}
      />
    </div>
  );
}

function RepeatEditor({ t, onSkipped }: { t: Task; onSkipped: (id: string | null) => void }) {
  const presets = recurrencePresets(t);
  const afterDone = !!t.recurrence?.includes("X-AFTER-DONE");
  const [days, setDays] = useState(() => {
    const m = t.recurrence?.match(/INTERVAL=(\d+)/);
    return afterDone && m ? Number(m[1]) : 3;
  });
  const custom = t.recurrence && !presets.some((p) => p.rule === t.recurrence) && !afterDone;
  return (
    <div className="picker" role="group" aria-label="Repeat">
      <div className="picker-row">
        {presets.map((p) => (
          <button key={p.label} type="button" className="pill" aria-pressed={t.recurrence === p.rule} onClick={() => updateTask(t.id, { recurrence: p.rule })}>
            {p.label}
          </button>
        ))}
        {custom && <button type="button" className="pill" aria-pressed>{describeRecurrence(t.recurrence)}</button>}
      </div>
      <div className="picker-row">
        <label className="picker-row" style={{ gap: 8 }}>
          <span>Every</span>
          <input type="number" min={1} max={365} className="input" style={{ width: 76 }} value={days} onChange={(e) => setDays(Number(e.target.value) || 1)} />
          <span>days after done</span>
        </label>
        <button type="button" className="pill" aria-pressed={afterDone} onClick={() => updateTask(t.id, { recurrence: afterDoneRule(days) })}>
          {afterDone ? "Update" : "Use this"}
        </button>
      </div>
      {t.recurrence && (
        <div className="picker-row" style={{ justifyContent: "space-between" }}>
          <span className="quiet" style={{ fontSize: 14 }}>
            {describeRecurrence(t.recurrence)}
            {!t.date && " · starts once it has a day"}
          </span>
          <button type="button" className="pill" onClick={() => onSkipped(skipToNext(t))}>
            Skip this one
          </button>
        </div>
      )}
      {t.recurrence && t.date && !t.completed_at && <PauseRow t={t} />}
    </div>
  );
}

/** Pause a recurring task, or bring it back. */
function PauseRow({ t }: { t: Task }) {
  const b = breakFor(t);
  return (
    <div className="picker-row" style={{ justifyContent: "space-between" }}>
      <span className="quiet" style={{ fontSize: 14 }}>{b ? `Paused ${describeBreak(b, today())}` : "Stop it repeating for a while"}</span>
      {b ? (
        <button type="button" className="pill" onClick={() => resumeItem({ type: "task", id: t.id })}>{b.from > today() ? "Call it off" : "Resume"}</button>
      ) : (
        <button type="button" className="pill" onClick={() => openBreather({ type: "task", id: t.id })}>Pause</button>
      )}
    </div>
  );
}

// ---------- Calendar ----------

function CalendarRow({ t }: { t: Task }) {
  useAll("calendar");
  useAll("settings");
  const status = calendarStatus(t);
  return (
    <div className="tp-section" style={{ gap: 0 }}>
      <div className="row-line" style={{ padding: "4px 0" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
          <span style={{ fontSize: 15 }}>Show on calendar</span>
          <span className="quiet" style={{ fontSize: 12 }}>{status.line}</span>
          {t.sync_to_calendar !== "inherit" && (
            <button type="button" className="link-btn" style={{ fontSize: 12, alignSelf: "flex-start", minHeight: 24 }} onClick={() => setCalendarSync(t, "inherit")}>
              Use the default
            </button>
          )}
        </div>
        <button
          type="button"
          className="sw"
          role="switch"
          aria-checked={status.on}
          aria-label="Show on calendar"
          onClick={() => setCalendarSync(t, status.on ? "off" : "on")}
        >
          <span className="sw-track"><span className="sw-knob" /></span>
        </button>
      </div>
      {status.on && status.calendars.length > 1 && (
        <label className="field" style={{ paddingTop: 10 }}>
          <span>Calendar</span>
          <select
            className="input"
            value={t.calendar && t.calendar !== status.defaultCalendar?.id ? t.calendar : ""}
            onChange={(e) => {
              // Choosing the default (or the calendar the default already points to) keeps the task
              // following its project and category, so moving it later moves its calendar too.
              const v = e.target.value;
              updateTask(t.id, { calendar: v && v !== status.defaultCalendar?.id ? v : null });
            }}
          >
            <option value="">
              {status.defaultCalendar ? `Default · ${status.defaultCalendar.name} (${status.defaultCalendar.from})` : "The default calendar"}
            </option>
            {status.calendars.filter((c) => c.id !== status.defaultCalendar?.id).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

// ---------- Steps ----------

function StepRow({ s, first, last }: { s: Subtask; first: boolean; last: boolean }) {
  const title = useDraft(s.title, (v) => renameStep(s, v));
  return (
    <div className={`tp-step${s.done ? " done" : ""}`}>
      <SoftCircle small done={s.done} label={s.title} onToggle={() => toggleStep(s)} />
      <input
        className="tp-step-title"
        aria-label="Step"
        {...title}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.altKey && e.key === "ArrowUp") moveStep(s, -1);
          if (e.altKey && e.key === "ArrowDown") moveStep(s, 1);
        }}
      />
      <span className="tp-step-tools">
        <button type="button" className="icon-btn" aria-label={`Move ${s.title} up`} disabled={first} onClick={() => moveStep(s, -1)}>
          <IconChevronDown size={16} style={{ transform: "rotate(180deg)" }} />
        </button>
        <button type="button" className="icon-btn" aria-label={`Move ${s.title} down`} disabled={last} onClick={() => moveStep(s, 1)}>
          <IconChevronDown size={16} />
        </button>
        <button type="button" className="icon-btn" aria-label={`Delete ${s.title}`} onClick={() => deleteStep(s)}>
          <IconClose size={16} />
        </button>
      </span>
    </div>
  );
}

function AddStep({ taskId }: { taskId: string }) {
  const [text, setText] = useState("");
  return (
    <input
      className="tp-add-step"
      placeholder="Add a step"
      aria-label="Add a step"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && text.trim()) {
          addStep(taskId, text);
          setText("");
        }
      }}
    />
  );
}

// ---------- Reminders ----------

function ReminderChip({ r }: { r: Reminder }) {
  const label = reminderLabel(r);
  return (
    <span className="tp-chip">
      <button
        type="button"
        className="link-btn"
        style={{ textDecoration: "none", color: "var(--text)", minHeight: 30 }}
        aria-pressed={r.repeat_until_done}
        title={r.repeat_until_done ? "Keeps reminding until done. Tap to remind once." : "Reminds once. Tap to keep reminding until done."}
        onClick={() => setRepeatUntilDone(r, !r.repeat_until_done)}
      >
        {label}
        {r.repeat_until_done && <span className="quiet"> · until done</span>}
      </button>
      <button type="button" className="icon-btn" aria-label={`Remove reminder ${label}`} onClick={() => removeReminder(r)}>
        <IconClose size={14} />
      </button>
    </span>
  );
}

const OFFSETS = [0, 5, 15, 30, 60];

function ReminderEditor({ t, onDone }: { t: Task; onDone: () => void }) {
  const [repeat, setRepeat] = useState(false);
  const [at, setAt] = useState(() => `${t.date ?? today()}T${t.start_time ?? t.due_time ?? "09:00"}`);
  return (
    <div className="picker" role="group" aria-label="Add a reminder">
      {t.start_time ? (
        <div className="picker-row">
          {OFFSETS.map((m) => (
            <button
              key={m}
              type="button"
              className="pill"
              onClick={() => {
                addRelativeReminder(t.id, m, repeat);
                onDone();
              }}
            >
              {offsetLabel(m)}
            </button>
          ))}
        </div>
      ) : (
        <span className="quiet" style={{ fontSize: 13 }}>Give the task a start time to remind before it.</span>
      )}
      <div className="picker-row">
        <label className="picker-row" style={{ gap: 8 }}>
          <span>At</span>
          <input type="datetime-local" className="input" value={at} onChange={(e) => setAt(e.target.value)} />
        </label>
        <button
          type="button"
          className="pill"
          onClick={() => {
            addAbsoluteReminder(t.id, at, repeat);
            onDone();
          }}
        >
          Add
        </button>
      </div>
      <label className="picker-row" style={{ gap: 10, minHeight: 32, cursor: "pointer" }}>
        <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
        <span style={{ fontSize: 14 }}>Keep reminding until it is done</span>
      </label>
    </div>
  );
}

// ---------- Actions and timer ----------

function Actions({
  t, phone, entries, more, setMore, confirmDelete, setConfirmDelete, onDelete, onSkip,
}: {
  t: Task;
  phone: boolean;
  entries: TimeEntry[];
  more: boolean;
  setMore: (v: boolean) => void;
  confirmDelete: boolean;
  setConfirmDelete: (v: boolean) => void;
  onDelete: () => void;
  onSkip: () => void;
}) {
  const running = runningTimer(entries);
  const mine = running?.task === t.id ? running : undefined;
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (!mine) return;
    setTick(Date.now());
    const i = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(i);
  }, [mine]);
  const tracked = trackedMinutes(t.id, entries);
  const tomorrow = whenChoice(t) === "tomorrow";

  const timerBtn = mine ? (
    <button type="button" className="btn primary" onClick={() => stopTimer(mine)}>
      <IconPause size={14} />
      <span className="tabular">Stop · {clockText(tick - new Date(mine.start).getTime())}</span>
    </button>
  ) : (
    <button type="button" className="btn primary" onClick={() => startTimer(t)}>
      {!phone && <IconPlay size={14} />}
      Start timer
    </button>
  );

  const deleteBtn = (
    <button
      type="button"
      className={`btn${confirmDelete ? "" : " plain"}`}
      onClick={() => (confirmDelete ? onDelete() : setConfirmDelete(true))}
      onBlur={() => setConfirmDelete(false)}
    >
      {confirmDelete ? "Delete for good" : "Delete"}
    </button>
  );

  const note = tracked > 0 || (running && !mine);
  const trackedLine = note && (
    <span className="quiet" style={{ fontSize: 13 }}>
      {tracked > 0 ? `Tracked ${formatDuration(tracked)}` : ""}
      {tracked > 0 && running && !mine ? " · " : ""}
      {running && !mine ? "Starting here stops the timer on another task" : ""}
    </span>
  );

  if (phone) {
    return (
      <>
        {trackedLine}
        <div className="tp-actions">
          {timerBtn}
          {!tomorrow && (
            <button type="button" className="btn" onClick={() => moveToTomorrow(t)}>Tomorrow</button>
          )}
          <button type="button" className="btn round" aria-label="More actions" aria-expanded={more} onClick={() => setMore(!more)}>
            <IconMore size={18} />
          </button>
        </div>
        {more && (
          <div className="tp-pills">
            {t.recurrence && <button type="button" className="btn" onClick={onSkip}>Skip this one</button>}
            {deleteBtn}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="tp-actions" style={{ flexDirection: "column", alignItems: "stretch" }}>
      {trackedLine}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {timerBtn}
        {!tomorrow && (
          <button type="button" className="btn" onClick={() => moveToTomorrow(t)}>Move to tomorrow</button>
        )}
        {t.recurrence && <button type="button" className="btn" onClick={onSkip}>Skip this one</button>}
        {deleteBtn}
      </div>
    </div>
  );
}
