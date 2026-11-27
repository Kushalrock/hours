// Local date and time helpers. Dates are `YYYY-MM-DD`, times `HH:MM`, both in the device's zone.

import type { DateStr, TimeStr } from "./types.ts";

const pad = (n: number) => String(n).padStart(2, "0");

export function toDateStr(d: Date): DateStr {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function toTimeStr(d: Date): TimeStr {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function today(now = new Date()): DateStr {
  return toDateStr(now);
}

export function fromDateStr(s: DateStr): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y!, (m ?? 1) - 1, d ?? 1);
}

export function addDays(s: DateStr, n: number): DateStr {
  const d = fromDateStr(s);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}

/** Monday of the week containing `s`. */
export function mondayOf(s: DateStr): DateStr {
  const d = fromDateStr(s);
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return toDateStr(d);
}

export function weekDays(monday: DateStr): DateStr[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

export function minutesOf(t: TimeStr): number {
  const [h, m] = t.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function timeFromMinutes(min: number): TimeStr {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

export function nowMinutes(now = new Date()): number {
  return now.getHours() * 60 + now.getMinutes();
}

/** `16:30` → `4:30`; with `withMeridiem` → `4:30 pm`. */
export function formatTime(t: TimeStr, withMeridiem = false): string {
  const mins = minutesOf(t);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const base = m === 0 && withMeridiem ? `${h12}` : `${h12}:${pad(m)}`;
  return withMeridiem ? `${base} ${h < 12 ? "am" : "pm"}` : base;
}

/** `1 h 16 m`, `45 min`, `2 h`. */
export function formatDuration(min: number): string {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} m` : `${h} h`;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function dayName(s: DateStr, short = false): string {
  const n = DAY_NAMES[fromDateStr(s).getDay()]!;
  return short ? n.slice(0, 3) : n;
}

export function monthName(s: DateStr, short = false): string {
  const n = MONTH_NAMES[fromDateStr(s).getMonth()]!;
  return short ? n.slice(0, 3) : n;
}

/** `Friday, 27 November`. */
export function formatLongDate(s: DateStr): string {
  const d = fromDateStr(s);
  return `${dayName(s)}, ${d.getDate()} ${monthName(s)}`;
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]!);
}

/** Study wording: `Friday, the 27th of November`. */
export function formatLongDateStudy(s: DateStr): string {
  const d = fromDateStr(s);
  return `${dayName(s)}, the ${ordinal(d.getDate())} of ${monthName(s)}`;
}

const ROMAN: [number, string][] = [
  [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
];

export function roman(n: number): string {
  let out = "";
  let r = n;
  for (const [v, s] of ROMAN) while (r >= v) { out += s; r -= v; }
  return out;
}

const WORDS = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen",
  "nineteen", "twenty",
];

/** Study theme spells small numbers out. */
export function numberWord(n: number): string {
  return WORDS[n] ?? String(n);
}

export function isWeekend(s: DateStr): boolean {
  const d = fromDateStr(s).getDay();
  return d === 0 || d === 6;
}
