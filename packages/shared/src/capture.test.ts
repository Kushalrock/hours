import { describe, expect, test } from "bun:test";
import { fuzzyScore, splitSpoken } from "./capture.ts";

describe("splitSpoken", () => {
  test("splits on and then / and also / semicolon / newline", () => {
    expect(splitSpoken("call the dentist tomorrow at 4 and then buy milk and also email Sam; water plants\nread"))
      .toEqual(["call the dentist tomorrow at 4", "buy milk", "email Sam", "water plants", "read"]);
  });
  test("keeps plain and", () => {
    expect(splitSpoken("bread and butter")).toEqual(["bread and butter"]);
  });
});

describe("fuzzyScore", () => {
  test("orders matches", () => {
    expect(fuzzyScore("week", "Week")).toBe(100);
    expect(fuzzyScore("go", "Go to Week")!).toBeGreaterThan(fuzzyScore("wk", "Go to Week")!);
    expect(fuzzyScore("dent", "Call the dentist")).toBe(60);
    expect(fuzzyScore("zzz", "Call the dentist")).toBeNull();
  });
});
