// Template-based week sentence for the Week screen (used when the assistant is off, and as the fallback).

import type { DateStr } from "./types.ts";
import { dayName, fromDateStr, numberWord } from "./time.ts";
import type { SentenceSegment } from "./sentence.ts";

export interface WeekItem {
  date: DateStr;
  kind: "task" | "event";
  /** Planned minutes; 0 for anytime tasks. */
  minutes: number;
  /** What the item belongs to, for "X takes most of this week": project name, else category name. */
  group: string | null;
  /** Colour key passed through to the segment so the UI can colour the name. */
  colour: string | null;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "Exo app takes most of this week. Tuesday is heavy with meetings; the weekend is nearly clear." */
export function weekSentence(items: WeekItem[], days: DateStr[], study = false): SentenceSegment[] {
  const total = items.reduce((n, i) => n + i.minutes, 0);
  if (items.length === 0) return [{ text: study ? "A blank week. Nothing is planned yet." : "Nothing planned yet. A clear week." }];

  const seg: SentenceSegment[] = [];
  const byGroup = new Map<string, { minutes: number; colour: string | null }>();
  for (const i of items) {
    if (!i.group || !i.minutes) continue;
    const g = byGroup.get(i.group) ?? { minutes: 0, colour: i.colour };
    g.minutes += i.minutes;
    byGroup.set(i.group, g);
  }
  const ranked = [...byGroup.entries()].sort((a, b) => b[1].minutes - a[1].minutes);
  const top = ranked[0];
  if (top && total > 0 && top[1].minutes / total >= 0.4) {
    seg.push({ text: top[0], category: top[1].colour, emphasis: true });
    seg.push({ text: " takes most of this week." });
  } else if (ranked.length >= 2) {
    seg.push({ text: "The week is shared between " });
    seg.push({ text: ranked[0]![0], category: ranked[0]![1].colour, emphasis: true });
    seg.push({ text: " and " });
    seg.push({ text: ranked[1]![0], category: ranked[1]![1].colour, emphasis: true });
    seg.push({ text: "." });
  } else {
    const n = items.length;
    seg.push({ text: `${study ? cap(numberWord(n)) : n} ${n === 1 ? "thing" : "things"} planned this week.` });
  }

  // The day with the most meetings, if it is heavy.
  const meetings = new Map<DateStr, number>();
  for (const i of items) if (i.kind === "event") meetings.set(i.date, (meetings.get(i.date) ?? 0) + 1);
  const heavy = [...meetings.entries()].sort((a, b) => b[1] - a[1])[0];
  const heavyDay = heavy && heavy[1] >= 4 ? dayName(heavy[0]) : null;

  // The weekend, judged by planned time.
  const weekend = days.filter((d) => [0, 6].includes(fromDateStr(d).getDay()));
  const weekendMin = items.filter((i) => weekend.includes(i.date)).reduce((n, i) => n + i.minutes, 0);
  const weekendLine = weekend.length === 0 ? null : weekendMin <= 120 ? "the weekend is nearly clear" : weekendMin >= 360 ? "the weekend is busy too" : null;

  if (heavyDay && weekendLine) seg.push({ text: ` ${heavyDay} is heavy with meetings; ${weekendLine}.` });
  else if (heavyDay) seg.push({ text: ` ${heavyDay} is heavy with meetings.` });
  else if (weekendLine) seg.push({ text: ` ${cap(weekendLine)}.` });
  return seg;
}
