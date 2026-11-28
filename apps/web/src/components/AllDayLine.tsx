// All-day events for one day (trips, birthdays, out of office) as one quiet line.
// Multi-day events say which day this is, e.g. "Goa trip, day 2 of 3".

import type { DateStr } from "@hours/shared";
import { useAllDay } from "../data/day.ts";
import { useTheme } from "../theme/theme.tsx";

export function AllDayLine({ day, filter = "all", compact = false }: { day: DateStr; filter?: string; compact?: boolean }) {
  const items = useAllDay(day, filter);
  const { colour, study } = useTheme();
  if (!items.length) return null;
  return (
    <div
      className={study ? "serif" : undefined}
      aria-label="All day"
      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: compact ? "4px 10px" : "6px 16px", fontSize: compact ? 12 : 14, color: "var(--quiet)", fontStyle: study ? "italic" : undefined }}
    >
      {!compact && <span className="label" style={{ fontStyle: "normal" }}>All day</span>}
      {items.map((i) => (
        <span key={i.id} style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          {i.colour && <span className="dot sm" style={{ background: colour(i.colour) }} />}
          <span style={{ color: "var(--text)", overflowWrap: "anywhere" }}>{i.title}</span>
          {i.position && <span>{compact ? `${i.position.index}/${i.position.total}` : `day ${i.position.index} of ${i.position.total}`}</span>}
        </span>
      ))}
    </div>
  );
}
