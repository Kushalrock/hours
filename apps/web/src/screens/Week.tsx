// Week: a seven-column planner spread with the "this week, no day yet" tray.
// Desktop moves tasks by drag and drop; every task can also be moved from a small menu (phone, keyboard).

import { useEffect, useMemo, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { Link } from "wouter";
import {
  addDays, countOn, dayMet, dayName, formatDuration, formatTime, minutesOn, slotsLogged, fromDateStr, habitOn, hiddenWithProject, isPausedOn, isScheduledOn, mondayOf, monthName, nowMinutes, taskCategory,
  tasksThisWeek, timeFromMinutes, toDateStr, weekDays, weekSentence,
  type DateStr, type Placement, type Task, type WeekItem,
} from "@hours/shared";
import { AppShell, FilterSelect } from "../components/AppShell.tsx";
import { habitInFilter, inFilter } from "../data/filter.ts";
import { AddBar } from "../components/AddBar.tsx";
import { Proposals } from "../components/Proposals.tsx";
import { SoftCircle } from "../components/SoftCircle.tsx";
import { IconArrowRight, IconChevronLeft, IconChevronRight, IconMore, IconPlus } from "../components/icons.tsx";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { settings, toggleDone } from "../data/actions.ts";
import { buildDay, markPastEvents, type AgendaItem } from "../data/day.ts";
import { openLogged } from "../data/time.ts";
import { AllDayLine } from "../components/AllDayLine.tsx";
import { moveToDay, moveToSomeday, moveToWeek, proposeSlots } from "../data/planning.ts";
import { store, useAll, useStoreVersion } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";

const DRAG_TYPE = "application/x-hours-task";

/** `6 h`, `6.5 h`, `45 min`. */
function hoursText(min: number): string {
  if (min <= 0) return "0 h";
  if (min < 60) return `${min} min`;
  return `${Math.round(min / 30) / 2} h`;
}

/** ISO 8601 week number. */
function isoWeek(date: DateStr): number {
  const d = fromDateStr(date);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const jan4 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d.getTime() - jan4.getTime()) / 86400000 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
}

/** `23 – 29 November`, or `30 Nov – 6 Dec` across months. */
function rangeLabel(days: DateStr[], short: boolean): string {
  const a = days[0]!;
  const b = days[6]!;
  const da = fromDateStr(a).getDate();
  const db = fromDateStr(b).getDate();
  if (monthName(a) === monthName(b)) return `${da} – ${db} ${monthName(b, short)}`;
  return `${da} ${monthName(a, true)} – ${db} ${monthName(b, true)}`;
}

/** Planned minutes: timed items, not work logged after the fact. */
const timedMinutes = (items: AgendaItem[]) => items.reduce((n, i) => n + (i.start != null && !i.logged ? i.end! - i.start : 0), 0);

function timeLabel(i: AgendaItem): string {
  if (i.start != null) return formatTime(timeFromMinutes(i.start));
  if (i.due != null) return `by ${formatTime(timeFromMinutes(i.due))}`;
  return "Any";
}

export function WeekScreen() {
  const { now, filter, openTask } = useUI();
  const { colour, study } = useTheme();
  const phone = useIsPhone();
  const today = toDateStr(now);
  const nowMin = nowMinutes(now);
  const [offset, setOffset] = useState(0);
  const monday = addDays(mondayOf(today), offset * 7);
  const days = useMemo(() => weekDays(monday), [monday]);
  const sunday = days[6]!;
  const v = useStoreVersion();
  const tasks = useAll("task");
  const projects = useAll("project");
  const habits = useAll("habit");
  const logs = useAll("habit_log");

  const [plan, setPlan] = useState<{ placed: Placement[]; unplaced: number } | null>(null);
  const [moving, setMoving] = useState<Task | null>(null);
  const [addDay, setAddDay] = useState<DateStr | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [showPast, setShowPast] = useState(false);
  // "Done only": just what was finished each day, to look back at a category or project.
  const [doneOnly, setDoneOnly] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);

  // Proposals belong to the week they were made for.
  useEffect(() => setPlan(null), [monday]);

  const byDay = useMemo(
    () =>
      days.map((d) => markPastEvents(buildDay(d, filter, { logged: true }), d < today ? 24 * 60 : d === today ? nowMin : -1)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [days, filter, v, today, nowMin],
  );

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const tray = tasksThisWeek(tasks, monday)
    .filter((t) => !hiddenWithProject(t, projectMap) && inFilter(filter, taskCategory(t, projectMap), t.project))
    .sort((a, b) => a.order - b.order);

  // Sentence and totals.
  const categories = store.map("category");
  const weekItems: WeekItem[] = byDay.flatMap((items, idx) =>
    items.filter((i) => !i.logged).map((i) => ({
      date: days[idx]!,
      kind: i.kind,
      minutes: i.start != null ? i.end! - i.start : 0,
      group: i.projectName ?? (i.category ? (categories.get(i.category)?.name ?? null) : null),
      colour: i.colour,
    })),
  );
  const sentence = weekSentence(weekItems, days, study);
  const planned = byDay.reduce((n, items) => n + timedMinutes(items), 0);
  const taskItems = byDay.flat().filter((i) => i.kind === "task" && !i.logged);
  const taskCount = taskItems.length + tray.length;
  const doneCount = taskItems.filter((i) => i.done).length;

  // A habit is on track when it met at least 70% of its scheduled days so far this week
  // ("X per week" habits: their target scaled to the days gone by).
  const elapsed = days.filter((d) => d < today);
  const activeHabits = habits.filter(
    // Paused now and for every day so far: it says nothing about this week.
    (h) => !h.archived && habitInFilter(filter, h) && !(isPausedOn(h, today) && elapsed.every((d) => isPausedOn(h, d))),
  );
  const onTrack = activeHabits.filter((h) => {
    const met = elapsed.filter((d) => dayMet(h, logs, d)).length;
    if (h.schedule.type === "per_week") {
      // Each day gone by adds its share of what was asked that day; paused days add nothing.
      const asked = elapsed.filter((d) => !isPausedOn(h, d)).reduce((n, d) => {
        const s = habitOn(h, d).schedule;
        return n + (s.type === "per_week" ? s.times : 0);
      }, 0);
      return met >= Math.floor(asked / 7);
    }
    const scheduled = elapsed.filter((d) => isScheduledOn(h, d)).length;
    return met >= Math.ceil(scheduled * 0.7);
  }).length;

  const canPlan = tray.length > 0 && sunday >= today;
  const findSlots = () => {
    const r = proposeSlots(tray, { from: monday, to: sunday }, new Date());
    setPlan({ placed: r.placed, unplaced: r.unplaced.length });
  };
  const ghosts = (d: DateStr) => (doneOnly ? [] : (plan?.placed ?? []).filter((p) => p.date === d));
  const shown = (idx: number) => (doneOnly ? byDay[idx]!.filter((i) => i.done) : byDay[idx]!);
  const doneToggle = (
    <button type="button" className="pill" aria-pressed={doneOnly} onClick={() => setDoneOnly((d) => !d)} style={{ height: phone ? 40 : 36, flexShrink: 0 }}>
      Done only
    </button>
  );


  // Drag and drop (desktop).
  const dragProps = (id: string) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(DRAG_TYPE, id);
      e.dataTransfer.setData("text/plain", id);
      e.dataTransfer.effectAllowed = "move";
      setDragging(id);
    },
    onDragEnd: () => {
      setDragging(null);
      setDropOn(null);
    },
  });
  const dropProps = (target: string, onDrop: (id: string) => void) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dropOn !== target) setDropOn(target);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOn((cur) => (cur === target ? null : cur));
    },
    onDrop: (e: DragEvent) => {
      const id = e.dataTransfer.getData(DRAG_TYPE);
      e.preventDefault();
      setDropOn(null);
      setDragging(null);
      if (id) onDrop(id);
    },
  });

  const startAdd = (d: DateStr) => {
    setAddDay(d);
    if (phone) setAddOpen(true);
    else requestAnimationFrame(() => document.querySelector<HTMLInputElement>("#week-add input")?.focus());
  };

  const sentenceEl = (
    <h1
      className="serif"
      style={{
        margin: 0,
        fontSize: phone ? 28 : study ? "clamp(2.5rem, 4vw, 3.5rem)" : "clamp(2.25rem, 3.8vw, 3.25rem)",
        fontWeight: 300,
        lineHeight: phone ? 1.1 : study ? 1.05 : 1.08,
        letterSpacing: study ? "-0.02em" : "-0.03em",
        maxWidth: "24ch",
      }}
    >
      {sentence.map((s, i) =>
        s.emphasis ? (
          study ? (
            <em key={i} style={{ color: colour(s.category), fontWeight: 400 }}>{s.text}</em>
          ) : (
            <span key={i} style={{ color: colour(s.category), fontWeight: 400 }}>{s.text}</span>
          )
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </h1>
  );

  const dateLineStyle = {
    margin: 0,
    fontSize: phone ? 13 : study ? 13 : 15,
    color: "var(--quiet)",
    letterSpacing: study ? "0.12em" : undefined,
    textTransform: study ? ("uppercase" as const) : undefined,
    whiteSpace: "pre" as const,
  };

  const moveSheet = moving && (
    <MoveSheet
      task={moving}
      days={days}
      monday={monday}
      onClose={() => setMoving(null)}
      onOpen={() => {
        openTask(moving.id);
        setMoving(null);
      }}
    />
  );

  const trayLink = canPlan && !plan && (
    <button
      type="button"
      onClick={findSlots}
      style={{ marginLeft: "auto", border: "none", background: "transparent", cursor: "pointer", fontSize: 14, color: colour("work"), display: "inline-flex", alignItems: "center", gap: 6, minHeight: 36, padding: 0 }}
    >
      Find slots for {tray.length === 1 ? "it" : "these"}
      <IconArrowRight size={16} />
    </button>
  );

  const proposals = plan && (
    <Proposals placements={plan.placed} unplaced={plan.unplaced} onDone={() => setPlan(null)} />
  );

  /* ---------------- Phone ---------------- */

  if (phone) {
    const todayIdx = days.indexOf(today);
    const pastCount = todayIdx > 0 ? todayIdx : 0;
    const past = byDay.slice(0, pastCount);
    return (
      <AppShell
        filter
        footer={
          <button
            type="button"
            className="round-btn"
            aria-label="Add a task"
            onClick={() => startAdd(addDay && days.includes(addDay) ? addDay : todayIdx >= 0 ? today : monday)}
            style={{ width: 56, height: 56, alignSelf: "flex-end", marginTop: "auto", position: "sticky", bottom: "calc(22px + var(--sab))" }}
          >
            <IconPlus size={22} />
          </button>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <p style={dateLineStyle}>{`${rangeLabel(days, true)}  ·  ${hoursText(planned)} planned`}</p>
            <WeekNav offset={offset} setOffset={setOffset} compact />
          </div>
          {sentenceEl}
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <FilterSelect />
          {doneToggle}
        </div>

        {tray.length > 0 && !doneOnly && (
          <div style={{ display: "flex", gap: 6, overflowX: "auto", scrollbarWidth: "none", alignItems: "center" }} aria-label="This week, no day yet">
            {tray.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setMoving(t)}
                style={{ flexShrink: 0, fontSize: 13, height: 40, padding: "0 12px", borderRadius: 999, border: "1px dashed var(--border)", background: "transparent", display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}
              >
                <TaskDot task={t} size={6} />
                {t.title}
              </button>
            ))}
            {canPlan && !plan && (
              <button type="button" className="link-btn" style={{ flexShrink: 0, minHeight: 40, padding: "0 6px", fontSize: 13 }} onClick={findSlots}>
                Find slots
              </button>
            )}
          </div>
        )}
        {proposals}

        <section aria-label="Days" style={{ display: "flex", flexDirection: "column" }}>
          {pastCount > 0 && !doneOnly && (
            <button
              type="button"
              onClick={() => setShowPast((s) => !s)}
              aria-expanded={showPast}
              style={{ display: "flex", justifyContent: "space-between", alignItems: "center", minHeight: 44, border: "none", borderTop: "1px solid var(--rule)", background: "transparent", color: "var(--quiet)", fontSize: 14, padding: 0, cursor: "pointer" }}
            >
              <span>{pastCount === 1 ? dayName(days[0]!) : `${dayName(days[0]!, true)} – ${dayName(days[pastCount - 1]!, true)}`}</span>
              <span>
                {past.flat().filter((i) => i.done).length} done  ·  {hoursText(past.reduce((n, it) => n + timedMinutes(it), 0))}
              </span>
            </button>
          )}
          {days.map((d, idx) => {
            if (idx < pastCount && !showPast && !doneOnly) return null;
            return (
              <PhoneDay
                key={d}
                date={d}
                items={shown(idx)}
                ghosts={ghosts(d)}
                isToday={d === today}
                nowMin={nowMin}
                onMove={setMoving}
                onOpen={(id) => openTask(id)}
              />
            );
          })}
        </section>

        {addOpen && (
          <AddSheet
            days={days}
            day={addDay ?? today}
            setDay={setAddDay}
            onClose={() => setAddOpen(false)}
          />
        )}
        {moveSheet}
      </AppShell>
    );
  }

  /* ---------------- Desktop ---------------- */

  return (
    <AppShell
      filter
      footer={
        <footer
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "1.5rem",
            paddingTop: study ? "1.5rem" : undefined,
            borderTop: study ? "3px double var(--border)" : undefined,
          }}
        >
          <Legend />
          <div style={{ flex: "0 1 600px", minWidth: 260, display: "flex", alignItems: "center", gap: 8 }}>
            {addDay && (
              <button type="button" className="pill active" onClick={() => setAddDay(null)} aria-label={`Stop adding to ${dayName(addDay)}`} style={{ height: 36 }}>
                {dayName(addDay, true)} {fromDateStr(addDay).getDate()}  ×
              </button>
            )}
            <div id="week-add" style={{ flex: 1, minWidth: 0 }}>
              <AddBar
                place={addDay ? { date: addDay } : undefined}
                placeholder={
                  addDay
                    ? `Add to ${dayName(addDay)}, like “call bank at 4”`
                    : settings().ai_enabled
                      ? "Add a task, or ask “move Thursday’s work to Saturday”"
                      : "Add a task, like “renew passport this week”"
                }
              />
            </div>
          </div>
        </footer>
      }
    >
      <section style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-end", gap: "2rem" }}>
        <div style={{ flex: "999 1 560px", minWidth: 0, display: "flex", flexDirection: "column", gap: "1rem" }}>
          <p style={dateLineStyle}>{`${rangeLabel(days, false)}  ·  Week ${isoWeek(monday)}`}</p>
          {sentenceEl}
        </div>
        <div style={{ flex: "1 1 300px", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "1.25rem" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            {doneToggle}
            <WeekNav offset={offset} setOffset={setOffset} />
          </div>
          <dl style={{ margin: 0, display: "flex", gap: "2.5rem", justifyContent: "flex-end", flexWrap: "wrap" }}>
            <Stat label="Planned">{hoursText(planned)}</Stat>
            <Stat label="Tasks">
              {taskCount}
              <span className="quiet" style={{ fontSize: 16, whiteSpace: "pre" }}>{`  ·  ${doneCount} done`}</span>
            </Stat>
            {activeHabits.length > 0 && (
              <Stat label="Habits">
                {onTrack}
                <span className="quiet" style={{ fontSize: 16 }}> of {activeHabits.length} on track</span>
              </Stat>
            )}
          </dl>
        </div>
      </section>

      <section
        aria-label="This week, no day yet"
        {...dropProps("tray", (id) => moveToWeek(id, monday))}
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "0.75rem",
          padding: "14px 18px",
          borderRadius: 18,
          border: `1px dashed ${dropOn === "tray" ? "var(--text)" : "var(--border)"}`,
          minHeight: 66,
        }}
      >
        <span
          className={study ? "serif" : undefined}
          style={{ fontSize: study ? 15 : 13, fontStyle: study ? "italic" : undefined, color: "var(--quiet)", marginRight: "0.5rem", whiteSpace: "pre-wrap" }}
        >
          {tray.length ? "This week, no day yet  — drag onto a day" : dragging ? "Drop here to take it off its day" : "Nothing waiting for a day this week"}
        </span>
        {tray.map((t) => (
          <button
            key={t.id}
            type="button"
            className="pill"
            {...dragProps(t.id)}
            onClick={() => setMoving(t)}
            style={{ padding: "0 14px", background: "var(--surface)", cursor: "grab", opacity: dragging === t.id ? 0.5 : 1 }}
          >
            <TaskDot task={t} size={7} />
            {t.title}
          </button>
        ))}
        {trayLink}
      </section>

      {proposals}

      <section
        aria-label="Days"
        style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(150px, 1fr))", gap: 10, overflowX: "auto", flexGrow: 1 }}
      >
        {days.map((d, idx) => (
          <DayColumn
            key={d}
            date={d}
            items={shown(idx)}
            ghosts={ghosts(d)}
            isToday={d === today}
            nowMin={nowMin}
            dropping={dropOn === d}
            dropProps={dropProps(d, (id) => moveToDay(id, d))}
            dragProps={dragProps}
            dragging={dragging}
            onOpen={(id) => openTask(id)}
            onAdd={() => startAdd(d)}
          />
        ))}
      </section>
      {moveSheet}
    </AppShell>
  );
}

/* ---------------- Pieces ---------------- */

function WeekNav({ offset, setOffset, compact }: { offset: number; setOffset: (fn: (o: number) => number) => void; compact?: boolean }) {
  const ring = { border: compact ? "none" : "1px solid var(--border)" };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: compact ? 0 : "0.5rem", flexShrink: 0 }}>
      <button type="button" className="icon-btn" aria-label="Previous week" style={ring} onClick={() => setOffset((o) => o - 1)}>
        <IconChevronLeft size={18} />
      </button>
      {(!compact || offset !== 0) && (
        <button
          type="button"
          className="pill"
          aria-pressed={offset === 0}
          onClick={() => setOffset(() => 0)}
          style={{ height: compact ? 36 : 44, padding: compact ? "0 12px" : "0 18px", fontSize: compact ? 13 : 14, display: "inline-flex" }}
        >
          This week
        </button>
      )}
      <button type="button" className="icon-btn" aria-label="Next week" style={ring} onClick={() => setOffset((o) => o + 1)}>
        <IconChevronRight size={18} />
      </button>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  const { study } = useTheme();
  return (
    <div>
      <dt className={study ? "label" : undefined} style={study ? undefined : { fontSize: 13, color: "var(--quiet)" }}>{label}</dt>
      <dd className="serif tabular" style={{ margin: "4px 0 0", fontSize: 34, fontWeight: 300, letterSpacing: "-0.02em" }}>{children}</dd>
    </div>
  );
}

function Legend() {
  const shape = (s: CSSProperties) => <span style={{ width: 8, height: 8, display: "inline-block", ...s }} />;
  return (
    <p className="quiet" style={{ margin: 0, fontSize: 13, display: "flex", gap: "1.25rem", flexWrap: "wrap" }}>
      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>{shape({ borderRadius: "50%", border: "1.5px solid var(--quiet)" })}task</span>
      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>{shape({ borderRadius: 2, background: "var(--quiet)" })}meeting</span>
      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>{shape({ borderRadius: "50%", background: "var(--quiet)" })}done</span>
    </p>
  );
}

/** Category dot for a task chip. */
function TaskDot({ task, size }: { task: Task; size: number }) {
  const { colour } = useTheme();
  const cat = taskCategory(task, store.map("project"));
  const c = cat ? store.get("category", cat) : undefined;
  return c ? (
    <span className="dot" style={{ width: size, height: size, background: colour(c.colour) }} />
  ) : (
    <span className="dot" style={{ width: size, height: size, border: "1.5px solid var(--open-ring)" }} />
  );
}

/** Shape by kind (round task, square meeting), filled when done. */
function ItemMark({ item: i }: { item: AgendaItem }) {
  const { colour } = useTheme();
  const c = i.colour ? colour(i.colour) : "var(--quiet)";
  const dot = (
    <span
      style={{
        display: "block",
        width: 8,
        height: 8,
        borderRadius: i.kind === "event" ? 2 : "50%",
        background: i.done || i.kind === "event" ? c : "transparent",
        border: i.done || i.kind === "event" ? undefined : `1.5px solid ${c}`,
        opacity: i.done ? 0.45 : 1,
      }}
    />
  );
  if (i.kind === "task" && i.task) {
    return (
      <button
        type="button"
        aria-label={i.done ? `Mark ${i.title} not done` : `Mark ${i.title} done`}
        aria-pressed={i.done}
        onClick={(e) => {
          e.stopPropagation();
          toggleDone(i.task!);
        }}
        style={{ flexShrink: 0, width: 24, height: 24, margin: "9px -8px 0 -8px", border: "none", background: "transparent", padding: 0, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
      >
        {dot}
      </button>
    );
  }
  return <span style={{ flexShrink: 0, width: 24, height: 24, margin: "9px -8px 0 -8px", display: "flex", alignItems: "center", justifyContent: "center" }}>{dot}</span>;
}

function Ghost({ p, compact }: { p: Placement; compact?: boolean }) {
  const { colour } = useTheme();
  const t = store.get("task", p.id);
  if (!t) return null;
  const cat = taskCategory(t, store.map("project"));
  const c = cat ? store.get("category", cat) : undefined;
  return (
    <div
      style={{
        border: `1.5px dashed ${c ? colour(c.colour) : "var(--quiet)"}`,
        borderRadius: 10,
        padding: compact ? "6px 10px" : "6px 8px",
        display: "flex",
        flexDirection: compact ? "row" : "column",
        gap: compact ? 12 : 1,
        fontSize: compact ? 15 : undefined,
      }}
      aria-label={`Proposed: ${t.title}`}
    >
      <span className="quiet tabular" style={{ fontSize: 12 }}>{formatTime(timeFromMinutes(p.start))}</span>
      <span className="quiet" style={{ fontSize: compact ? 15 : 14, lineHeight: 1.25 }}>{t.title}</span>
    </div>
  );
}

/** What the day's habits came to, for days up to today: "Reading 40 min  ·  Gym ✓  ·  Water 3 of 8". Follows the filter. */
function DayHabits({ date }: { date: DateStr }) {
  const { filter } = useUI();
  const { study } = useTheme();
  const habits = useAll("habit");
  const logs = useAll("habit_log");
  if (date > toDateStr(new Date())) return null;
  const parts = habits
    .filter((h) => habitInFilter(filter, h) && logs.some((l) => l.habit === h.id && l.date === date))
    .sort((a, b) => a.order - b.order)
    .map((h) => {
      if (h.kind === "duration") return `${h.name} ${formatDuration(minutesOn(logs, h.id, date))}`;
      if (dayMet(h, logs, date)) return `${h.name} ✓`;
      const n = h.kind === "slots" ? slotsLogged(logs, h.id, date).size : countOn(logs, h.id, date);
      return `${h.name} ${n} of ${h.kind === "slots" ? habitOn(h, date).slots.length : habitOn(h, date).target}`;
    });
  if (!parts.length) return null;
  return (
    <span
      aria-label={`Habits: ${parts.join(", ")}`}
      className={study ? "serif" : undefined}
      style={{ fontSize: study ? 14 : 13, fontStyle: study ? "italic" : undefined, color: "var(--quiet)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
    >
      {parts.join("  ·  ")}
    </span>
  );
}

function dayMeta(items: AgendaItem[], isToday: boolean, nowMin: number): string {
  const parts = [hoursText(timedMinutes(items))];
  const meetings = items.filter((i) => i.kind === "event").length;
  if (isToday) {
    const left = items.filter((i) => !i.done && (i.end == null || i.end > nowMin)).length;
    if (left) parts.push(`${left} left`);
  } else if (meetings >= 2) {
    parts.push(`${meetings} meetings`);
  }
  return parts.join("  ·  ");
}

function DayColumn({
  date, items, ghosts, isToday, nowMin, dropping, dropProps, dragProps, dragging, onOpen, onAdd,
}: {
  date: DateStr;
  items: AgendaItem[];
  ghosts: Placement[];
  isToday: boolean;
  nowMin: number;
  dropping: boolean;
  dropProps: Record<string, unknown>;
  dragProps: (id: string) => Record<string, unknown>;
  dragging: string | null;
  onOpen: (id: string) => void;
  onAdd: () => void;
}) {
  const { colour, study } = useTheme();
  const { openMeeting } = useUI();
  const past = date < toDateStr(new Date());
  const open = (i: AgendaItem) => (i.logged ? openLogged(i.id, onOpen) : i.task ? onOpen(i.task.id) : i.event ? openMeeting({ id: i.event.id, date }) : undefined);

  // Planned minutes per category colour, for the bar under the column.
  const bars = new Map<string, number>();
  for (const i of items) if (i.start != null) bars.set(i.colour ?? "", (bars.get(i.colour ?? "") ?? 0) + (i.end! - i.start));

  const highlight = dropping ? "inset 0 0 0 1.5px var(--text)" : isToday ? "inset 0 0 0 1px var(--border)" : undefined;

  // Ghost proposals interleave with items by time.
  const rows: ({ kind: "item"; i: AgendaItem } | { kind: "ghost"; p: Placement })[] = [
    ...items.map((i) => ({ kind: "item" as const, i })),
    ...ghosts.map((p) => ({ kind: "ghost" as const, p })),
  ].sort((a, b) => {
    const sa = a.kind === "item" ? (a.i.start ?? 24 * 60 + 1) : a.p.start;
    const sb = b.kind === "item" ? (b.i.start ?? 24 * 60 + 1) : b.p.start;
    return sa - sb;
  });

  return (
    <div
      {...dropProps}
      aria-label={`${dayName(date)} ${fromDateStr(date).getDate()}`}
      style={{
        display: "flex",
        flexDirection: "column",
        padding: isToday || dropping ? "14px 14px 16px" : "14px 6px 16px",
        borderRadius: 18,
        background: isToday ? "var(--surface)" : "transparent",
        boxShadow: highlight,
        minWidth: 150,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          paddingBottom: 10,
          borderBottom: isToday ? "1.5px solid var(--text)" : study ? "3px double var(--border)" : "1px solid var(--rule)",
        }}
      >
        <span className="label" style={{ fontSize: 12 }}>{dayName(date, true)}</span>
        <span className="serif tabular" style={{ fontSize: 30, fontWeight: 300, letterSpacing: "-0.02em" }}>{fromDateStr(date).getDate()}</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 12, minHeight: 360, flexGrow: 1 }}>
        <AllDayLine day={date} compact />
        {rows.map((r) =>
          r.kind === "ghost" ? (
            <Ghost key={`g-${r.p.id}`} p={r.p} />
          ) : (
            <div
              key={r.i.id}
              {...(r.i.task ? dragProps(r.i.task.id) : {})}
              onClick={() => open(r.i)}
              style={{
                display: "flex",
                gap: 8,
                alignItems: "flex-start",
                cursor: r.i.task || r.i.event || r.i.logged ? "pointer" : undefined,
                opacity: dragging && dragging === r.i.task?.id ? 0.5 : 1,
              }}
            >
              <ItemMark item={r.i} />
              <div style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                <span className="tabular" style={{ fontSize: 12, color: "var(--quiet)" }}>{timeLabel(r.i)}</span>
                <span
                  className={study ? "serif" : undefined}
                  style={{ fontSize: study ? 16 : 15, lineHeight: 1.25, letterSpacing: "-0.01em", color: r.i.done ? "var(--done)" : r.i.past ? "var(--quiet)" : "var(--text)", overflowWrap: "anywhere" }}
                >
                  {r.i.title}
                </span>
              </div>
            </div>
          ),
        )}
        <button
          type="button"
          onClick={onAdd}
          aria-label={`Add a task to ${dayName(date)}`}
          className="quiet"
          style={{ marginTop: "auto", alignSelf: "flex-start", border: "none", background: "transparent", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, minHeight: 32, padding: 0, color: "var(--quiet)" }}
        >
          <IconPlus size={14} />
          Add
        </button>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingTop: 12, borderTop: "1px solid var(--rule)" }}>
        <span
          className={study ? "serif" : undefined}
          style={{ fontSize: study ? 14 : 13, fontStyle: study ? "italic" : undefined, color: "var(--quiet)", whiteSpace: "pre" }}
        >
          {dayMeta(items, isToday, nowMin)}
        </span>
        <DayHabits date={date} />
        {past && (
          <Link href={`/close?date=${date}`} className="quiet" style={{ fontSize: 13 }}>
            Review this day
          </Link>
        )}
        <div style={{ display: "flex", height: 4, borderRadius: 2, overflow: "hidden", background: "var(--rule)" }} aria-hidden="true">
          {[...bars.entries()].map(([c, m]) => (
            <span key={c || "none"} style={{ width: `${Math.min(100, (m / 600) * 100)}%`, background: c ? colour(c) : "var(--quiet)" }} />
          ))}
        </div>
      </div>
    </div>
  );
}

function PhoneDay({
  date, items, ghosts, isToday, nowMin, onMove, onOpen,
}: {
  date: DateStr;
  items: AgendaItem[];
  ghosts: Placement[];
  isToday: boolean;
  nowMin: number;
  onMove: (t: Task) => void;
  onOpen: (id: string) => void;
}) {
  const { study } = useTheme();
  const { openMeeting } = useUI();
  const past = date < toDateStr(new Date());
  const open = (i: AgendaItem) => (i.logged ? openLogged(i.id, onOpen) : i.task ? onOpen(i.task.id) : i.event ? openMeeting({ id: i.event.id, date }) : undefined);
  const meta = isToday ? `Today  ·  ${dayMeta(items, true, nowMin).split("  ·  ").slice(1).join("") || hoursText(timedMinutes(items))}` : items.length ? hoursText(timedMinutes(items)) : "Free";
  return (
    <div
      style={
        isToday
          ? { display: "flex", flexDirection: "column", padding: "12px 14px", margin: "4px -14px", borderRadius: 16, background: "var(--surface)", boxShadow: "inset 0 0 0 1px var(--border)" }
          : { display: "flex", flexDirection: "column", paddingTop: 10 }
      }
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          paddingBottom: isToday ? 8 : 6,
          borderBottom: isToday ? "1.5px solid var(--text)" : "1px solid var(--rule)",
        }}
      >
        <span className="serif" style={{ fontSize: 22, fontWeight: 300 }}>
          {dayName(date)} {fromDateStr(date).getDate()}
        </span>
        <span
          className={study ? "serif" : undefined}
          style={{ fontSize: study ? 13 : 12, fontStyle: study ? "italic" : undefined, color: "var(--quiet)", whiteSpace: "pre" }}
        >
          {meta}
        </span>
      </div>
      <div style={{ paddingTop: 6 }}>
        <AllDayLine day={date} compact />
      </div>
      {ghosts.map((p) => (
        <div key={`g-${p.id}`} style={{ paddingTop: 6 }}>
          <Ghost p={p} compact />
        </div>
      ))}
      {items.map((i, idx) => (
        <div
          key={i.id}
          onClick={() => open(i)}
          style={{
            display: "grid",
            gridTemplateColumns: "46px minmax(0, 1fr) auto",
            alignItems: "center",
            fontSize: 15,
            borderTop: idx === 0 ? undefined : "1px solid var(--rule)",
            cursor: i.task || i.event || i.logged ? "pointer" : undefined,
            minHeight: 44,
          }}
        >
          <span className="tabular" style={{ fontSize: 12, color: "var(--quiet)" }}>{timeLabel(i)}</span>
          <span className={study ? "serif" : undefined} style={{ color: i.done ? "var(--done)" : i.past ? "var(--quiet)" : "var(--text)", overflowWrap: "anywhere", fontSize: study ? 16 : 15 }}>
            {i.title}
          </span>
          {i.task ? (
            <span style={{ display: "flex" }}>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Move ${i.title}`}
                style={{ color: "var(--quiet)" }}
                onClick={(e) => {
                  e.stopPropagation();
                  onMove(i.task!);
                }}
              >
                <IconMore size={18} />
              </button>
              <SoftCircle done={i.done} small label={i.title} onToggle={() => toggleDone(i.task!)} />
            </span>
          ) : (
            <span />
          )}
        </div>
      ))}
      <div style={{ paddingTop: 8 }}>
        <DayHabits date={date} />
      </div>
      {past && (
        <Link href={`/close?date=${date}`} className="quiet" style={{ fontSize: 13, padding: "10px 0", minHeight: 44, display: "flex", alignItems: "center" }}>
          Review this day
        </Link>
      )}
    </div>
  );
}

function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [onClose]);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="dialog" role="dialog" aria-modal="true" aria-label={label} style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
        {children}
      </div>
    </>
  );
}

function MoveSheet({ task, days, monday, onClose, onOpen }: { task: Task; days: DateStr[]; monday: DateStr; onClose: () => void; onOpen: () => void }) {
  const { study } = useTheme();
  const go = (fn: () => void) => {
    fn();
    onClose();
  };
  return (
    <Sheet label={`Move ${task.title}`} onClose={onClose}>
      <p className="serif" style={{ margin: 0, fontSize: study ? 24 : 22, letterSpacing: "-0.01em" }}>{task.title}</p>
      <p className="label">Move to</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {days.map((d) => (
          <button key={d} type="button" className="pill" aria-pressed={task.date === d} style={{ height: 44 }} onClick={() => go(() => moveToDay(task.id, d))}>
            {dayName(d, true)} {fromDateStr(d).getDate()}
          </button>
        ))}
        <button type="button" className="pill" aria-pressed={!task.date && task.week === monday} style={{ height: 44 }} onClick={() => go(() => moveToWeek(task.id, monday))}>
          This week, no day
        </button>
        <button type="button" className="pill" style={{ height: 44, color: "var(--quiet)" }} onClick={() => go(() => moveToSomeday(task.id))}>
          Someday
        </button>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn" onClick={onOpen}>Open details</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Sheet>
  );
}

function AddSheet({
  days, day, setDay, onClose,
}: {
  days: DateStr[];
  day: DateStr;
  setDay: (d: DateStr) => void;
  onClose: () => void;
}) {
  return (
    <Sheet label="Add a task" onClose={onClose}>
      <p className="label">Add to</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {days.map((d) => (
          <button key={d} type="button" className="pill" aria-pressed={d === day} style={{ height: 40, padding: "0 12px" }} onClick={() => setDay(d)}>
            {dayName(d, true)} {fromDateStr(d).getDate()}
          </button>
        ))}
      </div>
      <AddBar voice entry="quick_add" place={{ date: day }} placeholder={`Add to ${dayName(day)}…`} />
      <button type="button" className="btn" style={{ alignSelf: "flex-start" }} onClick={onClose}>Done</button>
    </Sheet>
  );
}
