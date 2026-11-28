import { describe, expect, test } from "bun:test";
import {
  actualBlocks, isoAt, meetingCounts, parseAddedWork, unconfirmedBlocks, planEntryId, plannedBlocks, reviewSummary, spellNumber, sumMinutes, totals,
  type DayTimeInput, type TimePlan,
} from "./time-entries.ts";
import { newTimeEntry } from "./factories.ts";
import type { TimeEntry } from "./types.ts";

const DAY = "2026-11-27";

// Done tasks by default, so these tests are about blocks rather than the counting rules below.
const plan = (ref: string, start: number, end: number, extra: Partial<TimePlan> = {}): TimePlan => ({
  ref, kind: "task", title: ref, date: DAY, start, end, task: ref, project: null, category: "work", tags: [], done: true, ...extra,
});

const meeting = (ref: string, start: number, end: number, extra: Partial<TimePlan> = {}): TimePlan =>
  plan(ref, start, end, { kind: "event", task: null, done: undefined, ...extra });

const entry = (p: Partial<TimeEntry> & { start: string }): TimeEntry => ({ ...newTimeEntry(p), updated_at: "" }) as TimeEntry;

const input = (plans: TimePlan[], entries: TimeEntry[] = [], until: number | null = null): DayTimeInput => ({ date: DAY, plans, entries, until });

describe("planned and actual blocks", () => {
  test("a past day counts its done tasks as planned", () => {
    const i = input([plan("a", 540, 600), plan("b", 600, 690)]);
    expect(sumMinutes(actualBlocks(i))).toBe(150);
    expect(sumMinutes(plannedBlocks(i))).toBe(150);
  });

  test("today counts only meetings that have happened", () => {
    const i = input([meeting("a", 540, 600), meeting("b", 600, 690), meeting("c", 800, 860)], [], 630);
    expect(sumMinutes(actualBlocks(i))).toBe(90);
    expect(sumMinutes(plannedBlocks(i))).toBe(210);
    expect(sumMinutes(plannedBlocks(i, true))).toBe(90);
  });

  test("a future day has no actual time", () => {
    expect(actualBlocks(input([plan("a", 540, 600), meeting("m", 600, 660)], [], -1))).toEqual([]);
  });

  test("a correction replaces the plan, a skipped block counts nothing", () => {
    const drag = entry({ id: planEntryId(DAY, "a"), source: "planned", reviewed: true, task: "a", start: isoAt(DAY, 540), end: isoAt(DAY, 630) });
    const skip = entry({ id: planEntryId(DAY, "b"), source: "planned", reviewed: true, task: "b", skipped: true, start: isoAt(DAY, 600), end: isoAt(DAY, 690) });
    const i = input([plan("a", 540, 600), plan("b", 600, 690)], [drag, skip]);
    const actual = actualBlocks(i);
    expect(actual.length).toBe(2);
    expect(sumMinutes(actual)).toBe(90);
    expect(actual.find((b) => b.ref === "b")!.skipped).toBe(true);
  });

  test("a skipped task moved away still shows in the plan", () => {
    const skip = entry({ id: planEntryId(DAY, "b"), source: "planned", reviewed: true, task: "b", label: "B", skipped: true, start: isoAt(DAY, 600), end: isoAt(DAY, 690) });
    const i = input([plan("a", 540, 600)], [skip]);
    expect(sumMinutes(plannedBlocks(i))).toBe(150);
    expect(sumMinutes(actualBlocks(i))).toBe(60);
  });

  test("timer and added entries add up, and a timer replaces its task's plan", () => {
    const timer = entry({ source: "timer", task: "a", start: isoAt(DAY, 545), end: isoAt(DAY, 620) });
    const added = entry({ source: "added", label: "Bug fixes", category: "work", start: isoAt(DAY, 1140), end: isoAt(DAY, 1200) });
    const other = entry({ source: "added", label: "Yesterday", start: isoAt("2026-11-26", 600), end: isoAt("2026-11-26", 660) });
    const i = input([plan("a", 540, 600), plan("b", 600, 690)], [timer, added, other]);
    expect(sumMinutes(actualBlocks(i))).toBe(75 + 90 + 60);
  });
});

describe("counting rules", () => {
  test("meetings count unless declined; the caller drops declined ones", () => {
    expect(meetingCounts("accepted")).toBe(true);
    expect(meetingCounts("tentative")).toBe(true);
    expect(meetingCounts("needsAction")).toBe(true);
    expect(meetingCounts(null)).toBe(true);
    expect(meetingCounts(undefined)).toBe(true);
    expect(meetingCounts("declined")).toBe(false);
  });

  test("a meeting counts by default; a Didn't answer removes it", () => {
    const m = meeting("m", 600, 660);
    expect(sumMinutes(actualBlocks(input([m])))).toBe(60);
    const no = entry({ id: planEntryId(DAY, "m"), source: "planned", reviewed: true, skipped: true, start: isoAt(DAY, 600), end: isoAt(DAY, 660) });
    expect(sumMinutes(actualBlocks(input([m], [no])))).toBe(0);
  });

  test("a different time for a meeting counts the corrected span", () => {
    const moved = entry({ id: planEntryId(DAY, "m"), source: "planned", reviewed: true, start: isoAt(DAY, 610), end: isoAt(DAY, 700) });
    expect(sumMinutes(actualBlocks(input([meeting("m", 600, 660)], [moved])))).toBe(90);
  });

  test("an open timed task is unconfirmed until done or answered", () => {
    const t = plan("t", 540, 600, { done: false });
    const i = input([t]);
    expect(sumMinutes(actualBlocks(i))).toBe(0);
    expect(unconfirmedBlocks(i).map((b) => b.ref)).toEqual(["t"]);
    expect(unconfirmedBlocks(i)[0]!.unconfirmed).toBe(true);
    const yes = entry({ id: planEntryId(DAY, "t"), source: "planned", reviewed: true, task: "t", start: isoAt(DAY, 540), end: isoAt(DAY, 600) });
    const answered = input([t], [yes]);
    expect(sumMinutes(actualBlocks(answered))).toBe(60);
    expect(unconfirmedBlocks(answered)).toEqual([]);
  });

  test("a done task counts even if finished before its planned time", () => {
    expect(sumMinutes(actualBlocks(input([plan("t", 900, 960)], [], 600)))).toBe(60);
  });

  test("unconfirmed time today only covers what has started", () => {
    const i = input([plan("a", 540, 600, { done: false }), plan("b", 900, 960, { done: false })], [], 570);
    expect(unconfirmedBlocks(i).map((b) => [b.ref, b.end])).toEqual([["a", 570]]);
  });
});

describe("totals", () => {
  test("groups by category with project children, and by tag", () => {
    const plans = [
      plan("a", 540, 600, { project: "p1", tags: ["deep"] }),
      plan("b", 600, 720, { project: "p2", category: "home", tags: ["deep", "admin"] }),
    ];
    const added = entry({ source: "added", category: "work", project: "p1", start: isoAt(DAY, 800), end: isoAt(DAY, 830) });
    const i = input(plans, [added]);
    const rows = totals(plannedBlocks(i), actualBlocks(i), "category", "project");
    expect(rows[0]).toMatchObject({ key: "home", planned: 120, actual: 120 });
    expect(rows[1]).toMatchObject({ key: "work", planned: 60, actual: 90 });
    expect(rows[1]!.children![0]).toMatchObject({ key: "p1", actual: 90 });
    const tags = totals(plannedBlocks(i), actualBlocks(i), "tag");
    expect(tags.find((r) => r.key === "deep")!.actual).toBe(180);
    expect(tags.find((r) => r.key === null)!.actual).toBe(30);
  });
});

describe("parseAddedWork", () => {
  const ctx = {
    projects: [
      { id: "exo", name: "Exo app", category: "work", archived: false, deleted: false },
      { id: "q4", name: "Q4 planning", category: "work", archived: false, deleted: false },
    ],
    blocks: [{ title: "Gym", start: 1080, end: 1140 }, { title: "Standup", start: 540, end: 555 }],
    nowMin: 1300,
  };

  test("duration, fuzzy project and placement after a block", () => {
    const r = parseAddedWork("1 h on Exo bug fixes after gym", ctx)!;
    expect(r).toMatchObject({ title: "Exo bug fixes", project: "exo", category: "work", start: 1140, end: 1200, placement: "after Gym" });
  });

  test("slash project, minutes and a start time", () => {
    const r = parseAddedWork("45 min review /q4 at 7:30", ctx)!;
    expect(r).toMatchObject({ title: "Review", project: "q4", start: 1170, end: 1215 });
  });

  test("time range and before", () => {
    expect(parseAddedWork("emails 7-8:30", ctx)).toMatchObject({ title: "Emails", start: 1140, end: 1230 });
    expect(parseAddedWork("30 min prep before standup", ctx)).toMatchObject({ title: "Prep", start: 510, end: 540 });
  });

  test("no placement ends after the last finished block or now", () => {
    expect(parseAddedWork("1h30 reading", ctx)).toMatchObject({ start: 1140, end: 1230 });
    expect(parseAddedWork("3 h reading", ctx)).toMatchObject({ start: 1120, end: 1300, placement: "just now" });
  });

  test("empty line gives nothing", () => {
    expect(parseAddedWork("   ", ctx)).toBeNull();
  });
});

describe("reviewSummary", () => {
  test("study wording with over and under", () => {
    const seg = reviewSummary({
      period: "week", soFar: true, planned: 33 * 60, actual: 34 * 60, study: true,
      items: [
        { name: "Exo app", colour: "work", planned: 11 * 60, actual: 15 * 60 },
        { name: "Friends", colour: "personal", planned: 3 * 60, actual: 2 * 60 },
      ],
    });
    const text = seg.map((s) => s.text).join("");
    expect(text).toBe("Thirty-four hours so far, one more than planned. The Exo app ran four hours over; Friends got less time than you meant to give it.");
    expect(seg.filter((s) => s.emphasis).map((s) => s.category)).toEqual(["work", "personal"]);
  });

  test("plain wording when on plan", () => {
    const text = reviewSummary({ period: "day", soFar: false, planned: 360, actual: 370, items: [{ name: "Work", colour: "work", planned: 300, actual: 310 }] })
      .map((s) => s.text).join("");
    expect(text).toBe("6 hours, about as planned. Most of it went to Work.");
  });

  test("nothing tracked", () => {
    expect(reviewSummary({ period: "week", soFar: false, planned: 0, actual: 0, items: [] })[0]!.text).toBe("Nothing was planned or tracked.");
  });

  test("spellNumber", () => {
    expect(spellNumber(34)).toBe("thirty-four");
    expect(spellNumber(40)).toBe("forty");
    expect(spellNumber(7)).toBe("seven");
  });
});
