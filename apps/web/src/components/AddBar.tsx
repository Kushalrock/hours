// The add bar: one line of text becomes a task. What you typed shows as solid chips,
// defaults as dashed chips. Voice (where the platform has speech recognition) feeds the same parser.
//
// With the assistant on, a line that reads as an instruction ("delete the 1 pm meeting", "move gym
// to 7", "I spent an hour on email", a question) goes to the assistant instead, and its proposals
// show right under the bar to confirm one by one (CommandResult). A line that could be either shows
// "Add as task" / "Ask assistant"; Enter still adds it. With the assistant off nothing changes.

import { useEffect, useRef, useState } from "react";
import { commandIntent, type EntryPoint } from "@hours/shared";
import { addFromLine, previewLine, settings, type AddPlace } from "../data/actions.ts";
import { useRecord } from "../data/store.ts";
import { modKey, useUI } from "../app/ui.tsx";
import { IconMic } from "./icons.tsx";
import { Chips } from "./Chips.tsx";
import { CommandResult, useCommand } from "./CommandResult.tsx";

type SpeechRec = {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function speechRecognition(): (new () => SpeechRec) | null {
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function AddBar({
  placeholder,
  entry = "add_bar",
  place,
  voice = false,
  onAdded,
  assistant = true,
}: {
  placeholder?: string;
  entry?: EntryPoint;
  place?: AddPlace;
  voice?: boolean;
  onAdded?: () => void;
  /** Let instructions and questions go to the assistant (when it is on). Off on the ambient screen. */
  assistant?: boolean;
}) {
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const ui = useUI();
  const recRef = useRef<SpeechRec | null>(null);
  useRecord("settings", "settings");
  const ai = assistant && settings().ai_enabled;
  const cmd = useCommand();
  const preview = text.trim() ? previewLine(text, entry, place) : null;
  const intent = ai && preview ? commandIntent(text, { unparsed: preview.parsed.looksUnparsed }) : "add";
  const Rec = voice ? speechRecognition() : null;

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 2500);
    return () => clearTimeout(t);
  }, [note]);

  const addLine = (line: string) => {
    const t = addFromLine(line, entry, place);
    if (t) {
      setText("");
      setNote(`Added “${t.title}”`);
      onAdded?.();
    }
  };

  const ask = (line: string) => {
    setText("");
    void cmd.run(line);
  };

  // The bar often sits at the bottom of the page; bring the answer into view as it changes.
  const wrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (cmd.state.status === "idle") return;
    requestAnimationFrame(() => wrapRef.current?.scrollIntoView({ block: "end", behavior: "smooth" }));
  }, [cmd.state.status]);

  // Never lose what was typed: if the assistant fails, the line comes back into the bar.
  useEffect(() => {
    if (cmd.state.status === "error" && !text) setText(cmd.state.line);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cmd.state.status]);

  const submit = () => {
    const line = text.trim();
    if (!line) return;
    if (intent === "command") ask(line);
    else addLine(line);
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
    r.onresult = (e) => {
      const parts = Array.from(e.results).map((res) => res[0]?.transcript ?? "");
      setText(parts.join(" "));
    };
    r.onend = () => setListening(false);
    recRef.current = r;
    setListening(true);
    r.start();
  };

  const ph = placeholder ?? (ai ? "Add a task, or tell Hours what changed" : "Add a task, like “call bank tomorrow at 4”");
  // Keep focus in the input when a choice in the preview is clicked.
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  return (
    <div className="addbar-wrap" ref={wrapRef}>
    <label className="addbar">
      <span className="sr-only">{ai ? "Add a task or ask" : "Add a task"}</span>
      {preview && intent !== "add" && (
        <div className="addbar-preview addbar-choice" aria-live="polite">
          {intent === "command" ? (
            <>
              <span className="quiet" style={{ fontSize: 13, marginRight: 4 }}>Enter asks the assistant</span>
              <button type="button" className="pill" onMouseDown={keepFocus} onClick={() => addLine(text.trim())}>Add as task instead</button>
            </>
          ) : (
            <>
              <button type="button" className="pill" onMouseDown={keepFocus} onClick={() => addLine(text.trim())}>Add as task</button>
              <button type="button" className="pill" onMouseDown={keepFocus} onClick={() => ask(text.trim())}>Ask assistant</button>
            </>
          )}
        </div>
      )}
      {preview && intent === "add" && preview.chips.length > 0 && (
        <div className="addbar-preview" aria-live="polite">
          <span style={{ fontSize: 14, alignSelf: "center", marginRight: 4 }}>{preview.parsed.title || "…"}</span>
          <Chips chips={preview.chips} />
        </div>
      )}
      <input
        type="text"
        value={text}
        placeholder={ph}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
          if (e.key === "Escape") {
            if (text) setText("");
            else cmd.clear();
          }
        }}
        enterKeyHint="done"
      />
      {note && <span className="quiet" style={{ fontSize: 13, whiteSpace: "nowrap" }} role="status">{note}</span>}
      {!note && !Rec && (
        <button type="button" className="kbd" style={{ background: "transparent", cursor: "pointer" }} onClick={() => ui.setCommandOpen(true)}>
          {modKey}
        </button>
      )}
      {Rec && (
        <button type="button" className="round-btn" aria-label={listening ? "Stop listening" : "Speak"} aria-pressed={listening} onClick={toggleVoice}>
          <IconMic size={18} />
        </button>
      )}
    </label>
    {ai && <CommandResult cmd={cmd} onAddAsTask={(line) => { addLine(line); setText(""); }} />}
    </div>
  );
}
