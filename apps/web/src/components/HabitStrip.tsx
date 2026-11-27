// Habits on Today: name, progress and a row of dots. One tap logs; tapping a filled dot undoes it.

import { countOn, formatTime, isScheduledOn, numberWord, slotsLogged, streak, today, type Habit } from "@hours/shared";
import { logHabit, unlogHabit } from "../data/actions.ts";
import { store, useAll } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";

function slotShort(s: string): string {
  return formatTime(s).replace(/:00$/, "");
}

export function logNext(h: Habit) {
  const day = today();
  if (h.kind === "slots") {
    const done = slotsLogged(store.all("habit_log"), h.id, day);
    const next = h.slots.find((s) => !done.has(s));
    if (next) logHabit(h, next);
  } else {
    logHabit(h);
  }
}

export function HabitStrip({ compact = false, filter = "all" }: { compact?: boolean; filter?: string }) {
  const habits = useAll("habit");
  const logs = useAll("habit_log");
  useAll("category");
  const { colour, tokens, study } = useTheme();
  const day = today();
  const list = habits
    .filter((h) => !h.archived && isScheduledOn(h, day) && (filter === "all" || h.category === filter))
    .sort((a, b) => a.order - b.order);
  if (!list.length) return null;

  return (
    <div aria-label="Habits" style={{ display: "flex", flexWrap: "wrap", gap: compact ? 8 : "2.5rem" }}>
      {list.map((h) => {
        const count = countOn(logs, h.id, day);
        const done = slotsLogged(logs, h.id, day);
        const dots =
          h.kind === "slots"
            ? h.slots.map((s) => done.has(s))
            : Array.from({ length: Math.max(1, Math.min(h.target, 12)) }, (_, i) => i < count);
        const nextSlot = h.kind === "slots" ? h.slots.find((s) => !done.has(s)) : undefined;
        const s = streak(h, logs, day);
        const cat = h.category ? store.get("category", h.category) : undefined;
        const fill = cat ? colour(cat.colour) : tokens.text;

        let detail = "";
        if (h.kind === "counter" && h.target > 1) {
          detail = study ? `${numberWord(count)} of ${numberWord(h.target)}` : `${count} / ${h.target}`;
        } else if (h.kind === "slots") {
          detail =
            nextSlot && done.size > 0
              ? `${formatTime(nextSlot, true).replace(":00", "")} next`
              : study
                ? h.slots.map((x) => numberWord(Number(slotShort(x)) || 0) || slotShort(x)).join(", ")
                : h.slots.map(slotShort).join(" · ");
        } else if (s > 1) {
          detail = study ? `${numberWord(s)} days running` : `${s}-day streak`;
        }

        if (compact) {
          return (
            <button key={h.id} type="button" className="pill" style={{ fontSize: 13, padding: "0 12px" }} onClick={() => logNext(h)} aria-label={`Log ${h.name}`}>
              {h.name}
              {dots.length > 1 && (
                <span style={{ display: "flex", gap: 3 }}>
                  {dots.map((d, i) => (
                    <span key={i} style={{ width: 7, height: 7, borderRadius: "50%", background: d ? fill : "transparent", border: d ? undefined : `1px solid ${tokens.openRing}` }} />
                  ))}
                </span>
              )}
            </button>
          );
        }

        const size = study ? 11 : 12;
        const ring = `${study ? 1 : 1.5}px solid ${tokens.openRing}`;
        return (
          <div key={h.id} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <button
              type="button"
              onClick={() => logNext(h)}
              aria-label={`Log ${h.name}`}
              className={study ? "serif" : undefined}
              style={{ border: "none", background: "transparent", padding: 0, textAlign: "left", cursor: "pointer", fontSize: study ? 17 : 14, minHeight: 24 }}
            >
              {h.name} {detail && (study ? <em className="quiet">{detail}</em> : <span className="quiet">{detail}</span>)}
            </button>
            <div style={{ display: "flex", gap: 6 }}>
              {dots.map((d, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={d ? `Undo ${h.name} log` : `Log ${h.name}`}
                  onClick={() => (d ? unlogHabit(h, h.kind === "slots" ? (h.slots[i] ?? null) : null) : logNext(h))}
                  style={{ width: size, height: size, padding: 0, borderRadius: "50%", cursor: "pointer", background: d ? fill : "transparent", border: d ? "none" : ring }}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
