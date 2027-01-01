// Command bar (Ctrl/Cmd K), design/designs/CommandBar.html. One input that adds a task with a live
// chip preview, searches tasks, projects, categories and habits, runs commands, and, when the
// assistant is on, asks the assistant: its proposals show inline as cards to confirm (CommandResult).
// Lines that read as instructions put "Ask" first. With AI off the ask option is not shown at all.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLocation } from "wouter";
import { commandIntent, fmtChipDate, fuzzyScore, type ThemeChoice } from "@hours/shared";
import { modKey, useUI } from "../app/ui.tsx";
import { useAuth } from "../app/auth.tsx";
import { addFromLine, previewLine, settings } from "../data/actions.ts";
import { useAll } from "../data/store.ts";
import { whenLabel } from "../data/tasks.ts";
import { useTheme } from "../theme/theme.tsx";
import { pauseNotifications, resumeNotifications, usePausedUntil } from "../data/devicePrefs.ts";
import { breatherNow, endBreather, openBreather } from "../data/breather.ts";
import { Chips } from "./Chips.tsx";
import { IconSearch } from "./icons.tsx";
import { QuickAddHost, openQuickAdd } from "./QuickAddSheet.tsx";
import { CommandResult, useCommand } from "./CommandResult.tsx";
import "./capture.css";

type Group = "Add" | "Ask" | "Commands" | "Go to" | "Tasks" | "Habits";

interface Item {
  key: string;
  group: Group;
  label: ReactNode;
  meta?: string;
  dot?: string;
  done?: boolean;
  score: number;
  run: () => void;
}

interface Command {
  label: string;
  /** Slash aliases, without the slash. */
  aliases: string[];
  hint?: string;
  run: () => void;
}

export function CommandBar() {
  const { commandOpen } = useUI();
  return (
    <>
      {commandOpen && <CommandDialog />}
      <QuickAddHost />
    </>
  );
}

function CommandDialog() {
  const { setCommandOpen, openTask } = useUI();
  const { setChoice, colour } = useTheme();
  const { signOut } = useAuth();
  const [, navigate] = useLocation();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const tasks = useAll("task");
  const projects = useAll("project");
  const categories = useAll("category");
  const habits = useAll("habit");
  useAll("settings");
  const ai = settings().ai_enabled;
  const paused = usePausedUntil();
  const breather = !!breatherNow();
  const cmd = useCommand();

  const close = () => setCommandOpen(false);
  const go = (path: string) => () => {
    close();
    navigate(path);
  };

  const commands: Command[] = useMemo(() => {
    const theme = (c: ThemeChoice, label: string): Command => ({
      label: `Switch theme: ${label}`,
      aliases: ["theme", c],
      run: () => setChoice(c),
    });
    return [
      { label: "Go to Today", aliases: ["today"], run: go("/") },
      { label: "Go to Week", aliases: ["week"], run: go("/week") },
      { label: "Go to Inbox", aliases: ["inbox"], run: go("/inbox") },
      { label: "Go to Projects", aliases: ["projects"], run: go("/projects") },
      { label: "Go to Habits", aliases: ["habits"], run: go("/habits") },
      { label: "Go to Review", aliases: ["review"], run: go("/review") },
      { label: "Go to Settings", aliases: ["settings"], run: go("/settings") },
      { label: "Close the day", aliases: ["close"], hint: "/close", run: go("/close") },
      { label: "Ambient mode", aliases: ["ambient"], hint: "/ambient", run: go("/ambient") },
      { label: "Quick add", aliases: ["add", "quick"], run: () => { close(); openQuickAdd(); } },
      theme("system", "System"),
      theme("paper", "Paper"),
      theme("ink", "Ink"),
      theme("study", "Study"),
      paused
        ? { label: "Resume notifications on this device", aliases: ["notifications", "unpause", "resume"], run: () => { resumeNotifications(); close(); } }
        : { label: "Pause notifications on this device", aliases: ["notifications", "pause", "mute", "silence"], run: () => { pauseNotifications("forever"); close(); } },
      { label: breather ? "Change your breather" : "Take a breather", aliases: ["breather", "travel", "vacation", "away", "pause"], run: () => { close(); openBreather(); } },
      ...(breather ? [{ label: "I’m back", aliases: ["back", "breather"], hint: "Ends the breather", run: () => { endBreather(); close(); } }] : []),
      { label: "Sign out", aliases: ["signout", "logout"], run: () => { close(); void signOut(); } },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, breather]);

  const text = q.trim();
  const slash = text.startsWith("/");
  // "go to Work" should find Work.
  const bare = text.replace(/^(go\s*to|goto|open|show)\s+/i, "");
  const preview = text && !slash ? previewLine(text, "command_bar") : null;

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    if (!text) {
      commands.slice(0, 10).forEach((c, i) => out.push({ key: `c${i}`, group: "Commands", label: c.label, meta: c.hint, score: 0, run: c.run }));
      return out;
    }
    if (slash) {
      const s = text.slice(1).toLowerCase();
      commands.forEach((c, i) => {
        const hit = c.aliases.some((a) => a.startsWith(s.split(/\s+/)[0] ?? "")) && (s.split(/\s+/).length < 2 || c.aliases.some((a) => a.startsWith(s.split(/\s+/)[1]!)));
        if (hit) out.push({ key: `c${i}`, group: "Commands", label: c.label, meta: c.hint, score: 50, run: c.run });
      });
      return out;
    }

    const best = (...scores: (number | null)[]) => {
      const v = scores.filter((x): x is number => x != null);
      return v.length ? Math.max(...v) : null;
    };

    const cmds: Item[] = [];
    commands.forEach((c, i) => {
      const s = best(fuzzyScore(text, c.label), fuzzyScore(bare, c.label.replace(/^Go to |^Switch theme: /, "")), ...c.aliases.map((a) => (fuzzyScore(text, a) ?? -1) >= 80 ? 70 : null));
      if (s != null && s >= 10) cmds.push({ key: `c${i}`, group: "Commands", label: c.label, meta: c.hint, score: s, run: c.run });
    });

    const places: Item[] = [];
    for (const c of categories) {
      if (c.archived) continue;
      const s = best(fuzzyScore(bare, c.name), fuzzyScore(text, `Go to ${c.name}`));
      if (s != null) places.push({ key: `cat${c.id}`, group: "Go to", label: `Go to ${c.name}`, meta: "Category", dot: colour(c.colour), score: s, run: go(`/categories/${c.id}`) });
    }
    for (const p of projects) {
      if (p.archived) continue;
      const s = best(fuzzyScore(bare, p.name), fuzzyScore(text, `Go to ${p.name}`));
      const cat = categories.find((c) => c.id === p.category);
      if (s != null) places.push({ key: `p${p.id}`, group: "Go to", label: `Go to ${p.name}`, meta: cat ? `Project · ${cat.name}` : "Project", dot: cat ? colour(cat.colour) : undefined, score: s, run: go(`/projects/${p.id}`) });
    }

    const now = new Date();
    const found: Item[] = [];
    for (const t of tasks) {
      const s = fuzzyScore(text, t.title);
      if (s == null) continue;
      const p = projects.find((x) => x.id === t.project);
      const cat = categories.find((c) => c.id === (t.category ?? p?.category));
      const meta = t.completed_at
        ? `Done · ${fmtChipDate(t.completed_at.slice(0, 10), now)}`
        : [whenLabel(t, now), p?.name ?? cat?.name].filter(Boolean).join(" · ");
      found.push({
        key: `t${t.id}`, group: "Tasks", label: t.title, meta, dot: cat ? colour(cat.colour) : undefined, done: !!t.completed_at,
        score: s - (t.completed_at ? 5 : 0),
        run: () => { close(); openTask(t.id); },
      });
    }

    const hab: Item[] = [];
    for (const h of habits) {
      if (h.archived) continue;
      const s = fuzzyScore(bare, h.name);
      const cat = categories.find((c) => c.id === h.category);
      if (s != null) hab.push({ key: `h${h.id}`, group: "Habits", label: h.name, meta: "Habit", dot: cat ? colour(cat.colour) : undefined, score: s, run: go(`/habits/${h.id}`) });
    }

    const top = <T extends Item>(list: T[], n: number) => list.sort((a, b) => b.score - a.score).slice(0, n);
    const topCmds = top(cmds, 4);
    const topPlaces = top(places, 5);
    const strongNav = Math.max(topCmds[0]?.score ?? 0, topPlaces[0]?.score ?? 0) >= 80;

    const add: Item[] = preview?.parsed.title
      ? [{ key: "add", group: "Add", label: <>Add “{preview.parsed.title}”</>, meta: "↵", score: 0, run: () => addNow() }]
      : [];
    const ask: Item[] = ai ? [{ key: "ask", group: "Ask", label: <>Ask the assistant “{text}”</>, meta: "Tab", score: 0, run: () => askNow() }] : [];

    const nav = [...topCmds, ...topPlaces].sort((a, b) => b.score - a.score);
    // An instruction ("move the 1 pm meeting to 3") puts Ask ahead of Add.
    const first = ai && commandIntent(text, { unparsed: preview?.parsed.looksUnparsed }) === "command" ? [...ask, ...add] : [...add, ...ask];
    return strongNav
      ? [...nav, ...first, ...top(found, 6), ...top(hab, 4)]
      : [...first, ...nav, ...top(found, 6), ...top(hab, 4)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, tasks, projects, categories, habits, ai, colour]);

  useEffect(() => setSel(0), [text]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 2500);
    return () => clearTimeout(t);
  }, [note]);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  function addNow() {
    const t = addFromLine(text, "command_bar");
    if (t) {
      setQ("");
      setNote(`Added “${t.title}”`);
    }
  }
  function askNow() {
    if (!ai || !text) return;
    void cmd.run(text);
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    // While the assistant's answer is showing, the result list is hidden; keys act on the cards instead.
    if (cmd.state.status !== "idle" && (e.key === "Enter" || e.key.startsWith("Arrow"))) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (items.length) setSel((s) => (s + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length) setSel((s) => (s - 1 + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if ((e.ctrlKey || e.metaKey) && preview?.parsed.title) addNow();
      else items[sel]?.run();
    } else if (e.key === "Tab" && ai && text) {
      e.preventDefault();
      askNow();
    }
  };

  let lastGroup: Group | null = null;

  return (
    <>
      <div className="scrim" onClick={close} />
      <div className="dialog cmd" role="dialog" aria-modal="true" aria-label="Command bar">
        <label className="cmd-input">
          <span className="sr-only">{ai ? "Add, ask or search" : "Add or search"}</span>
          <IconSearch size={20} />
          <input
            type="text"
            autoFocus
            value={q}
            placeholder={ai ? "Add a task, search, or ask" : "Add a task, search, or type / for commands"}
            role="combobox"
            aria-expanded="true"
            aria-controls="cmd-list"
            aria-activedescendant={items[sel] ? `cmd-${items[sel]!.key}` : undefined}
            onChange={(e) => {
              setQ(e.target.value);
              if (cmd.state.status !== "idle") cmd.clear();
            }}
            onKeyDown={onKey}
          />
          <span className="kbd">Esc</span>
        </label>

        {cmd.state.status !== "idle" && (
          <div style={{ padding: "12px 18px 16px" }}>
            <CommandResult cmd={cmd} onAddAsTask={(line) => { const t = addFromLine(line, "command_bar"); if (t) { setQ(""); setNote(`Added “${t.title}”`); } }} />
          </div>
        )}

        {cmd.state.status === "idle" && preview && preview.chips.length > 0 && (
          <div className="cmd-preview" aria-live="polite">
            <Chips chips={preview.chips} />
          </div>
        )}

        <div className="cmd-list" id="cmd-list" role="listbox" ref={listRef} aria-label="Results" hidden={cmd.state.status !== "idle"}>
          {items.length === 0 && <p className="cmd-empty quiet" style={{ margin: 0 }}>{slash ? "No command by that name." : "Nothing matches."}</p>}
          {items.map((it, i) => {
            const header = it.group !== lastGroup && it.group !== "Add" && it.group !== "Ask";
            lastGroup = it.group;
            return (
              <div key={it.key}>
                {header && <span className="label cmd-group-label">{it.group}</span>}
                <button
                  type="button"
                  id={`cmd-${it.key}`}
                  role="option"
                  aria-selected={i === sel}
                  className={`cmd-item${it.done ? " done" : ""}`}
                  onMouseMove={() => sel !== i && setSel(i)}
                  onClick={() => it.run()}
                >
                  <span className="cmd-item-main">
                    {it.dot && <span className="dot sm" style={{ background: it.dot }} />}
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{it.label}</span>
                  </span>
                  {it.meta && <span className="cmd-item-meta">{it.meta}</span>}
                </button>
              </div>
            );
          })}
        </div>

        <div className="cmd-foot" role="status">
          {note ? (
            <span>{note}</span>
          ) : (
            <>
              <span>↑↓ move</span>
              <span>↵ choose</span>
              {ai && <span>Tab ask instead</span>}
              <span className="end">Type a task and press {modKey.replace(" K", "")} ↵ to add it straight away</span>
            </>
          )}
        </div>
      </div>
    </>
  );
}
