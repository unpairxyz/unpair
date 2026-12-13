import { describe, expect, it } from "vitest";
import { PollGuard } from "./poll";

describe("poll guard", () => {
  it("drops an answer to an older request that comes back late", () => {
    const g = new PollGuard();
    const a = g.ask();
    const b = g.ask();
    expect(g.take(b, 1)).toBe(true);
    expect(g.take(a, 1)).toBe(false);
  });
  it("drops a poll that left before part 2 started, after the start answer", () => {
    const g = new PollGuard();
    expect(g.take(g.ask(), 1)).toBe(true);
    const inFlight = g.ask();
    // The user starts part 2: its answer is at stage 2.
    expect(g.own(2)).toBe(true);
    // The poll sent with the old token comes back with stage 1.
    expect(g.take(inFlight, 1)).toBe(false);
    // A later poll at an earlier stage is dropped too.
    expect(g.take(g.ask(), 1)).toBe(false);
    expect(g.take(g.ask(), 2)).toBe(true);
  });
});
