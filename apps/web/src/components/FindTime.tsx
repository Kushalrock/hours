// Find time: suggested slots for a few tasks, drawn as ghost entries on the day line and as dashed
// rows in the agenda. Nothing is written until the person keeps a row or presses "Add all".
// With the assistant on, suggestions come from the server's planner model; with it off (or when
// the model is unavailable) the plain rule-based slot finder fills earliest free gaps instead.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  addDays, dayName, formatDuration, formatLongDate, formatTime, fromDateStr, minutesOf, nowMinutes, planInto,
  taskCategory, timeFromMinutes, toDateStr, type BusyBlock, type DateStr, type Task,
} from "@hours/shared";
import { DayLine, type DayBlock } from "./DayLine.tsx";
import { IconCheck, IconClose } from "./icons.tsx";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { applyAll, applyProposal, plan, useAiEnabled, type Proposal } from "../data/assistant.ts";
import { useDay } from "../data/day.ts";
import { busyBlocks, taskDuration } from "../data/planning.ts";
import { store } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";

interface Suggestion {
  key: string;
  proposal: Proposal;
  start: number;
  end: number;
  colour: string | null;
}

/** Rule-based suggestions: earliest free gaps from `date`, avoiding anything in `avoid`. */
function ruleSuggestions(tasks: Task[], date: DateStr, now: Date, avoid: BusyBlock[]): Proposal[] {
  const projects = store.map("project");
  const categories = store.map("category");
  const range = { from: date < toDateStr(now) ? toDateStr(now) : date, to: addDays(date, 6) };
  const items = tasks.map((t) => {
    const c = categories.get(taskCategory(t, projects) ?? "");
    return { id: t.id, duration: taskDuration(t), workingHours: c?.working_hours ?? null, quietWeekends: c?.quiet_weekends ?? false };
  });
  const ids = new Set(tasks.map((t) => t.id));
  const { placed } = planInto(items, range, [...busyBlocks(range, ids), ...avoid], {
    earliest: { date: toDateStr(now), minute: nowMinutes(now) },
  });
  return placed.map((p, i) => {
    const t = tasks.find((x) => x.id === p.id)!;
    return {
      id: `r${i}`,
      kind: "schedule",
      task_id: t.id,
      title: t.title,
      date: p.date,
      start_time: timeFromMinutes(p.start),
      duration: p.end - p.start,
      category: taskCategory(t, projects),
      project: t.project,
      reason: "earliest free gap",
    };
  });
}

export function FindTime({
  date,
  tasks,
  ask,
  onClose,
}: {
  /** The day to fit things into first. */
  date: DateStr;
  /** Existing tasks to place. */
  tasks: Task[];
  /** What the person asked, shown at the top, and sent to the assistant when it is on. */
  ask?: string;
  onClose: () => void;
}) {
  const { colour, study } = useTheme();
  const phone = useIsPhone();
  const { now } = useUI();
  const aiOn = useAiEnabled();
  const dayItems = useDay(date);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [headline, setHeadline] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [tried, setTried] = useState<BusyBlock[]>([]);
  const [usedAi, setUsedAi] = useState(false);

  const dayWord = date === toDateStr(now) ? "today" : date === addDays(toDateStr(now), 1) ? "tomorrow" : `on ${dayName(date)}`;

  const runRules = useCallback(
    (avoid: BusyBlock[]) => {
      const ps = ruleSuggestions(tasks, date, now, avoid);
      setProposals(ps);
      setUsedAi(false);
      const onDay = ps.filter((p) => p.date === date).length;
      setHeadline(
        !ps.length
          ? `No free gap fits these in the next week.`
          : onDay === ps.length
            ? `The earliest free ${ps.length === 1 ? "gap" : "gaps"} ${dayWord}.`
            : `The earliest free gaps from ${dayWord}.`,
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks, date, dayWord],
  );

  const run = useCallback(
    async (avoid: BusyBlock[]) => {
      setNote(null);
      if (!aiOn) {
        runRules(avoid);
        return;
      }
      setBusy(true);
      try {
        const res = await plan("find_time", {
          date,
          task_ids: tasks.map((t) => t.id),
          text: ask ?? "",
          ...(avoid.length ? { avoid: avoid.map((b) => `${b.date} ${timeFromMinutes(b.start)}`) } : {}),
        });
        setProposals(res.proposals.filter((p) => p.date && p.start_time));
        setUsedAi(true);
        setHeadline(res.reply.split(/(?<=\.)\s/)[0] || `Here is a fit for ${dayWord}.`);
      } catch (e) {
        // The assistant could not help (no key, busy models): fall back to the plain rules.
        runRules(avoid);
        setNote(`${e instanceof Error ? e.message : "The assistant is unavailable."} These are the earliest free gaps instead.`);
      } finally {
        setBusy(false);
      }
    },
    [aiOn, runRules, date, tasks, ask, dayWord],
  );

  useEffect(() => {
    void run([]);
    // Run once per opening; "Try again" calls run explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const categories = store.map("category");
  const suggestions: Suggestion[] = proposals.map((p) => {
    const start = minutesOf(p.start_time!);
    const cat = p.category ? categories.get(p.category) : undefined;
    return { key: p.id, proposal: p, start, end: start + (p.duration ?? 30), colour: cat?.colour ?? null };
  });
  const onDay = suggestions.filter((s) => s.proposal.date === date);
  const later = suggestions.filter((s) => s.proposal.date !== date);

  const timed = dayItems.filter((i) => i.start != null && !tasks.some((t) => t.id === i.id));
  const blocks: DayBlock[] = useMemo(
    () => [
      ...timed.map((i) => ({ id: i.id, start: i.start!, end: i.end!, colour: colour(i.colour) })),
      ...onDay.map((s) => ({ id: `g-${s.key}`, start: s.start, end: s.end, colour: colour(s.colour), ghost: true })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timed.length, onDay.length, proposals, colour],
  );

  const keep = (s: Suggestion) => {
    applyProposal(s.proposal);
    setProposals((ps) => ps.filter((p) => p.id !== s.key));
    setNote(`Added “${s.proposal.title}” at ${formatTime(s.proposal.start_time!)}.`);
  };
  const addAll = () => {
    applyAll(proposals);
    setNote(`Added ${proposals.length === 1 ? "it" : `all ${proposals.length}`}.`);
    setProposals([]);
    onClose();
  };
  const tryAgain = () => {
    const avoid = [...tried, ...suggestions.map((s) => ({ date: s.proposal.date!, start: s.start, end: s.end }))];
    setTried(avoid);
    void run(avoid);
  };

  // Rows: existing timed items on the day (quiet) interleaved with suggestions, by start time.
  const rows = [
    ...timed.map((i) => ({ at: i.start!, el: <ExistingRow key={i.id} at={i.start!} title={i.title} /> })),
    ...onDay.map((s) => ({ at: s.start, el: <SuggestionRow key={s.key} s={s} colour={colour(s.colour)} onKeep={() => keep(s)} /> })),
  ].sort((a, b) => a.at - b.at);

  const title = aiOn ? "Find time" : "Find a slot";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: phone ? 20 : 24, maxWidth: 720, width: "100%" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose} style={{ marginLeft: -10 }}>
          <IconClose />
        </button>
        <span className="quiet" style={{ fontSize: 13 }}>{title}  ·  {formatLongDate(date)}</span>
      </div>

      {ask && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingBottom: 18, borderBottom: "1px solid var(--rule)" }}>
          <p className="label" style={{ fontSize: 12 }}>You asked</p>
          <p className="quiet" style={{ margin: 0, fontSize: 16, lineHeight: 1.4 }}>{ask}</p>
        </div>
      )}

      <h1 className="serif" aria-live="polite" style={{ margin: 0, fontSize: phone ? 30 : 40, fontWeight: 300, lineHeight: 1.12, letterSpacing: study ? undefined : "-0.025em" }}>
        {busy ? "Looking for time…" : headline}
      </h1>

      <DayLine blocks={blocks} now={nowMinutes(now)} showNow={date === toDateStr(now)} compact={phone} />

      <section aria-label="Proposed schedule" style={{ display: "flex", flexDirection: "column" }}>
        {rows.map((r) => r.el)}
        {later.length > 0 && (
          <>
            <p className="label" style={{ fontSize: 12, padding: "14px 0 6px", borderTop: "1px solid var(--rule)" }}>Later</p>
            {later.map((s) => (
              <SuggestionRow key={s.key} s={s} colour={colour(s.colour)} onKeep={() => keep(s)} showDay />
            ))}
          </>
        )}
        {rows.length > 0 && <div style={{ borderTop: "1px solid var(--rule)" }} />}
      </section>

      <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 12 }}>
        {note && <p role="status" className="quiet" style={{ margin: 0, fontSize: 13 }}>{note}</p>}
        <p className="quiet" style={{ margin: 0, fontSize: 12 }}>
          {usedAi ? "Suggested by the assistant. " : ""}Nothing is added until you confirm.
        </p>
        <div style={{ display: "flex", gap: 10 }}>
          <button type="button" className="btn primary big" style={{ flexGrow: 1 }} disabled={!proposals.length || busy} onClick={addAll}>
            {proposals.length <= 1 ? "Add it" : `Add all ${proposals.length}`}
          </button>
          <button type="button" className="btn big" disabled={busy || !tasks.length} onClick={tryAgain}>
            {aiOn ? "Try again" : "Other times"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ExistingRow({ at, title }: { at: number; title: string }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "56px minmax(0, 1fr)", alignItems: "baseline", padding: "11px 0", borderTop: "1px solid var(--rule)" }}>
      <span className="quiet tabular" style={{ fontSize: 13 }}>{formatTime(timeFromMinutes(at))}</span>
      <div className="quiet" style={{ fontSize: 18 }}>{title}</div>
    </div>
  );
}

function SuggestionRow({ s, colour, onKeep, showDay }: { s: Suggestion; colour: string; onKeep: () => void; showDay?: boolean }) {
  const p = s.proposal;
  const cat = p.category ? store.get("category", p.category) : undefined;
  const when = formatTime(p.start_time!);
  const day = showDay && p.date ? `${dayName(p.date, true)} ${fromDateStr(p.date).getDate()} · ` : "";
  return (
    <div style={{ display: "grid", gridTemplateColumns: "56px minmax(0, 1fr) 44px", alignItems: "center", padding: "10px 0", borderTop: "1px solid var(--rule)" }}>
      <span className="tabular" style={{ fontSize: 13, color: colour }}>{when}</span>
      <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "8px 12px", border: `1px dashed ${colour}`, borderRadius: 12, minWidth: 0 }}>
        <div style={{ fontSize: 18 }}>{p.title}</div>
        <div className="quiet" style={{ fontSize: 12 }}>
          {day}{formatDuration(s.end - s.start)}{p.reason ? ` · ${p.reason}` : ""}{cat ? ` → ${cat.name}` : ""}
        </div>
      </div>
      <button type="button" className="icon-btn" aria-label={`Keep ${p.title} at ${when}`} onClick={onKeep} style={{ color: colour }}>
        <IconCheck />
      </button>
    </div>
  );
}
