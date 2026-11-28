// Quick add sheet for phone (design/designs/QuickAdd.html). One line, or one spoken sentence,
// becomes one or more tasks. Typed parts show as solid chips, defaults as dashed chips; tap a chip
// to change it. "and then", "and also", ";" or a new line split the text into separate tasks,
// each with its own chip row, all added with one tap.
//
// With the assistant on, a line that reads as an instruction ("move gym to 7", "I didn't go to
// standup") is sent to the assistant and its proposals show in the sheet to confirm (CommandResult).
//
// Open it with openQuickAdd(), by rendering <QuickAddSheet open onClose />, or with the URL hash #add
// (QuickAddHost listens for both and is mounted once, inside the command bar).

import { useEffect, useRef, useState } from "react";
import {
  commandIntent, fmtChipDate, fmtChipTime, newTask, splitSpoken, type Chip, type ChipKind, type EntryPoint, type Priority, type Task,
} from "@hours/shared";
import { settings } from "../data/actions.ts";
import { useAll } from "../data/store.ts";
import {
  addLines, calendarStatus, offsetLabel, previewWithEdits, whenFields, type LineEdits, type WhenChoice,
} from "../data/tasks.ts";
import { useTheme } from "../theme/theme.tsx";
import { IconCalendar, IconMic } from "./icons.tsx";
import { CommandResult, useCommand } from "./CommandResult.tsx";
import "./capture.css";

type SpeechRec = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function speechRecognition(): (new () => SpeechRec) | null {
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const OPEN_EVENT = "hours:quick-add";

/** Open the quick add sheet from anywhere (a "+" button, a shortcut). */
export function openQuickAdd() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/** Keeps the sheet's open state: opens on openQuickAdd() and when the URL hash is #add. */
export function QuickAddHost() {
  const [open, setOpen] = useState(() => window.location.hash === "#add");
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash === "#add") setOpen(true);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("hashchange", onHash);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);
  const close = () => {
    setOpen(false);
    if (window.location.hash === "#add") {
      history.replaceState(history.state, "", window.location.pathname + window.location.search);
    }
  };
  return <QuickAddSheet open={open} onClose={close} />;
}

type PickerKind = "when" | "time" | "category" | "project" | "priority" | "reminder";

const PICKER_FOR: Partial<Record<ChipKind, PickerKind>> = {
  date: "when", week: "when", someday: "when", time: "time", due: "time", duration: "time",
  category: "category", project: "project", priority: "priority", reminder: "reminder",
};

export function QuickAddSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [text, setText] = useState("");
  const [edits, setEdits] = useState<Record<number, LineEdits>>({});
  const [picker, setPicker] = useState<{ line: number; kind: PickerKind } | null>(null);
  const [listening, setListening] = useState(false);
  const [spoken, setSpoken] = useState(false);
  const recRef = useRef<SpeechRec | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const cmd = useCommand();
  useAll("project");
  useAll("category");
  useAll("settings");
  const Rec = speechRecognition();
  const ai = settings().ai_enabled;
  const entry: EntryPoint = spoken ? "voice" : "quick_add";

  // Fresh sheet each time it opens.
  useEffect(() => {
    if (!open) return;
    setText("");
    setEdits({});
    setPicker(null);
    setSpoken(false);
    cmd.clear();
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const on = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (picker) setPicker(null);
      else onClose();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [open, picker, onClose]);

  useEffect(() => () => recRef.current?.stop(), []);

  if (!open) return null;

  const lines = splitSpoken(text);
  const previews = lines.map((line, i) => previewWithEdits(line, entry, edits[i]));
  const count = previews.filter((p) => p.parsed.title).length;
  // One line that reads as an instruction goes to the assistant; several lines are always tasks.
  const intent = ai && lines.length === 1 ? commandIntent(lines[0]!, { unparsed: previews[0]?.parsed.looksUnparsed }) : "add";
  const asking = cmd.state.status !== "idle";
  const ask = () => {
    const line = text.trim();
    if (!line) return;
    recRef.current?.stop();
    void cmd.run(line);
  };

  const edit = (i: number, change: LineEdits) =>
    setEdits((cur) => {
      const prev = cur[i] ?? {};
      return { ...cur, [i]: { ...prev, ...change, fields: { ...(prev.fields ?? {}), ...(change.fields ?? {}) } } };
    });

  const submit = () => {
    if (intent === "command") return ask();
    if (!count) return;
    recRef.current?.stop();
    addLines(lines.map((line, i) => ({ line, edits: edits[i] })), entry);
    onClose();
  };

  const toggleVoice = () => {
    if (!Rec) return;
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const r = new Rec();
    r.lang = navigator.language || "en-GB";
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (e) => {
      const parts = Array.from(e.results).map((res) => res[0]?.transcript ?? "");
      setText(parts.join(" ").trim());
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    recRef.current = r;
    setSpoken(true);
    setListening(true);
    r.start();
  };

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <section className="sheet qa" role="dialog" aria-modal="true" aria-label="Quick add">
        <div className="sheet-handle" aria-hidden="true" />
        <div className="qa-head">
          <span className="label">{lines.length > 1 ? `${lines.length} new tasks` : "New task"}</span>
          {ai && !asking && text.trim() && (
            intent === "command" ? (
              <button type="button" className="qa-ask" onClick={() => { addLines([{ line: lines[0]!, edits: edits[0] }], entry); onClose(); }}>
                Add as task instead
              </button>
            ) : (
              <button type="button" className="qa-ask" onClick={ask}>Ask assistant</button>
            )
          )}
        </div>

        <label style={{ display: "block" }}>
          <span className="sr-only">Task</span>
          <textarea
            ref={inputRef}
            className="qa-text serif"
            rows={1}
            value={text}
            placeholder={listening ? "Listening…" : "Call the dentist tomorrow at 4"}
            enterKeyHint="done"
            onChange={(e) => {
              setText(e.target.value);
              if (asking) cmd.clear();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
          />
        </label>

        {asking && (
          <CommandResult cmd={cmd} onAddAsTask={(line) => { addLines([{ line }], entry); onClose(); }} />
        )}

        {!asking && intent === "add" && previews.length > 0 && (
          <div className="qa-lines" aria-live="polite">
            {previews.map((p, i) => (
              <div key={i} className="qa-line">
                {lines.length > 1 && <span className="qa-line-title">{p.parsed.title || "…"}</span>}
                <LineChips
                  p={p}
                  edits={edits[i]}
                  active={picker?.line === i ? picker.kind : null}
                  onPick={(kind) => setPicker((cur) => (cur?.line === i && cur.kind === kind ? null : { line: i, kind }))}
                />
                {picker?.line === i && (
                  <ChipPicker kind={picker.kind} fields={p.fields} onChange={(c) => edit(i, c)} onDone={() => setPicker(null)} />
                )}
              </div>
            ))}
          </div>
        )}

        {!asking && intent === "add" && previews.length === 1 && previews[0]!.parsed.title && (
          <CalendarToggle
            fields={previews[0]!.fields}
            title={previews[0]!.parsed.title}
            onChange={(v) => edit(0, { fields: { sync_to_calendar: v ? "on" : "off" } })}
          />
        )}

        <div className="qa-buttons">
          {!asking && (
            <button type="button" className="btn primary" disabled={!count} onClick={submit}>
              {intent === "command" ? "Ask assistant" : count > 1 ? `Add ${count} tasks` : "Add task"}
            </button>
          )}
          {Rec && (
            <button type="button" className="qa-mic" aria-label={listening ? "Stop listening" : "Speak instead"} aria-pressed={listening} onClick={toggleVoice}>
              <IconMic size={18} />
            </button>
          )}
        </div>
      </section>
    </>
  );
}

type Preview = ReturnType<typeof previewWithEdits>;

/** Chips for one line, with picker changes shown as solid chips and dashed "+" chips for gaps. */
function LineChips({ p, edits, active, onPick }: { p: Preview; edits?: LineEdits; active: PickerKind | null; onPick: (k: PickerKind) => void }) {
  const { colour } = useTheme();
  const projects = useAll("project");
  const categories = useAll("category");
  const f = p.fields;
  const e = edits?.fields ?? {};
  const now = new Date();
  let chips: Chip[] = [...p.chips];
  const replace = (kinds: ChipKind[], next: Chip | null) => {
    chips = chips.filter((c) => !kinds.includes(c.kind));
    if (next) chips.push(next);
  };

  if ("date" in e || "week" in e || "someday" in e) {
    const label = f.date ? fmtChipDate(f.date, now) : f.week ? "This week" : f.someday ? "Someday" : "Inbox";
    replace(["date", "week", "someday"], { kind: "date", label, source: "typed" });
  }
  if ("start_time" in e || "due_time" in e) {
    replace(["time", "due"], null);
    if (f.start_time) chips.push({ kind: "time", label: fmtChipTime(f.start_time), source: "typed" });
    if (f.due_time) chips.push({ kind: "due", label: `By ${fmtChipTime(f.due_time)}`, source: "typed" });
  }
  if ("project" in e) {
    const name = projects.find((x) => x.id === f.project)?.name;
    replace(["project"], name ? { kind: "project", label: name, source: "typed" } : null);
  }
  if ("category" in e) {
    const name = categories.find((x) => x.id === f.category)?.name;
    replace(["category"], name ? { kind: "category", label: name, source: "typed" } : null);
  }
  if ("priority" in e) {
    replace(["priority"], f.priority && f.priority !== "none" ? { kind: "priority", label: cap(f.priority), source: "typed" } : null);
  }
  if (edits && edits.reminder !== undefined) {
    replace(["reminder"], p.reminder != null ? { kind: "reminder", label: `Remind ${offsetLabel(p.reminder).toLowerCase()}`, source: "typed" } : null);
  }

  const has = (k: ChipKind) => chips.some((c) => c.kind === k);
  const catColour = colour(categories.find((c) => c.id === f.category)?.colour);

  return (
    <div className="qa-chips">
      {chips.map((c, i) => {
        const kind = PICKER_FOR[c.kind];
        return (
          <button
            key={`${c.kind}-${i}`}
            type="button"
            className={`chip ${c.source}`}
            aria-expanded={kind ? active === kind : undefined}
            disabled={!kind}
            title={c.source === "default" ? "Filled in from your defaults. Tap to change." : undefined}
            onClick={kind ? () => onPick(kind) : undefined}
          >
            {c.kind === "date" && <IconCalendar size={15} />}
            {c.kind === "category" && <span className="dot" style={{ background: catColour }} />}
            {c.label}
          </button>
        );
      })}
      {!has("date") && !has("week") && !has("someday") && (
        <button type="button" className="chip default" onClick={() => onPick("when")}>+ When</button>
      )}
      {!has("time") && !has("due") && (
        <button type="button" className="chip default" onClick={() => onPick("time")}>+ Time</button>
      )}
      {!has("category") && !has("project") && (
        <button type="button" className="chip default" onClick={() => onPick("category")}>+ Category</button>
      )}
      {!has("project") && projects.some((x) => !x.archived) && (
        <button type="button" className="chip default" onClick={() => onPick("project")}>+ Project</button>
      )}
      {f.start_time && !has("reminder") && (
        <button type="button" className="chip default" onClick={() => onPick("reminder")}>+ Reminder</button>
      )}
    </div>
  );
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

const WHEN: { key: WhenChoice; label: string }[] = [
  { key: "inbox", label: "Inbox" },
  { key: "today", label: "Today" },
  { key: "tomorrow", label: "Tomorrow" },
  { key: "this_week", label: "This week" },
  { key: "someday", label: "Someday" },
];

function ChipPicker({ kind, fields, onChange, onDone }: { kind: PickerKind; fields: Partial<Task>; onChange: (c: LineEdits) => void; onDone: () => void }) {
  const { colour } = useTheme();
  const projects = useAll("project").filter((p) => !p.archived);
  const categories = useAll("category").filter((c) => !c.archived);
  const pick = (c: LineEdits) => {
    onChange(c);
    onDone();
  };

  if (kind === "when") {
    return (
      <div className="picker picker-row" role="group" aria-label="When">
        {WHEN.map((w) => (
          <button key={w.key} type="button" className="pill" onClick={() => pick({ fields: whenFields(w.key) })}>{w.label}</button>
        ))}
        <input type="date" className="input" aria-label="Date" value={fields.date ?? ""} onChange={(e) => e.target.value && pick({ fields: whenFields("date", e.target.value) })} />
      </div>
    );
  }
  if (kind === "time") {
    const timeChange = (field: "start_time" | "due_time", v: string) => {
      const patch: Partial<Task> = { [field]: v || null };
      if (v && !fields.date) Object.assign(patch, whenFields("today"));
      onChange({ fields: patch });
    };
    return (
      <div className="picker picker-row" role="group" aria-label="Time">
        <label className="field"><span>At</span><input type="time" className="input" value={fields.start_time ?? ""} onChange={(e) => timeChange("start_time", e.target.value)} /></label>
        <label className="field"><span>By</span><input type="time" className="input" value={fields.due_time ?? ""} onChange={(e) => timeChange("due_time", e.target.value)} /></label>
        <button type="button" className="pill" style={{ alignSelf: "flex-end" }} onClick={onDone}>Done</button>
      </div>
    );
  }
  if (kind === "category") {
    return (
      <div className="picker picker-row" role="group" aria-label="Category">
        {categories.map((c) => (
          <button key={c.id} type="button" className="pill" aria-pressed={fields.category === c.id} onClick={() => pick({ fields: { category: c.id, project: null } })}>
            <span className="dot" style={{ background: colour(c.colour) }} />
            {c.name}
          </button>
        ))}
        <button type="button" className="pill" onClick={() => pick({ fields: { category: null, project: null } })}>None</button>
      </div>
    );
  }
  if (kind === "project") {
    return (
      <div className="picker picker-row" role="group" aria-label="Project">
        {projects.map((p) => (
          <button key={p.id} type="button" className="pill" aria-pressed={fields.project === p.id} onClick={() => pick({ fields: { project: p.id, category: p.category ?? fields.category ?? null } })}>
            {p.name}
          </button>
        ))}
        <button type="button" className="pill" onClick={() => pick({ fields: { project: null } })}>No project</button>
      </div>
    );
  }
  if (kind === "priority") {
    const list: Priority[] = ["none", "low", "medium", "high"];
    return (
      <div className="picker picker-row" role="group" aria-label="Priority">
        {list.map((p) => (
          <button key={p} type="button" className="pill" aria-pressed={(fields.priority ?? "none") === p} onClick={() => pick({ fields: { priority: p } })}>
            {p === "none" ? "None" : cap(p)}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="picker picker-row" role="group" aria-label="Reminder">
      {[0, 5, 15, 30, 60].map((m) => (
        <button key={m} type="button" className="pill" onClick={() => pick({ reminder: m })}>{offsetLabel(m)}</button>
      ))}
      <button type="button" className="pill" onClick={() => pick({ reminder: null })}>No reminder</button>
    </div>
  );
}

function CalendarToggle({ fields, title, onChange }: { fields: Partial<Task>; title: string; onChange: (on: boolean) => void }) {
  useAll("calendar");
  const draft = { ...newTask({ ...fields, title }), updated_at: "" } as Task;
  const status = calendarStatus(draft);
  return (
    <div className="row-line" style={{ padding: "6px 0" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
        <span style={{ fontSize: 15 }}>Put it on my calendar</span>
        <span className="quiet" style={{ fontSize: 12 }}>{status.line}</span>
      </div>
      <button type="button" className="sw" role="switch" aria-checked={status.on} aria-label="Sync to calendar" onClick={() => onChange(!status.on)}>
        <span className="sw-track"><span className="sw-knob" /></span>
      </button>
    </div>
  );
}
