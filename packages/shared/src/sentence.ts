// Template-based day sentence (used when the assistant is off, and as the fallback).
// Output is segments so the UI can colour item names by category.

import type { DateStr, Task, CalendarEvent } from "./types.ts";
import { formatTime, minutesOf, numberWord } from "./time.ts";
import { eventSpanOn } from "./events.ts";

export interface SentenceSegment {
  text: string;
  /** Category id to colour this segment, if it names an item. */
  category?: string | null;
  emphasis?: boolean;
}

export interface DayItem {
  id: string;
  title: string;
  start: number | null; // minutes
  category: string | null;
  done: boolean;
  kind: "task" | "event";
}

export function dayItems(tasks: Task[], events: CalendarEvent[], day: DateStr, catOf: (t: Task) => string | null, eventCat: (e: CalendarEvent) => string | null): DayItem[] {
  const items: DayItem[] = [
    ...tasks.filter((t) => !t.deleted && t.date === day).map((t) => ({
      id: t.id, title: t.title, start: t.start_time ? minutesOf(t.start_time) : null, category: catOf(t), done: !!t.completed_at, kind: "task" as const,
    })),
    ...events.filter((e) => !e.deleted && eventSpanOn(e, day)).map((e) => ({
      id: e.id, title: e.title, start: eventSpanOn(e, day)!.start, category: eventCat(e), done: false, kind: "event" as const,
    })),
  ];
  return items;
}

/** First words that are names (projects, categories, people) and must keep their capital. */
let properNouns = new Set<string>();

/** Tell the sentence builder which first words are names, e.g. project and category names. */
export function setProperNouns(names: Iterable<string>) {
  properNouns = new Set([...names].map((n) => n.trim().split(/\s+/)[0]!.toLowerCase()).filter(Boolean));
}

function lc(s: string): string {
  // Keep acronyms (two capitals) and known names; otherwise lowercase mid-sentence.
  if (/^[A-Z]{2}/.test(s)) return s;
  const first = s.split(/\s+/)[0]!.toLowerCase();
  if (properNouns.has(first)) return s;
  return s.charAt(0).toLowerCase() + s.slice(1);
}

function timeWords(min: number, study: boolean): string {
  const t = `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  if (!study) return formatTime(t);
  const h = Math.floor(min / 60) % 12 || 12;
  const m = min % 60;
  if (m === 0) return numberWord(h);
  if (m === 30) return `half ${numberWord(h)}`;
  if (m === 15) return `quarter past ${numberWord(h)}`;
  if (m === 45) return `quarter to ${numberWord((h % 12) + 1)}`;
  return formatTime(t);
}

/**
 * "Deck review's done. Design sync at 3:30, then a long stretch for the Exo onboarding flow before gym at 6."
 */
export function daySentence(items: DayItem[], nowMin: number, study = false): SentenceSegment[] {
  const seg: SentenceSegment[] = [];
  const timed = items.filter((i) => i.start != null).sort((a, b) => a.start! - b.start!);
  const anytime = items.filter((i) => i.start == null);
  const doneRecent = timed.filter((i) => i.done && i.start! <= nowMin).slice(-1)[0];
  const upcoming = timed.filter((i) => !i.done && i.start! >= nowMin - 15);
  const openAnytime = anytime.filter((i) => !i.done);
  const total = items.length;
  const doneCount = items.filter((i) => i.done).length;

  if (total === 0) {
    return [{ text: study ? "A blank page. Nothing is planned for today." : "Nothing planned yet. A clear day." }];
  }
  if (doneCount === total) {
    return [{ text: study ? "All done. The rest of the day is yours." : "All done. The rest of the day is yours." }];
  }

  if (doneRecent) {
    seg.push({ text: `${doneRecent.title}${/s$/i.test(doneRecent.title) ? "’" : "’s"} done. ` });
  }

  const [first, second, third] = upcoming;
  if (first) {
    const startCap = seg.length === 0;
    seg.push({ text: startCap ? first.title : first.title, category: first.category, emphasis: true });
    seg.push({ text: ` at ${timeWords(first.start!, study)}` });
    if (second) {
      const gap = second.start! - first.start!;
      if (gap >= 60 && third) {
        seg.push({ text: ", then a long stretch for " + (study ? "the " : "") });
        seg.push({ text: lc(second.title), category: second.category, emphasis: true });
        seg.push({ text: " before " });
        seg.push({ text: lc(third.title), category: third.category, emphasis: true });
        seg.push({ text: ` at ${timeWords(third.start!, study)}.` });
      } else {
        seg.push({ text: ", then " });
        seg.push({ text: lc(second.title), category: second.category, emphasis: true });
        seg.push({ text: ` at ${timeWords(second.start!, study)}.` });
      }
    } else {
      seg.push({ text: "." });
    }
    if (!second && openAnytime.length) {
      seg.push({ text: ` ${openAnytime.length === 1 ? "One thing" : `${study ? capital(numberWord(openAnytime.length)) : openAnytime.length} things`} for anytime.` });
    }
  } else if (openAnytime.length) {
    const left = openAnytime.slice(0, 2);
    seg.push({ text: seg.length ? "Only " : "Only " });
    seg.push({ text: lc(left[0]!.title), category: left[0]!.category, emphasis: true });
    if (left[1]) {
      seg.push({ text: " and " });
      seg.push({ text: lc(left[1].title), category: left[1].category, emphasis: true });
    }
    seg.push({ text: openAnytime.length > 2 ? ` and ${openAnytime.length - 2} more are left.` : left.length > 1 ? " are left." : " is left." });
  }
  return seg;
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "4 of 9 done · next in 1 h 16 m" */
export function progressLine(items: DayItem[], nowMin: number, study = false): string {
  const done = items.filter((i) => i.done).length;
  const total = items.length;
  const next = items.filter((i) => !i.done && i.start != null && i.start > nowMin).sort((a, b) => a.start! - b.start!)[0];
  const parts = [study ? `${capital(numberWord(done))} of ${numberWord(total)} done` : `${done} of ${total} done`];
  if (next) {
    const d = next.start! - nowMin;
    const h = Math.floor(d / 60);
    const m = d % 60;
    if (study) {
      const hr = h === 0 ? "" : h === 1 ? "an hour" : `${numberWord(h)} hours`;
      const q = m >= 10 && m <= 20 ? "a quarter" : m >= 25 && m <= 35 ? "a half" : m >= 40 && m <= 50 ? "three quarters" : m ? `${numberWord(m)} minutes` : "";
      parts.push(`next in ${[hr, q].filter(Boolean).join(" and ") || "a moment"}`);
    } else {
      parts.push(`next in ${h ? `${h} h ${m} m` : `${m} min`}`);
    }
  }
  return parts.join("  ·  ");
}
