// Settings › Categories › Retire: a guided page, one question at a time, skipping questions that do not
// apply. 1 its projects, 2 its calendars, 3 the default calendar, 4 its habits and loose tasks, 5 confirm.
// Nothing changes until the last step. Google events are never edited; stopping a calendar only stops
// Hours syncing it, and disconnecting an account is offered only when nothing else depends on it.

import { useState, type ReactNode } from "react";
import type { Category } from "@hours/shared";
import { useIsPhone } from "../../app/ui.tsx";
import { plural, spell, sortedCategories } from "../../data/projects.ts";
import {
  calendarsByAccount, categoryProjects, defaultCalendarOptions, looseItems, ownsDefaultCalendar, retireCategory,
  type CalendarChoice, type RetirePlan,
} from "../../data/retire.ts";
import { store, useAll } from "../../data/store.ts";
import { useTheme } from "../../theme/theme.tsx";
import { Segmented, selectStyle } from "./parts.tsx";

type Step = "projects" | "calendars" | "default" | "loose" | "confirm";

const STEP_TITLE: Record<Step, string> = {
  projects: "Its projects",
  calendars: "Its calendars",
  default: "Your default calendar",
  loose: "Habits and loose tasks",
  confirm: "Ready to retire",
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const howMany = (n: number, one: string) => `${spell(n)} ${plural(n, one)}`;

export function RetireCategory({ category, onDone }: { category: Category; onDone: () => void }) {
  const phone = useIsPhone();
  const { colour, study } = useTheme();
  // Subscribe to what the questions read.
  useAll("project");
  useAll("calendar");
  useAll("calendar_account");
  useAll("habit");
  useAll("task");
  useAll("settings");

  const projects = categoryProjects(category.id);
  const groups = calendarsByAccount(category.id);
  const needsDefault = ownsDefaultCalendar(category.id);
  const loose = looseItems(category.id);
  const others = sortedCategories().filter((c) => c.id !== category.id);
  const defaults = defaultCalendarOptions(category.id);

  const steps: Step[] = [
    ...(projects.length ? (["projects"] as Step[]) : []),
    ...(groups.length ? (["calendars"] as Step[]) : []),
    ...(needsDefault ? (["default"] as Step[]) : []),
    ...(loose.habits.length || loose.tasks.length ? (["loose"] as Step[]) : []),
    "confirm",
  ];
  const [index, setIndex] = useState(0);
  const step = steps[Math.min(index, steps.length - 1)]!;

  const [projAction, setProjAction] = useState<"finish" | "move">(others.length ? "move" : "finish");
  const [projTarget, setProjTarget] = useState(others[0]?.id ?? "");
  // By calendar id; for accounts that may be disconnected, every calendar of the account shares one answer.
  const [cal, setCal] = useState<Record<string, CalendarChoice>>({});
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [defaultCal, setDefaultCal] = useState(defaults[0]?.id ?? "");
  const [looseAction, setLooseAction] = useState<"move" | "leave">(others.length ? "move" : "leave");
  const [looseTarget, setLooseTarget] = useState(others[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[] | null>(null);

  const choiceOf = (id: string): CalendarChoice => cal[id] ?? "keep";
  const groupChoice = (g: (typeof groups)[number]): CalendarChoice => choiceOf(g.calendars[0]!.id);
  const setGroup = (g: (typeof groups)[number], v: CalendarChoice) =>
    setCal((m) => ({ ...m, ...Object.fromEntries(g.calendars.map((c) => [c.id, v])) }));
  const disconnecting = groups.filter((g) => g.canDisconnect && groupChoice(g) === "disconnect");
  const unconfirmed = disconnecting.filter((g) => !confirmed[g.accountId]);

  const plan: RetirePlan = {
    projects: projAction === "move" && projTarget ? { action: "move", category: projTarget } : { action: "finish" },
    calendars: cal,
    defaultCalendar: defaultCal || null,
    loose: looseAction === "move" && looseTarget ? { action: "move", category: looseTarget } : { action: "leave" },
  };
  const nameOf = (id: string) => store.get("category", id)?.name ?? "another category";

  const go = async () => {
    setBusy(true);
    const errs = await retireCategory(category, plan);
    setBusy(false);
    if (errs.length) setErrors(errs);
    else onDone();
  };

  if (category.archived && !busy && !errors) {
    return (
      <Shell title={`${category.name} is retired`} onCancel={onDone} cancelLabel="Done">
        <p className="quiet" style={{ margin: 0, fontSize: 15 }}>It is listed under Retired, where you can bring it back.</p>
      </Shell>
    );
  }

  if (errors) {
    return (
      <Shell title={`${category.name} is retired`} onCancel={onDone} cancelLabel="Done">
        <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>Everything in Hours is done. A calendar step didn’t go through:</p>
        {errors.map((e) => (
          <p key={e} role="alert" className="quiet" style={{ margin: 0, fontSize: 14 }}>{e}</p>
        ))}
      </Shell>
    );
  }

  const summary: string[] = [];
  if (projects.length) {
    summary.push(
      plan.projects.action === "move"
        ? `${cap(howMany(projects.length, "project"))} move to ${nameOf(plan.projects.category)}.`
        : `${cap(howMany(projects.length, "project"))} ${projects.length === 1 ? "is" : "are"} finished. Open tasks stay hidden with them.`,
    );
  }
  for (const g of groups) {
    if (g.canDisconnect && groupChoice(g) === "disconnect") {
      summary.push(`${g.email} is disconnected: Hours gives up its access and removes its calendars and events from Hours.`);
      continue;
    }
    const stopped = g.calendars.filter((c) => choiceOf(c.id) === "stop");
    if (stopped.length) summary.push(`Hours stops syncing ${stopped.map((c) => c.name).join(", ")}. Past events stay.`);
  }
  if (needsDefault) {
    const d = defaults.find((c) => c.id === defaultCal);
    summary.push(d ? `${d.name} becomes your default calendar.` : "You will have no default calendar until you pick one.");
  }
  if (loose.habits.length || loose.tasks.length) {
    const what = [loose.habits.length ? howMany(loose.habits.length, "habit") : null, loose.tasks.length ? howMany(loose.tasks.length, "task") : null].filter(Boolean).join(" and ");
    summary.push(plan.loose.action === "move" ? `${cap(what)} move to ${nameOf(plan.loose.category)}.` : `${cap(what)} stay as they are.`);
  }
  summary.push(`${category.name} leaves filters, pickers and Today. Its hours stay in Review, marked retired.`);

  const radioRow = (checked: boolean, onPick: () => void, label: ReactNode, hint?: string, name?: string) => (
    <label style={{ display: "flex", alignItems: "flex-start", gap: 10, minHeight: 44, padding: "6px 0", cursor: "pointer" }}>
      <input type="radio" name={name} checked={checked} onChange={onPick} style={{ marginTop: 4, accentColor: "var(--text)" }} />
      <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: 15 }}>{label}</span>
        {hint && <span className="quiet" style={{ fontSize: 13, lineHeight: 1.4 }}>{hint}</span>}
      </span>
    </label>
  );

  const categorySelect = (value: string, onChange: (v: string) => void, label: string) => (
    <select className="input" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} style={{ ...selectStyle, maxWidth: 320, marginLeft: phone ? 0 : 28 }}>
      {others.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  );

  return (
    <Shell
      title={
        <>
          Retire{" "}
          <span style={{ color: colour(category.colour) }}>{category.name}</span>
        </>
      }
      onCancel={onDone}
    >
      <p className="label" style={{ margin: 0 }}>
        {study ? `Step ${spell(index + 1)} of ${spell(steps.length)}` : `Step ${index + 1} of ${steps.length}`}  ·  {STEP_TITLE[step]}
      </p>

      {step === "projects" && (
        <div role="radiogroup" aria-label="Its projects" style={{ display: "flex", flexDirection: "column" }}>
          <p style={{ margin: "0 0 6px", fontSize: 16, lineHeight: 1.5 }}>
            {cap(howMany(projects.length, "project"))} {projects.length === 1 ? "is" : "are"} in {category.name}: {projects.map((p) => p.name).join(", ")}.
          </p>
          {others.length > 0 && radioRow(projAction === "move", () => setProjAction("move"), "Move them to another category", "They carry on as they are, with the new category’s colour.", "proj")}
          {projAction === "move" && others.length > 0 && categorySelect(projTarget, setProjTarget, "Move projects to")}
          {radioRow(projAction === "finish", () => setProjAction("finish"), "Finish them all", "They move to Finished with their hours kept. Repeating meetings are unlinked; past ones stay with them.", "proj")}
        </div>
      )}

      {step === "calendars" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <p style={{ margin: 0, fontSize: 16, lineHeight: 1.5 }}>
            {category.name} owns these calendars. Hours never edits or deletes the events in them.
          </p>
          {groups.map((g) => (
            <div key={g.accountId} role="group" aria-label={g.email} style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 12, borderTop: "1px solid var(--rule)" }}>
              <span className={study ? "serif" : undefined} style={{ fontSize: 17 }}>{g.email}</span>
              {g.canDisconnect ? (
                <>
                  <span className="quiet" style={{ fontSize: 13 }}>
                    {g.calendars.map((c) => c.name).join(", ")}. Every calendar of this account belongs to {category.name}.
                  </span>
                  <Segmented<CalendarChoice>
                    label={`What happens to ${g.email}`}
                    value={groupChoice(g)}
                    options={[
                      { value: "stop", label: "Stop syncing" },
                      { value: "disconnect", label: "Disconnect account" },
                      { value: "keep", label: "Keep as is" },
                    ]}
                    onChange={(v) => setGroup(g, v)}
                  />
                  <span className="quiet" style={{ fontSize: 13 }}>{CAL_NOTE[groupChoice(g)]}</span>
                  {groupChoice(g) === "disconnect" && (
                    <label style={{ display: "flex", alignItems: "flex-start", gap: 10, fontSize: 14, lineHeight: 1.45, minHeight: 44, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={!!confirmed[g.accountId]}
                        onChange={(e) => setConfirmed((m) => ({ ...m, [g.accountId]: e.target.checked }))}
                        style={{ width: 18, height: 18, marginTop: 2, flex: "none" }}
                      />
                      I understand Hours will give up its access to {g.email} and remove its calendars and events from Hours. The events stay in Google.
                    </label>
                  )}
                </>
              ) : (
                g.calendars.map((c) => (
                  <div key={c.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <span style={{ fontSize: 15 }}>{c.name}</span>
                    <Segmented<CalendarChoice>
                      label={`What happens to ${c.name}`}
                      value={choiceOf(c.id)}
                      options={[
                        { value: "stop", label: "Stop syncing" },
                        { value: "keep", label: "Keep as is" },
                      ]}
                      onChange={(v) => setCal((m) => ({ ...m, [c.id]: v }))}
                    />
                    <span className="quiet" style={{ fontSize: 13 }}>{CAL_NOTE[choiceOf(c.id)]}</span>
                  </div>
                ))
              )}
              {!g.canDisconnect && (
                <span className="quiet" style={{ fontSize: 12 }}>This account also has calendars in other categories, so it stays connected.</span>
              )}
            </div>
          ))}
        </div>
      )}

      {step === "default" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <p style={{ margin: 0, fontSize: 16, lineHeight: 1.5 }}>
            Your default calendar belongs to {category.name}. Pick a new one for timed tasks, or none.
          </p>
          <select className="input" aria-label="New default calendar" value={defaultCal} onChange={(e) => setDefaultCal(e.target.value)} style={{ ...selectStyle, maxWidth: 360 }}>
            <option value="">No default calendar</option>
            {defaults.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <span className="quiet" style={{ fontSize: 13 }}>Only Two-way and To Google calendars can be a default, because Hours writes to them.</span>
        </div>
      )}

      {step === "loose" && (
        <div role="radiogroup" aria-label="Habits and loose tasks" style={{ display: "flex", flexDirection: "column" }}>
          <p style={{ margin: "0 0 6px", fontSize: 16, lineHeight: 1.5 }}>
            {cap([loose.habits.length ? howMany(loose.habits.length, "habit") : null, loose.tasks.length ? `${howMany(loose.tasks.length, "open task")} without a project` : null].filter(Boolean).join(" and "))}{" "}
            {loose.habits.length + loose.tasks.length === 1 ? "is" : "are"} in {category.name}.
          </p>
          {others.length > 0 && radioRow(looseAction === "move", () => setLooseAction("move"), "Move them to another category", undefined, "loose")}
          {looseAction === "move" && others.length > 0 && categorySelect(looseTarget, setLooseTarget, "Move habits and tasks to")}
          {radioRow(looseAction === "leave", () => setLooseAction("leave"), "Leave them", "They keep the retired category and its colour, and still show.", "loose")}
        </div>
      )}

      {step === "confirm" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {summary.map((s) => (
            <p key={s} style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>{s}</p>
          ))}
          <p className="quiet" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>You can bring it back later from Settings › Categories. Calendars and Google accounts are not restored then.</p>
          {unconfirmed.length > 0 && (
            <p role="alert" className="quiet" style={{ margin: 0, fontSize: 14 }}>
              Go back to Its calendars and confirm disconnecting {unconfirmed.map((g) => g.email).join(", ")}.
            </p>
          )}
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, paddingTop: 6 }}>
        {index > 0 && <button type="button" className="btn" disabled={busy} onClick={() => setIndex((i) => i - 1)}>Back</button>}
        {step !== "confirm" ? (
          <button
            type="button"
            className="btn primary"
            disabled={step === "calendars" && unconfirmed.length > 0}
            onClick={() => setIndex((i) => Math.min(i + 1, steps.length - 1))}
          >
            Next
          </button>
        ) : (
          <button type="button" className="btn primary" disabled={busy || unconfirmed.length > 0} onClick={() => void go()}>
            {busy ? "Retiring…" : `Retire ${category.name}`}
          </button>
        )}
      </div>
    </Shell>
  );
}

const CAL_NOTE: Record<CalendarChoice, string> = {
  stop: "Hours stops syncing it. Events already in Hours stay, with their hours.",
  disconnect: "Hours gives up its access to this Google account and removes its calendars and events from Hours.",
  keep: "It keeps syncing as it does now.",
};

function Shell({ title, children, onCancel, cancelLabel = "Cancel" }: { title: ReactNode; children: ReactNode; onCancel: () => void; cancelLabel?: string }) {
  const phone = useIsPhone();
  return (
    <section aria-label="Retire a category" style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 680 }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
        <h1 className="serif" style={{ margin: 0, fontSize: phone ? 34 : "3rem", fontWeight: 300, letterSpacing: "-0.03em", lineHeight: 1.08, overflowWrap: "anywhere" }}>{title}</h1>
        <button type="button" className="link-btn" onClick={onCancel} style={{ minHeight: 44, fontSize: 14 }}>{cancelLabel}</button>
      </div>
      {children}
    </section>
  );
}
