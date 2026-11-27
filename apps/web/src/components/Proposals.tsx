// Proposed slots from the planner, shown as dashed cards in the category colour.
// Nothing changes until the user presses Add (one card) or Add all.

import { useEffect, useState } from "react";
import { dayName, formatTime, fromDateStr, minutesOf, taskCategory, timeFromMinutes, type Placement } from "@hours/shared";
import { applyPlacements } from "../data/planning.ts";
import { store } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";
import { useIsPhone } from "../app/ui.tsx";

export function slotLabel(p: Placement): string {
  const d = fromDateStr(p.date);
  return `${dayName(p.date, true)} ${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "short" })}  ·  ${formatTime(timeFromMinutes(p.start))} – ${formatTime(timeFromMinutes(p.end), true)}`;
}

export function Proposals({
  placements,
  unplaced = 0,
  onDone,
}: {
  placements: Placement[];
  /** How many tasks did not fit. */
  unplaced?: number;
  /** Called when every proposal is added or the list is dismissed. */
  onDone: () => void;
}) {
  const { colour, study } = useTheme();
  const phone = useIsPhone();
  const [list, setList] = useState(placements);
  const [editing, setEditing] = useState<string | null>(null);

  useEffect(() => setList(placements), [placements]);

  const projects = store.map("project");
  const categories = store.map("category");

  const add = (ps: Placement[]) => {
    applyPlacements(ps);
    const left = list.filter((p) => !ps.some((q) => q.id === p.id));
    setList(left);
    if (!left.length) onDone();
  };

  const change = (id: string, fields: Partial<Placement>) =>
    setList((l) => l.map((p) => (p.id === id ? { ...p, ...fields, end: (fields.start ?? p.start) + (p.end - p.start) } : p)));

  if (!list.length && !unplaced) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }} aria-label="Proposed slots">
      {list.map((p) => {
        const t = store.get("task", p.id);
        if (!t) return null;
        const cat = categories.get(taskCategory(t, projects) ?? "");
        const open = editing === p.id;
        return (
          <div
            key={p.id}
            className="proposal"
            style={{ ["--cat" as string]: cat ? colour(cat.colour) : undefined, flexWrap: "wrap" }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0, flex: "1 1 180px" }}>
              <span className={study ? "serif" : undefined} style={{ fontSize: study ? 18 : 16, overflowWrap: "anywhere" }}>{t.title}</span>
              <span className="quiet tabular" style={{ fontSize: 13, whiteSpace: "pre" }}>{slotLabel(p)}</span>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button type="button" className="pill" style={{ height: phone ? 40 : 34 }} onClick={() => setEditing(open ? null : p.id)} aria-expanded={open}>
                Change
              </button>
              <button type="button" className="pill active" style={{ height: phone ? 40 : 34 }} onClick={() => add([p])}>
                Add
              </button>
            </div>
            {open && (
              <div style={{ display: "flex", gap: 8, flexBasis: "100%", flexWrap: "wrap" }}>
                <label className="field" style={{ flex: "1 1 150px" }}>
                  <span>Day</span>
                  <input className="input" type="date" value={p.date} onChange={(e) => e.target.value && change(p.id, { date: e.target.value })} />
                </label>
                <label className="field" style={{ flex: "1 1 120px" }}>
                  <span>Start</span>
                  <input
                    className="input"
                    type="time"
                    step={900}
                    value={timeFromMinutes(p.start)}
                    onChange={(e) => e.target.value && change(p.id, { start: minutesOf(e.target.value) })}
                  />
                </label>
              </div>
            )}
          </div>
        );
      })}
      {unplaced > 0 && (
        <p className={study ? "serif quiet" : "quiet"} style={{ margin: 0, fontSize: study ? 16 : 14, fontStyle: study ? "italic" : undefined }}>
          {unplaced === 1 ? "One task does not fit yet." : `${unplaced} tasks do not fit yet.`} They stay where they are.
        </p>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {list.length > 1 && (
          <button type="button" className="btn primary" onClick={() => add(list)}>
            Add all
          </button>
        )}
        <button type="button" className="btn" onClick={onDone}>
          Not now
        </button>
      </div>
    </div>
  );
}
