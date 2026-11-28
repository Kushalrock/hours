// Category detail: a category's projects, tasks without a project, upcoming meetings, time this week
// and its settings (name, colour, calendars, sync, working hours, quiet weekends, archive).

import { useEffect, useState } from "react";
import { Link, useParams } from "wouter";
import { addDays, mondayOf, toDateStr, type Calendar, type Category, type CalendarEvent, type SyncMode, type TriState } from "@hours/shared";
import { AppShell } from "../components/AppShell.tsx";
import { AddBar } from "../components/AddBar.tsx";
import { BackLink, SectionLabel, SettingRow, Switch, TaskLine, TriToggle, focusAddBar } from "../components/OrgParts.tsx";
import { IconClose } from "../components/icons.tsx";
import { EditableTitle } from "../components/EditableTitle.tsx";
import { LinkScopeChoice } from "../components/LinkScopeChoice.tsx";
import { NewProjectForm, ProjectRow } from "./Projects.tsx";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { settings } from "../data/actions.ts";
import { eventCategory } from "../data/day.ts";
import {
  CATEGORY_PALETTE, WEEKDAY_SHORT, archiveCategory, calendarLabel, cap, categoryCalendar, categoryCalendars, categoryEntries,
  categorySyncs, compareWhen, entryMinutes, entryProject, isPlanned, eventProject, eventWhen, hoursLabel, lastWeeks, linkMeeting, linkScopes, plural, projectSummary,
  projectsIn, setCalendarCategory, spell, taskDestination, updateCategory, upcomingEvents, weekTotals, workingHoursLabel,
} from "../data/projects.ts";
import { store, useAll, useRecord } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";

export function CategoryDetailScreen() {
  const { id = "" } = useParams<{ id: string }>();
  const category = useRecord("category", id);
  const { now } = useUI();
  const { colour, study } = useTheme();
  const phone = useIsPhone();
  const day = toDateStr(now);
  const tasks = useAll("task");
  useAll("project");
  useAll("time_entry");
  useAll("event");
  useAll("meeting_link");
  useAll("calendar");
  useAll("settings");
  const [newProject, setNewProject] = useState(false);

  if (!category) {
    return (
      <AppShell>
        <BackLink />
        <p className="quiet">This category is not here. It may have been removed on another device.</p>
      </AppShell>
    );
  }

  const c = colour(category.colour);
  // Read projects directly so an archived category still lists its own projects here.
  const projects = store.all("project").filter((p) => p.category === category.id && !p.archived).sort((a, b) => a.order - b.order);
  const summaries = projects.map((p) => projectSummary(p, day, now));
  const loose = tasks.filter((t) => t.category === category.id && !t.project && !t.completed_at).sort(compareWhen);
  const meetings = upcomingEvents(day, 14).filter((e) => eventCategory(e) === category.id);
  const monday = mondayOf(day);
  const weekEnd = addDays(monday, 7);
  const meetingsThisWeek = store
    .all("event")
    .filter((e) => e.date >= monday && e.date < weekEnd && !e.all_day && eventCategory(e) === category.id).length;

  // Time this week, split by project.
  const entries = categoryEntries(category.id);
  const week = weekTotals(entries, monday, now);
  const weeks = lastWeeks(entries, day, 4, now);
  const taskMap = store.map("task");
  const byProject = new Map<string | null, number>();
  for (const e of entries) {
    if (isPlanned(e)) continue;
    const d = toDateStr(new Date(e.start));
    if (d < monday || d >= weekEnd) continue;
    const pid = entryProject(e, taskMap);
    byProject.set(pid, (byProject.get(pid) ?? 0) + entryMinutes(e, now));
  }
  const split = [...byProject.entries()]
    .filter(([, m]) => m > 0)
    .map(([pid, m]) => ({ name: pid ? (store.get("project", pid)?.name ?? "Other") : "No project", minutes: m, project: pid }))
    .sort((a, b) => b.minutes - a.minutes);
  const splitTotal = split.reduce((s, x) => s + x.minutes, 0);
  const top = split.find((s) => s.project);

  // Sentence: hours across projects and meetings, and which project took the most.
  const h = Math.round(week.actual / 60);
  const hoursPart = week.actual <= 0 ? "No hours logged this week" : h >= 1 ? `${cap(spell(h))} ${plural(h, "hour")} this week` : "Under an hour this week";
  const across = [
    summaries.length ? `${spell(summaries.length)} ${plural(summaries.length, "project")}` : null,
    meetingsThisWeek ? `${spell(meetingsThisWeek)} ${plural(meetingsThisWeek, "meeting")}` : null,
  ].filter(Boolean);
  const share = top && splitTotal ? top.minutes / splitTotal : 0;

  const syncs = categorySyncs(category);
  const cal = categoryCalendar(category);
  const dest = taskDestination(syncs, cal);

  return (
    <AppShell
      footer={
        <footer style={{ paddingTop: phone ? 0 : "1.5rem", borderTop: phone ? undefined : study ? "3px double var(--border)" : "1px solid var(--rule)", marginTop: phone ? "auto" : undefined }}>
          <div style={{ maxWidth: 620 }}>
            <AddBar voice={phone} entry={phone ? "quick_add" : "add_bar"} place={{ category: category.id }} placeholder={`Add a ${category.name} task…`} />
          </div>
        </footer>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: phone ? 20 : "2.25rem", flexGrow: 1 }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12, marginTop: phone ? -8 : "-1.5rem" }}>
          <BackLink />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" className="pill" aria-pressed={newProject} onClick={() => setNewProject((n) => !n)} style={{ height: 40 }}>
              New project in {category.name}
            </button>
            <button type="button" className="pill active" onClick={focusAddBar} style={{ height: 40 }}>Add task</button>
          </div>
        </div>

        <section style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
          <p style={{ margin: 0, fontSize: study ? 13 : phone ? 13 : 15, color: "var(--quiet)", letterSpacing: study ? "0.12em" : undefined, textTransform: study ? "uppercase" : undefined }}>
            Category  ·  <span title={dest.long}>{dest.calendar ? `timed tasks ${dest.short}` : "tasks stay in Hours"}</span>
            {category.archived ? "  ·  archived" : ""}
          </p>
          <EditableTitle
            value={category.name}
            label="category"
            onSave={(name) => updateCategory(category.id, { name })}
            before={<span aria-hidden="true" style={{ width: phone ? 20 : 34, height: phone ? 20 : 34, borderRadius: "50%", background: c, flex: "none" }} />}
            style={{ display: "flex", alignItems: "center", gap: phone ? 14 : 22, fontSize: phone ? 44 : study ? "clamp(3.5rem, 6.4vw, 5.5rem)" : "clamp(3.5rem, 6.4vw, 5.5rem)", fontWeight: 300, lineHeight: 1, letterSpacing: study ? "-0.02em" : "-0.04em", overflowWrap: "anywhere" }}
          />
          <p className="serif" style={{ margin: 0, fontSize: phone ? 18 : study ? 26 : 26, fontWeight: 300, lineHeight: 1.3, letterSpacing: "-0.01em", maxWidth: "50ch", color: "var(--text)" }}>
            {hoursPart}
            {week.actual > 0 && across.length ? ` across ${across.join(" and ")}` : ""}.
            {top && week.actual > 0 && (
              <>
                {" "}The{" "}
                {study ? <em style={{ color: c }}>{top.name}</em> : <span style={{ color: c, fontWeight: 400 }}>{top.name}</span>}{" "}
                {share > 0.5 ? "took more than half." : "took the most."}
              </>
            )}
          </p>
        </section>

        <main style={{ display: "flex", flexWrap: "wrap", gap: phone ? 32 : "4rem", alignItems: "flex-start" }}>
          <div style={{ flex: "999 1 600px", minWidth: 0, display: "flex", flexDirection: "column", gap: "2.25rem" }}>
            <section aria-label={`Projects in ${category.name}`} style={{ display: "flex", flexDirection: "column" }}>
              <SectionLabel>Projects  ·  {summaries.length}</SectionLabel>
              {newProject && <NewProjectForm categories={[category]} fixedCategory={category.id} onDone={() => setNewProject(false)} />}
              {summaries.map((s) => (
                <ProjectRow key={s.project.id} summary={s} day={day} colour={c} showOpen={false} />
              ))}
              {!summaries.length && <p className="quiet" style={{ margin: 0, padding: "14px 0", borderTop: "1px solid var(--rule)", fontSize: 14 }}>No projects yet.</p>}
              <div style={{ borderTop: "1px solid var(--rule)" }} />
            </section>

            <section aria-label="Tasks without a project" style={{ display: "flex", flexDirection: "column" }}>
              <SectionLabel>{category.name} tasks without a project  ·  {loose.length}</SectionLabel>
              {loose.map((t, i) => (
                <TaskLine key={t.id} task={t} day={day} size={study ? 20 : 19} last={i === loose.length - 1} />
              ))}
              {!loose.length && <p className="quiet" style={{ margin: 0, padding: "14px 0", borderTop: "1px solid var(--rule)", fontSize: 14 }}>None. Every {category.name} task belongs to a project.</p>}
            </section>

            <section aria-label="Upcoming meetings" style={{ display: "flex", flexDirection: "column" }}>
              <SectionLabel>Coming up on the {category.name} calendars</SectionLabel>
              {meetings.slice(0, 10).map((e, i, arr) => (
                <MeetingRow key={e.id} event={e} day={day} category={category} last={i === arr.length - 1} />
              ))}
              {!meetings.length && <p className="quiet" style={{ margin: 0, padding: "14px 0", borderTop: "1px solid var(--rule)", fontSize: 14 }}>No meetings in the next two weeks.</p>}
            </section>
          </div>

          <aside style={{ flex: "1 1 380px", minWidth: 0, display: "flex", flexDirection: "column", gap: "2.25rem" }}>
            <section aria-label="Time this week" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", paddingBottom: 8, borderBottom: "1px solid var(--rule)" }}>
                <span className="label">This week</span>
                <span style={{ fontSize: 14 }}>
                  <span className="serif" style={{ fontSize: 28, fontWeight: 300 }}>{hoursLabel(week.actual)}</span>{" "}
                  {week.planned > 0 && <span style={{ color: "var(--quiet)" }}>of {hoursLabel(week.planned)} planned</span>}
                </span>
              </div>
              {split.length > 0 && (
                <>
                  <div
                    role="img"
                    aria-label={split.map((s) => `${s.name} ${hoursLabel(s.minutes)}`).join(", ")}
                    style={{ display: "flex", height: 12, borderRadius: 6, overflow: "hidden", gap: 2 }}
                  >
                    {split.map((s, i) => (
                      <span key={s.project ?? "none"} style={{ width: `${(s.minutes / splitTotal) * 100}%`, background: c, opacity: shade(i) }} />
                    ))}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 14 }}>
                    {split.map((s, i) => (
                      <div key={s.project ?? "none"} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                        <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                          <span style={{ width: 10, height: 10, borderRadius: 2, background: c, opacity: shade(i), flex: "none" }} />
                          {s.project ? <Link href={`/projects/${s.project}`} style={{ color: "inherit", textDecoration: "none" }}>{s.name}</Link> : s.name}
                        </span>
                        <span>{hoursLabel(s.minutes)}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
              <span className={study ? "serif" : undefined} style={{ fontSize: study ? 15 : 13, color: "var(--quiet)", fontStyle: study ? "italic" : undefined }}>
                {weeks.some((w) => w.minutes > 0)
                  ? `Last four weeks: ${weeks.slice(0, -1).map((w) => Math.round(w.minutes / 60)).join(", ")} and ${Math.round(weeks[weeks.length - 1]!.minutes / 60)} hours`
                  : "No time logged in the last four weeks."}
              </span>
            </section>

            <CategorySettings category={category} />
          </aside>
        </main>
      </div>
    </AppShell>
  );
}

/** Opacity steps for the time split: the biggest share solid, the rest lighter. */
const shade = (i: number) => [1, 0.55, 0.3, 0.2][i] ?? 0.15;

function MeetingRow({ event: e, day, category, last }: { event: CalendarEvent; day: string; category: Category; last: boolean }) {
  const phone = useIsPhone();
  const { colour } = useTheme();
  const [picking, setPicking] = useState(false);
  // A project chosen for a meeting that could be linked more widely, waiting for the scope choice.
  const [pending, setPending] = useState<string | null>(null);
  const project = eventProject(e);
  const options = projectsIn(category.id);
  const pendingName = pending ? options.find((p) => p.id === pending)?.name : undefined;
  return (
    <>
    <div
      style={{
        display: "grid",
        gridTemplateColumns: phone ? "minmax(0, 1fr)" : "150px minmax(0, 1fr) 180px",
        gap: phone ? 2 : 16,
        alignItems: "center",
        minHeight: 48,
        padding: phone ? "8px 0" : undefined,
        borderTop: "1px solid var(--rule)",
        borderBottom: last ? "1px solid var(--rule)" : undefined,
      }}
    >
      <span style={{ fontSize: phone ? 13 : 14, color: "var(--quiet)" }}>{eventWhen(e, day)}</span>
      <span style={{ fontSize: 18, overflowWrap: "anywhere" }}>{e.title}</span>
      <span style={{ textAlign: phone ? "left" : "right", fontSize: 13 }}>
        {project ? (
          <Link href={`/projects/${project.id}`} style={{ color: "var(--quiet)", textDecoration: "none" }}>{project.name}</Link>
        ) : picking && options.length ? (
          <select
            className="input"
            autoFocus
            aria-label={`Link ${e.title} to a project`}
            defaultValue=""
            onChange={(ev) => {
              const pid = ev.target.value;
              if (pid && linkScopes(e).length > 1) setPending(pid);
              else if (pid) linkMeeting(e, pid);
              setPicking(false);
            }}
            onBlur={() => setPicking(false)}
            style={{ height: 36, fontSize: 13 }}
          >
            <option value="" disabled>Choose a project</option>
            {options.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        ) : pendingName ? (
          <span style={{ color: "var(--quiet)" }}>To {pendingName}…</span>
        ) : options.length ? (
          <button type="button" onClick={() => setPicking(true)} style={{ border: "none", background: "transparent", padding: 0, minHeight: 44, color: colour(category.colour), fontSize: 13, cursor: "pointer" }}>
            Link to a project
          </button>
        ) : null}
      </span>
    </div>
    {pending && pendingName && !project && (
      <LinkScopeChoice
        event={e}
        target={`Link to ${pendingName}`}
        onLink={(scope) => {
          linkMeeting(e, pending, scope);
          setPending(null);
        }}
        onCancel={() => setPending(null)}
      />
    )}
    </>
  );
}

const SYNC_MODE_LABEL: Record<SyncMode, string> = {
  two_way: "Two-way",
  to_google: "To Google",
  from_google: "From Google",
  off: "Not synced",
};

// Monday-first order for working-day buttons.
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

function CategorySettings({ category }: { category: Category }) {
  const { colour, tokens } = useTheme();
  const [name, setName] = useState(category.name);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [calError, setCalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setName(category.name), [category.name]);
  const set = (fields: Partial<Category>) => updateCategory(category.id, fields);

  const linked = categoryCalendars(category.id);
  const others = store.all("calendar").filter((cal) => cal.category !== category.id).sort((a, b) => a.name.localeCompare(b.name));
  const wh = category.working_hours;
  const userSync = settings().sync_new_tasks;
  const palette = CATEGORY_PALETTE.includes(category.colour) ? CATEGORY_PALETTE : [category.colour, ...CATEGORY_PALETTE];

  const relink = async (cal: Calendar, to: string | null) => {
    setBusy(true);
    setCalError(null);
    try {
      await setCalendarCategory(cal, to);
    } catch {
      setCalError("Could not change the calendar. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Category settings" style={{ display: "flex", flexDirection: "column" }}>
      <SectionLabel ruled>Settings for {category.name}</SectionLabel>

      <SettingRow label="Name">
        <input
          className="input"
          aria-label="Category name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => (name.trim() ? name.trim() !== category.name && set({ name: name.trim() }) : setName(category.name))}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          style={{ width: 200, height: 40 }}
        />
      </SettingRow>

      <SettingRow label="Colour" hint="Used on names, dots and the day line">
        <span role="radiogroup" aria-label="Colour" style={{ display: "flex", flexWrap: "wrap", alignItems: "center" }}>
          {palette.map((p) => {
            const selected = p === category.colour;
            return (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={p === "work" ? "Theme colour one" : p === "personal" ? "Theme colour two" : `Colour ${p}`}
                onClick={() => set({ colour: p })}
                style={{ width: 36, height: 44, border: "none", background: "transparent", padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
              >
                <span
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: "50%",
                    background: colour(p),
                    boxShadow: selected ? "0 0 0 2px var(--ground), 0 0 0 3px var(--text)" : undefined,
                  }}
                />
              </button>
            );
          })}
          <label style={{ position: "relative", width: 36, height: 44, display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }} title="Custom colour">
            <span className="sr-only">Custom colour</span>
            <span aria-hidden="true" style={{ width: 22, height: 22, borderRadius: "50%", border: "1.5px dashed var(--quiet)" }} />
            <input
              type="color"
              value={/^#[0-9a-f]{6}$/i.test(category.colour) ? category.colour : colour(category.colour).slice(0, 7) || tokens.quiet}
              onChange={(e) => set({ colour: e.target.value })}
              style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer" }}
            />
          </label>
        </span>
      </SettingRow>

      <div style={{ display: "flex", flexDirection: "column", padding: "10px 0", borderBottom: "1px solid var(--rule)" }}>
        <span style={{ fontSize: 16 }}>Calendars</span>
        <span style={{ fontSize: 12, color: "var(--quiet)", paddingBottom: 6 }}>Events on these take {category.name}’s colour. Timed tasks go to the default.</span>
        {linked.map((cal) => {
          const isDefault = category.default_calendar === cal.id;
          const canDefault = cal.sync_mode === "two_way" || cal.sync_mode === "to_google";
          return (
            <div key={cal.id} style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8, minHeight: 44 }}>
              <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                <span style={{ fontSize: 15 }}>{calendarLabel(cal.id)}</span>
                <span style={{ fontSize: 12, color: "var(--quiet)" }}>{SYNC_MODE_LABEL[cal.sync_mode]}{isDefault ? "  ·  default for tasks" : ""}</span>
              </span>
              <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                {!isDefault && canDefault && (
                  <button type="button" className="link-btn" onClick={() => set({ default_calendar: cal.id })} style={{ minHeight: 44, fontSize: 13 }}>
                    Make default
                  </button>
                )}
                <button type="button" className="icon-btn" aria-label={`Unlink ${cal.name}`} disabled={busy} onClick={() => void relink(cal, null)} style={{ color: "var(--quiet)" }}>
                  <IconClose size={16} />
                </button>
              </span>
            </div>
          );
        })}
        {!linked.length && <span style={{ fontSize: 14, color: "var(--quiet)", padding: "6px 0" }}>No calendars linked yet.</span>}
        {linked.length > 0 && !linked.some((cal) => cal.id === category.default_calendar && (cal.sync_mode === "two_way" || cal.sync_mode === "to_google")) && (
          <span style={{ fontSize: 12, color: "var(--quiet)", padding: "4px 0" }}>
            No default yet. Tasks use your account default until one of these is Two-way or To Google and set as default.
          </span>
        )}
        {others.length > 0 && (
          <select
            className="input"
            aria-label="Link a calendar"
            value=""
            disabled={busy}
            onChange={(e) => {
              const cal = others.find((o) => o.id === e.target.value);
              if (cal) void relink(cal, category.id);
            }}
            style={{ height: 40, marginTop: 8, fontSize: 14 }}
          >
            <option value="">Link a calendar…</option>
            {others.map((cal) => {
              const owner = cal.category ? store.get("category", cal.category) : undefined;
              return (
                <option key={cal.id} value={cal.id}>
                  {calendarLabel(cal.id)}{owner ? ` (now in ${owner.name})` : ""}
                </option>
              );
            })}
          </select>
        )}
        {calError && <span role="status" style={{ fontSize: 13, color: "var(--quiet)", paddingTop: 6 }}>{calError}</span>}
      </div>

      <SettingRow label="Put timed tasks on the calendar">
        <TriToggle
          label="Put timed tasks on the calendar"
          value={category.sync_tasks}
          onChange={(v: TriState) => set({ sync_tasks: v })}
          inheritLabel={`As account (${userSync ? "on" : "off"})`}
        />
      </SettingRow>

      <div style={{ display: "flex", flexDirection: "column", borderBottom: "1px solid var(--rule)", padding: "6px 0" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, minHeight: 44 }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 16 }}>Working hours</span>
            <span style={{ fontSize: 12, color: "var(--quiet)" }}>
              {wh ? `The assistant only plans ${category.name} inside these  ·  ${workingHoursLabel(wh.days, wh.start, wh.end)}` : "Any time of day"}
            </span>
          </div>
          <Switch
            on={!!wh}
            label="Working hours"
            onChange={(on) => set({ working_hours: on ? { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" } : null })}
          />
        </div>
        {wh && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, paddingBottom: 8 }}>
            {WEEK_ORDER.map((d) => {
              const on = wh.days.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  className="pill"
                  aria-pressed={on}
                  aria-label={WEEKDAY_SHORT[d]}
                  onClick={() => set({ working_hours: { ...wh, days: on ? wh.days.filter((x) => x !== d) : [...wh.days, d].sort() } })}
                  style={{ height: 36, padding: "0 10px", minWidth: 44, justifyContent: "center", fontSize: 13 }}
                >
                  {WEEKDAY_SHORT[d]!.slice(0, 2)}
                </button>
              );
            })}
            <span style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: 4 }}>
              <input className="input" type="time" aria-label="Start" value={wh.start} onChange={(e) => e.target.value && set({ working_hours: { ...wh, start: e.target.value } })} style={{ width: 118, height: 40 }} />
              <span className="quiet">to</span>
              <input className="input" type="time" aria-label="End" value={wh.end} onChange={(e) => e.target.value && set({ working_hours: { ...wh, end: e.target.value } })} style={{ width: 118, height: 40 }} />
            </span>
          </div>
        )}
      </div>

      <SettingRow label="Quiet on weekends" hint={`Hide ${category.name} from Today on Sat and Sun`}>
        <Switch on={category.quiet_weekends} label="Quiet on weekends" onChange={(on) => set({ quiet_weekends: on })} />
      </SettingRow>

      {confirmArchive ? (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, paddingTop: 14 }}>
          <span style={{ fontSize: 14, color: "var(--quiet)", flex: "1 1 200px" }}>
            Archive {category.name}? Its projects and tasks stay; they show under No category until you restore it.
          </span>
          <button type="button" className="btn" onClick={() => setConfirmArchive(false)}>Cancel</button>
          <button type="button" className="btn primary" onClick={() => { archiveCategory(category.id); setConfirmArchive(false); }}>Archive</button>
        </div>
      ) : category.archived ? (
        <button type="button" className="link-btn" onClick={() => archiveCategory(category.id, false)} style={{ alignSelf: "flex-start", minHeight: 44, fontSize: 14 }}>
          Restore this category
        </button>
      ) : (
        <button type="button" className="link-btn" onClick={() => setConfirmArchive(true)} style={{ alignSelf: "flex-start", minHeight: 44, fontSize: 14, textDecoration: "none", paddingTop: 14 }}>
          Archive this category…
        </button>
      )}
    </section>
  );
}
