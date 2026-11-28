// Inline result of a command line (add bar, command bar "Ask", phone quick add). The assistant's
// proposals show as dashed "Here's what I'll do" cards, each with Do it / Change / Not this, and
// "Do all" when there are several. Nothing changes until the person confirms a card. A line with
// nothing to do gets a one-line reply and "Continue in chat". Failures keep the typed line and
// offer to add it as a task instead.

import { useCallback, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import type { AssistantErrorView } from "@hours/shared";
import {
  applyProposal, assistantFailure, command, type AssistantReply, proposalAction, proposalCategory, proposalNote, proposalTitle, proposalVerb, proposalWhen,
  seedChat, turnOffAssistant, type Proposal,
} from "../data/assistant.ts";
import { store, useAll } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";
import { useIsPhone } from "../app/ui.tsx";

export type CommandState =
  | { status: "idle" }
  | { status: "busy"; line: string }
  | { status: "done"; line: string; reply: string; proposals: Proposal[]; done: string[]; dismissed: string[] }
  | { status: "error"; line: string; error: AssistantErrorView };

/**
 * Runs one command line and keeps its result. A newer line replaces an older one still in flight.
 * `send` picks the request (the add bar's command by default; the daily review sends its own).
 */
export function useCommand(send: (line: string) => Promise<AssistantReply> = command) {
  const sendRef = useRef(send);
  sendRef.current = send;
  const [state, setState] = useState<CommandState>({ status: "idle" });
  const seq = useRef(0);
  const run = useCallback(async (line: string) => {
    const n = ++seq.current;
    setState({ status: "busy", line });
    try {
      const res = await sendRef.current(line);
      if (n !== seq.current) return;
      setState({ status: "done", line, reply: res.reply, proposals: res.proposals, done: [], dismissed: [] });
    } catch (e) {
      if (n !== seq.current) return;
      setState({ status: "error", line, error: assistantFailure(e) });
    }
  }, []);
  const clear = useCallback(() => {
    seq.current++;
    setState({ status: "idle" });
  }, []);
  return { state, setState, run, clear };
}

export function CommandResult({
  cmd,
  onAddAsTask,
  onApplied,
  chat = true,
}: {
  cmd: ReturnType<typeof useCommand>;
  /** Add the kept line as an ordinary task (offered on failures). */
  onAddAsTask?: (line: string) => void;
  /** Called with the cards just confirmed (the daily review uses it to fold answered rows away). */
  onApplied?: (ps: Proposal[]) => void;
  /** Offer "Continue in chat". */
  chat?: boolean;
}) {
  const { state, setState, run, clear } = cmd;
  const [, navigate] = useLocation();
  const phone = useIsPhone();
  useAll("task");
  useAll("event");

  if (state.status === "idle") return null;

  if (state.status === "busy") {
    return (
      <div className="cmd-result" role="status" aria-live="polite">
        <p className="quiet" style={{ margin: 0, fontSize: 14 }}>Reading “{state.line}”…</p>
      </div>
    );
  }

  if (state.status === "error") {
    const e = state.error;
    const keep = !!onAddAsTask && (e.code === "provider_down" || e.code === "offline");
    const message = keep ? "The assistant didn’t answer. Your line was kept. Add it as a task instead?" : e.message;
    return (
      <div className="cmd-result" role="status" aria-live="polite">
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.45 }}>{message}</p>
        <div className="cmd-result-actions">
          {onAddAsTask && (
            <button type="button" className="btn primary" onClick={() => { onAddAsTask(state.line); clear(); }}>Add as task</button>
          )}
          {e.retry && <button type="button" className="btn" onClick={() => void run(state.line)}>Try again</button>}
          {e.settings && <Link href="/settings/assistant" className="link-btn cmd-result-link">Settings › Assistant</Link>}
          {e.turnOff && (
            <button type="button" className="btn" style={{ border: "none" }} onClick={() => { turnOffAssistant(); clear(); }}>Turn off the assistant</button>
          )}
          <button type="button" className="btn" style={{ border: "none" }} onClick={clear}>Close</button>
        </div>
      </div>
    );
  }

  const open = state.proposals.filter((p) => !state.done.includes(p.id) && !state.dismissed.includes(p.id));
  const continueInChat = () => {
    seedChat([
      { role: "user", content: state.line },
      { role: "assistant", content: state.reply || "Here’s what I’d do.", proposals: open.length ? open : undefined },
    ]);
    clear();
    navigate("/chat");
  };
  const patch = (id: string, fields: Partial<Proposal>) =>
    setState((s) => (s.status === "done" ? { ...s, proposals: s.proposals.map((p) => (p.id === id ? { ...p, ...fields, conflict: null } : p)) } : s));
  const doIt = (ps: Proposal[]) => {
    store.batch(() => ps.forEach((p) => applyProposal(p)));
    setState((s) => (s.status === "done" ? { ...s, done: [...s.done, ...ps.map((p) => p.id)] } : s));
    onApplied?.(ps);
  };
  const notThis = (id: string) => setState((s) => (s.status === "done" ? { ...s, dismissed: [...s.dismissed, id] } : s));

  // Nothing to do, or a question back: one line and a way into the chat.
  if (!state.proposals.length) {
    return (
      <div className="cmd-result" role="status" aria-live="polite">
        <p className="serif" style={{ margin: 0, fontSize: phone ? 16 : 17, lineHeight: 1.45 }}>{state.reply || "There’s nothing to change for that."}</p>
        <div className="cmd-result-actions">
          {chat && <button type="button" className="link-btn cmd-result-link" onClick={continueInChat}>Continue in chat</button>}
          {onAddAsTask && <button type="button" className="btn" onClick={() => { onAddAsTask(state.line); clear(); }}>Add as task</button>}
          <button type="button" className="btn" style={{ border: "none" }} onClick={clear}>Close</button>
        </div>
      </div>
    );
  }

  if (!open.length) {
    const n = state.done.length;
    return (
      <div className="cmd-result" role="status" aria-live="polite">
        <p className="quiet" style={{ margin: 0, fontSize: 14 }}>
          {n ? `Done${n > 1 ? `, ${n} changes` : ""}.` : "Left as it was."}
          {n && state.dismissed.length ? ` ${state.dismissed.length} left as it was.` : ""}
        </p>
        <div className="cmd-result-actions">
          <button type="button" className="btn" style={{ border: "none" }} onClick={clear}>Close</button>
        </div>
      </div>
    );
  }

  return (
    <div className="cmd-result" aria-live="polite">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
        <span className="label" style={{ fontSize: 12 }}>Here’s what I’ll do</span>
        {state.reply && <span className="quiet" style={{ fontSize: 13 }}>{state.reply}</span>}
      </div>
      {open.map((p) => (
        <CommandCard key={p.id} p={p} onDo={() => doIt([p])} onNot={() => notThis(p.id)} onChange={(f) => patch(p.id, f)} />
      ))}
      <div className="cmd-result-actions">
        {open.length > 1 && <button type="button" className="btn primary" onClick={() => doIt(open)}>Do all</button>}
        {chat && <button type="button" className="link-btn cmd-result-link" onClick={continueInChat}>Continue in chat</button>}
        <button type="button" className="btn" style={{ border: "none" }} onClick={clear}>Close</button>
      </div>
    </div>
  );
}

/** One proposal: what it is about, what will happen, and Do it / Change / Not this. */
function CommandCard({ p, onDo, onNot, onChange }: { p: Proposal; onDo: () => void; onNot: () => void; onChange: (f: Partial<Proposal>) => void }) {
  const { colour } = useTheme();
  const [editing, setEditing] = useState(false);
  const cat = proposalCategory(p);
  const catColour = colour(cat ? store.get("category", cat)?.colour : null);
  const note = proposalNote(p);
  const when = whenFor(p);
  const canChange = p.kind !== "delete_task" && p.kind !== "complete_task" && !(p.kind === "habit_log" && p.slot);
  const wanted = p.new_project ?? p.declined_project ?? null;

  return (
    <div className="proposal cmd-card" style={{ ["--cat" as string]: catColour }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", fontSize: 15 }}>
        <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{proposalTitle(p)}</span>
        {when && <span className="quiet">{when}</span>}
      </div>
      <span style={{ fontSize: 14 }}>{proposalAction(p)}</span>
      {p.reason && <span className="quiet" style={{ fontSize: 12 }}>{p.reason}</span>}
      {note && <span className="quiet" style={{ fontSize: 12 }}>{note}</span>}
      {p.conflict && <span className="quiet" style={{ fontSize: 12 }}>{p.conflict} Change one of them, or keep both.</span>}
      {wanted && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 13 }}>
          <span>No project called {wanted.name}. Create it?</span>
          <button
            type="button"
            className="pill"
            aria-pressed={!!p.new_project}
            style={{ height: 44 }}
            onClick={() => onChange(p.new_project ? { new_project: null, declined_project: p.new_project } : { new_project: p.declined_project, declined_project: null })}
          >
            {p.new_project ? `Yes, create ${wanted.name}` : "No, leave it out"}
          </button>
        </div>
      )}
      {editing && <CardEditor p={p} onChange={onChange} />}
      <div className="cmd-result-actions">
        <button type="button" className="btn primary" onClick={onDo}>{proposalVerb(p)}</button>
        {canChange && (
          <button type="button" className="btn" aria-pressed={editing} onClick={() => setEditing((v) => !v)}>{editing ? "Done changing" : "Change"}</button>
        )}
        <button type="button" className="btn" style={{ border: "none" }} onClick={onNot}>Not this</button>
      </div>
    </div>
  );
}

/** The day and time shown at the right of a card. Review cards show only the day; the action line has the times. */
function whenFor(p: Proposal): string {
  switch (p.kind) {
    case "create":
    case "move":
    case "schedule":
    case "delete_task":
    case "complete_task":
      return proposalWhen(p);
    case "meeting_review":
      return proposalWhen({ date: p.date, start_time: p.answer === "different_time" ? null : p.start_time, duration: durationOf(p) });
    case "hide_meeting":
      return proposalWhen({ date: p.date, start_time: p.start_time, duration: durationOf(p) });
    case "log_time":
    case "habit_log":
      return proposalWhen({ date: p.date, start_time: null, duration: null });
    default:
      return "";
  }
}

function durationOf(p: Proposal): number | null {
  if (p.start_time && p.end_time) return Math.max(5, toMin(p.end_time) - toMin(p.start_time));
  return p.duration;
}
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** The fields worth changing for each kind of card. */
function CardEditor({ p, onChange }: { p: Proposal; onChange: (f: Partial<Proposal>) => void }) {
  const day = (value: string | null | undefined, set: (v: string | null) => void) => (
    <label className="field cmd-field-day"><span>Day</span><input className="input" type="date" value={value ?? ""} onChange={(e) => set(e.target.value || null)} /></label>
  );
  const time = (label: string, value: string | null | undefined, set: (v: string | null) => void) => (
    <label className="field cmd-field-time"><span>{label}</span><input className="input" type="time" value={value ?? ""} onChange={(e) => set(e.target.value || null)} /></label>
  );
  const minutes = (label: string, value: number | null | undefined, set: (v: number | null) => void) => (
    <label className="field cmd-field-time">
      <span>{label}</span>
      <input className="input" type="number" min={0} step={1} inputMode="numeric" value={value ?? ""} onChange={(e) => set(e.target.value ? Math.max(1, Math.round(Number(e.target.value))) : null)} />
    </label>
  );

  switch (p.kind) {
    case "create":
    case "move":
    case "schedule":
      return (
        <div className="cmd-editor">
          {p.kind === "create" && (
            <label className="field" style={{ flex: "1 1 220px" }}><span>Title</span><input className="input" value={p.title} onChange={(e) => onChange({ title: e.target.value })} /></label>
          )}
          {day(p.date, (v) => onChange({ date: v }))}
          {time("Time", p.start_time, (v) => onChange({ start_time: v }))}
          {minutes("Minutes", p.duration, (v) => onChange({ duration: v }))}
        </div>
      );
    case "update_task": {
      const f = p.fields ?? {};
      const set = (k: keyof NonNullable<Proposal["fields"]>, v: unknown) => onChange({ fields: { ...f, [k]: v } });
      return (
        <div className="cmd-editor">
          {f.title !== undefined && (
            <label className="field" style={{ flex: "1 1 220px" }}><span>New title</span><input className="input" value={f.title ?? ""} onChange={(e) => set("title", e.target.value)} /></label>
          )}
          {(f.date !== undefined || f.start_time !== undefined) && (
            <>
              {day(f.date ?? p.date, (v) => set("date", v))}
              {time("Time", f.start_time ?? null, (v) => set("start_time", v))}
            </>
          )}
          {f.duration !== undefined && minutes("Minutes", f.duration, (v) => set("duration", v))}
        </div>
      );
    }
    case "meeting_review":
      return (
        <div className="cmd-editor">
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", flexBasis: "100%" }} role="group" aria-label="What happened">
            {(["attended", "didnt", "different_time"] as const).map((a) => (
              <button key={a} type="button" className="pill" aria-pressed={p.answer === a} style={{ height: 44 }} onClick={() => onChange({ answer: a })}>
                {a === "attended" ? (p.event_id ? "Attended" : "Done") : a === "didnt" ? (p.event_id ? "Didn’t attend" : "Didn’t happen") : "Different time"}
              </button>
            ))}
          </div>
          {p.answer === "different_time" && (
            <>
              {time("From", p.start_time, (v) => onChange({ start_time: v }))}
              {time("To", p.end_time, (v) => onChange({ end_time: v }))}
            </>
          )}
        </div>
      );
    case "hide_meeting":
      return (
        <div className="cmd-editor" role="group" aria-label="Which meetings">
          <button type="button" className="pill" aria-pressed={p.scope !== "series"} style={{ height: 44 }} onClick={() => onChange({ scope: "this" })}>Just this one</button>
          <button type="button" className="pill" aria-pressed={p.scope === "series"} style={{ height: 44 }} onClick={() => onChange({ scope: "series" })}>Every one in the series</button>
        </div>
      );
    case "log_time":
      return (
        <div className="cmd-editor">
          <label className="field" style={{ flex: "1 1 200px" }}><span>On</span><input className="input" value={p.title} onChange={(e) => onChange({ title: e.target.value })} /></label>
          {minutes("Minutes", p.minutes, (v) => onChange({ minutes: v, duration: v }))}
          {day(p.date, (v) => onChange({ date: v }))}
          {time("From", p.start_time, (v) => onChange({ start_time: v }))}
        </div>
      );
    case "habit_log":
      return (
        <div className="cmd-editor">
          {p.count != null
            ? minutes("Count for the day", p.count, (v) => onChange({ count: v ?? 0 }))
            : minutes("Minutes for the day", p.minutes, (v) => onChange({ minutes: v }))}
        </div>
      );
    case "create_project":
      return (
        <div className="cmd-editor">
          <label className="field" style={{ flex: "1 1 220px" }}><span>Name</span><input className="input" value={p.title} onChange={(e) => onChange({ title: e.target.value })} /></label>
        </div>
      );
    default:
      return null;
  }
}
