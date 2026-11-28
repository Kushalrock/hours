import { describe, expect, test } from "bun:test";
import { linkFor, linkKind, sameTitle } from "./meetings.ts";
import type { MeetingLink } from "./types.ts";

const link = (p: Partial<MeetingLink>): MeetingLink => ({
  id: p.id ?? "l", updated_at: "", deleted: false, google_event_id: "", calendar: "cal", project: "p", ...p,
});
const ev = (p: { google_event_id?: string; calendar?: string; title?: string; recurring_event_id?: string | null } = {}) => ({
  google_event_id: "e1", calendar: "cal", title: "Weekly design sync", recurring_event_id: null, ...p,
});

describe("linkFor", () => {
  test("no links, no match", () => {
    expect(linkFor(ev(), [])).toBeNull();
  });

  test("exact meeting wins over series and title", () => {
    const links = [
      link({ id: "title", match_title: "weekly design sync" }),
      link({ id: "series", series_id: "s" }),
      link({ id: "one", google_event_id: "s_1" }),
    ];
    expect(linkFor(ev({ google_event_id: "s_1", recurring_event_id: "s" }), links)!.id).toBe("one");
    expect(linkFor(ev({ google_event_id: "s_2", recurring_event_id: "s" }), links)!.id).toBe("series");
    expect(linkFor(ev({ google_event_id: "x" }), links)!.id).toBe("title");
  });

  test("exact link on the same calendar is preferred", () => {
    const links = [link({ id: "other", google_event_id: "e1", calendar: "c2" }), link({ id: "same", google_event_id: "e1" })];
    expect(linkFor(ev(), links)!.id).toBe("same");
    expect(linkFor(ev({ calendar: "c3" }), links)!.id).toBe("other");
  });

  test("series covers moved and future occurrences", () => {
    const links = [link({ series_id: "s" })];
    expect(linkFor(ev({ google_event_id: "s_20270101T100000Z", recurring_event_id: "s", title: "Moved and renamed" }), links)).not.toBeNull();
    expect(linkFor(ev({ google_event_id: "s", recurring_event_id: null }), links)).toBeNull();
  });

  test("title links match only on their calendar, ignoring case and spaces", () => {
    const links = [link({ match_title: "  Weekly Design Sync " })];
    expect(linkFor(ev({ title: "weekly design sync" }), links)).not.toBeNull();
    expect(linkFor(ev({ calendar: "other" }), links)).toBeNull();
    expect(linkFor(ev({ title: "Weekly design sync 2" }), links)).toBeNull();
  });

  test("deleted links are ignored and empty ids never match", () => {
    expect(linkFor(ev(), [link({ google_event_id: "e1", deleted: true })])).toBeNull();
    expect(linkFor(ev({ google_event_id: "" }), [link({ google_event_id: "" })])).toBeNull();
    expect(linkFor(ev(), [link({ match_title: "" })])).toBeNull();
  });
});

test("linkKind and sameTitle", () => {
  expect(linkKind(link({ google_event_id: "e" }))).toBe("single");
  expect(linkKind(link({ series_id: "s" }))).toBe("series");
  expect(linkKind(link({ match_title: "x" }))).toBe("title");
  expect(sameTitle(" A ", "a")).toBe(true);
  expect(sameTitle("", "")).toBe(false);
  expect(sameTitle(null, "a")).toBe(false);
});
