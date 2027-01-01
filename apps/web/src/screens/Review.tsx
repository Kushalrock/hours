// Review: Day / Week / Month. A written summary, hours per category (actual bar, planned tick,
// expandable into projects), hours by day stacked by category, habit history, and, only when the
// assistant is on, "Noticed" patterns and an ask bar.

import { useMemo, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  addDays, countOn, dayName, dayState, habitMinutesByCategory, minutesOn, formatDuration, formatLongDate, formatLongDateStudy, formatTime, fromDateStr,
  habitOn, isPausedOn, isScheduledOn, mondayOf, monthCells, monthName, numberWord, reviewSummary, slotsLogged, streak, sumMinutes, weekTarget,
  timeFromMinutes, toDateStr, totals,
  type DateStr, type DayState, type GroupBy, type Habit, type HabitLog, type TimeBlock,
} from "@hours/shared";
import { AppShell } from "../components/AppShell.tsx";
import { IconChevronDown, IconChevronLeft, IconChevronRight, IconArrowRight } from "../components/icons.tsx";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { settings } from "../data/actions.ts";
import { useAll } from "../data/store.ts";
import { useRangeTime } from "../data/time.ts";
import { useReviewInsights } from "../data/review-insights.ts";
import { useTheme } from "../theme/theme.tsx";

type Period = "day" | "week" | "month";

function rangeOf(period: Period, anchor: DateStr): { from: DateStr; to: DateStr } {
  if (period === "day") return { from: anchor, to: anchor };
  if (period === "week") {
    const m = mondayOf(anchor);
    return { from: m, to: addDays(m, 6) };
  }
  const d = fromDateStr(anchor);
  return { from: toDateStr(new Date(d.getFullYear(), d.getMonth(), 1)), to: toDateStr(new Date(d.getFullYear(), d.getMonth() + 1, 0)) };
}

function shift(period: Period, anchor: DateStr, n: number): DateStr {
  if (period === "day") return addDays(anchor, n);
  if (period === "week") return addDays(anchor, 7 * n);
  const d = fromDateStr(anchor);
  return toDateStr(new Date(d.getFullYear(), d.getMonth() + n, 1));
}

/** "27 h" for long spans, "4 h 25 m" / "45 min" for shorter ones. */
function hours(min: number): string {
  if (min >= 600) return `${Math.round(min / 60)} h`;
  return formatDuration(min);
}

/** "+4", "−1", "+25 m". */
function diffText(d: number): string {
  const sign = d > 0 ? "+" : "−";
  const a = Math.abs(d);
  if (a < 60) return `${sign}${Math.round(a)} m`;
  const h = Math.round((a / 60) * 2) / 2;
  return `${sign}${h % 1 ? h.toFixed(1) : h}`;
}

const PERIOD_WORD: Record<Period, string> = { day: "today’s", week: "this week’s", month: "this month’s" };

export function ReviewScreen() {
  // Example question from the person's own projects, never a made-up name.
  const askProjects = useAll("project");
  const busiest = askProjects.filter((p) => !p.archived).sort((a, b) => a.order - b.order)[0];
  const askExample = busiest ? `Ask “how much went to ${busiest.name} this month?”` : "Ask “where did my time go this week?”";

  const { now } = useUI();
  const { colour, study } = useTheme();
  const phone = useIsPhone();
  const [, navigate] = useLocation();
  const today = toDateStr(now);
  const [period, setPeriod] = useState<Period>("week");
  const [anchor, setAnchor] = useState<DateStr>(today);
  const [groupBy, setGroupBy] = useState<GroupBy>("category");
  const [toggled, setToggled] = useState<Set<string>>(new Set());

  const categories = useAll("category");
  const projects = useAll("project");
  const habits = useAll("habit");
  const logs = useAll("habit_log");
  const allTasks = useAll("task");
  useAll("settings");
  const aiOn = settings().ai_enabled;

  const { from, to } = rangeOf(period, anchor);
  const time = useRangeTime(from, to, now);
  const soFar = from <= today && today <= to;
  const future = from > today;
  // Compare against the part of the plan that has already happened; a future period shows its plan.
  const plannedCmp = future ? time.planned : time.plannedSoFar;
  const plannedMin = sumMinutes(plannedCmp);
  const actualMin = sumMinutes(time.actual);

  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const projById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const rows = useMemo(
    () => totals(plannedCmp, time.actual, groupBy, groupBy === "category" ? "project" : undefined),
    [plannedCmp, time.actual, groupBy],
  );

  // Time spent on "takes time" habits inside each category: "of which Reading 2 h 20 m".
  const habitTime = useMemo(() => {
    const logHabit = new Map(logs.map((l) => [l.id, l.habit]));
    const taskHabit = new Map(allTasks.filter((t) => t.habit).map((t) => [t.id, t.habit!]));
    return habitMinutesByCategory(time.actual, (id) => logHabit.get(id), (id) => taskHabit.get(id));
  }, [time.actual, logs, allTasks]);
  const habitName = (id: string) => habits.find((h) => h.id === id)?.name ?? "A habit";

  const insights = useReviewInsights({ period, from, to }, aiOn);

  // Template summary from project totals (or categories when no project has time).
  const projectRows = totals(plannedCmp, time.actual, "project").filter((r) => r.key && projById.has(r.key));
  const items =
    projectRows.length > 0
      ? projectRows.map((r) => {
          const p = projById.get(r.key!)!;
          return { name: p.name, colour: p.category ? (catById.get(p.category)?.colour ?? null) : null, planned: r.planned, actual: r.actual };
        })
      : totals(plannedCmp, time.actual, "category")
          .filter((r) => r.key && catById.has(r.key))
          .map((r) => ({ name: catById.get(r.key!)!.name, colour: catById.get(r.key!)!.colour, planned: r.planned, actual: r.actual }));
  const summary = (aiOn && insights.summary) || reviewSummary({ period, soFar, future, planned: plannedMin, actual: actualMin, items, study });

  const rowName = (key: string | null, by: GroupBy): string => {
    if (by === "category") return key ? (catById.get(key)?.name ?? "Other") : "No category";
    if (by === "project") return key ? (projById.get(key)?.name ?? "Other") : "No project";
    return key ? `#${key}` : "Untagged";
  };
  // Finished projects and retired categories keep their hours here, with a quiet word saying so.
  const rowNote = (key: string | null, by: GroupBy): string | null => {
    if (!key) return null;
    if (by === "category") return catById.get(key)?.archived ? "retired" : null;
    if (by === "project") return projById.get(key)?.archived ? "finished" : null;
    return null;
  };
  const noteNode = (note: string | null): ReactNode =>
    note ? <span className="quiet" style={{ fontSize: "0.6em", fontStyle: study ? "italic" : undefined }}>{`  ·  ${note}`}</span> : null;
  const rowColour = (key: string | null, by: GroupBy): string => {
    if (by === "category") return key && catById.get(key) ? colour(catById.get(key)!.colour) : "var(--quiet)";
    if (by === "project") {
      const cat = key ? projById.get(key)?.category : null;
      return cat && catById.get(cat) ? colour(catById.get(cat)!.colour) : "var(--quiet)";
    }
    return "var(--text)";
  };

  const maxMin = Math.max(60, ...rows.map((r) => Math.max(r.planned, r.actual)));
  const scale = Math.ceil((maxMin * 1.04) / 60) * 60;
  const pct = (m: number) => `${Math.min(100, (m / scale) * 100)}%`;

  const rangeLabel = (() => {
    if (period === "day") return study ? formatLongDateStudy(from) : formatLongDate(from);
    if (period === "month") return `${monthName(from)} ${fromDateStr(from).getFullYear()}`;
    const a = fromDateStr(from);
    const b = fromDateStr(to);
    const sameMonth = a.getMonth() === b.getMonth();
    return `${dayName(from)} ${a.getDate()}${sameMonth ? "" : ` ${monthName(from)}`} to ${dayName(to)} ${b.getDate()} ${monthName(to)}`;
  })();

  const isExpanded = (key: string) => (phone ? toggled.has(key) : !toggled.has(key));
  const flip = (key: string) =>
    setToggled((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  const sectionRule = study ? "3px double var(--border)" : "1px solid var(--rule)";

  return (
    <AppShell>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "1rem", marginTop: phone ? 0 : "-1rem" }}>
        <Segmented
          label="Period"
          value={period}
          options={[["day", "Day"], ["week", "Week"], ["month", "Month"]]}
          onChange={(p) => setPeriod(p as Period)}
          small={phone}
        />
        <div role="group" aria-label="Group by" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, fontSize: 14, color: "var(--quiet)" }}>
          By
          {(["category", "project", "tag"] as GroupBy[]).map((g) => (
            <button
              key={g}
              type="button"
              aria-pressed={groupBy === g}
              onClick={() => setGroupBy(g)}
              className="pill"
              style={{ padding: "0 14px", borderColor: groupBy === g ? "var(--text)" : "var(--border)", background: "transparent", color: groupBy === g ? "var(--text)" : "var(--quiet)" }}
            >
              {g === "category" ? "Category" : g === "project" ? "Project" : "Tag"}
            </button>
          ))}
        </div>
      </div>

      <section style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 4, marginLeft: -12 }}>
          <button type="button" className="icon-btn" aria-label={`Previous ${period}`} onClick={() => setAnchor(shift(period, anchor, -1))}>
            <IconChevronLeft size={18} />
          </button>
          <p className="label" style={{ whiteSpace: "pre-wrap" }}>
            {rangeLabel}
            {soFar && period !== "day" ? "  ·  so far" : ""}
          </p>
          <button type="button" className="icon-btn" aria-label={`Next ${period}`} onClick={() => setAnchor(shift(period, anchor, 1))}>
            <IconChevronRight size={18} />
          </button>
          {!soFar && (
            <button type="button" className="link-btn" style={{ fontSize: 13, marginLeft: 8, minHeight: 32 }} onClick={() => setAnchor(today)}>
              Back to now
            </button>
          )}
        </div>
        <h1
          className="serif"
          style={{
            margin: 0,
            fontSize: phone ? 30 : study ? "clamp(2.5rem, 4.6vw, 3.9rem)" : "clamp(2.4rem, 4.3vw, 3.6rem)",
            fontWeight: 300,
            lineHeight: phone ? 1.12 : 1.06,
            letterSpacing: study ? "-0.02em" : "-0.03em",
            maxWidth: "24ch",
          }}
        >
          {summary.map((s, i) =>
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
        {!phone && (
          <p className="quiet" style={{ margin: 0, fontSize: 13 }}>
            {aiOn && insights.summary ? `Written by your assistant from ${PERIOD_WORD[period]} totals` : `From ${PERIOD_WORD[period]} totals`}
            {aiOn && insights.rewrite && (
              <>
                {"  ·  "}
                <button type="button" className="link-btn" style={{ color: "var(--accent-rule)", textDecoration: "none", fontSize: 13 }} onClick={insights.rewrite}>
                  {insights.error ? "Try again" : "Rewrite"}
                </button>
              </>
            )}
          </p>
        )}
        {aiOn && insights.error && (
          <p className="quiet" role="status" style={{ margin: 0, fontSize: 13 }}>
            {insights.error} <Link href="/settings/assistant">Settings › Assistant</Link>
          </p>
        )}
      </section>

      <main style={{ display: "flex", flexWrap: "wrap", gap: phone ? 28 : "4rem", alignItems: "flex-start" }}>
        <section aria-label="Where the hours went" style={{ flex: "999 1 560px", minWidth: 0, display: "flex", flexDirection: "column", gap: phone ? 14 : "1.75rem" }}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", gap: 8, paddingBottom: 10, borderBottom: phone ? sectionRule : "1px solid var(--rule)" }}>
            <span className="label" style={{ fontSize: 12 }}>Where the hours went</span>
            <span className="quiet" style={{ fontSize: 12, display: "flex", gap: 16 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ width: 18, height: 6, borderRadius: 3, background: "var(--quiet)" }} />
                actual
              </span>
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ width: 2, height: 14, background: "var(--text)" }} />
                planned
              </span>
            </span>
          </div>

          {rows.length === 0 && <p className="quiet" style={{ margin: 0 }}>No time {future ? "planned" : "recorded"} for this {period}.</p>}

          {rows.map((r) => {
            const key = `${groupBy}:${r.key ?? ""}`;
            const c = rowColour(r.key, groupBy);
            const kids = (r.children ?? []).filter((k) => k.key || (r.children ?? []).length > 1);
            const open = kids.length > 0 && isExpanded(key);
            const name = rowName(r.key, groupBy);
            const nameNode: ReactNode =
              groupBy === "category" && r.key && catById.has(r.key) ? (
                <Link href={`/categories/${r.key}`} style={{ color: "inherit", textDecoration: "none" }}>{name}</Link>
              ) : groupBy === "project" && r.key && projById.has(r.key) ? (
                <Link href={`/projects/${r.key}`} style={{ color: "inherit", textDecoration: "none" }}>{name}</Link>
              ) : (
                name
              );
            return (
              <div key={key} style={{ display: "flex", flexDirection: "column", gap: phone ? 8 : 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
                  <span style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0 }}>
                    <span className="serif" style={{ fontSize: phone ? 22 : 28, overflowWrap: "anywhere" }}>{nameNode}{noteNode(rowNote(r.key, groupBy))}</span>
                    {kids.length > 0 && (
                      <button
                        type="button"
                        className="icon-btn"
                        aria-expanded={open}
                        aria-label={open ? `Hide projects in ${name}` : `Show projects in ${name}`}
                        onClick={() => flip(key)}
                        style={{ color: "var(--quiet)", transform: open ? undefined : "rotate(-90deg)" }}
                      >
                        <IconChevronDown size={16} />
                      </button>
                    )}
                  </span>
                  <span style={{ fontSize: phone ? 14 : 15, whiteSpace: "nowrap" }}>
                    <span className="tabular" style={{ fontSize: phone ? 14 : 24, fontWeight: 300 }}>{hours(r.actual)}</span>{" "}
                    <span className="quiet">{phone ? `/ ${hours(r.planned).replace(/ h$/, "")}` : `· planned ${hours(r.planned).replace(/ h$/, "")}`}</span>
                  </span>
                </div>
                <Bar actual={r.actual} planned={r.planned} colour={c} pct={pct} height={phone ? 10 : 12} />
                {groupBy === "category" && habitTime.get(r.key) && (
                  <span className="quiet" style={{ fontSize: 13, fontStyle: study ? "italic" : undefined }}>
                    of which{" "}
                    {[...habitTime.get(r.key)!.entries()]
                      .sort((a, b) => b[1] - a[1])
                      .map(([id, m]) => `${habitName(id)} ${formatDuration(m)}`)
                      .join(", ")}
                  </span>
                )}
                {open && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingLeft: phone ? 14 : 22, borderLeft: "1px solid var(--rule)", marginLeft: 4 }}>
                    {kids.map((k) => {
                      const d = k.actual - k.planned;
                      const kidName = rowName(k.key, "project");
                      return (
                        <div
                          key={k.key ?? "none"}
                          style={{ display: "grid", gridTemplateColumns: phone ? "minmax(0, 1fr) 80px" : "170px minmax(0, 1fr) 120px", alignItems: "center", gap: phone ? "6px 12px" : 16 }}
                        >
                          <span className="serif" style={{ fontStyle: study ? "italic" : undefined, fontSize: phone ? 17 : 19, overflowWrap: "anywhere" }}>
                            {k.key && projById.has(k.key) ? (
                              <Link href={`/projects/${k.key}`} style={{ color: "inherit", textDecoration: "none" }}>{kidName}</Link>
                            ) : (
                              kidName
                            )}
                            {noteNode(rowNote(k.key, "project"))}
                          </span>
                          {!phone && <Bar actual={k.actual} planned={k.planned} colour={c} pct={pct} height={6} faint />}
                          <span className="tabular" style={{ fontSize: 14, textAlign: "right", whiteSpace: "nowrap" }}>
                            {hours(k.actual)}{" "}
                            {Math.abs(d) < 15 ? (
                              <span className="quiet">on plan</span>
                            ) : (
                              <span style={{ color: d > 0 ? c : "var(--quiet)" }}>{diffText(d)}</span>
                            )}
                          </span>
                          {phone && (
                            <div style={{ gridColumn: "1 / -1" }}>
                              <Bar actual={k.actual} planned={k.planned} colour={c} pct={pct} height={6} faint />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </section>

        <aside style={{ flex: "1 1 380px", minWidth: 0, display: "flex", flexDirection: "column", gap: phone ? 24 : "2.25rem" }}>
          {period === "day" ? (
            <DayBlocks
              date={from}
              today={today}
              blocks={[...time.actual, ...time.unconfirmed].sort((a, b) => a.start - b.start)}
              catColour={(id) => (id && catById.get(id) ? colour(catById.get(id)!.colour) : "var(--quiet)")}
            />
          ) : (
            <ByDay
              days={time.days}
              today={today}
              month={period === "month"}
              order={categories.slice().sort((a, b) => a.order - b.order).map((c) => c.id)}
              catColour={(id) => (id && catById.get(id) ? colour(catById.get(id)!.colour) : "var(--quiet)")}
            />
          )}

          <HabitHistory
            habits={habits.filter((h) => !h.archived).sort((a, b) => a.order - b.order)}
            logs={logs}
            period={period}
            from={from}
            to={to}
            today={today}
            fillFor={(h) => (h.category && catById.get(h.category) ? colour(catById.get(h.category)!.colour) : "var(--text)")}
          />

          {aiOn && insights.noticed.length > 0 && (
            <section aria-label="Noticed" style={{ display: "flex", flexDirection: "column", gap: phone ? 8 : 12 }}>
              <span className="label" style={{ fontSize: 12, paddingBottom: phone ? 0 : 10, borderBottom: phone ? undefined : "1px solid var(--rule)" }}>Noticed</span>
              {insights.noticed.map((n, i) => (
                <p key={i} className="serif" style={{ margin: 0, fontSize: phone ? 17 : 19, lineHeight: 1.35, fontStyle: phone && study ? "italic" : undefined }}>{n}</p>
              ))}
            </section>
          )}
        </aside>
      </main>

      {aiOn && (
        <form
          className="addbar"
          style={{ alignSelf: "flex-end", width: "min(100%, 560px)" }}
          onSubmit={(e) => {
            e.preventDefault();
            const q = String(new FormData(e.currentTarget).get("q") ?? "").trim();
            if (q) navigate(`/chat?q=${encodeURIComponent(q)}`);
          }}
        >
          <label className="sr-only" htmlFor="review-ask">Ask about your time</label>
          <input id="review-ask" name="q" type="text" placeholder={askExample} autoComplete="off" />
          <button type="submit" className="round-btn" aria-label="Ask">
            <IconArrowRight size={18} />
          </button>
        </form>
      )}
    </AppShell>
  );
}

function Segmented({ label, value, options, onChange, small }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void; small?: boolean }) {
  return (
    <div role="group" aria-label={label} style={{ display: "flex", padding: 3, borderRadius: 999, border: "1px solid var(--border)" }}>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          style={{
            fontSize: small ? 13 : 14, height: small ? 34 : 36, padding: small ? "0 12px" : "0 16px", borderRadius: 999, border: "none", cursor: "pointer",
            background: value === v ? "var(--text)" : "transparent", color: value === v ? "var(--ground)" : "var(--quiet)",
          }}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** Solid bar for actual time with a tick for the planned amount. */
function Bar({ actual, planned, colour, pct, height, faint }: { actual: number; planned: number; colour: string; pct: (m: number) => string; height: number; faint?: boolean }) {
  return (
    <div
      role="img"
      aria-label={`${formatDuration(actual)} spent, ${formatDuration(planned)} planned`}
      style={{ position: "relative", height, borderRadius: height / 2, background: "var(--rule)" }}
    >
      <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: pct(actual), borderRadius: height / 2, background: colour, opacity: faint ? 0.8 : undefined }} />
      {planned > 0 && (
        <div style={{ position: "absolute", left: `calc(${pct(planned)} - 1px)`, top: -4, width: 2, height: height + 8, background: "var(--text)" }} />
      )}
    </div>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <span className="label" style={{ fontSize: 12, paddingBottom: 10, borderBottom: "1px solid var(--rule)", display: "block" }}>
      {children}
    </span>
  );
}

/** Hours per day stacked by category; future days show their plan as a dashed outline. */
function ByDay({
  days, today, month, order, catColour,
}: {
  days: { date: DateStr; planned: TimeBlock[]; actual: TimeBlock[] }[];
  today: DateStr;
  month: boolean;
  order: string[];
  catColour: (id: string | null) => string;
}) {
  const H = 170;
  const data = days.map((d) => {
    const rows = totals([], d.actual, "category").sort((a, b) => rank(order, a.key) - rank(order, b.key));
    return { date: d.date, rows, actual: sumMinutes(d.actual), planned: sumMinutes(d.planned) };
  });
  const max = Math.max(60, ...data.map((d) => Math.max(d.actual, d.date > today ? d.planned : 0)));
  const px = (m: number) => Math.round((m / max) * (H - 22));
  const h1 = (m: number) => {
    const h = Math.round((m / 60) * 2) / 2;
    return h % 1 ? h.toFixed(1) : String(h);
  };
  const gap = month ? 3 : 10;
  const label = data.map((d) => `${dayName(d.date, true)} ${fromDateStr(d.date).getDate()}: ${h1(d.actual)} h`).join(", ");

  return (
    <section aria-label="Hours by day" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <SectionLabel>By day</SectionLabel>
      <div role="img" aria-label={`Hours per day: ${label}`} style={{ display: "grid", gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))`, gap, alignItems: "end", height: H }}>
        {data.map((d) => {
          const isFuture = d.date > today;
          return (
            <div key={d.date} style={{ display: "flex", flexDirection: "column", justifyContent: "flex-end", gap: 2, height: "100%", minWidth: 0 }}>
              {!month && d.actual > 0 && (
                <span className="tabular" style={{ fontSize: 12, textAlign: "center", color: d.date === today ? "var(--text)" : "var(--quiet)" }}>{h1(d.actual)}</span>
              )}
              {isFuture
                ? d.planned > 0 && (
                    <div style={{ height: px(d.planned), border: "1px dashed var(--border)", borderBottom: "none", borderRadius: "3px 3px 0 0" }} />
                  )
                : [...d.rows].reverse().map((r, i) => (
                    <div key={r.key ?? "none"} style={{ height: Math.max(1, px(r.actual)), background: catColour(r.key), borderRadius: i === 0 ? "3px 3px 0 0" : undefined }} />
                  ))}
            </div>
          );
        })}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))`, gap, borderTop: "1px solid var(--rule)", paddingTop: 8, fontSize: 12, color: "var(--quiet)", textAlign: "center" }}>
        {data.map((d) => {
          const n = fromDateStr(d.date).getDate();
          const show = !month || n === 1 || fromDateStr(d.date).getDay() === 1;
          return (
            <span key={d.date} className="tabular" style={{ color: d.date === today ? "var(--text)" : undefined, fontWeight: d.date === today ? 500 : undefined, overflow: "visible", whiteSpace: "nowrap" }}>
              {show ? (month ? n : dayName(d.date, true)) : ""}
            </span>
          );
        })}
      </div>
    </section>
  );
}

function rank(order: string[], key: string | null): number {
  const i = key ? order.indexOf(key) : -1;
  return i < 0 ? 999 : i;
}

/**
 * The day's blocks, in order, for the Day view. Unconfirmed tasks show hatched and don't count.
 * A task or meeting opens its panel or sheet to correct how it went; "Review this day" opens the
 * full daily review for that date.
 */
function DayBlocks({ date, today, blocks, catColour }: { date: DateStr; today: DateStr; blocks: TimeBlock[]; catColour: (id: string | null) => string }) {
  const { openTask, openMeeting } = useUI();
  const list = blocks.filter((b) => !b.skipped && b.end > b.start);
  const open = (b: TimeBlock) => {
    if (b.task) openTask(b.task);
    else if (b.kind === "event" && b.ref) openMeeting({ id: b.ref.split("@")[0]!, date });
  };
  return (
    <section aria-label="Through the day" style={{ display: "flex", flexDirection: "column" }}>
      <SectionLabel>Through the day</SectionLabel>
      {list.length === 0 && <p className="quiet" style={{ margin: 0, padding: "10px 0" }}>Nothing recorded.</p>}
      {list.map((b) => {
        const clickable = !!b.task || b.kind === "event";
        return (
          <div
            key={b.id}
            onClick={clickable ? () => open(b) : undefined}
            style={{
              display: "grid", gridTemplateColumns: "92px minmax(0, 1fr) auto", alignItems: "center", gap: 12, padding: "10px 0",
              borderBottom: "1px solid var(--rule)", cursor: clickable ? "pointer" : undefined, color: b.unconfirmed ? "var(--quiet)" : undefined,
            }}
          >
            <span className="quiet tabular" style={{ fontSize: 13 }}>
              {formatTime(timeFromMinutes(b.start))}–{formatTime(timeFromMinutes(b.end))}
            </span>
            <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              <span
                className="dot sm"
                style={
                  b.unconfirmed
                    ? { background: "transparent", backgroundImage: `repeating-linear-gradient(135deg, transparent 0 2px, ${catColour(b.category)} 2px 3px)` }
                    : { background: catColour(b.category) }
                }
              />
              <span className="serif" style={{ fontSize: 17, overflowWrap: "anywhere" }}>{b.title || "Untitled"}</span>
            </span>
            <span className="quiet tabular" style={{ fontSize: 13 }}>{b.unconfirmed ? "not confirmed" : formatDuration(b.end - b.start)}</span>
          </div>
        );
      })}
      {date <= today && (
        <Link href={`/close?date=${date}`} className="quiet" style={{ fontSize: 14, padding: "12px 0", minHeight: 44, display: "flex", alignItems: "center" }}>
          Review this day
        </Link>
      )}
    </section>
  );
}

function HabitHistory({
  habits, logs, period, from, to, today, fillFor,
}: {
  habits: Habit[];
  logs: HabitLog[];
  period: Period;
  from: DateStr;
  to: DateStr;
  today: DateStr;
  fillFor: (h: Habit) => string;
}) {
  const { study } = useTheme();
  const phone = useIsPhone();
  if (!habits.length) return null;

  const days: DateStr[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const elapsed = days.filter((d) => d <= today);

  const detail = (h: Habit): string => {
    if (elapsed.length && elapsed.every((d) => isPausedOn(h, d) && dayState(h, logs, d, today) === "paused")) return "paused";
    if (h.kind === "duration") {
      // Takes time: the minutes in the period, then days met against days scheduled.
      const total = elapsed.reduce((s, d) => s + minutesOn(logs, h.id, d), 0);
      const met = elapsed.filter((d) => dayState(h, logs, d, today) === "met").length;
      const sched = elapsed.filter((d) => isScheduledOn(h, d)).length;
      const days = h.schedule.type === "per_week" ? `${met} ${met === 1 ? "day" : "days"}` : `${met} of ${sched}`;
      return total > 0 ? `${formatDuration(total)} · ${days}` : "nothing yet";
    }
    if (h.kind === "counter" && h.target > 1) {
      const counted = elapsed.filter((d) => !isPausedOn(h, d) || countOn(logs, h.id, d) > 0);
      const n = counted.length ? counted.reduce((s, d) => s + countOn(logs, h.id, d), 0) / counted.length : 0;
      return `${n.toFixed(1).replace(/\.0$/, "")} a day`;
    }
    if (h.kind === "slots") {
      const sched = elapsed.filter((d) => isScheduledOn(h, d));
      const asked = sched.reduce((s, d) => s + habitOn(h, d).slots.length, 0);
      const got = sched.reduce((s, d) => s + Math.min(slotsLogged(logs, h.id, d).size, habitOn(h, d).slots.length), 0);
      return study ? `${numberWord(got)} of ${numberWord(asked)}` : `${got} of ${asked}`;
    }
    const met = elapsed.filter((d) => dayState(h, logs, d, today) === "met").length;
    if (h.schedule.type === "per_week") {
      return period === "month" ? `${met} ${met === 1 ? "day" : "days"}` : study ? `${numberWord(met)} of ${numberWord(weekTarget(h, from).times)} a week` : `${met} of ${weekTarget(h, from).times} a week`;
    }
    const s = streak(h, logs, today);
    if (s > 1 && to >= today) return study ? `${numberWord(s)} days running` : `${s}-day streak`;
    const sched = elapsed.filter((d) => isScheduledOn(h, d)).length;
    return study ? `${numberWord(met)} of ${numberWord(sched)}` : `${met} of ${sched}`;
  };

  return (
    <section aria-label="Habits" style={{ display: "flex", flexDirection: "column" }}>
      <span className="label" style={{ fontSize: 12, paddingBottom: phone ? 6 : 10, borderBottom: "1px solid var(--rule)" }}>Habits</span>
      {habits.map((h) => {
        const fill = fillFor(h);
        return (
          <div
            key={h.id}
            style={{
              display: "grid",
              gridTemplateColumns: period === "month" ? "110px minmax(0, 1fr)" : phone ? "minmax(0, 1fr) auto" : "110px minmax(0, 1fr) 120px",
              alignItems: "center",
              gap: 12,
              padding: "10px 0",
              minHeight: 40,
              borderBottom: "1px solid var(--rule)",
            }}
          >
            <Link href={`/habits/${h.id}`} className="serif" style={{ fontSize: phone ? 18 : 19, textDecoration: "none", color: "inherit" }}>{h.name}</Link>
            {period === "month" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start" }}>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 10px)", gap: 6 }} aria-hidden="true">
                  {monthCells(h, logs, from, today).map((c, i) => (c ? <Dot key={c.date} state={c.state} fill={fill} /> : <span key={`pad-${i}`} />))}
                </div>
                <span className="quiet" style={{ fontSize: 13 }}>{detail(h)}</span>
              </div>
            ) : (
              <>
                {!phone && (
                  <span style={{ display: "flex", gap: 8 }} aria-hidden="true">
                    {days.map((d) => <Dot key={d} state={dayState(h, logs, d, today)} fill={fill} />)}
                  </span>
                )}
                <span className="quiet" style={{ fontSize: 13, textAlign: "right" }}>{detail(h)}</span>
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}

function Dot({ state, fill }: { state: DayState; fill: string }) {
  const base = { width: 10, height: 10, borderRadius: "50%", display: "block", flex: "none" } as const;
  if (state === "met") return <span style={{ ...base, background: fill }} />;
  if (state === "partly") return <span style={{ ...base, border: `1.5px solid ${fill}` }} />;
  if (state === "missed") return <span style={{ ...base, border: "1.5px solid var(--open-ring)" }} />;
  if (state === "paused") return <span style={{ width: 10, height: 10, display: "flex", alignItems: "center", flex: "none" }}><span style={{ width: 10, height: 1.5, background: "var(--open-ring)" }} /></span>;
  if (state === "off") return <span style={{ ...base, border: "1px solid var(--rule)" }} />;
  return <span style={{ ...base, border: "1px dashed var(--border)" }} />;
}

