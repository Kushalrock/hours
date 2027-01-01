// Today: the day as a sentence, the day line, the agenda, habits and the add bar.

import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import {
  addDays, dayName, daySentence, formatDuration, formatLongDate, formatLongDateStudy, formatTime,
  fromDateStr, habitOn, isScheduledOn, minutesOf, nowMinutes, progressLine, reviewTimeOf, setProperNouns, slotsLogged, tasksThisWeek, timeFromMinutes, toDateStr, zoneCity,
  type DayItem,
} from "@hours/shared";
import { AppShell } from "../components/AppShell.tsx";
import { AddBar } from "../components/AddBar.tsx";
import { DayLine, type DayBlock, type DaySlot } from "../components/DayLine.tsx";
import { BreatherLine } from "../components/BreatherSheet.tsx";
import { HabitStrip } from "../components/HabitStrip.tsx";
import { HabitTimeRows, useHabitSessionBlocks, useOpenTimeHabits } from "../components/HabitTimeRows.tsx";
import { AllDayLine } from "../components/AllDayLine.tsx";
import { useZone } from "../data/timezone.ts";
import { SoftCircle } from "../components/SoftCircle.tsx";
import { IconArrowRight } from "../components/icons.tsx";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { runCarryOver, settings, toggleDone } from "../data/actions.ts";
import { asItHappened, openLogged } from "../data/time.ts";
import { useDay, markPastEvents, type AgendaItem } from "../data/day.ts";
import { useDueReminders } from "../data/reminders.ts";
import { store, useAll } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";

export function TodayScreen() {
  const { now, filter, openTask, openMeeting } = useUI();
  const { colour, study } = useTheme();
  const phone = useIsPhone();
  const day = toDateStr(now);
  const nowMin = nowMinutes(now);
  const raw = useDay(day, filter, true);
  const items = useMemo(() => markPastEvents(raw, nowMin), [raw, nowMin]);
  const tomorrow = useDay(addDays(day, 1), filter);
  const allTasks = useAll("task");
  const habits = useAll("habit");
  const logs = useAll("habit_log");
  const [showDone, setShowDone] = useState(false);

  // Carry-over at the start of a new day, and again whenever tasks change (e.g. after the first pull
  // on a fresh device). Idempotent: carried tasks already have today's date.
  useEffect(() => runCarryOver(day), [day, allTasks]);

  // A meeting that has ended is behind you for the sentence and progress, but not shown as done.
  // Work logged after the fact shows as done, but the sentence and progress are about the plan.
  const sentenceItems: DayItem[] = items.filter((i) => !i.logged).map((i) => ({ id: i.id, title: i.title, start: i.start, category: i.colour, done: i.done || !!i.past, kind: i.kind }));
  setProperNouns([...store.all("project").map((p) => p.name), ...store.all("category").map((c) => c.name)]);
  const sentence = daySentence(sentenceItems, nowMin, study);
  const progress = progressLine(sentenceItems, nowMin, study);

  const timed = items.filter((i) => i.start != null);
  const anytime = items.filter((i) => i.start == null);
  // "Takes time" habits not yet met today sit with the anytime tasks.
  const timeHabits = useOpenTimeHabits(day, filter);
  const sessionBlocks = useHabitSessionBlocks(day, filter);
  const nextItem = timed.find((i) => !i.done && i.end! > nowMin);
  const doneTimed = timed.filter((i) => i.done);
  const evening = nowMin >= 18 * 60 && timed.every((i) => i.done || i.end! <= nowMin);
  const openItem = (i: AgendaItem) => (i.logged ? openLogged(i.id, openTask) : i.task ? openTask(i.task.id) : i.event ? openMeeting({ id: i.event.id, date: day }) : undefined);
  const collapseDone = phone || doneTimed.length >= 4 || evening;
  const weekCount = tasksThisWeek(allTasks, day).length;
  const carried = items.filter((i) => i.carried && !i.done).length;
  const unslotted = tomorrow.filter((i) => i.start == null && !i.done).length;
  const s = settings();
  const closes = useAll("day_close");
  const closed = closes.some((c) => c.date === day);
  // "Review your day" shows after the review time, or once the review notification has fired (which
  // may be for yesterday, just after midnight), until that day is closed. Never = no link.
  const dueReview = useDueReminders().find((f) => f.target_type === "review" && !closes.some((c) => c.date === f.target));
  const reviewDay =
    s.close_day_prompt === "never" ? null
    : dueReview ? dueReview.target
    : !closed && nowMin >= minutesOf(reviewTimeOf(s)) ? day
    : null;

  const blocks: DayBlock[] = [
    ...asItHappened(timed, day).map((i) => ({ id: i.id, start: i.start!, end: i.end!, colour: colour(i.colour) })),
    ...sessionBlocks.map((s) => ({ id: s.id, start: s.start, end: s.end, colour: colour(s.colour) })),
  ];
  const slots: DaySlot[] = habits
    .filter((h) => !h.archived && h.kind === "slots" && isScheduledOn(h, day))
    .flatMap((h) => {
      const done = slotsLogged(logs, h.id, day);
      const cat = h.category ? store.get("category", h.category) : undefined;
      return habitOn(h, day).slots.map((s) => ({ id: `${h.id}-${s}`, at: minutesOf(s), done: done.has(s), colour: cat ? colour(cat.colour) : undefined }));
    });

  const { zone, away } = useZone();
  const awayNote = away ? `  ·  ${zoneCity(zone)} time` : "";
  const dateLine0 = phone
    ? `${dayName(day, true)} ${fromDateStr(day).getDate()} ${fromDateStr(day).toLocaleDateString("en-GB", { month: "short" })}  ·  ${formatTime(timeFromMinutes(nowMin), true)}`
    : `${study ? formatLongDateStudy(day) : formatLongDate(day)}  ·  ${formatTime(timeFromMinutes(nowMin), true)}`;
  const dateLine = dateLine0 + awayNote;


  return (
    <AppShell
      filter
      footer={
        <footer
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "flex-end",
            gap: phone ? 16 : "2rem",
            paddingTop: phone ? 0 : "1.5rem",
            borderTop: phone ? undefined : study ? "3px double var(--border)" : "1px solid var(--rule)",
            marginTop: phone ? "auto" : undefined,
            flexDirection: phone ? "column" : "row",
          }}
        >
          <HabitStrip compact={phone} filter={filter} />
          <div style={{ flex: phone ? "1 1 auto" : "0 1 520px", minWidth: 260, width: phone ? "100%" : undefined }}>
            <AddBar voice={phone} entry={phone ? "quick_add" : "add_bar"} placeholder={phone ? (settings().ai_enabled ? "Add or ask…" : "Add a task…") : undefined} />
          </div>
        </footer>
      }
    >
      <main style={{ display: "flex", flexWrap: "wrap", gap: phone ? 22 : "4.5rem", alignItems: "flex-start", flexGrow: 1 }}>
        <section style={{ flex: "999 1 560px", minWidth: 0, display: "flex", flexDirection: "column", gap: phone ? 12 : study ? "2.5rem" : "2.75rem" }}>
          <p
            style={{
              margin: 0,
              fontSize: phone ? 13 : study ? 13 : 15,
              color: "var(--quiet)",
              letterSpacing: study ? "0.12em" : "0.01em",
              textTransform: study ? "uppercase" : undefined,
              whiteSpace: "pre",
            }}
          >
            {dateLine}
          </p>
          <h1
            className="serif"
            style={{
              margin: 0,
              fontSize: phone ? 35 : study ? "clamp(3rem, 5.3vw, 4.75rem)" : "clamp(2.75rem, 4.7vw, 4.25rem)",
              fontWeight: 300,
              lineHeight: study ? 1.04 : phone ? 1.08 : 1.06,
              letterSpacing: study ? "-0.02em" : "-0.03em",
              maxWidth: "17ch",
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
          <p
            className={study ? "serif" : undefined}
            style={{ margin: 0, fontSize: phone ? 14 : study ? 20 : 17, fontStyle: study ? "italic" : undefined, color: "var(--quiet)", whiteSpace: "pre-wrap" }}
          >
            {evening && !nextItem && tomorrow.some((i) => i.start != null)
              ? `${progress.split("  ·  ")[0]}  ·  tomorrow starts at ${formatTime(timeFromMinutes(tomorrow.find((i) => i.start != null)!.start!))}`
              : progress}
          </p>
          <div style={{ marginTop: phone ? 10 : 0 }}>
            <DayLine blocks={blocks} slots={slots} now={nowMin} compact={phone} from={phone ? 8 * 60 : 7 * 60} to={phone ? 22 * 60 : 23 * 60} />
          </div>
        </section>

        <section aria-label="Today’s agenda" style={{ flex: "1 1 380px", minWidth: 0, display: "flex", flexDirection: "column", gap: "2.25rem", paddingTop: phone ? 0 : "0.25rem" }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            {!phone && <p className="label" style={{ marginBottom: "0.75rem" }}>Today</p>}
            <div style={{ paddingBottom: 10 }}>
              <AllDayLine day={day} filter={filter} compact={phone} />
            </div>

            {collapseDone && doneTimed.length > 0 && !showDone && !phone && (
              <DoneSummary items={doneTimed} onClick={() => setShowDone(true)} />
            )}
            {timed.map((i) => {
              if (i.done && collapseDone && !showDone) return null;
              const isNext = i.id === nextItem?.id;
              return <AgendaRow key={i.id} item={i} next={isNext} phone={phone} onOpen={() => openItem(i)} />;
            })}
            {anytime.length > 0 && phone &&
              anytime.filter((i) => !i.done).map((i) => <AgendaRow key={i.id} item={i} phone onOpen={() => openItem(i)} />)}
            {phone && <HabitTimeRows habits={timeHabits} day={day} phone />}
            {phone && (doneTimed.length > 0 || anytime.some((i) => i.done)) && (
              <DoneSummary items={[...doneTimed, ...anytime.filter((i) => i.done)]} onClick={() => setShowDone((s) => !s)} />
            )}
            {timed.length > 0 && <div style={{ borderTop: "1px solid var(--rule)" }} />}
            {timed.length === 0 && !phone && (
              <p className="quiet" style={{ margin: 0, padding: "14px 0", borderTop: "1px solid var(--rule)", borderBottom: "1px solid var(--rule)" }}>
                Nothing at a set time.
              </p>
            )}
          </div>

          {!phone && (anytime.length > 0 || timeHabits.length > 0) && (
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <p className="label" style={{ marginBottom: "0.5rem" }}>Anytime</p>
              {anytime.map((i) => (
                <AnytimeRow key={i.id} item={i} onOpen={() => i.task && openTask(i.task.id)} />
              ))}
              <HabitTimeRows habits={timeHabits} day={day} />
            </div>
          )}

          <BreatherLine />

          {(weekCount > 0 || carried > 0) && (
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {carried > 0 && <p className="quiet" style={{ margin: 0, fontSize: 14 }}>{carried} carried over from earlier</p>}
              {weekCount > 0 && (
                <Link href="/week" className="quiet" style={{ fontSize: 14, textDecoration: "none" }}>
                  {weekCount} {weekCount === 1 ? "task" : "tasks"} for this week, no day yet
                </Link>
              )}
            </div>
          )}

          {reviewDay && (
            <Link
              href={reviewDay === day ? "/close" : `/close?date=${reviewDay}`}
              className={study ? "serif" : undefined}
              style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 0", minHeight: 44, borderTop: "1px solid var(--rule)", borderBottom: "1px solid var(--rule)", textDecoration: "none", fontSize: 16, fontStyle: study ? "italic" : undefined }}
            >
              <span>{reviewDay === day ? "Review your day" : "Review yesterday"}<span className="quiet">  ·  under a minute</span></span>
              <IconArrowRight size={18} />
            </Link>
          )}

          {evening && !phone && tomorrow.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column" }}>
              <p className="label" style={{ marginBottom: "0.75rem" }}>
                Tomorrow  ·  {dayName(addDays(day, 1), true)} {fromDateStr(addDays(day, 1)).getDate()}
              </p>
              {tomorrow
                .filter((i) => i.start != null)
                .map((i) => (
                  <div key={i.id} style={{ display: "grid", gridTemplateColumns: "64px minmax(0,1fr)", alignItems: "baseline", padding: "10px 0", borderTop: "1px solid var(--rule)" }}>
                    <span className="quiet tabular" style={{ fontSize: 14 }}>{formatTime(timeFromMinutes(i.start!))}</span>
                    <div className="serif" style={{ fontSize: study ? 24 : 22, letterSpacing: "-0.01em", paddingLeft: 12 }}>{i.title}</div>
                  </div>
                ))}
              {unslotted > 0 && (
                <Link
                  href={`/chat?find=1&date=${addDays(day, 1)}&ids=${tomorrow.filter((i) => i.start == null && !i.done && i.task).map((i) => i.id).join(",")}`}
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 0", borderTop: "1px solid var(--rule)", borderBottom: "1px solid var(--rule)", textDecoration: "none", color: colour("work"), fontSize: 16 }}
                >
                  <span>{unslotted} {unslotted === 1 ? "task still needs" : "tasks still need"} a slot. Find time for {unslotted === 1 ? "it" : "them"}</span>
                  <IconArrowRight size={18} />
                </Link>
              )}
            </div>
          )}
        </section>
      </main>
    </AppShell>
  );
}

function DoneSummary({ items, onClick }: { items: AgendaItem[]; onClick: () => void }) {
  const { study } = useTheme();
  const names = items.map((i, idx) => (idx === 0 ? i.title : i.title.charAt(0).toLowerCase() + i.title.slice(1)));
  return (
    <button
      type="button"
      onClick={onClick}
      className={study ? "serif" : undefined}
      style={{
        textAlign: "left",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 16,
        padding: "14px 0",
        minHeight: 44,
        border: "none",
        borderTop: "1px solid var(--rule)",
        background: "transparent",
        color: "var(--done)",
        fontSize: 18,
        cursor: "pointer",
      }}
    >
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{names.join(", ")}</span>
      <span style={{ fontSize: 13, whiteSpace: "nowrap" }}>{items.length} done</span>
    </button>
  );
}

function meta(i: AgendaItem): string {
  const parts: string[] = [];
  if (i.projectName) parts.push(i.projectName);
  else if (i.category) {
    const c = store.get("category", i.category);
    if (c) parts.push(c.name);
  }
  if (i.calendarName) parts.push(i.calendarName);
  if (i.start != null && i.end != null) parts.push(formatDuration(i.end - i.start));
  return parts.join("  ·  ");
}

export function AgendaRow({ item: i, next, phone, onOpen }: { item: AgendaItem; next?: boolean; phone?: boolean; onOpen: () => void }) {
  const { colour, study } = useTheme();
  const time = i.start != null ? formatTime(timeFromMinutes(i.start)) : i.due != null ? `by ${formatTime(timeFromMinutes(i.due), true)}` : phone ? "Any" : "";
  const m = meta(i);
  const titleSize = next ? (phone ? 24 : study ? 31 : 28) : phone ? 19 : study ? 24 : 22;
  const canToggle = i.kind === "task" && i.task;
  return (
    <div
      onClick={onOpen}
      style={{
        cursor: i.task || i.event || i.logged ? "pointer" : undefined,
        display: "grid",
        gridTemplateColumns: `${phone ? 50 : 64}px minmax(0, 1fr) 44px`,
        alignItems: "center",
        padding: next ? (phone ? "14px 0" : "16px 0") : i.done ? (study ? "8px 0" : "10px 0") : phone ? "8px 0" : "10px 0",
        borderTop: `1px solid ${next ? "var(--accent-rule)" : "var(--rule)"}`,
      }}
    >
      <span className="tabular" style={{ fontSize: phone || study ? 13 : 14, color: next ? "var(--text)" : "var(--quiet)", fontWeight: next ? 500 : undefined }}>
        {time}
      </span>
      <div style={{ display: "flex", flexDirection: "column", gap: next ? 4 : 3, minWidth: 0 }}>
        <div
          className="serif"
          style={{
            fontSize: titleSize,
            fontStyle: next && study ? "italic" : undefined,
            color: i.done ? "var(--done)" : i.past ? "var(--quiet)" : next && study ? colour(i.colour) : "var(--text)",
            letterSpacing: next ? (study ? "-0.01em" : "-0.02em") : "-0.01em",
            overflowWrap: "anywhere",
          }}
        >
          {i.title}
        </div>
        {!i.done && m && (!phone || next) && (
          <div style={{ fontSize: phone ? 12 : 13, color: "var(--quiet)", display: "flex", alignItems: "center", gap: phone ? 6 : 8 }}>
            {i.colour && !(next && study) && <span className="dot sm" style={{ background: colour(i.colour) }} />}
            {m}
          </div>
        )}
      </div>
      {canToggle ? (
        <SoftCircle done={i.done} next={next} small={phone && !next} label={i.title} onToggle={() => toggleDone(i.task!)} />
      ) : (
        <span />
      )}
    </div>
  );
}

function AnytimeRow({ item: i, onOpen }: { item: AgendaItem; onOpen: () => void }) {
  const { study } = useTheme();
  return (
    <div
      onClick={onOpen}
      className={study ? "serif" : undefined}
      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: study ? 19 : 17, color: i.done ? "var(--done)" : "var(--text)", cursor: "pointer", gap: 12 }}
    >
      <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
        {i.title}
        {i.due != null && !i.done && <span className="quiet" style={{ fontSize: 14, marginLeft: 10 }}>by {formatTime(timeFromMinutes(i.due), true)}</span>}
      </span>
      {i.task && <SoftCircle done={i.done} small label={i.title} onToggle={() => toggleDone(i.task!)} />}
    </div>
  );
}
