// Inbox and Someday: undated tasks waiting for a decision, with one-tap moves and "Plan these".
// With the assistant off, "Find slots" uses the rule-based planner and shows proposals to confirm.

import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import {
  addDays, dayName, formatDuration, formatTime, fromDateStr, hiddenWithProject, inboxTasks, mondayOf, numberWord, somedayTasks,
  taskCategory, toDateStr, type Placement, type Task,
} from "@hours/shared";
import { AppShell } from "../components/AppShell.tsx";
import { Proposals } from "../components/Proposals.tsx";
import { IconTrash } from "../components/icons.tsx";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { deleteTask, settings } from "../data/actions.ts";
import { comingWeek, moveToDay, moveToInbox, moveToSomeday, moveToWeek, proposeSlots, taskDuration } from "../data/planning.ts";
import { store, useAll, useStoreVersion } from "../data/store.ts";
import { inFilter as passesFilter } from "../data/filter.ts";
import { useTheme } from "../theme/theme.tsx";

type Tab = "inbox" | "someday";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Creation time from a ULID id, or null when the id is not a ULID. */
function createdAt(id: string): Date | null {
  if (id.length < 10) return null;
  let ms = 0;
  for (const ch of id.slice(0, 10).toUpperCase()) {
    const v = CROCKFORD.indexOf(ch);
    if (v < 0) return null;
    ms = ms * 32 + v;
  }
  return new Date(ms);
}

function addedLine(id: string, now: Date): string | null {
  const d = createdAt(id);
  if (!d) return null;
  const day = toDateStr(d);
  const today = toDateStr(now);
  if (day > today) return null;
  if (day === today) return "added today";
  if (day === addDays(today, -1)) return "added yesterday";
  if (day > addDays(today, -7)) return `added ${dayName(day)}`;
  if (day > addDays(today, -14)) return "added last week";
  return `added ${fromDateStr(day).getDate()} ${fromDateStr(day).toLocaleDateString("en-GB", { month: "long" })}`;
}

/** "about three hours" / "about 45 min" */
function about(min: number): string {
  if (min < 60) return `about ${formatDuration(min)}`;
  const h = Math.round(min / 30) / 2;
  if (Number.isInteger(h)) return `about ${numberWord(h)} ${h === 1 ? "hour" : "hours"}`;
  return `about ${formatDuration(h * 60)}`;
}

export function InboxScreen() {
  const { filter, now, openTask } = useUI();
  const { study } = useTheme();
  const phone = useIsPhone();
  const [, navigate] = useLocation();
  const [tab, setTab] = useState<Tab>("inbox");
  const [plan, setPlan] = useState<{ placed: Placement[]; unplaced: number } | null>(null);
  const tasks = useAll("task");
  const projects = useAll("project");
  const v = useStoreVersion();
  const ai = settings().ai_enabled;

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  // Open tasks left in a finished project are hidden with it.
  const inFilter = (t: Task) => !hiddenWithProject(t, projectMap) && passesFilter(filter, taskCategory(t, projectMap), t.project);
  const inbox = inboxTasks(tasks).filter(inFilter);
  const someday = somedayTasks(tasks).filter(inFilter);
  const list = tab === "inbox" ? inbox : someday;
  const listKey = list.map((t) => t.id).join();

  // Preview of what the rule-based planner would do, for the sentence on the card.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const preview = useMemo(() => proposeSlots(list, comingWeek(now), now), [listKey, v, now]);
  const previewMin = preview.placed.reduce((n, p) => n + (p.end - p.start), 0);

  const heading =
    tab === "inbox"
      ? list.length === 0
        ? study ? "The inbox is empty. Nothing awaits a decision." : "Nothing waiting for a decision."
        : `${cap(numberWord(list.length))} ${list.length === 1 ? "thing" : "things"} waiting for a decision.`
      : list.length === 0
        ? "Nothing parked for someday."
        : `${cap(numberWord(list.length))} ${list.length === 1 ? "idea" : "ideas"} parked for someday.`;

  const subline =
    tab === "inbox"
      ? ai
        ? "Give each one a day, park it for someday, or let the assistant plan them all."
        : "Give each one a day, park it for someday, or find slots for them all."
      : "Bring one back when its time comes. Nothing here is due.";

  const planLine = (() => {
    const n = preview.placed.length;
    const left = preview.unplaced.length;
    if (!n) return "None of these fit into the next seven days. Try fewer, or shorter ones.";
    const fit = n === list.length ? (n === 1 ? "This fits" : n === 2 ? "Both fit" : `All ${numberWord(n)} fit`) : `${cap(numberWord(n))} of these fit`;
    return `${fit} into the next seven days in ${about(previewMin)}.${left ? ` ${cap(numberWord(left))} ${left === 1 ? "does" : "do"} not.` : ""}`;
  })();

  const findSlots = () => {
    const r = proposeSlots(list, comingWeek(), new Date());
    setPlan({ placed: r.placed, unplaced: r.unplaced.length });
  };

  const switchTab = (t: Tab) => {
    setTab(t);
    setPlan(null);
  };

  return (
    <AppShell filter>
      <main style={{ display: "flex", flexWrap: "wrap", gap: phone ? 28 : "4.5rem", alignItems: "flex-start" }}>
        <section style={{ flex: "999 1 600px", minWidth: 0, display: "flex", flexDirection: "column", gap: phone ? 20 : "2rem" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: phone ? 12 : "1rem" }}>
            <div role="group" aria-label="List" style={{ display: "flex", gap: "0.5rem" }}>
              <button type="button" className="pill" aria-pressed={tab === "inbox"} onClick={() => switchTab("inbox")} style={{ whiteSpace: "pre" }}>
                {`Inbox  ·  ${inbox.length}`}
              </button>
              <button type="button" className="pill" aria-pressed={tab === "someday"} onClick={() => switchTab("someday")} style={{ whiteSpace: "pre" }}>
                {`Someday  ·  ${someday.length}`}
              </button>
            </div>
            <h1
              className="serif"
              style={{
                margin: 0,
                fontSize: phone ? 32 : study ? "clamp(2.75rem, 4.6vw, 3.75rem)" : "clamp(2.5rem, 4.3vw, 3.5rem)",
                fontWeight: 300,
                lineHeight: study ? 1.04 : 1.06,
                letterSpacing: study ? "-0.02em" : "-0.03em",
              }}
            >
              {heading}
            </h1>
            <p
              className={study ? "serif" : undefined}
              style={{ margin: 0, fontSize: phone ? 14 : study ? 19 : 16, color: "var(--quiet)", fontStyle: study ? "italic" : undefined }}
            >
              {subline}
            </p>
          </div>

          <div style={{ display: "flex", flexDirection: "column" }}>
            {list.map((t) => (
              <TaskRow key={t.id} task={t} tab={tab} now={now} onOpen={() => openTask(t.id)} />
            ))}
            {list.length > 0 && <div style={{ borderTop: study ? "3px double var(--border)" : "1px solid var(--rule)" }} />}
          </div>
        </section>

        <aside style={{ flex: "1 1 340px", minWidth: 0, display: "flex", flexDirection: "column", gap: "2rem", paddingTop: phone ? 0 : "3.5rem" }}>
          {list.length > 0 && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 14,
                padding: phone ? 20 : 24,
                borderRadius: 22,
                background: "var(--surface)",
                border: "1px solid var(--border)",
              }}
            >
              <p className="label">Plan these</p>
              <p className="serif" style={{ margin: 0, fontSize: study ? 24 : 22, fontWeight: 300, lineHeight: 1.25, letterSpacing: "-0.01em" }}>
                {planLine}
              </p>
              {!plan && (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {ai && tab === "inbox" && (
                    <button type="button" className="btn primary" onClick={() => navigate(`/chat?q=${encodeURIComponent("Plan my inbox")}`)}>
                      Plan my inbox
                    </button>
                  )}
                  <button type="button" className={ai && tab === "inbox" ? "btn" : "btn primary"} onClick={findSlots} disabled={!preview.placed.length}>
                    Find slots
                  </button>
                </div>
              )}
              {plan && <Proposals placements={plan.placed} unplaced={plan.unplaced} onDone={() => setPlan(null)} />}
              <p className={study ? "serif quiet" : "quiet"} style={{ margin: 0, fontSize: study ? 14 : 12, fontStyle: study ? "italic" : undefined }}>
                Each suggestion takes the earliest free gap in its category’s working hours. Nothing moves until you confirm.
              </p>
            </div>
          )}
          {tab === "inbox" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <p className="label">How things arrive</p>
              <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>
                {settings().undated_goes_to === "inbox"
                  ? "Anything added without a date lands here: quick add, voice, the widget’s +, and imports. You can change that in Settings so undated tasks go to Today instead."
                  : "Undated tasks go to Today, so only imports and tasks you send back land here. You can change that in Settings."}
              </p>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <p className="label">About someday</p>
              <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>
                Someday holds things you mean to do, without a date. They stay off Today and the week until you bring them back.
              </p>
            </div>
          )}
        </aside>
      </main>
    </AppShell>
  );
}

function TaskRow({ task: t, tab, now, onOpen }: { task: Task; tab: Tab; now: Date; onOpen: () => void }) {
  const { colour, study } = useTheme();
  const phone = useIsPhone();
  const [picking, setPicking] = useState(false);
  const day = toDateStr(now);
  const projects = store.map("project");
  const catId = taskCategory(t, projects);
  const cat = catId ? store.get("category", catId) : undefined;
  const project = t.project ? projects.get(t.project) : undefined;

  const meta = [
    cat ? cat.name : "No category",
    project?.name,
    t.due_time ? `by ${formatTime(t.due_time, true)}` : null,
    t.duration ? formatDuration(taskDuration(t)) : null,
    ...t.tags.map((g) => `#${g}`),
    addedLine(t.id, now),
  ].filter(Boolean).join("  ·  ");

  const btn = { height: phone ? 40 : 32, fontSize: 13, padding: "0 12px" };

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: phone ? "minmax(0, 1fr)" : "minmax(0, 1fr) auto",
        gap: phone ? 10 : "1.5rem",
        alignItems: "center",
        padding: phone ? "14px 0" : "16px 0",
        borderTop: "1px solid var(--rule)",
      }}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen())}
        style={{ cursor: "pointer", display: "flex", flexDirection: "column", gap: 5, minWidth: 0 }}
      >
        <span className="serif" style={{ fontSize: phone ? 19 : study ? 24 : 22, letterSpacing: "-0.01em", overflowWrap: "anywhere" }}>{t.title}</span>
        <span style={{ fontSize: 13, color: "var(--quiet)", display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          {cat ? (
            <span className="dot sm" style={{ background: colour(cat.colour) }} />
          ) : (
            <span className="dot sm" style={{ border: "1.5px solid var(--open-ring)" }} />
          )}
          <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: phone ? "normal" : "pre" }}>{meta}</span>
        </span>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: phone ? "flex-start" : "flex-end", alignItems: "center" }}>
        <button type="button" className="pill" style={btn} onClick={() => moveToDay(t.id, day)}>Today</button>
        <button type="button" className="pill" style={btn} onClick={() => moveToDay(t.id, addDays(day, 1))}>Tomorrow</button>
        <button type="button" className="pill" style={btn} onClick={() => moveToWeek(t.id, mondayOf(day))}>This week</button>
        {picking ? (
          <input
            className="input"
            type="date"
            autoFocus
            min={day}
            aria-label={`Pick a day for ${t.title}`}
            style={{ height: btn.height, width: "auto", borderRadius: 999, fontSize: 13, padding: "0 12px" }}
            onChange={(e) => e.target.value && moveToDay(t.id, e.target.value)}
            onBlur={() => setPicking(false)}
            onKeyDown={(e) => e.key === "Escape" && setPicking(false)}
          />
        ) : (
          <button type="button" className="pill" style={btn} onClick={() => setPicking(true)}>Pick a day…</button>
        )}
        {tab === "inbox" ? (
          <button type="button" className="pill" style={{ ...btn, color: "var(--quiet)" }} onClick={() => moveToSomeday(t.id)}>Someday</button>
        ) : (
          <button type="button" className="pill" style={{ ...btn, color: "var(--quiet)" }} onClick={() => moveToInbox(t.id)}>Back to inbox</button>
        )}
        <button type="button" className="icon-btn" style={{ color: "var(--quiet)" }} aria-label={`Delete ${t.title}`} onClick={() => deleteTask(t.id)}>
          <IconTrash size={18} />
        </button>
      </div>
    </div>
  );
}
