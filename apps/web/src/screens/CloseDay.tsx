// Close the day: today's blocks on one time scale, the plan as a dashed outline and what happened
// as a solid bar. Drag a block's end, mark one that didn't happen, add unplanned work in one line,
// then close the day. Meant to take under a minute.

import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { Link, useLocation, useSearch } from "wouter";
import {
  blockMinutes, dayMet, formatDuration, formatLongDate, formatLongDateStudy, formatTime, isScheduledOn,
  nowMinutes, parseAddedWork, slotsLogged, sumMinutes, timeFromMinutes, toDateStr, totals,
  type TimeBlock,
} from "@hours/shared";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { IconChevronLeft, IconPlus } from "../components/icons.tsx";
import { settings } from "../data/actions.ts";
import { store, useAll } from "../data/store.ts";
import {
  addWork, closeDay, dayCloseId, moveTaskToTomorrow, removeEntry, setBlockEnd, setBlockSkipped, untilFor, useDayTime,
} from "../data/time.ts";
import { useTheme } from "../theme/theme.tsx";

interface Row {
  id: string;
  plan: TimeBlock | null;
  actual: TimeBlock | null;
}

const SNAP = 5;

const hm = (min: number) => formatTime(timeFromMinutes(min));
const span = (a: number, b: number) => `${hm(a)}–${hm(b)}`;

export function CloseDayScreen() {
  const { now } = useUI();
  const { colour, study } = useTheme();
  const phone = useIsPhone();
  const [, navigate] = useLocation();
  const search = useSearch();
  const asked = new URLSearchParams(search).get("date");
  const day = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : toDateStr(now);
  const until = untilFor(day, now);
  const { planned, actual } = useDayTime(day, now);
  const categories = useAll("category");
  useAll("task");
  useAll("project");
  const habits = useAll("habit");
  const logs = useAll("habit_log");
  const closed = useAll("day_close").find((c) => c.id === dayCloseId(day));

  const [drag, setDrag] = useState<{ id: string; end: number } | null>(null);
  const [adding, setAdding] = useState(false);
  const [line, setLine] = useState("");

  // Pair the plan with what happened, by block id.
  const rows = useMemo<Row[]>(() => {
    const map = new Map<string, Row>();
    for (const p of planned) map.set(p.id, { id: p.id, plan: p, actual: null });
    for (const a of actual) {
      const r = map.get(a.id);
      if (r) r.actual = a;
      else map.set(a.id, { id: a.id, plan: null, actual: a });
    }
    return [...map.values()].sort((a, b) => (a.plan ?? a.actual)!.start - (b.plan ?? b.actual)!.start);
  }, [planned, actual]);

  // Time scale: at least 7 am to 10 pm, wider when blocks fall outside.
  const starts = rows.map((r) => Math.min(r.plan?.start ?? 1e9, r.actual?.start ?? 1e9));
  const ends = rows.map((r) => Math.max(r.plan?.end ?? 0, r.actual?.end ?? 0));
  const from = Math.min(7 * 60, Math.floor(Math.min(...starts, 1e9) / 60) * 60);
  const to = Math.max(22 * 60, Math.ceil(Math.max(...ends, 0) / 60) * 60);
  const pct = (m: number) => ((m - from) / (to - from)) * 100;
  const hours: number[] = [];
  for (let h = Math.ceil(from / 60) + 1; h * 60 < to; h += 2) hours.push(h);

  const nowMin = until == null ? 22 * 60 : until < 0 ? 0 : until;
  const parsed = useMemo(() => {
    if (!line.trim()) return null;
    return parseAddedWork(line, {
      projects: store.all("project"),
      blocks: rows.map((r) => {
        const b = (r.actual && !r.actual.skipped ? r.actual : (r.plan ?? r.actual))!;
        return { title: b.title, start: b.start, end: b.end };
      }),
      nowMin,
      defaultDuration: settings().default_duration,
    });
  }, [line, rows, nowMin]);

  const catColour = (id: string | null) => {
    const c = id ? categories.find((x) => x.id === id) : undefined;
    return c ? colour(c.colour) : "var(--quiet)";
  };

  // Footer numbers.
  const plannedMin = sumMinutes(planned);
  const actualMin = sumMinutes(actual);
  const byCat = totals(planned, actual, "category")
    .filter((r) => r.key && categories.some((c) => c.id === r.key))
    .sort((a, b) => (categories.find((c) => c.id === a.key)?.order ?? 0) - (categories.find((c) => c.id === b.key)?.order ?? 0));

  const tasksToday = store.all("task").filter((t) => t.date === day && !t.completed_at);
  const skippedTasks = new Set(actual.filter((a) => a.skipped && a.task).map((a) => a.task));
  const moved = rows.filter((r) => {
    if (!r.actual?.skipped || !r.plan?.task) return false;
    const t = store.get("task", r.plan.task);
    return !!t && t.date !== day && !t.completed_at;
  });
  const openNames: string[] = [];
  for (const h of habits) {
    if (h.archived || !isScheduledOn(h, day) || dayMet(h, logs, day)) continue;
    if (h.kind === "slots") {
      const done = slotsLogged(logs, h.id, day);
      const next = h.slots.find((s) => !done.has(s));
      openNames.push(next ? `${h.name} at ${formatTime(next, true)}` : h.name);
    } else openNames.push(h.name);
  }
  for (const t of tasksToday) if (!skippedTasks.has(t.id)) openNames.push(t.title);

  const commitAdd = () => {
    if (!parsed) return;
    addWork(parsed, day);
    setLine("");
    setAdding(false);
  };

  const onClose = () => {
    closeDay(day);
    navigate("/");
  };

  const cols = phone ? "minmax(0, 1fr)" : "260px minmax(0, 1fr) 230px";
  const ruleBottom = "1px solid var(--rule)";
  const dateText = `${study ? formatLongDateStudy(day) : formatLongDate(day)}${until != null && until >= 0 ? `  ·  ${formatTime(timeFromMinutes(nowMinutes(now)), true)}` : ""}`;

  return (
    <div className="page" style={{ gap: phone ? 24 : "2.5rem" }}>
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
          Skip tonight
        </Link>
      </header>

      <section style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
        {phone && <p className="quiet" style={{ margin: 0, fontSize: 13, whiteSpace: "pre" }}>{dateText}</p>}
        <h1
          className="serif"
          style={{ margin: 0, fontSize: phone ? 34 : study ? "4.25rem" : "4rem", fontWeight: 300, lineHeight: 1.05, letterSpacing: study ? "-0.02em" : "-0.03em" }}
        >
          How did {day === toDateStr(now) ? "today" : "the day"} actually go?
        </h1>
        <p
          className={study ? "serif" : undefined}
          style={{ margin: 0, fontSize: phone ? 15 : study ? 19 : 17, fontStyle: study ? "italic" : undefined, color: "var(--quiet)", maxWidth: "62ch" }}
        >
          {phone
            ? "Drag a block’s end if it ran long. Tap one that didn’t happen. Add anything unplanned."
            : "Drag a block’s end if it ran long. Click one that didn’t happen. Add anything you did that wasn’t planned."}
        </p>
      </section>

      <section aria-label="Today’s blocks" style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "grid", gridTemplateColumns: cols, gap: 24, alignItems: "end", paddingBottom: 10, borderBottom: ruleBottom }}>
          {!phone && <span className="label" style={{ fontSize: 12 }}>Block</span>}
          <div aria-hidden="true" style={{ position: "relative", height: 16, fontSize: 12, color: "var(--quiet)" }}>
            {hours.map((h) => (
              <span key={h} className="tabular" style={{ position: "absolute", left: `${pct(h * 60)}%`, transform: "translateX(-50%)" }}>
                {h % 12 === 0 ? 12 : h % 12}
              </span>
            ))}
          </div>
          {!phone && <span className="label" style={{ fontSize: 12 }}>What happened</span>}
        </div>

        {rows.length === 0 && (
          <p className="quiet" style={{ margin: 0, padding: "16px 0", borderBottom: ruleBottom }}>Nothing was planned at a set time.</p>
        )}

        {rows.map((r) => (
          <BlockRow
            key={r.id}
            row={r}
            day={day}
            until={until}
            cols={cols}
            phone={phone}
            pct={pct}
            to={to}
            from={from}
            colour={catColour((r.actual ?? r.plan)!.category)}
            drag={drag?.id === r.id ? drag.end : null}
            onDrag={(end) => setDrag(end == null ? null : { id: r.id, end })}
          />
        ))}

        {adding ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 0", borderBottom: ruleBottom }}>
            <form
              className="addbar"
              onSubmit={(e) => {
                e.preventDefault();
                commitAdd();
              }}
            >
              <label className="sr-only" htmlFor="close-add">Add something you did</label>
              <input
                id="close-add"
                autoFocus
                value={line}
                placeholder="1 h on Exo bug fixes after gym"
                onChange={(e) => setLine(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setAdding(false);
                    setLine("");
                  }
                }}
              />
              <button type="submit" className="round-btn" aria-label="Add" disabled={!parsed}>
                <IconPlus size={18} />
              </button>
            </form>
            <p className="quiet" style={{ margin: 0, fontSize: 13, paddingLeft: 20, minHeight: 18 }} aria-live="polite">
              {parsed
                ? [
                    parsed.title,
                    parsed.project ? store.get("project", parsed.project)?.name : null,
                    `${span(parsed.start, parsed.end)} (${parsed.placement})`,
                    formatDuration(parsed.end - parsed.start),
                  ].filter(Boolean).join("  ·  ")
                : "A duration, what it was, and when: “45 min emails before standup”, “1 h /exo at 7”."}
            </p>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            style={{
              textAlign: "left", display: "flex", alignItems: "center", gap: 10, padding: "14px 0", minHeight: 48, border: "none",
              borderBottom: ruleBottom, background: "transparent", color: "var(--quiet)", fontSize: 15, cursor: "pointer", flexWrap: "wrap",
            }}
          >
            <IconPlus size={16} />
            Add something you did
            {!phone && <span style={{ color: "var(--done)" }}>e.g. “1 h on Exo bug fixes after gym”</span>}
          </button>
        )}
      </section>

      <footer style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-end", gap: "2rem", marginTop: "auto" }}>
        <dl style={{ margin: 0, display: "flex", flexWrap: "wrap", gap: phone ? "1.25rem 2rem" : "2rem 3rem" }}>
          <Stat label="Planned" value={formatDuration(plannedMin)} />
          <Stat label="Actually spent" value={formatDuration(actualMin)} />
          {byCat.map((c) => {
            const cat = categories.find((x) => x.id === c.key)!;
            const same = Math.abs(c.actual - c.planned) < SNAP;
            return (
              <div key={c.key}>
                <dt style={{ fontSize: 13, color: "var(--quiet)" }}>{cat.name}</dt>
                <dd style={{ margin: "4px 0 0", fontSize: 20, display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="dot" style={{ background: colour(cat.colour) }} />
                  {formatDuration(c.actual)}
                  <span className="quiet" style={{ fontSize: 14 }}>{same ? "on plan" : c.planned ? `of ${formatDuration(c.planned)}` : "unplanned"}</span>
                </dd>
              </div>
            );
          })}
          {(openNames.length > 0 || moved.length > 0) && (
            <div style={{ maxWidth: 320 }}>
              <dt style={{ fontSize: 13, color: "var(--quiet)" }}>Still open</dt>
              <dd style={{ margin: "4px 0 0", fontSize: 15, lineHeight: 1.5 }}>
                {openNames.length > 0 && (
                  <div>
                    {openNames.slice(0, 4).join(", ")}
                    {openNames.length > 4 ? ` and ${openNames.length - 4} more` : ""}
                  </div>
                )}
                {moved.map((r) => (
                  <div key={r.id} className="quiet">{r.plan!.title} → tomorrow</div>
                ))}
              </dd>
            </div>
          )}
        </dl>
        <div style={{ display: "flex", flexDirection: "column", alignItems: phone ? "stretch" : "flex-end", gap: 8, width: phone ? "100%" : undefined }}>
          {closed && (
            <span className="quiet" style={{ fontSize: 13 }}>
              Closed at {formatTime(timeFromMinutes(nowMinutes(new Date(closed.closed_at))), true)}
            </span>
          )}
          <button type="button" className="btn primary big" style={{ height: 54, padding: "0 32px" }} onClick={onClose}>
            Close the day
          </button>
        </div>
      </footer>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt style={{ fontSize: 13, color: "var(--quiet)" }}>{label}</dt>
      <dd className="serif tabular" style={{ margin: "4px 0 0", fontSize: 34, fontWeight: 300 }}>{value}</dd>
    </div>
  );
}

function BlockRow({
  row, day, until, cols, phone, pct, from, to, colour, drag, onDrag,
}: {
  row: Row;
  day: string;
  until: number | null;
  cols: string;
  phone: boolean;
  pct: (m: number) => number;
  from: number;
  to: number;
  colour: string;
  drag: number | null;
  onDrag: (end: number | null) => void;
}) {
  const { study } = useTheme();
  const { plan, actual } = row;
  const track = useRef<HTMLDivElement>(null);
  const skipped = !!actual?.skipped;
  const base = (actual ?? plan)!;
  const added = actual?.source === "added";
  const timer = actual?.source === "timer";
  const later = !!plan && !actual && until != null && (until < 0 || plan.start >= until);
  const task = base.task ? store.get("task", base.task) : undefined;
  const movedAway = skipped && !!task && task.date !== day;
  const shown = actual && !skipped ? { start: actual.start, end: drag ?? actual.end } : null;
  const canDrag = !!shown && !added && !actual?.running;

  // Meta line: project (or category) and times.
  const project = base.project ? store.get("project", base.project) : undefined;
  const category = base.category ? store.get("category", base.category) : undefined;
  const where = project?.name ?? category?.name ?? (base.kind === "event" ? "Meeting" : "");
  const times = plan ? span(plan.start, plan.end) : actual ? span(actual.start, actual.end) : "";
  const meta = [where, times, added ? "added" : timer ? "timer" : null].filter(Boolean).join(" · ");

  // What happened.
  let status = "";
  let statusColour = "var(--text)";
  if (skipped) status = movedAway ? "Didn’t happen · moved to tomorrow" : "Didn’t happen";
  else if (added) status = "Added after the fact";
  else if (timer) status = actual?.running ? "Timer running" : "Timed";
  else if (later) {
    status = "Still to come";
    statusColour = "var(--quiet)";
  } else if (plan && !actual) {
    status = "Timed instead";
    statusColour = "var(--quiet)";
  } else if (plan && shown) {
    const d = shown.end - shown.start - blockMinutes(plan);
    if (until != null && until >= 0 && plan.end > until && !actual?.reviewed) {
      status = "In progress";
      statusColour = "var(--quiet)";
    } else if (Math.abs(d) < SNAP) {
      status = "As planned";
      statusColour = "var(--quiet)";
    } else if (d > 0) {
      status = `Ran ${formatDuration(d)} over`;
      statusColour = colour;
    } else status = `Ended ${formatDuration(-d)} early`;
  }

  const minuteAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const m = from + ((clientX - r.left) / r.width) * (to - from);
    return Math.round(m / SNAP) * SNAP;
  };
  const clampEnd = (m: number) => Math.min(to, Math.max(shown!.start + SNAP, m));

  const onPointerDown = (e: RPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    onDrag(clampEnd(minuteAt(e.clientX)));
  };
  const onPointerMove = (e: RPointerEvent<HTMLButtonElement>) => {
    if (drag == null) return;
    onDrag(clampEnd(minuteAt(e.clientX)));
  };
  const onPointerUp = () => {
    if (drag == null || !actual) return;
    if (drag !== actual.end) setBlockEnd(actual, drag, plan ?? undefined);
    onDrag(null);
  };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!actual || !shown) return;
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? SNAP : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -SNAP : 0;
    if (!step) return;
    e.preventDefault();
    setBlockEnd(actual, clampEnd(shown.end + step), plan ?? undefined);
  };

  const toggle = plan ? () => setBlockSkipped(plan, !skipped) : undefined;
  const titleStyle = {
    fontSize: study ? 19 : 18,
    letterSpacing: "-0.01em",
    color: skipped ? "var(--quiet)" : "var(--text)",
    textDecoration: skipped ? "line-through" : undefined,
    textDecorationColor: "var(--done)",
    overflowWrap: "anywhere" as const,
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: cols, gap: phone ? 8 : 24, alignItems: "center", padding: "12px 0", borderBottom: "1px solid var(--rule)" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
        {toggle ? (
          <button
            type="button"
            className="serif"
            aria-pressed={skipped}
            title={skipped ? "Mark as happened" : "Mark as didn’t happen"}
            onClick={toggle}
            style={{ ...titleStyle, border: "none", background: "transparent", padding: 0, textAlign: "left", cursor: "pointer", minHeight: 28 }}
          >
            {base.title}
          </button>
        ) : (
          <span className="serif" style={titleStyle}>{base.title || "Untitled"}</span>
        )}
        <span style={{ fontSize: 12, color: "var(--quiet)" }}>{meta}</span>
      </div>

      <div ref={track} style={{ position: "relative", height: 26 }}>
        <div style={{ position: "absolute", left: 0, right: 0, top: 12, height: 1, background: "var(--rule)" }} />
        {plan && (
          <div
            aria-hidden="true"
            onClick={toggle}
            style={{
              position: "absolute", left: `${pct(plan.start)}%`, width: `${pct(plan.end) - pct(plan.start)}%`, top: 4, height: 18,
              borderRadius: 6, border: `1px dashed ${skipped ? "var(--done)" : "var(--open-ring)"}`, cursor: "pointer",
            }}
          />
        )}
        {shown && (
          <div
            aria-hidden="true"
            onClick={toggle}
            style={{
              position: "absolute", left: `${pct(shown.start)}%`, width: `${Math.max(0.4, pct(shown.end) - pct(shown.start))}%`, top: 4, height: 18,
              borderRadius: 6, background: colour, cursor: toggle ? "pointer" : undefined,
              opacity: added ? 0.75 : undefined,
              backgroundImage: added
                ? "repeating-linear-gradient(135deg, transparent 0 5px, color-mix(in srgb, var(--ground) 35%, transparent) 5px 7px)"
                : undefined,
            }}
          />
        )}
        {canDrag && (
          <button
            type="button"
            role="slider"
            aria-label={`End of ${base.title}`}
            aria-valuemin={shown!.start + SNAP}
            aria-valuemax={to}
            aria-valuenow={shown!.end}
            aria-valuetext={hm(shown!.end)}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => onDrag(null)}
            onKeyDown={onKey}
            style={{
              position: "absolute", left: `calc(${pct(shown!.end)}% - 12px)`, top: -9, width: 24, height: 44,
              padding: 0, border: "none", background: "transparent", cursor: "ew-resize", touchAction: "none",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}
          >
            <span style={{ width: 4, height: 26, borderRadius: 2, background: "var(--text)", display: "block" }} />
          </button>
        )}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 12px", fontSize: 14, color: statusColour }}>
        <span>{drag != null && shown ? `Ends ${hm(drag)}` : status}</span>
        {skipped && task && !task.completed_at && task.date === day && (
          <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 32 }} onClick={() => moveTaskToTomorrow(task.id, day)}>
            Move to tomorrow
          </button>
        )}
        {added && actual && (
          <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 32 }} onClick={() => removeEntry(actual.id)}>
            Remove
          </button>
        )}
      </div>
    </div>
  );
}
