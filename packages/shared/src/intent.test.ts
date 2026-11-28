import { describe, expect, test } from "bun:test";
import { commandIntent } from "./intent.ts";
import { assistantErrorView, classifyProviderFailure, overallFailure } from "./assistant-errors.ts";

describe("commandIntent", () => {
  test("action verbs at the start are commands", () => {
    for (const line of [
      "delete the 1 pm meeting",
      "Remove standup tomorrow",
      "reschedule the dentist to Friday",
      "postpone the slides by a day",
      "rename pitch deck to Pitch deck v2",
      "move the 1 pm meeting to 3",
      "push standup to 4pm",
      "cancel my 3:30",
      "skip today's gym",
      "link the vendor call to Xeno",
      "finish it",
      "complete the 10:00 task",
    ]) expect([line, commandIntent(line)]).toEqual([line, "command"]);
  });

  test("intents anywhere in the line are commands", () => {
    for (const line of [
      "I didn't attend the vendor call",
      "didn’t go to standup today",
      "I spent two hours on email",
      "I did the slides from 2 to 4",
      "mark the slides as done",
      "the 1 pm meeting, delete it",
      "log 30 min on Xeno",
      "add a task from 3 to 5 for Xeno called pitch deck",
      "please plan my afternoon",
      "hide the weekly sync meetings",
    ]) expect([line, commandIntent(line)]).toEqual([line, "command"]);
  });

  test("questions are commands, with or without a question mark", () => {
    expect(commandIntent("when can I fit the slides tomorrow?")).toBe("command");
    expect(commandIntent("what is overdue")).toBe("command");
    expect(commandIntent("Is there time for a run")).toBe("command");
  });

  test("plain tasks are adds", () => {
    for (const line of ["call the bank tomorrow at 4", "Buy milk", "renew passport this week", "do laundry", "pitch deck for Xeno"]) {
      expect([line, commandIntent(line)]).toEqual([line, "add"]);
    }
  });

  test("lines that could be either are ambiguous", () => {
    for (const line of ["move couch", "finish Q4 slides", "complete the tax form", "cancel gym membership", "pack boxes for the move"]) {
      expect([line, commandIntent(line)]).toEqual([line, "ambiguous"]);
    }
  });

  test("an unreadable line goes to the assistant", () => {
    expect(commandIntent("something for ma gift", { unparsed: true })).toBe("command");
    expect(commandIntent("something for ma gift")).toBe("add");
  });

  test("empty lines are adds", () => {
    expect(commandIntent("   ")).toBe("add");
  });
});

describe("assistant errors", () => {
  test("provider responses map to stable codes", () => {
    expect(classifyProviderFailure(401)).toBe("key_refused");
    expect(classifyProviderFailure(403)).toBe("key_refused");
    expect(classifyProviderFailure(429, "Rate limit exceeded: free-models-per-day")).toBe("rate_limited");
    expect(classifyProviderFailure(402, "Insufficient credits")).toBe("rate_limited");
    expect(classifyProviderFailure(404, "No endpoints found for foo/bar")).toBe("model_unavailable");
    expect(classifyProviderFailure(400, "foo/bar is not a valid model ID")).toBe("model_unavailable");
    expect(classifyProviderFailure(400, "messages must not be empty")).toBe("provider_refused");
    expect(classifyProviderFailure(503)).toBe("provider_down");
    expect(classifyProviderFailure(0)).toBe("provider_down");
  });

  test("several failed models report one reason", () => {
    expect(overallFailure(["model_unavailable", "provider_down"])).toBe("model_unavailable");
    expect(overallFailure(["provider_down", "rate_limited"])).toBe("rate_limited");
    expect(overallFailure(["provider_down", "provider_down"])).toBe("provider_down");
    expect(overallFailure([])).toBe("provider_down");
  });

  test("each code has calm words with a next step", () => {
    expect(assistantErrorView("key_refused").message).toBe("Your OpenRouter key was refused. Check it in Settings › Assistant.");
    expect(assistantErrorView("key_refused", "openai_compatible").message).toContain("provider key");
    expect(assistantErrorView("rate_limited").message).toContain("limit is used up for today");
    expect(assistantErrorView("rate_limited").turnOff).toBe(true);
    expect(assistantErrorView("model_unavailable").message).toBe("That model isn’t available. Pick another in Settings › Assistant.");
    expect(assistantErrorView("provider_down").retry).toBe(true);
    for (const v of ["key_missing", "key_refused", "rate_limited", "model_unavailable", "provider_down", "provider_refused", "ai_off", "offline"] as const) {
      const m = assistantErrorView(v).message;
      expect(m).not.toContain("!");
      expect(m.length).toBeLessThan(140);
    }
  });
});
