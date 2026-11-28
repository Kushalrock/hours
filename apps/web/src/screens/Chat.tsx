// Assistant chat: a conversation about the person's own time, with proposed changes shown as
// dashed cards to confirm. `?q=` starts a conversation. `?find=1` (with optional `date` and
// comma-separated `ids`) opens Find time instead, which also works with the assistant off.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { addDays, isDone, toDateStr, type Task } from "@hours/shared";
import { AppShell } from "../components/AppShell.tsx";
import { FindTime } from "../components/FindTime.tsx";
import { IconArrowLeft, IconArrowRight, IconPlus } from "../components/icons.tsx";
import { useIsPhone, useUI } from "../app/ui.tsx";
import {
  CHAT_STORE_KEY, applyProposal, assistantFailure, chat, getUsage, proposalAction, proposalCategory, proposalNote, proposalTitle, proposalWhen,
  turnOffAssistant, useAiEnabled,
  type ChatTurn, type Proposal, type Usage,
} from "../data/assistant.ts";
import type { AssistantErrorView } from "@hours/shared";
import { store, useAll } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";

interface Turn extends ChatTurn {
  id: string;
  proposals?: Proposal[];
  drafts?: string[];
  /** Proposal ids the person has added. */
  added?: string[];
  /** Proposal ids dismissed with "Not now". */
  dismissed?: string[];
}

const STORE_KEY = CHAT_STORE_KEY;

function loadTurns(): Turn[] {
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    return raw ? (JSON.parse(raw) as Turn[]) : [];
  } catch {
    return [];
  }
}

function saveTurns(turns: Turn[]) {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(turns.slice(-40)));
  } catch {
    /* storage unavailable */
  }
}

export function ChatScreen() {
  const search = useSearch();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const [, navigate] = useLocation();
  const phone = useIsPhone();
  const close = () => (history.length > 1 ? history.back() : navigate("/"));

  if (params.get("find")) {
    return (
      <Frame phone={phone}>
        <FindTimeRoute params={params} onClose={close} />
      </Frame>
    );
  }
  return <Conversation initial={params.get("q") ?? ""} onClose={close} />;
}

function Frame({ phone, children }: { phone: boolean; children: ReactNode }) {
  if (phone) return <div className="page" style={{ gap: 18 }}>{children}</div>;
  return <AppShell>{children}</AppShell>;
}

/** Find time for the tasks named in the URL, or for the day's unscheduled tasks. */
function FindTimeRoute({ params, onClose }: { params: URLSearchParams; onClose: () => void }) {
  const { now } = useUI();
  const date = params.get("date") ?? addDays(toDateStr(now), 1);
  const ids = (params.get("ids") ?? "").split(",").filter(Boolean);
  // Fixed once on open so placing a task does not reshuffle the list.
  const [chosen] = useState<Task[]>(() =>
    ids.length
      ? ids.map((id) => store.get("task", id)).filter((t): t is Task => !!t)
      : store.all("task").filter((t) => t.date === date && !t.start_time && !isDone(t)),
  );
  return <FindTime date={date} tasks={chosen} ask={params.get("q") ?? undefined} onClose={onClose} />;
}

function Conversation({ initial, onClose }: { initial: string; onClose: () => void }) {
  const ai = useAiEnabled();
  const phone = useIsPhone();
  const { study } = useTheme();
  const [turns, setTurns] = useState<Turn[]>(loadTurns);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AssistantErrorView | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const started = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => saveTurns(turns), [turns]);
  useEffect(() => endRef.current?.scrollIntoView({ block: "end" }), [turns.length, busy]);
  useEffect(() => {
    if (ai) getUsage().then(setUsage).catch(() => {});
  }, [ai]);

  const send = async (q: string) => {
    const line = q.trim();
    if (!line || busy) return;
    const user: Turn = { id: `u${Date.now()}`, role: "user", content: line };
    const next = [...turns, user];
    setTurns(next);
    setText("");
    setError(null);
    setBusy(true);
    try {
      const res = await chat(next.map((t) => ({ role: t.role, content: t.content })));
      setUsage(res.usage);
      setModel(res.model);
      setTurns((ts) => [...ts, { id: `a${Date.now()}`, role: "assistant", content: res.reply, proposals: res.proposals, drafts: res.drafts }]);
    } catch (e) {
      setError(assistantFailure(e));
    } finally {
      setBusy(false);
    }
  };

  // ?q= starts a conversation once.
  useEffect(() => {
    if (!ai || started.current || !initial.trim()) return;
    started.current = true;
    void send(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ai, initial]);

  const newConversation = () => {
    setTurns([]);
    setError(null);
    inputRef.current?.focus();
  };

  const patchTurn = (id: string, fn: (t: Turn) => Turn) => setTurns((ts) => ts.map((t) => (t.id === id ? fn(t) : t)));

  const usageLine = usage
    ? usage.limit != null
      ? `${usage.used} of ${usage.limit} ${phone ? "today" : "requests used today"}`
      : `${usage.used} ${usage.used === 1 ? "request" : "requests"} today`
    : "";

  const header = (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        paddingBottom: phone ? 0 : "1rem",
        borderBottom: phone ? undefined : "1px solid var(--rule)",
      }}
    >
      {phone && (
        <button type="button" className="icon-btn" aria-label="Back" onClick={onClose} style={{ marginLeft: -10 }}>
          <IconArrowLeft />
        </button>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 2, alignItems: phone ? "center" : "flex-start" }}>
        <span className={phone ? undefined : "serif"} style={{ fontSize: phone ? 16 : 24 }}>Assistant</span>
        {ai && (usageLine || model) && (
          <span className="quiet" style={{ fontSize: phone ? 11 : 12 }}>
            {!phone && model ? `${model}  ·  ` : ""}{usageLine}
          </span>
        )}
      </div>
      {ai ? (
        <button type="button" className="icon-btn" aria-label="New conversation" onClick={newConversation} style={{ marginRight: phone ? -10 : 0 }}>
          <IconPlus />
        </button>
      ) : (
        <span style={{ width: 44 }} />
      )}
    </div>
  );

  // With the assistant off, nothing AI-only renders: just a plain pointer to Settings.
  if (!ai) {
    const off = (
      <div style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 640 }}>
        {header}
        <p className="serif" style={{ margin: 0, fontSize: phone ? 22 : 28, fontWeight: 300, lineHeight: 1.3 }}>The assistant is off.</p>
        <p className="quiet" style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>
          Hours works fully with its plain rules. You can turn the assistant on in <Link href="/settings/assistant">Settings › Assistant</Link>.
        </p>
      </div>
    );
    return phone ? <div className="page">{off}</div> : <AppShell>{off}</AppShell>;
  }

  const userStyle: CSSProperties = phone
    ? { margin: "0 0 0 48px", alignSelf: "flex-end", padding: "12px 16px", borderRadius: "20px 20px 6px 20px", background: "var(--surface)", border: "1px solid var(--border)", fontSize: 16, lineHeight: 1.4 }
    : { margin: "0 0 0 3rem", alignSelf: "flex-end", textAlign: "right", fontSize: 19, lineHeight: 1.4, fontStyle: study ? "italic" : undefined, color: "var(--quiet)" };
  const replyStyle: CSSProperties = { margin: 0, fontSize: phone ? 18 : 20, fontWeight: study ? 400 : 300, lineHeight: 1.45 };

  const body = (
    <div style={{ display: "flex", flexDirection: "column", gap: phone ? 18 : "1.5rem", maxWidth: 720, width: "100%", flexGrow: 1 }}>
      {header}
      <div style={{ display: "flex", flexDirection: "column", gap: phone ? 16 : "1.5rem", flexGrow: 1 }} aria-live="polite">
        {turns.length === 0 && !busy && (
          <p className="quiet serif" style={{ margin: 0, fontSize: 18, fontStyle: study ? "italic" : undefined }}>
            Ask about your days, weeks or plans. Anything I suggest waits for your yes.
          </p>
        )}
        {turns.map((t) =>
          t.role === "user" ? (
            <p key={t.id} className={phone ? undefined : "serif"} style={userStyle}>{t.content}</p>
          ) : (
            <div key={t.id} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {t.content.split(/\n{2,}/).filter(Boolean).map((para, i) => (
                <p key={i} className="serif" style={replyStyle}>{para}</p>
              ))}
              {t.proposals && t.proposals.length > 0 && (
                <ProposalCard
                  proposals={t.proposals}
                  added={t.added ?? []}
                  dismissed={t.dismissed ?? []}
                  onAdd={(ps) => {
                    store.batch(() => ps.forEach((p) => applyProposal(p)));
                    patchTurn(t.id, (x) => ({ ...x, added: [...(x.added ?? []), ...ps.map((p) => p.id)] }));
                  }}
                  onChange={(p, fields) => patchTurn(t.id, (x) => ({ ...x, proposals: x.proposals!.map((q) => (q.id === p.id ? { ...q, ...fields } : q)) }))}
                  onDismiss={() => patchTurn(t.id, (x) => ({ ...x, dismissed: x.proposals!.map((p) => p.id) }))}
                />
              )}
              {t.drafts?.map((d, i) => <DraftCard key={i} text={d} />)}
            </div>
          ),
        )}
        {busy && <p className="quiet" role="status" style={{ margin: 0, fontSize: 14 }}>Thinking…</p>}
        {error && (
          <div role="status" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.45 }}>{error.message}</p>
            <div className="cmd-result-actions">
              {error.retry && turns.at(-1)?.role === "user" && (
                <button type="button" className="btn" onClick={() => { const last = turns.at(-1)!; setTurns((ts) => ts.slice(0, -1)); void send(last.content); }}>Try again</button>
              )}
              {error.settings && <Link href="/settings/assistant" className="link-btn cmd-result-link">Settings › Assistant</Link>}
              {error.turnOff && <button type="button" className="btn" style={{ border: "none" }} onClick={() => { turnOffAssistant(); setError(null); }}>Turn off the assistant</button>}
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {phone && (
        <div style={{ display: "flex", gap: 6, overflowX: "auto", scrollbarWidth: "none" }}>
          {["Plan tomorrow", "What’s overdue?", "Next week"].map((s) => (
            <button key={s} type="button" className="pill" style={{ flexShrink: 0, fontSize: 13, height: 44 }} disabled={busy} onClick={() => void send(s)}>
              {s}
            </button>
          ))}
        </div>
      )}

      <form
        className="addbar"
        style={{ minHeight: 54, background: phone ? "var(--surface)" : "var(--ground)" }}
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <label htmlFor="chat-input" className="sr-only">Message the assistant</label>
        <input
          id="chat-input"
          ref={inputRef}
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={phone ? "Ask anything about your time…" : "Ask about your days, weeks or plans…"}
          className={study ? "serif" : undefined}
          style={{ fontStyle: study ? "italic" : undefined, fontSize: phone ? 16 : 17 }}
          enterKeyHint="send"
        />
        <button type="submit" className="round-btn" aria-label="Send" disabled={busy || !text.trim()}>
          <IconArrowRight size={18} />
        </button>
      </form>
    </div>
  );

  return phone ? <div className="page" style={{ gap: 0 }}>{body}</div> : <AppShell>{body}</AppShell>;
}

/** Dashed card in the category colour. Add (one), Add all (several), Change (edit day and time inline). */
export function ProposalCard({
  proposals,
  added,
  dismissed,
  onAdd,
  onChange,
  onDismiss,
}: {
  proposals: Proposal[];
  added: string[];
  dismissed: string[];
  onAdd: (ps: Proposal[]) => void;
  onChange: (p: Proposal, fields: Partial<Proposal>) => void;
  onDismiss: () => void;
}) {
  const { colour } = useTheme();
  const phone = useIsPhone();
  const [editing, setEditing] = useState(false);
  useAll("task"); // re-render when task titles change
  const open = proposals.filter((p) => !added.includes(p.id) && !dismissed.includes(p.id));
  const cat = proposalCategory(proposals[0]!);
  const catColour = colour(cat ? store.get("category", cat)?.colour : null);

  if (!open.length) {
    const n = added.length;
    return (
      <span className="quiet" style={{ fontSize: 12 }}>
        {n ? `Done${n > 1 ? `, ${n} changes` : ""}` : "Left as it was"}
      </span>
    );
  }

  // Cards that change existing things say "Do it"; new tasks say "Add".
  const allNew = open.every((p) => p.kind === "create" || p.kind === "create_project");
  const addLabel = allNew
    ? open.length === 1 ? "Add" : open.length === 2 ? "Add both" : "Add all"
    : open.length === 1 ? "Do it" : "Do all";
  return (
    <div className="proposal" style={{ ["--cat" as string]: catColour, flexDirection: "column", alignItems: "stretch", gap: 10, padding: phone ? "14px 16px" : "16px 18px" }}>
      <span className="label" style={{ fontSize: phone ? 11 : 12 }}>Proposed</span>
      {open.map((p) => (
        <div key={p.id} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 15, flexWrap: "wrap" }}>
            <span>{proposalTitle(p)}</span>
            <span className="quiet">{proposalWhen(p)}</span>
          </div>
          {!(p.kind === "create" || p.kind === "move" || p.kind === "schedule") && <span style={{ fontSize: 14 }}>{proposalAction(p)}</span>}
          {p.reason && <span className="quiet" style={{ fontSize: 12 }}>{p.reason}</span>}
          {proposalNote(p) && <span className="quiet" style={{ fontSize: 12 }}>{proposalNote(p)}</span>}
          {p.conflict && <span className="quiet" style={{ fontSize: 12 }}>{p.conflict}</span>}
          {p.new_project && <span className="quiet" style={{ fontSize: 12 }}>No project called {p.new_project.name} yet. It is created with this.</span>}
          {editing && (p.kind === "create" || p.kind === "move" || p.kind === "schedule") && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingTop: 4 }}>
              <label className="field" style={{ width: 170 }}>
                <span>Day</span>
                <input className="input" type="date" value={p.date ?? ""} onChange={(e) => onChange(p, { date: e.target.value || null })} />
              </label>
              <label className="field" style={{ width: 130 }}>
                <span>Time</span>
                <input className="input" type="time" value={p.start_time ?? ""} onChange={(e) => onChange(p, { start_time: e.target.value || null })} />
              </label>
              {open.length > 1 && (
                <button type="button" className="btn" style={{ alignSelf: "flex-end" }} onClick={() => onAdd([p])}>Add this one</button>
              )}
            </div>
          )}
        </div>
      ))}
      <div style={{ display: "flex", gap: 8, paddingTop: 4, flexWrap: "wrap" }}>
        <button type="button" className="btn primary" style={{ height: 44, fontSize: 14 }} onClick={() => onAdd(open)}>{addLabel}</button>
        <button type="button" className="btn" style={{ height: 44, fontSize: 14 }} aria-pressed={editing} onClick={() => setEditing((v) => !v)}>
          {editing ? "Done changing" : "Change"}
        </button>
        <button type="button" className="btn" style={{ height: 44, fontSize: 14, border: "none" }} onClick={onDismiss}>Not now</button>
      </div>
    </div>
  );
}

function DraftCard({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="card" style={{ padding: 16, borderRadius: 16, display: "flex", flexDirection: "column", gap: 10 }}>
      <span className="label" style={{ fontSize: 12 }}>Draft note</span>
      <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 15, lineHeight: 1.5 }}>{text}</p>
      <div>
        <button
          type="button"
          className="btn"
          style={{ height: 44, fontSize: 14 }}
          onClick={() => {
            navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {});
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}
