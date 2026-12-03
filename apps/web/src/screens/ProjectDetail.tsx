// Project detail: the project's tasks grouped by when, linked meetings, hours, notes and settings.
// Tasks added from the bar at the bottom land in this project. A finished project opens read-only,
// with Reopen.

import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "wouter";
import { mondayOf, toDateStr, type CalendarEvent, type Project, type Task, type TriState } from "@hours/shared";
import { AppShell } from "../components/AppShell.tsx";
import { AddBar } from "../components/AddBar.tsx";
import { BackLink, SectionLabel, SettingRow, TaskLine, TriToggle, focusAddBar } from "../components/OrgParts.tsx";
import { IconClose } from "../components/icons.tsx";
import { EditableTitle } from "../components/EditableTitle.tsx";
import { LinkScopeChoice } from "../components/LinkScopeChoice.tsx";
import { FinishProjectDialog } from "../components/FinishProject.tsx";
import { useIsPhone, useUI } from "../app/ui.tsx";
import {
  WHEN_LABEL, cadenceLabel, calendarLabel, cap, categoryCalendar, categorySyncs, compareWhen, count, eventSort,
  eventWhen, hoursLabel, isLinked, lastWeeks, linkMeeting, linkScopes, lowerFirst, plural, projectCalendar, projectMeetings,
  projectSyncs, reopenProject, shortDate, sortedCategories, spell, taskCalendars, taskDestination, totalActual, unlinkMeeting, updateProject,
  upcomingEvents, weekTotals, whenGroup, type WhenGroup,
} from "../data/projects.ts";
import { useAll, useRecord } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";

const GROUPS: WhenGroup[] = ["today", "week", "later", "someday"];

export function ProjectDetailScreen() {
  const { id = "" } = useParams<{ id: string }>();
  const project = useRecord("project", id);
  const { now } = useUI();
  const { colour, study } = useTheme();
  const phone = useIsPhone();
  const day = toDateStr(now);
  const allTasks = useAll("task");
  useAll("time_entry");
  useAll("meeting_link");
  useAll("event");
  useAll("calendar");
  useAll("category");
  useAll("settings");
  const [editing, setEditing] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [finishing, setFinishing] = useState(false);

  if (!project) {
    return (
      <AppShell>
        <BackLink />
        <p className="quiet">This project is not here. It may have been removed on another device.</p>
      </AppShell>
    );
  }

  const category = project.category ? sortedCategories(true).find((c) => c.id === project.category) : undefined;
  const catColour = colour(category?.colour ?? null);
  const tasks = allTasks.filter((t) => t.project === project.id);
  const grouped = new Map<WhenGroup, Task[]>();
  for (const t of tasks) {
    const g = whenGroup(t, day);
    (grouped.get(g) ?? grouped.set(g, []).get(g)!).push(t);
  }
  for (const list of grouped.values()) list.sort(compareWhen);
  const done = (grouped.get("done") ?? []).sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""));
  const open = tasks.length - done.length;
  const next = GROUPS.flatMap((g) => grouped.get(g) ?? [])[0];

  // Hours are counted like Review: done tasks, linked meetings, review answers, timers and added work.
  const week = weekTotals({ project: project.id }, mondayOf(day), now);
  const weeks = lastWeeks({ project: project.id }, day, 4, now);
  const total = totalActual(project.id, undefined, now);

  // Summary sentence: open and done, what is next, and the hours this week against the plan so far.
  const hoursSentence = (() => {
    if (week.actual <= 0) {
      const ph = Math.round(week.planned / 60);
      return week.planned > 0 ? ` ${ph >= 1 ? `${cap(spell(ph))} ${plural(ph, "hour")}` : "Under an hour"} planned here this week.` : "";
    }
    const h = Math.round(week.actual / 60);
    const amount = h >= 1 ? `${cap(spell(h))} ${plural(h, "hour")}` : "Under an hour";
    let compare = "";
    if (week.plannedSoFar > 0) {
      const diff = Math.round((week.actual - week.plannedSoFar) / 60);
      compare = diff > 0 ? `, ${spell(diff)} more than planned` : diff < 0 ? `, ${spell(-diff)} fewer than planned` : ", as planned";
    }
    return ` ${amount} went here this week${compare}.`;
  })();

  const syncs = projectSyncs(project);
  const cal = projectCalendar(project);
  const dest = taskDestination(syncs, cal);
  const finished = project.archived;
  const finishedOn = project.finished_at ? shortDate(toDateStr(new Date(project.finished_at)), day) : null;
  const metaParts = [
    finished ? (finishedOn ? `finished ${finishedOn}` : "finished") : dest.calendar ? `timed tasks ${dest.short}` : "tasks stay in Hours",
    project.due_date && !finished ? `due ${shortDate(project.due_date, day)}` : null,
  ].filter(Boolean) as string[];

  return (
    <AppShell
      footer={
        finished ? undefined : (
          <footer style={{ paddingTop: phone ? 0 : "1.5rem", borderTop: phone ? undefined : study ? "3px double var(--border)" : "1px solid var(--rule)", marginTop: phone ? "auto" : undefined }}>
            <div style={{ maxWidth: 620 }}>
              <AddBar voice={phone} entry={phone ? "quick_add" : "add_bar"} place={{ project: project.id }} placeholder={`Add a task to ${project.name}…`} />
            </div>
          </footer>
        )
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: phone ? 20 : "2.25rem", flexGrow: 1 }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12, marginTop: phone ? -8 : "-1.5rem" }}>
          <BackLink />
          {finished ? (
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="pill active" onClick={() => reopenProject(project.id)} style={{ height: 40 }}>Reopen</button>
            </div>
          ) : (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <button type="button" className="pill" aria-pressed={editing} onClick={() => setEditing((e) => !e)} style={{ height: 40 }}>
                {editing ? "Close settings" : "Edit project"}
              </button>
              <button type="button" className="pill" onClick={() => setFinishing(true)} style={{ height: 40 }}>Finish</button>
              <button type="button" className="pill active" onClick={focusAddBar} style={{ height: 40 }}>Add task</button>
            </div>
          )}
        </div>
        {finishing && <FinishProjectDialog project={project} onClose={() => setFinishing(false)} />}

        <section style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
          <p
            style={{
              margin: 0,
              fontSize: study ? 13 : phone ? 13 : 15,
              color: "var(--quiet)",
              letterSpacing: study ? "0.12em" : undefined,
              textTransform: study ? "uppercase" : undefined,
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 8,
            }}
          >
            {category ? (
              <Link href={`/categories/${category.id}`} style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "inherit", textDecoration: "none", minHeight: 32 }}>
                <span className="dot" style={{ background: catColour }} />
                {category.name}
              </Link>
            ) : (
              <span>No category</span>
            )}
            {metaParts.map((m) => (
              <span key={m}>·  {m}</span>
            ))}
          </p>
          {finished ? (
            <h1 className="serif" style={{ margin: 0, fontSize: phone ? 40 : study ? "clamp(3.25rem, 6vw, 5rem)" : "clamp(3rem, 5.4vw, 4.75rem)", fontWeight: 300, lineHeight: 1, letterSpacing: study ? "-0.02em" : "-0.04em", overflowWrap: "anywhere" }}>
              {project.name}
            </h1>
          ) : (
            <EditableTitle
              value={project.name}
              label="project"
              onSave={(name) => updateProject(project.id, { name })}
              style={{ fontSize: phone ? 40 : study ? "clamp(3.25rem, 6vw, 5rem)" : "clamp(3rem, 5.4vw, 4.75rem)", fontWeight: 300, lineHeight: 1, letterSpacing: study ? "-0.02em" : "-0.04em", overflowWrap: "anywhere" }}
            />
          )}
          {finished && (
            <p className={study ? "serif" : undefined} style={{ margin: 0, fontSize: 15, color: "var(--quiet)", fontStyle: study ? "italic" : undefined, maxWidth: "60ch", lineHeight: 1.45 }}>
              {finishedOn ? `Finished on ${finishedOn}.` : "Finished."} Kept here as it was, read-only. Its hours stay in Review. Reopen it to work on it again.
            </p>
          )}
          <p className="serif" style={{ margin: 0, fontSize: phone ? 18 : study ? 24 : 22, fontWeight: 300, lineHeight: 1.35, maxWidth: "52ch", color: "var(--text)" }}>
            {tasks.length === 0 ? (
              finished ? "It had no tasks." :
              "No tasks yet. Add the first one below."
            ) : (
              <>
                {cap(spell(open))} {plural(open, "task")} open, {spell(done.length)} done.
                {next && (
                  <>
                    {" "}The{" "}
                    {study ? (
                      <em style={{ color: catColour }}>{lowerFirst(next.title)}</em>
                    ) : (
                      <span style={{ color: catColour, fontWeight: 400 }}>{lowerFirst(next.title)}</span>
                    )}{" "}
                    is next.
                  </>
                )}
                {hoursSentence}
              </>
            )}
          </p>
        </section>

        <main style={{ display: "flex", flexWrap: "wrap", gap: phone ? 32 : "4rem", alignItems: "flex-start" }}>
          <section aria-label="Tasks" style={{ flex: "999 1 560px", minWidth: 0, display: "flex", flexDirection: "column", gap: "1.75rem" }}>
            {GROUPS.map((g) => {
              const list = grouped.get(g);
              if (!list?.length) return null;
              return (
                <div key={g} style={{ display: "flex", flexDirection: "column" }}>
                  <SectionLabel>{WHEN_LABEL[g]}</SectionLabel>
                  {list.map((t) => (
                    <TaskLine key={t.id} task={t} day={day} readOnly={finished} />
                  ))}
                </div>
              );
            })}
            {open === 0 && tasks.length > 0 && (
              <p className={study ? "serif" : undefined} style={{ margin: 0, color: "var(--quiet)", fontStyle: study ? "italic" : undefined }}>
                Nothing open. Every task here is done.
              </p>
            )}
            {done.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column" }}>
                <button
                  type="button"
                  onClick={() => setShowDone((s) => !s)}
                  aria-expanded={showDone}
                  className={study ? "serif" : undefined}
                  style={{ textAlign: "left", padding: "12px 0", minHeight: 44, border: "none", borderTop: "1px solid var(--rule)", background: "transparent", color: "var(--quiet)", fontSize: 15, cursor: "pointer" }}
                >
                  {count(done.length, study)} done  ·  {showDone ? "hide" : "show"}
                </button>
                {showDone && done.map((t, i) => <TaskLine key={t.id} task={t} day={day} last={i === done.length - 1} readOnly={finished} />)}
              </div>
            )}
          </section>

          <aside style={{ flex: "1 1 360px", minWidth: 0, display: "flex", flexDirection: "column", gap: "2rem" }}>
            {editing && !finished && <ProjectSettings project={project} />}
            <Meetings project={project} day={day} readOnly={finished} />
            <section aria-label="Time" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <SectionLabel ruled>Time, last four weeks</SectionLabel>
              {weeks.some((w) => w.minutes > 0) ? (
                <WeekBars weeks={weeks} colour={catColour} />
              ) : (
                <Quiet>No time logged here in the last four weeks.</Quiet>
              )}
              <Quiet>
                {[
                  week.actual > 0 || week.planned > 0 ? `This week ${hoursLabel(week.actual)}${week.planned > 0 ? ` of ${hoursLabel(week.planned)} planned` : ""}` : null,
                  total > 0 ? `${Math.round(total / 60) >= 1 ? `${count(Math.round(total / 60), study)} ${plural(Math.round(total / 60), "hour")}` : "Under an hour"} since the project began` : null,
                ]
                  .filter(Boolean)
                  .join("  ·  ") || "Start a timer on any task here and the hours collect."}
              </Quiet>
            </section>
            <Notes project={project} readOnly={finished} />
          </aside>
        </main>
      </div>
    </AppShell>
  );
}

function Quiet({ children }: { children: ReactNode }) {
  const { study } = useTheme();
  return (
    <span className={study ? "serif" : undefined} style={{ fontSize: study ? 15 : 13, color: "var(--quiet)", fontStyle: study ? "italic" : undefined }}>
      {children}
    </span>
  );
}

export function WeekBars({ weeks, colour }: { weeks: { monday: string; minutes: number }[]; colour: string }) {
  const max = Math.max(...weeks.map((w) => w.minutes), 1);
  const label = weeks.map((w) => Math.round(w.minutes / 60)).join(", ");
  return (
    <div role="img" aria-label={`Hours per week: ${label}`} style={{ display: "flex", alignItems: "flex-end", gap: 14, height: 120 }}>
      {weeks.map((w, i) => {
        const current = i === weeks.length - 1;
        return (
          <div key={w.monday} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 12, color: current ? "var(--text)" : "var(--quiet)" }}>{hoursLabel(w.minutes)}</span>
            <div style={{ width: "100%", height: Math.max(2, Math.round((w.minutes / max) * 100)), borderRadius: "3px 3px 0 0", background: colour, opacity: current ? 1 : 0.55 }} />
          </div>
        );
      })}
    </div>
  );
}

function Meetings({ project, day, readOnly }: { project: Project; day: string; readOnly?: boolean }) {
  const { study } = useTheme();
  const [picking, setPicking] = useState(false);
  const [choosing, setChoosing] = useState<string | null>(null);
  const all = projectMeetings(project.id, day);
  // Series and title links appear once; single meetings appear while they are still to come.
  const repeating = all.filter((m) => m.kind !== "single");
  const singles = all.filter((m) => m.kind === "single" && m.event);
  const upcoming = singles.filter((m) => m.event!.date >= day).sort((a, b) => eventSort(a.event!, b.event!));
  const earlier = singles.length - upcoming.length;
  // Meetings any link already covers (one, series or title) are not offered again.
  const candidates = upcomingEvents(day, 14).filter((e) => !isLinked(e)).slice(0, 12);
  const row = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 48, borderBottom: "1px solid var(--rule)" } as const;
  const pick = (e: CalendarEvent) => {
    if (linkScopes(e).length > 1) setChoosing((c) => (c === e.id ? null : e.id));
    else linkMeeting(e, project.id);
  };
  return (
    <section aria-label="Meetings" style={{ display: "flex", flexDirection: "column" }}>
      <SectionLabel ruled>Linked meetings</SectionLabel>
      {repeating.map((m) => {
        const title = m.title || "A repeating meeting";
        const reach = m.kind === "series" ? cadenceLabel(m.events) : "every meeting with this name";
        const next = m.event && m.event.date >= day ? `next ${eventWhen(m.event, day)}` : null;
        return (
          <div key={m.linkId} style={row}>
            <span style={{ display: "flex", flexDirection: "column", minWidth: 0, padding: "6px 0" }}>
              <span className="serif" style={{ fontSize: study ? 19 : 17, overflowWrap: "anywhere" }}>
                {title}
                <span style={{ color: "var(--quiet)" }}>  ·  {reach}</span>
              </span>
              {next && <span style={{ fontSize: 13, color: "var(--quiet)" }}>{next}</span>}
            </span>
            {!readOnly && (
              <button type="button" className="icon-btn" aria-label={`Unlink every ${title}`} onClick={() => unlinkMeeting(m.linkId)} style={{ color: "var(--quiet)", flex: "none" }}>
                <IconClose size={16} />
              </button>
            )}
          </div>
        );
      })}
      {upcoming.map((m) => (
        <div key={m.linkId} style={row}>
          <span className="serif" style={{ fontSize: study ? 19 : 17, minWidth: 0, overflowWrap: "anywhere" }}>{m.event!.title}</span>
          <span style={{ display: "flex", alignItems: "center", gap: 4, flex: "none" }}>
            <span style={{ fontSize: 13, color: "var(--quiet)" }}>{eventWhen(m.event!, day)}</span>
            {!readOnly && (
              <button type="button" className="icon-btn" aria-label={`Unlink ${m.event!.title}`} onClick={() => unlinkMeeting(m.linkId)} style={{ color: "var(--quiet)" }}>
                <IconClose size={16} />
              </button>
            )}
          </span>
        </div>
      ))}
      {!upcoming.length && !repeating.length && <div style={{ ...row, color: "var(--quiet)", fontSize: 14 }}>No meetings coming up.</div>}
      <span style={{ fontSize: 13, color: "var(--quiet)", paddingTop: 10, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        {earlier > 0 && <span>{earlier} earlier{readOnly ? "" : "  ·"}</span>}
        {!readOnly && <button
          type="button"
          className="link-btn"
          onClick={() => {
            setPicking((p) => !p);
            setChoosing(null);
          }}
          aria-expanded={picking}
          style={{ color: "var(--text)", minHeight: 32, fontSize: 13 }}
        >
          {picking ? "Done linking" : "Link a meeting"}
        </button>}
      </span>
      {picking && !readOnly && (
        <div style={{ display: "flex", flexDirection: "column", paddingTop: 8 }}>
          <span style={{ fontSize: 12, color: "var(--quiet)", paddingBottom: 6 }}>Linking only changes Hours. The Google event stays as it is.</span>
          {candidates.map((e) => (
            <div key={e.id} style={{ display: "flex", flexDirection: "column" }}>
              <button
                type="button"
                onClick={() => pick(e)}
                aria-expanded={linkScopes(e).length > 1 ? choosing === e.id : undefined}
                style={{ ...row, border: "none", borderBottom: "1px solid var(--rule)", background: "transparent", textAlign: "left", cursor: "pointer", padding: 0, color: "var(--text)" }}
              >
                <span style={{ fontSize: 15, minWidth: 0 }}>{e.title}</span>
                <span style={{ fontSize: 13, color: "var(--quiet)", flex: "none" }}>{eventWhen(e, day)}</span>
              </button>
              {choosing === e.id && (
                <LinkScopeChoice
                  event={e}
                  target={`Link to ${project.name}`}
                  onLink={(scope) => {
                    linkMeeting(e, project.id, scope);
                    setChoosing(null);
                  }}
                  onCancel={() => setChoosing(null)}
                />
              )}
            </div>
          ))}
          {!candidates.length && <span style={{ fontSize: 14, color: "var(--quiet)", padding: "10px 0" }}>No unlinked meetings in the next two weeks.</span>}
        </div>
      )}
    </section>
  );
}

function Notes({ project, readOnly }: { project: Project; readOnly?: boolean }) {
  const { study } = useTheme();
  const [text, setText] = useState(project.notes);
  // Follow edits from other devices while not typing here.
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(project.notes);
  }, [project.notes, focused]);
  return (
    <section aria-label="Notes" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <SectionLabel ruled>Notes</SectionLabel>
      <textarea
        aria-label="Project notes"
        className="serif"
        value={text}
        readOnly={readOnly}
        placeholder="Anything worth remembering about this project."
        onFocus={() => setFocused(true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          setFocused(false);
          if (text !== project.notes) updateProject(project.id, { notes: text });
        }}
        rows={Math.max(3, text.split("\n").length + 1)}
        style={{ border: "none", background: "transparent", resize: "vertical", padding: 0, fontSize: study ? 17 : 16, lineHeight: 1.5, color: "var(--text)", width: "100%" }}
      />
    </section>
  );
}

function ProjectSettings({ project }: { project: Project }) {
  const [name, setName] = useState(project.name);
  const [finishing, setFinishing] = useState(false);
  const cats = sortedCategories();
  const cals = taskCalendars();
  const category = project.category ? cats.find((c) => c.id === project.category) : undefined;
  const inheritedCal = calendarLabel(categoryCalendar(category));
  const inheritedSync = categorySyncs(category);
  const set = (fields: Partial<Project>) => updateProject(project.id, fields);
  return (
    <section aria-label="Project settings" style={{ display: "flex", flexDirection: "column" }}>
      <SectionLabel ruled>Project settings</SectionLabel>
      <SettingRow label="Name">
        <input
          className="input"
          aria-label="Project name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => (name.trim() ? set({ name: name.trim() }) : setName(project.name))}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          style={{ width: 220, height: 40 }}
        />
      </SettingRow>
      <SettingRow label="Category">
        <select className="input" aria-label="Category" value={project.category ?? ""} onChange={(e) => set({ category: e.target.value || null })} style={{ width: 220, height: 40 }}>
          <option value="">No category</option>
          {cats.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </SettingRow>
      <SettingRow label="Due date">
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <input className="input" type="date" aria-label="Due date" value={project.due_date ?? ""} onChange={(e) => set({ due_date: e.target.value || null })} style={{ width: 170, height: 40 }} />
          {project.due_date && (
            <button type="button" className="icon-btn" aria-label="Clear due date" onClick={() => set({ due_date: null })}>
              <IconClose size={16} />
            </button>
          )}
        </span>
      </SettingRow>
      <SettingRow label="Calendar" hint="Where this project’s timed tasks go">
        <select
          className="input"
          aria-label="Calendar"
          value={project.calendar_override ?? ""}
          onChange={(e) => set({ calendar_override: e.target.value || null })}
          style={{ width: 220, height: 40 }}
        >
          <option value="">{inheritedCal ? `Category default (${inheritedCal})` : "Category default"}</option>
          {cals.map((c) => (
            <option key={c.id} value={c.id}>{calendarLabel(c.id)}</option>
          ))}
        </select>
      </SettingRow>
      <SettingRow label="Put timed tasks on the calendar">
        <TriToggle
          label="Put timed tasks on the calendar"
          value={project.sync_tasks}
          onChange={(v: TriState) => set({ sync_tasks: v })}
          inheritLabel={`As ${category?.name ?? "default"} (${inheritedSync ? "on" : "off"})`}
        />
      </SettingRow>
      <button type="button" className="link-btn" onClick={() => setFinishing(true)} style={{ alignSelf: "flex-start", minHeight: 44, fontSize: 14, textDecoration: "none" }}>
        Finish this project…
      </button>
      {finishing && <FinishProjectDialog project={project} onClose={() => setFinishing(false)} />}
    </section>
  );
}
