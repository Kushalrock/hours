import { describe, expect, test } from "bun:test";
import { sunTimesUtc } from "./sun.ts";

describe("sun times", () => {
  test("London at midsummer", () => {
    const t = sunTimesUtc("2026-06-21", 51.5, -0.13)!;
    expect(Math.abs(t.sunrise - (3 * 60 + 43))).toBeLessThan(6);
    expect(Math.abs(t.sunset - (20 * 60 + 21))).toBeLessThan(6);
  });
  test("equator near the equinox", () => {
    const t = sunTimesUtc("2026-03-20", 0, 0)!;
    expect(Math.abs(t.sunset - (18 * 60 + 8))).toBeLessThan(8);
  });
  test("polar night returns null", () => {
    expect(sunTimesUtc("2026-12-21", 80, 0)).toBeNull();
  });
});
