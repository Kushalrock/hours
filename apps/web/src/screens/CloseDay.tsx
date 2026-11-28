// The daily review ("Close the day"). Each part of the day is asked about with single taps:
// meetings, timed tasks, work done on tasks without a time, anytime tasks still open, habits
// whose time has come, and anything else you did. Desktop (> 720 px) shows every section on one
// screen; a phone shows one card at a time with Back / Next. Answers are stored as they are
// tapped (see data/time.ts); "Close the day" marks the day as reviewed.
// Works for earlier days too (/close?date=YYYY-MM-DD), so a past day can be corrected later.
// With the assistant on, a line at the top answers many rows at once ("gym didn't happen, read 30
// min"): the answers show as cards to confirm, and confirmed rows fold away (a phone moves on to the
// next card when a whole section is answered). With it off the bar is not shown.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import {
  addDays, countOn, dayName, habitLogOfEntry, minutesOn, minutesTarget, formatDuration, formatLongDate, formatLongDateStudy, formatTime, fromDateStr, isScheduledOn,
  minutesOf, nowMinutes, parseAddedWork, reviewHabits, reviewTimeOf, slotsLogged, sumMinutes, taskCategory, timeFromMinutes,
  toDateStr, totals, untimedDone, untimedMinutes,
  type DateStr, type Habit, type Placement, type Task, type TimeBlock, type TimePlan,
} from "@hours/shared";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { IconCheck, IconChevronLeft, IconPlus } from "../components/icons.tsx";
import { MinutesPicker, parseMinutes } from "../components/DurationLog.tsx";
import { HowItWent } from "../components/HowItWent.tsx";
import { CommandResult, useCommand } from "../components/CommandResult.tsx";
import { answeredRow, reviewCommand, useAiEnabled, type Proposal } from "../data/assistant.ts";
import { logHabit, setHabitMinutes, settings, unlogHabit } from "../data/actions.ts";
import { applyPlacements, moveToDay, proposeSlots } from "../data/planning.ts";
import { store, useAll } from "../data/store.ts";
import { addWork, closeDay, dayCloseId, moveTaskToTomorrow, removeEntry, setUntimedMinutes, untilFor, useDayTime } from "../data/time.ts";
import { useTheme } from "../theme/theme.tsx";

const hm = (min: number) => formatTime(timeFromMinutes(((min % 1440) + 1440) % 1440));
const span = (a: number, b: number) => `${hm(a)}–${hm(b)}`;
const HATCH = "repeating-linear-gradient(135deg, transparent 0 4px, color-mix(in srgb, var(--quiet) 45%, transparent) 4px 6px)";

/** Ids seen while the review is open, so a row stays (answered) after its item moves away. */
function useSeen(ids: string[]): string[] {
  const seen = useRef<string[]>([]);
  for (const id of ids) if (!seen.current.includes(id)) seen.current.push(id);
  return seen.current;
}

export function CloseDayScreen() {
  const { now } = useUI();
  const { colour, study } = useTheme();
  const phone = useIsPhone();
  const [, navigate] = useLocation();
  const search = useSearch();
  const asked = new URLSearchParams(search).get("date");
  const today = toDateStr(now);
  const day = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : today;
  const isToday = day === today;
  const until = untilFor(day, now);
  const { plans, planned, actual, unconfirmed } = useDayTime(day, now);
  const categories = useAll("category");
  const tasks = useAll("task");
  const entries = useAll("time_entry");
  const habits = useAll("habit");
  const logs = useAll("habit_log");
  const reminders = useAll("reminder");
  const projects = useAll("project");
  useAll("settings");
  const closed = useAll("day_close").find((c) => c.id === dayCloseId(day));
  const s = settings();
  const reviewTime = reviewTimeOf(s);
  const ai = useAiEnabled();
  // Rows answered from the typed line fold away, unless the person asks to see them again.
  const [typed, setTyped] = useState<string[]>([]);
  const [showTyped, setShowTyped] = useState(false);
  const open = (id: string) => showTyped || !typed.includes(id);
  const onApplied = (ps: Proposal[]) => {
    const rows = ps.map(answeredRow).filter((x): x is string => !!x);
    setTyped((cur) => [...cur, ...rows.filter((r) => !cur.includes(r))]);
  };

  // Only what has started can be asked about.
  const started = (p: TimePlan) => until == null || (until >= 0 && p.start < until);

  // a. Meetings.
  const meetings = plans.filter((p) => p.kind === "event" && started(p));
  // b. Timed tasks (kept after they move away, to show where they went).
  const timedIds = useSeen(plans.filter((p) => p.kind === "task" && p.task && started(p)).map((p) => p.task!));
  // c. Tasks finished without a time on this day.
  const untimedIds = useSeen(untimedDone(tasks, day, entries, true).map((t) => t.id));
  // d. Anytime and by-deadline tasks still open.
  const anytimeIds = useSeen(tasks.filter((t) => t.date === day && !t.start_time && !t.completed_at).map((t) => t.id));
  // e. Habits: today only those whose time has come by the review time; an earlier day shows every
  // habit scheduled then, so logs can be corrected. Never days before a habit existed.
  const habitIds = useSeen(
    isToday
      ? reviewHabits(habits, logs, day, reviewTime, reminders).map((r) => r.habit.id)
      : day < today
        ? habits.filter((h) => !h.archived && isScheduledOn(h, day)).sort((a, b) => a.order - b.order).map((h) => h.id)
        : [],
  );

  const openMeetings = meetings.filter((p) => open(p.ref));
  const openTimed = timedIds.filter(open);
  // A task answered on another row (done, given a time) folds away here too.
  const openUntimed = untimedIds.filter(open);
  const openAnytime = anytimeIds.filter(open);
  const openHabits = habitIds.filter(open);
  const folded = typed.length && !showTyped
    ? meetings.length + timedIds.length + untimedIds.length + anytimeIds.length + habitIds.length
      - (openMeetings.length + openTimed.length + openUntimed.length + openAnytime.length + openHabits.length)
    : 0;

  const sections: { key: string; title: string; intro: string; body: ReactNode }[] = [];
  if (openMeetings.length) {
    sections.push({
      key: "meetings", title: "Meetings", intro: "Assumed attended unless you say otherwise.",
      body: openMeetings.map((p) => <PlanRow key={p.ref} plan={p} phone={phone} />),
    });
  }
  if (openTimed.length) {
    sections.push({
      key: "tasks", title: "At a set time", intro: "Did these happen when planned?",
      body: openTimed.map((id) => <TimedTaskRow key={id} id={id} day={day} plans={plans} phone={phone} />),
    });
  }
  if (openUntimed.length) {
    sections.push({
      key: "untimed", title: "Done without a time", intro: "How long did each take?",
      body: openUntimed.map((id) => <UntimedRow key={id} id={id} day={day} phone={phone} />),
    });
  }
  if (openAnytime.length) {
    sections.push({
      key: "anytime", title: "Still open", intro: "Anytime and by-deadline tasks for the day.",
      body: openAnytime.map((id) => <AnytimeRow key={id} id={id} day={day} phone={phone} />),
    });
  }
  if (openHabits.length) {
    sections.push({
      key: "habits", title: "Habits", intro: isToday ? `What’s due by ${formatTime(reviewTime, true)}.` : "Log or un-log for that day.",
      body: openHabits.map((id) => <HabitRow key={id} id={id} day={day} cutoff={isToday ? minutesOf(reviewTime) : 24 * 60} phone={phone} />),
    });
  }
  sections.push({
    key: "add", title: "Anything else", intro: "Add something you did that wasn’t planned.",
    body: <AddWork day={day} until={until} actual={actual} phone={phone} />,
  });

  // Footer: planned vs confirmed per category, unconfirmed shown hatched.
  const plannedMin = sumMinutes(planned);
  const actualMin = sumMinutes(actual);
  const unconfirmedMin = sumMinutes(unconfirmed);
  const catOrder = (k: string | null) => categories.find((c) => c.id === k)?.order ?? 999;
  const byCat = totals(planned, actual, "category").sort((a, b) => catOrder(a.key) - catOrder(b.key));
  const unconfByCat = new Map<string | null, number>();
  for (const b of unconfirmed) unconfByCat.set(b.category, (unconfByCat.get(b.category) ?? 0) + (b.end - b.start));

  const onClose = () => {
    closeDay(day);
    navigate("/");
  };

  const footer = (
    <footer style={{ display: "flex", flexDirection: "column", gap: phone ? 20 : "1.75rem", marginTop: phone ? 0 : "auto" }}>
      <dl style={{ margin: 0, display: "flex", flexWrap: "wrap", gap: phone ? "1.25rem 2rem" : "2rem 3rem" }}>
        <Stat label="Planned" value={formatDuration(plannedMin)} />
        <Stat label="Confirmed" value={formatDuration(actualMin)} />
        {unconfirmedMin > 0 && <Stat label="Not confirmed" value={formatDuration(unconfirmedMin)} quiet />}
      </dl>
      {byCat.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 720 }}>
          {byCat.map((c) => {
            const cat = categories.find((x) => x.id === c.key);
            const fill = cat ? colour(cat.colour) : "var(--quiet)";
            const unconf = unconfByCat.get(c.key) ?? 0;
            const scale = Math.max(60, c.planned, c.actual + unconf);
            const w = (m: number) => `${Math.min(100, (m / scale) * 100)}%`;
            return (
              <div key={c.key ?? "none"} style={{ display: "grid", gridTemplateColumns: phone ? "minmax(0, 1fr)" : "140px minmax(0, 1fr) 150px", gap: phone ? 4 : 16, alignItems: "center" }}>
                <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14 }}>
                  <span className="dot sm" style={{ background: fill }} />
                  {cat?.name ?? "No category"}
                </span>
                <div aria-hidden="true" style={{ position: "relative", height: 12 }}>
                  <div style={{ position: "absolute", left: 0, top: 0, height: 12, width: w(c.planned), borderRadius: 4, border: "1px dashed var(--open-ring)", boxSizing: "border-box" }} />
                  <div style={{ position: "absolute", left: 0, top: 2, height: 8, width: w(c.actual), borderRadius: 3, background: fill }} />
                  {unconf > 0 && (
                    <div style={{ position: "absolute", left: w(c.actual), top: 2, height: 8, width: w(unconf), borderRadius: 3, backgroundImage: HATCH }} />
                  )}
                </div>
                <span className="tabular" style={{ fontSize: 14 }}>
                  {formatDuration(c.actual)} <span className="quiet">of {formatDuration(c.planned)}</span>
                </span>
              </div>
            );
          })}
          {unconfirmedMin > 0 && (
            <p className="quiet" style={{ margin: 0, fontSize: 13, display: "flex", alignItems: "center", gap: 8 }}>
              <span aria-hidden="true" style={{ width: 18, height: 8, borderRadius: 3, backgroundImage: HATCH, display: "inline-block" }} />
              Planned tasks nobody has confirmed. They count once you say they happened.
            </p>
          )}
        </div>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: phone ? "stretch" : "flex-end", gap: 12 }}>
        {closed && (
          <span className="quiet" style={{ fontSize: 13 }}>
            Closed at {formatTime(timeFromMinutes(nowMinutes(new Date(closed.closed_at))), true)}
          </span>
        )}
        <button type="button" className="btn primary big" style={{ height: 54, padding: "0 32px", width: phone ? "100%" : undefined }} onClick={onClose}>
          Close the day
        </button>
      </div>
    </footer>
  );

  const dateText = `${study ? formatLongDateStudy(day) : formatLongDate(day)}${isToday ? `  ·  ${formatTime(timeFromMinutes(nowMinutes(now)), true)}` : ""}`;
  const header = (
    <header
      style={{
        display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "1rem",
        paddingBottom: study ? "1.25rem" : undefined, borderBottom: study ? "3px double var(--border)" : undefined,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: phone ? 12 : "1rem", flexWrap: "wrap", minWidth: 0 }}>
        <Link href="/" aria-label="Back to Today" className="icon-btn" style={{ border: "1px solid var(--border)" }}>
          <IconChevronLeft size={18} />
        </Link>
        {study ? <span className="label" style={{ color: "var(--text)" }}>Close the day</span> : <span style={{ fontSize: 15 }}>Close the day</span>}
        {!phone && <span className="quiet" style={{ fontSize: 15, whiteSpace: "pre" }}>{dateText}</span>}
      </div>
      <Link href="/" className="pill" style={{ textDecoration: "none", height: 40, color: "var(--quiet)" }}>
        {isToday ? "Skip tonight" : "Done"}
      </Link>
    </header>
  );
  const heading = (
    <section style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
      {phone && <p className="quiet" style={{ margin: 0, fontSize: 13, whiteSpace: "pre" }}>{dateText}</p>}
      <h1
        className="serif"
        style={{ margin: 0, fontSize: phone ? 34 : study ? "4.25rem" : "4rem", fontWeight: 300, lineHeight: 1.05, letterSpacing: study ? "-0.02em" : "-0.03em" }}
      >
        How did {isToday ? "today" : dayName(day)} actually go?
      </h1>
      <p
        className={study ? "serif" : undefined}
        style={{ margin: 0, fontSize: phone ? 15 : study ? 19 : 17, fontStyle: study ? "italic" : undefined, color: "var(--quiet)", maxWidth: "62ch" }}
      >
        One tap each. Meetings are assumed attended; tasks count once you say they happened.
      </p>
    </section>
  );

  const bar = ai ? (
    <ReviewBar
      day={day}
      isToday={isToday}
      onApplied={onApplied}
      folded={folded}
      showingTyped={showTyped && typed.length > 0}
      onToggleTyped={() => setShowTyped((v) => !v)}
    />
  ) : null;

  if (phone) return <PhoneReview header={header} heading={heading} bar={bar} sections={sections} footer={footer} />;

  return (
    <div className="page" style={{ gap: "2.5rem" }}>
      {header}
      {heading}
      {bar}
      {sections.map((sec) => (
        <Section key={sec.key} title={sec.title} intro={sec.intro}>{sec.body}</Section>
      ))}
      {footer}
    </div>
  );
}

/**
 * "Tell it in your own words": one line answers many rows for this day. The assistant's answers show
 * as cards; confirmed ones answer their rows, which then fold away.
 */
function ReviewBar({ day, isToday, onApplied, folded, showingTyped, onToggleTyped }: {
  day: DateStr;
  isToday: boolean;
  onApplied: (ps: Proposal[]) => void;
  /** Rows folded away after being answered from the line. */
  folded: number;
  showingTyped: boolean;
  onToggleTyped: () => void;
}) {
  const [text, setText] = useState("");
  const cmd = useCommand((line) => reviewCommand(day, line));
  const busy = cmd.state.status === "busy";
  const submit = () => {
    const line = text.trim();
    if (!line || busy) return;
    void cmd.run(line);
    setText("");
  };
  // Never lose what was typed: a failed request puts the line back.
  useEffect(() => {
    if (cmd.state.status === "error") setText((t) => t || (cmd.state.status === "error" ? cmd.state.line : ""));
  }, [cmd.state]);
  return (
    <section aria-label="Answer in your own words" style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 820 }}>
      <form
        className="addbar"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label htmlFor="review-line" className="sr-only">Say how {isToday ? "today" : "the day"} went</label>
        <input
          id="review-line"
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={`Say how ${isToday ? "today" : dayName(day)} went, like “gym didn’t happen, read 30 min”`}
          enterKeyHint="send"
        />
        <button type="submit" className="pill" style={{ height: 44 }} disabled={busy || !text.trim()}>Answer</button>
      </form>
      <CommandResult cmd={cmd} onApplied={onApplied} chat={false} />
      {(folded > 0 || showingTyped) && (
        <p className="quiet" style={{ margin: 0, fontSize: 13 }} role="status">
          {showingTyped ? "Showing rows you answered by typing." : `${folded === 1 ? "One row" : `${folded} rows`} answered from what you typed.`}{" "}
          <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 44 }} onClick={onToggleTyped}>
            {showingTyped ? "Fold them away" : "Show them"}
          </button>
        </p>
      )}
    </section>
  );
}

function PhoneReview({ header, heading, bar, sections, footer }: { header: ReactNode; heading: ReactNode; bar: ReactNode; sections: { key: string; title: string; intro: string; body: ReactNode }[]; footer: ReactNode }) {
  const [step, setStep] = useState(0);
  const total = sections.length + 1;
  const at = Math.min(step, total - 1);
  const sec = sections[at];
  return (
    <div className="page" style={{ gap: 22 }}>
      {header}
      {at === 0 && heading}
      {bar}
      <p className="quiet" style={{ margin: 0, fontSize: 13 }} aria-live="polite">
        {at + 1} of {total}  ·  {sec ? sec.title : "Close the day"}
      </p>
      <div aria-hidden="true" style={{ display: "flex", gap: 4 }}>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} style={{ flex: 1, height: 3, borderRadius: 2, background: i <= at ? "var(--text)" : "var(--rule)" }} />
        ))}
      </div>
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14, padding: "18px 16px", alignItems: "stretch", justifyContent: "flex-start" }}>
        {sec ? (
          <Section title={sec.title} intro={sec.intro} bare>{sec.body}</Section>
        ) : (
          footer
        )}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginTop: "auto" }}>
        <button type="button" className="btn" style={{ height: 48, visibility: at === 0 ? "hidden" : undefined }} onClick={() => setStep(at - 1)}>
          Back
        </button>
        {sec && (
          <button type="button" className="btn primary" style={{ height: 48, padding: "0 28px" }} onClick={() => setStep(at + 1)}>
            Next
          </button>
        )}
      </div>
    </div>
  );
}

function Section({ title, intro, children, bare }: { title: string; intro: string; children: ReactNode; bare?: boolean }) {
  return (
    <section aria-label={title} style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 14px", paddingBottom: 10, borderBottom: bare ? undefined : "1px solid var(--rule)" }}>
        <span className="label" style={{ fontSize: 12 }}>{title}</span>
        <span className="quiet" style={{ fontSize: 13 }}>{intro}</span>
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value, quiet }: { label: string; value: string; quiet?: boolean }) {
  return (
    <div>
      <dt style={{ fontSize: 13, color: "var(--quiet)" }}>{label}</dt>
      <dd className="serif tabular" style={{ margin: "4px 0 0", fontSize: 34, fontWeight: 300, color: quiet ? "var(--quiet)" : undefined }}>{value}</dd>
    </div>
  );
}

/** Title and a quiet meta line on the left, answers on the right (stacked on a phone). */
function Row({ title, meta, struck, children, phone }: { title: string; meta: string; struck?: boolean; children: ReactNode; phone: boolean }) {
  const { study } = useTheme();
  return (
    <div
      style={{
        display: "grid", gridTemplateColumns: phone ? "minmax(0, 1fr)" : "minmax(0, 300px) minmax(0, 1fr)", gap: phone ? 10 : 24,
        alignItems: "start", padding: "14px 0", borderBottom: "1px solid var(--rule)",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
        <span
          className="serif"
          style={{
            fontSize: study ? 19 : 18, letterSpacing: "-0.01em", overflowWrap: "anywhere",
            color: struck ? "var(--quiet)" : "var(--text)", textDecoration: struck ? "line-through" : undefined, textDecorationColor: "var(--done)",
          }}
        >
          {title || "Untitled"}
        </span>
        {meta && <span style={{ fontSize: 12, color: "var(--quiet)" }}>{meta}</span>}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>{children}</div>
    </div>
  );
}

function whereOf(p: { project: string | null; category: string | null }, fallback = ""): string {
  const project = p.project ? store.get("project", p.project) : undefined;
  const category = p.category ? store.get("category", p.category) : undefined;
  return project?.name ?? category?.name ?? fallback;
}

function PlanRow({ plan, phone }: { plan: TimePlan; phone: boolean }) {
  return (
    <Row title={plan.title} meta={[whereOf(plan, plan.kind === "event" ? "Meeting" : ""), span(plan.start, plan.end)].filter(Boolean).join(" · ")} phone={phone}>
      <HowItWent plan={plan} big={phone} />
    </Row>
  );
}

function shortDay(d: DateStr): string {
  return `${dayName(d, true)} ${fromDateStr(d).getDate()}`;
}

function TimedTaskRow({ id, day, plans, phone }: { id: string; day: DateStr; plans: TimePlan[]; phone: boolean }) {
  const t = store.get("task", id);
  const plan = plans.find((p) => p.kind === "task" && p.task === id);
  if (!t) return null;
  if (!plan) {
    // Moved away from this day (from here or elsewhere).
    const where = t.date ? `${shortDay(t.date)}${t.start_time ? `, ${formatTime(t.start_time, true)}` : ""}` : "no day yet";
    return (
      <Row title={t.title} meta={whereOf(t)} struck phone={phone}>
        <span className="quiet" style={{ fontSize: 14 }}>Didn’t happen  ·  moved to {where}</span>
      </Row>
    );
  }
  const entries = store.all("time_entry");
  const answered = entries.some((e) => e.id === `plan-${day}-${id}` && !e.deleted);
  const notDone = !t.completed_at && (!answered || entries.find((e) => e.id === `plan-${day}-${id}`)?.skipped);
  return (
    <Row title={plan.title} meta={[whereOf(plan), span(plan.start, plan.end)].filter(Boolean).join(" · ")} phone={phone}>
      <HowItWent plan={plan} big={phone} />
      {notDone && answered && <Reschedule task={t} day={day} timed />}
    </Row>
  );
}

const QUICK = [15, 30, 60, 120];

function UntimedRow({ id, day, phone }: { id: string; day: DateStr; phone: boolean }) {
  const t = store.get("task", id);
  const [other, setOther] = useState(false);
  const [text, setText] = useState("");
  if (!t) return null;
  const minutes = untimedMinutes(id, day, store.all("time_entry"));
  const pill = { height: phone ? 44 : 36 };
  return (
    <Row title={t.title} meta={[whereOf({ project: t.project, category: taskCategory(t, store.map("project")) }), "done"].filter(Boolean).join(" · ")} phone={phone}>
      <div role="group" aria-label={`How long ${t.title} took`} style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
        <span className="quiet" style={{ fontSize: 14, marginRight: 4 }}>How long?</span>
        {QUICK.map((m) => (
          <button key={m} type="button" className="pill" style={pill} aria-pressed={minutes === m} onClick={() => setUntimedMinutes(id, day, minutes === m ? null : m)}>
            {formatDuration(m)}
          </button>
        ))}
        <button type="button" className="pill" style={pill} aria-pressed={other || (minutes != null && !QUICK.includes(minutes))} onClick={() => setOther((o) => !o)}>
          {minutes != null && !QUICK.includes(minutes) ? formatDuration(minutes) : "Other"}
        </button>
      </div>
      {other && (
        <form
          style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            const m = parseMinutes(text);
            if (m) {
              setUntimedMinutes(id, day, m);
              setOther(false);
              setText("");
            }
          }}
        >
          <label className="field" style={{ width: 160 }}>
            <span>Minutes, or 1h30</span>
            <input className="input" autoFocus value={text} onChange={(e) => setText(e.target.value)} inputMode="text" />
          </label>
          <button type="submit" className="btn" disabled={!parseMinutes(text)}>Save</button>
        </form>
      )}
    </Row>
  );
}


function AnytimeRow({ id, day, phone }: { id: string; day: DateStr; phone: boolean }) {
  const t = store.get("task", id);
  if (!t) return null;
  const meta = [whereOf({ project: t.project, category: taskCategory(t, store.map("project")) }), t.due_time ? `by ${formatTime(t.due_time, true)}` : "anytime"].filter(Boolean).join(" · ");
  if (t.completed_at) {
    return (
      <Row title={t.title} meta={meta} phone={phone}>
        <span className="quiet" style={{ fontSize: 14 }}>Done</span>
      </Row>
    );
  }
  if (t.date !== day) {
    return (
      <Row title={t.title} meta={meta} phone={phone}>
        <span className="quiet" style={{ fontSize: 14 }}>Moved to {t.date ? shortDay(t.date) : "no day yet"}</span>
      </Row>
    );
  }
  return (
    <Row title={t.title} meta={meta} phone={phone}>
      <Reschedule task={t} day={day} />
    </Row>
  );
}

/**
 * What to do with a task that didn't happen: Tomorrow, Pick a time (or a day), Find a slot with the
 * rule-based slot finder, or Leave it (anytime tasks carry over on their own).
 */
function Reschedule({ task: t, day, timed }: { task: Task; day: DateStr; timed?: boolean }) {
  const { now } = useUI();
  const phone = useIsPhone();
  const [mode, setMode] = useState<"pick" | "slot" | "leave" | null>(null);
  const [date, setDate] = useState(addDays(day, 1));
  const [time, setTime] = useState(t.start_time ?? "09:00");
  const tomorrow = addDays(toDateStr(now) > day ? toDateStr(now) : day, 1);
  const slot = useMemo<Placement | null>(() => {
    if (mode !== "slot") return null;
    const from = toDateStr(now) > day ? toDateStr(now) : day;
    return proposeSlots([t], { from, to: addDays(from, 7) }, now).placed[0] ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, t.id]);
  const pill = { height: phone ? 44 : 32, fontSize: 13, padding: "0 12px" };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div role="group" aria-label={`When to do ${t.title}`} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        <button
          type="button"
          className="pill"
          style={pill}
          onClick={() => (timed && day === toDateStr(now) ? moveTaskToTomorrow(t.id, day) : moveToDay(t.id, tomorrow))}
        >
          Tomorrow
        </button>
        <button type="button" className="pill" style={pill} aria-pressed={mode === "pick"} onClick={() => setMode((m) => (m === "pick" ? null : "pick"))}>
          {timed ? "Pick a time" : "Pick a day"}
        </button>
        <button type="button" className="pill" style={pill} aria-pressed={mode === "slot"} onClick={() => setMode((m) => (m === "slot" ? null : "slot"))}>
          Find a slot
        </button>
        {!timed && (
          <button type="button" className="pill" style={pill} aria-pressed={mode === "leave"} onClick={() => setMode((m) => (m === "leave" ? null : "leave"))}>
            Leave
          </button>
        )}
      </div>
      {mode === "pick" && (
        <form
          style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!date) return;
            if (timed && time) store.update("task", t.id, { date, start_time: time, week: null, someday: false, carried_over_from: null });
            else moveToDay(t.id, date);
            setMode(null);
          }}
        >
          <label className="field" style={{ width: 170 }}>
            <span>Day</span>
            <input className="input" type="date" value={date} min={toDateStr(now)} onChange={(e) => setDate(e.target.value)} />
          </label>
          {timed && (
            <label className="field" style={{ width: 130 }}>
              <span>Time</span>
              <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
          )}
          <button type="submit" className="btn">Move</button>
        </form>
      )}
      {mode === "slot" && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", fontSize: 14 }}>
          {slot ? (
            <>
              <span>{shortDay(slot.date)}, {formatTime(timeFromMinutes(slot.start))}–{formatTime(timeFromMinutes(slot.end), true)}</span>
              <button type="button" className="btn" onClick={() => applyPlacements([slot])}>Use this</button>
            </>
          ) : (
            <span className="quiet">No free slot in the coming week.</span>
          )}
        </div>
      )}
      {mode === "leave" && <span className="quiet" style={{ fontSize: 13 }}>It stays open and carries over to tomorrow.</span>}
    </div>
  );
}

function HabitRow({ id, day, cutoff, phone }: { id: string; day: DateStr; cutoff: number; phone: boolean }) {
  const h = store.get("habit", id) as Habit | undefined;
  const logs = store.all("habit_log");
  if (!h) return null;
  const pill = { height: phone ? 44 : 36 };
  if (h.kind === "duration") {
    // Takes time: "how long?" sets the day's total; a logged day shows its minutes and stays editable.
    const mins = minutesOn(logs, h.id, day);
    const target = minutesTarget(h);
    const met = mins >= target;
    return (
      <Row title={h.name} meta={`${formatDuration(target)} a day`} phone={phone}>
        {mins > 0 && (
          <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 15 }}>
            {formatDuration(mins)}
            {met && <IconCheck size={16} aria-label="met" />}
            <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 44, marginLeft: 8 }} onClick={() => setHabitMinutes(h, day, null)}>
              Clear
            </button>
          </span>
        )}
        <MinutesPicker label={`How long ${h.name} took`} prompt={mins > 0 ? "Change" : "How long?"} selected={mins || null} height={pill.height} onPick={(m) => setHabitMinutes(h, day, m)} />
      </Row>
    );
  }
  if (h.kind === "counter") {
    const n = countOn(logs, h.id, day);
    return (
      <Row title={h.name} meta={h.target > 1 ? `${n} of ${h.target}` : n >= h.target ? "done" : "not yet"} phone={phone}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button type="button" className="pill" style={{ ...pill, width: 44, justifyContent: "center", padding: 0 }} aria-label={`One less ${h.name}`} disabled={n === 0} onClick={() => unlogHabit(h, null, day)}>
            −
          </button>
          <span className="tabular" style={{ minWidth: 64, textAlign: "center", fontSize: 15 }} aria-live="polite">{n} of {h.target}</span>
          <button type="button" className="pill" style={{ ...pill, width: 44, justifyContent: "center", padding: 0 }} aria-label={`One more ${h.name}`} onClick={() => logHabit(h, null, day)}>
            +
          </button>
        </div>
      </Row>
    );
  }
  const done = slotsLogged(logs, h.id, day);
  const slots = h.slots.filter((x) => minutesOf(x) <= cutoff);
  return (
    <Row title={h.name} meta={`${slots.filter((x) => done.has(x)).length} of ${slots.length}`} phone={phone}>
      <div role="group" aria-label={`${h.name} slots`} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {slots.map((x) => (
          <button key={x} type="button" className="pill" style={pill} aria-pressed={done.has(x)} onClick={() => (done.has(x) ? unlogHabit(h, x, day) : logHabit(h, x, day))}>
            {formatTime(x, true)}
          </button>
        ))}
      </div>
    </Row>
  );
}

/** Example line built from the person's own projects, never a made-up name. */
function addExample(): { line: string; slash: string } {
  const counts = new Map<string, number>();
  for (const t of store.all("task")) if (t.project) counts.set(t.project, (counts.get(t.project) ?? 0) + 1);
  const top = store
    .all("project")
    .filter((p) => !p.archived)
    .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.order - b.order)[0];
  if (!top) return { line: "45 min on emails after lunch", slash: "1 h reading at 7" };
  const slug = top.name.toLowerCase().split(/\s+/)[0]!.replace(/[^\p{L}\p{N}_-]/gu, "");
  return { line: `1 h on ${top.name}`, slash: slug ? `1 h /${slug} at 7` : `1 h on ${top.name} at 7` };
}

function AddWork({ day, until, actual, phone }: { day: DateStr; until: number | null; actual: TimeBlock[]; phone: boolean }) {
  const [line, setLine] = useState("");
  const example = useMemo(addExample, []);
  const nowMin = until == null ? 22 * 60 : until < 0 ? 0 : until;
  const parsed = useMemo(() => {
    if (!line.trim()) return null;
    return parseAddedWork(line, {
      projects: store.all("project"),
      blocks: actual.filter((b) => !b.skipped).map((b) => ({ title: b.title, start: b.start, end: b.end })),
      nowMin,
      defaultDuration: settings().default_duration,
    });
  }, [line, actual, nowMin]);
  // Work added by hand (not the "How long?" answers, which belong to their task).
  // Habit minutes are answered in the Habits section, so they are left out here too.
  const added = actual.filter((b) => b.source === "added" && !(b.task && b.id === `plan-${day}-${b.task}`) && !habitLogOfEntry(b.id));

  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      {added.map((b) => (
        <div key={b.id} style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "12px 0", borderBottom: "1px solid var(--rule)" }}>
          <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <span className="serif" style={{ fontSize: 17, overflowWrap: "anywhere" }}>{b.title || "Untitled"}</span>
            <span className="quiet" style={{ fontSize: 12 }}>{[whereOf(b), span(b.start, b.end), formatDuration(b.end - b.start)].filter(Boolean).join(" · ")}</span>
          </span>
          <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 44 }} onClick={() => removeEntry(b.id)}>
            Remove
          </button>
        </div>
      ))}
      <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 0" }}>
        <form
          className="addbar"
          onSubmit={(e) => {
            e.preventDefault();
            if (!parsed) return;
            addWork(parsed, day);
            setLine("");
          }}
        >
          <label className="sr-only" htmlFor="close-add">Add something you did</label>
          <input id="close-add" value={line} placeholder={example.line} onChange={(e) => setLine(e.target.value)} />
          <button type="submit" className="round-btn" aria-label="Add" disabled={!parsed}>
            <IconPlus size={18} />
          </button>
        </form>
        <p className="quiet" style={{ margin: 0, fontSize: 13, paddingLeft: phone ? 8 : 20, minHeight: 18 }} aria-live="polite">
          {parsed
            ? [
                parsed.title,
                parsed.project ? store.get("project", parsed.project)?.name : null,
                `${span(parsed.start, parsed.end)} (${parsed.placement})`,
                formatDuration(parsed.end - parsed.start),
              ].filter(Boolean).join("  ·  ")
            : `A duration, what it was, and when: “${example.line}”, “${example.slash}”.`}
        </p>
      </div>
    </div>
  );
}
