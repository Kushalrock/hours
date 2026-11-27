// Day line: one thin rule across waking hours, coloured segments for timed items,
// a dot for now, the past faded. Habit slots sit as small dots underneath.

import { roman } from "@hours/shared";
import { useTheme } from "../theme/theme.tsx";

export interface DayBlock {
  id: string;
  start: number; // minutes since midnight
  end: number;
  colour: string;
  /** Ghost: an assistant proposal, drawn dashed. */
  ghost?: boolean;
}

export interface DaySlot {
  id: string;
  at: number;
  done: boolean;
  label?: string;
}

export function DayLine({
  blocks,
  slots = [],
  now,
  from = 7 * 60,
  to = 23 * 60,
  compact = false,
  showNow = true,
}: {
  blocks: DayBlock[];
  slots?: DaySlot[];
  now: number;
  from?: number;
  to?: number;
  compact?: boolean;
  showNow?: boolean;
}) {
  const { tokens, study, name } = useTheme();
  const span = to - from;
  const pct = (m: number) => `${(Math.min(Math.max(m, from), to) - from) / span * 100}%`;
  const nowIn = now >= from && now <= to;
  const ticks: number[] = [];
  for (let h = Math.ceil(from / 60); h * 60 <= to; h++) if (h % 4 === 0) ticks.push(h * 60);
  const tickLabel = (m: number) => {
    const h = m / 60;
    const h12 = h % 12 === 0 ? 12 : h % 12;
    if (study) return roman(h12);
    return `${h12} ${h < 12 ? "am" : "pm"}`;
  };
  const top = compact ? 26 : 40;
  const nextSlot = slots.find((s) => !s.done && s.at >= now);
  const label = (s: string) => `${s}`;

  return (
    <div
      style={{ position: "relative", height: compact ? 46 : 86, marginTop: compact ? 0 : "0.5rem" }}
      role="img"
      aria-label={`Day timeline${showNow && nowIn ? `, now at ${tickTime(now)}` : ""}`}
    >
      {compact ? (
        <>
          <span style={{ position: "absolute", left: 0, top: 0, fontSize: 11, color: tokens.quiet }}>{tickLabel(Math.ceil(from / 60) * 60)}</span>
          <span style={{ position: "absolute", right: 0, top: 0, fontSize: 11, color: tokens.quiet }}>{tickLabel(Math.floor(to / 60) * 60)}</span>
        </>
      ) : (
        ticks.map((t) => (
          <span
            key={t}
            style={{ position: "absolute", left: pct(t), top: 0, fontSize: study ? 11 : 12, letterSpacing: study ? "0.1em" : undefined, color: tokens.quiet }}
          >
            {label(tickLabel(t))}
          </span>
        ))
      )}
      <div style={{ position: "absolute", left: 0, right: 0, top, height: 1, background: study ? "#352B22" : tokens.border }} />
      {showNow && nowIn && (
        <div style={{ position: "absolute", left: 0, width: pct(now), top, height: 1, background: tokens.text, opacity: 0.35 }} />
      )}
      {blocks.map((b) => {
        const past = b.end <= now;
        return (
          <div
            key={b.id}
            style={{
              position: "absolute",
              left: pct(b.start),
              width: `calc(${pct(b.end)} - ${pct(b.start)})`,
              minWidth: 4,
              top: top - 3,
              height: 7,
              borderRadius: 4,
              background: b.ghost ? "transparent" : b.colour,
              border: b.ghost ? `1px dashed ${b.colour}` : undefined,
              opacity: past && showNow ? 0.3 : 1,
            }}
          />
        );
      })}
      {showNow && nowIn && (
        <>
          <div style={{ position: "absolute", left: pct(now), top: top - (compact ? 14 : 18), width: 1, height: compact ? 30 : 36, background: tokens.text }} />
          <div style={{ position: "absolute", left: `calc(${pct(now)} - 4px)`, top: top - 4, width: 9, height: 9, borderRadius: "50%", background: tokens.text }} />
          {!compact && (
            <span
              className={study ? "serif" : undefined}
              style={{
                position: "absolute",
                left: `calc(${pct(now)} + 8px)`,
                top: study ? 16 : 18,
                fontSize: study ? 15 : 12,
                fontStyle: study ? "italic" : undefined,
                fontWeight: study ? undefined : 500,
              }}
            >
              now
            </span>
          )}
        </>
      )}
      {!compact &&
        slots.map((s) => (
          <div
            key={s.id}
            style={{
              position: "absolute",
              left: `calc(${pct(s.at)} - 3px)`,
              top: 62,
              width: 6,
              height: 6,
              borderRadius: "50%",
              background: s.done ? (name === "paper" ? tokens.text : tokens.quiet) : "transparent",
              border: s.done ? undefined : `1px solid ${tokens.text}`,
            }}
          />
        ))}
      {!compact && nextSlot?.label && (
        <span
          className={study ? "serif" : undefined}
          style={{
            position: "absolute",
            left: `calc(${pct(nextSlot.at)} + 8px)`,
            top: study ? 57 : 58,
            fontSize: study ? 14 : 12,
            fontStyle: study ? "italic" : undefined,
            color: tokens.quiet,
          }}
        >
          {nextSlot.label}
        </span>
      )}
    </div>
  );
}

function tickTime(m: number): string {
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(mm).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}
