// Settings › New tasks: defaults applied when quick add does not say otherwise, plus rules per entry point.

import { useMemo } from "react";
import { Link } from "wouter";
import type { EntryPointRule } from "@hours/shared";
import { Chips } from "../../components/Chips.tsx";
import { IconClose } from "../../components/icons.tsx";
import { useIsPhone } from "../../app/ui.tsx";
import { previewLine } from "../../data/actions.ts";
import { useAll } from "../../data/store.ts";
import { useTheme } from "../../theme/theme.tsx";
import { Group, Notice, RadioPills, Row, SectionHead, Toggle, saveSettings, selectStyle, useSettings, writable } from "./parts.tsx";

const DURATIONS = [15, 30, 45, 60, 90, 120];
const REMINDERS: (number | null)[] = [null, 0, 5, 10, 15, 30, 60];
const ENTRIES: { value: EntryPointRule["entry"]; label: string }[] = [
  { value: "command_bar", label: "Desktop command bar" },
  { value: "add_bar", label: "Add bar" },
  { value: "quick_add", label: "Phone quick add" },
  { value: "widget", label: "Android widget" },
  { value: "voice", label: "Voice" },
];
const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

const durationText = (m: number) => (m < 60 ? `${m} minutes` : m === 60 ? "1 hour" : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} hours`);
const reminderText = (m: number | null) => (m == null ? "No reminder" : m === 0 ? "At the start" : `${durationText(m)} before`);

/** Short description of a rule's days and hours, e.g. "on weekdays, 9–18". */
export function ruleWhen(r: EntryPointRule): string {
  const d = [...r.days].sort().join(",");
  const days = d === "1,2,3,4,5" ? "on weekdays" : d === "0,6" ? "at weekends" : r.days.length === 7 ? "every day" : `on ${WEEK_ORDER.filter((x) => r.days.includes(x)).map((x) => DAY_NAMES[x]!.slice(0, 3)).join(", ")}`;
  return `${days}, ${r.start}–${r.end}`;
}

export function DayPicker({ days, onChange, label }: { days: number[]; onChange: (d: number[]) => void; label: string }) {
  return (
    <div role="group" aria-label={label} style={{ display: "flex", gap: 2 }}>
      {WEEK_ORDER.map((d) => {
        const on = days.includes(d);
        return (
          <button
            key={d}
            type="button"
            aria-pressed={on}
            aria-label={DAY_NAMES[d]}
            onClick={() => onChange(on ? days.filter((x) => x !== d) : [...days, d].sort())}
            style={{ width: 40, height: 44, border: "none", background: "transparent", padding: 0, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center" }}
          >
            <span
              style={{
                width: 32,
                height: 32,
                borderRadius: "50%",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 13,
                border: `1px solid ${on ? "var(--text)" : "var(--border)"}`,
                background: on ? "var(--text)" : "transparent",
                color: on ? "var(--ground)" : "var(--quiet)",
              }}
            >
              {DAY_LETTERS[d]}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function RuleEditor({ rule, onChange, onRemove, index }: { rule: EntryPointRule; onChange: (r: EntryPointRule) => void; onRemove: () => void; index: number }) {
  const categories = useAll("category").filter((c) => !c.archived);
  const projects = useAll("project").filter((p) => !p.archived && (!rule.category || p.category === rule.category));
  const phone = useIsPhone();
  const { colour } = useTheme();
  const cat = categories.find((c) => c.id === rule.category);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: "14px 0", borderBottom: "1px solid var(--rule)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <span style={{ fontSize: 16, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {ENTRIES.find((e) => e.value === rule.entry)?.label} {ruleWhen(rule)}
          <span className="quiet" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14 }}>
            {cat && <span className="dot" style={{ background: colour(cat.colour) }} />}
            {cat ? cat.name : "No category"}
            {rule.project ? `, ${projects.find((p) => p.id === rule.project)?.name ?? "a project"}` : ", no project"}
          </span>
        </span>
        <button type="button" className="icon-btn" aria-label={`Remove rule ${index + 1}`} onClick={onRemove}><IconClose /></button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: phone ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))", gap: 12 }}>
        <label className="field">
          <span>Where you add from</span>
          <select className="input" style={selectStyle} value={rule.entry} onChange={(e) => onChange({ ...rule, entry: e.target.value as EntryPointRule["entry"] })}>
            {ENTRIES.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
          </select>
        </label>
        <div className="field">
          <span>Days</span>
          <DayPicker days={rule.days} label={`Days for rule ${index + 1}`} onChange={(days) => onChange({ ...rule, days })} />
        </div>
        <div style={{ display: "flex", gap: 12 }}>
          <label className="field" style={{ flex: 1 }}>
            <span>From</span>
            <input className="input" type="time" value={rule.start} onChange={(e) => onChange({ ...rule, start: e.target.value || "00:00" })} />
          </label>
          <label className="field" style={{ flex: 1 }}>
            <span>Until</span>
            <input className="input" type="time" value={rule.end} onChange={(e) => onChange({ ...rule, end: e.target.value || "23:59" })} />
          </label>
        </div>
        <div style={{ display: "flex", gap: 12 }}>
          <label className="field" style={{ flex: 1, minWidth: 0 }}>
            <span>Category</span>
            <select className="input" style={selectStyle} value={rule.category ?? ""} onChange={(e) => onChange({ ...rule, category: e.target.value || null, project: null })}>
              <option value="">None</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="field" style={{ flex: 1, minWidth: 0 }}>
            <span>Project</span>
            <select className="input" style={selectStyle} value={rule.project ?? ""} onChange={(e) => onChange({ ...rule, project: e.target.value || null })}>
              <option value="">None</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        </div>
      </div>
    </div>
  );
}

export function NewTasksSection() {
  const s = useSettings();
  const calendars = useAll("calendar");
  const accounts = useAll("calendar_account");
  const categories = useAll("category").filter((c) => !c.archived).sort((a, b) => a.order - b.order);
  const allProjects = useAll("project");
  const projects = allProjects.filter((p) => !p.archived && s.default_category && p.category === s.default_category);
  const options = calendars.filter(writable);
  const accountEmail = (id: string) => accounts.find((a) => a.id === id)?.google_email ?? "";
  const defaultOk = !!s.default_calendar && options.some((c) => c.id === s.default_calendar);

  // Re-run the sample line whenever settings, categories or projects change.
  const preview = useMemo(() => previewLine("call the dentist tomorrow at 4", "add_bar").chips, [s, categories.length, allProjects]);

  const rules = s.entry_point_rules;
  const setRules = (r: EntryPointRule[]) => saveSettings({ entry_point_rules: r });

  return (
    <>
      <SectionHead
        title="New tasks"
        intro="What a task gets when you don’t say otherwise. Anything you type in quick add, like a date, #tag or /project, always wins."
      />

      <Group label="Defaults">
        <Row
          title={<>Default calendar <span className="quiet" style={{ fontSize: 12, marginLeft: 6, letterSpacing: "0.04em" }}>Required</span></>}
          hint="Used when neither the task, its project nor its category picks one. Only Two-way and To Google calendars can be chosen"
        >
          {options.length ? (
            <select
              aria-label="Default calendar"
              className="input"
              style={{ ...selectStyle, border: `${defaultOk ? 1 : 1.5}px solid ${defaultOk ? "var(--border)" : "var(--text)"}` }}
              value={defaultOk ? s.default_calendar! : ""}
              onChange={(e) => saveSettings({ default_calendar: e.target.value || null })}
            >
              {!defaultOk && <option value="">Choose a calendar</option>}
              {options.map((c) => (
                <option key={c.id} value={c.id}>{accounts.length > 1 ? `${accountEmail(c.account)} · ${c.name}` : c.name}</option>
              ))}
            </select>
          ) : (
            <span className="quiet" style={{ fontSize: 14 }}>
              No calendar Hours can write to yet. <Link href="/settings/calendars" style={{ color: "var(--text)" }}>Set up calendars</Link>
            </span>
          )}
        </Row>
        <Row title="Default category" hint="Optional. Leave empty to keep new tasks uncategorised">
          <select
            aria-label="Default category"
            className="input"
            style={selectStyle}
            value={s.default_category ?? ""}
            onChange={(e) => {
              const cat = e.target.value || null;
              const proj = allProjects.find((p) => p.id === s.default_project);
              saveSettings({ default_category: cat, ...(proj && proj.category !== cat ? { default_project: null } : {}) });
            }}
          >
            <option value="">None</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Row>
        <Row title="Default project" hint="Optional. Only projects in the default category are offered">
          <select
            aria-label="Default project"
            className="input"
            style={selectStyle}
            disabled={!s.default_category}
            value={s.default_project ?? ""}
            onChange={(e) => saveSettings({ default_project: e.target.value || null })}
          >
            <option value="">{s.default_category ? "None" : "Choose a category first"}</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Row>
        <Row title="When there’s no date" hint="Where an undated task lands">
          <RadioPills
            label="When there is no date"
            value={s.undated_goes_to}
            options={[{ value: "inbox", label: "Inbox" }, { value: "today", label: "Today, anytime" }]}
            onChange={(v) => saveSettings({ undated_goes_to: v })}
          />
        </Row>
        <Row title="Length of a timed task" hint="When you give a time but no duration">
          <select aria-label="Default duration" className="input" style={selectStyle} value={s.default_duration} onChange={(e) => saveSettings({ default_duration: Number(e.target.value) })}>
            {(DURATIONS.includes(s.default_duration) ? DURATIONS : [...DURATIONS, s.default_duration].sort((a, b) => a - b)).map((m) => (
              <option key={m} value={m}>{durationText(m)}</option>
            ))}
          </select>
        </Row>
        <Row title="Reminder" hint="Added to every timed task">
          <select
            aria-label="Default reminder"
            className="input"
            style={selectStyle}
            value={s.default_reminder == null ? "" : String(s.default_reminder)}
            onChange={(e) => saveSettings({ default_reminder: e.target.value === "" ? null : Number(e.target.value) })}
          >
            {(REMINDERS.includes(s.default_reminder) ? REMINDERS : [...REMINDERS, s.default_reminder]).map((m) => (
              <option key={String(m)} value={m == null ? "" : String(m)}>{reminderText(m)}</option>
            ))}
          </select>
        </Row>
        <Row
          last
          title="Put new tasks on the calendar"
          hint="Off: tasks stay in Hours unless you switch it on in the task, or a category or project turns it on for itself"
        >
          <Toggle label="Put new tasks on the calendar" checked={s.sync_new_tasks} onChange={(v) => saveSettings({ sync_new_tasks: v })} />
        </Row>
      </Group>

      <Group
        label="Where you add from"
        intro="Adding from inside a project, a category or a day in Week fills those in for you. You can also give each entry point its own defaults."
      >
        {!rules.length && <Notice>No rules yet. Every entry point uses the defaults above.</Notice>}
        {rules.map((r, i) => (
          <RuleEditor
            key={i}
            index={i}
            rule={r}
            onChange={(nr) => setRules(rules.map((x, j) => (j === i ? nr : x)))}
            onRemove={() => setRules(rules.filter((_, j) => j !== i))}
          />
        ))}
        <button
          type="button"
          className="link-btn"
          style={{ textAlign: "left", minHeight: 48, textDecoration: "none", fontSize: 15 }}
          onClick={() => setRules([...rules, { entry: "command_bar", days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00", category: categories[0]?.id ?? null, project: null }])}
        >
          + Add a rule
        </button>
      </Group>

      <section aria-label="Preview" className="card" style={{ display: "flex", flexDirection: "column", gap: 12, padding: "22px 24px", borderRadius: 20 }}>
        <p className="label">Try it</p>
        <p className="serif" style={{ margin: 0, fontSize: 22, fontWeight: 300 }}>“call the dentist tomorrow at 4” becomes</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <Chips chips={preview} />
        </div>
        <span className="quiet" style={{ fontSize: 13 }}>Solid chips came from what you typed. Dashed chips are defaults; tap any of them in quick add to change it.</span>
      </section>
    </>
  );
}
