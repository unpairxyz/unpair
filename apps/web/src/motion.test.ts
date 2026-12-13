import { describe, expect, it } from "vitest";
import { revealBy } from "./motion";

describe("a part that opens scrolls into view", () => {
  const view = { top: 64, bottom: 760 };
  it("does not scroll when the part fits", () => {
    expect(revealBy({ top: 200, bottom: 700 }, view)).toBe(0);
    expect(revealBy({ top: 700, bottom: 760 }, view)).toBe(0);
  });
  it("scrolls just enough to show the end of the part", () => {
    expect(revealBy({ top: 600, bottom: 900 }, view)).toBe(140);
  });
  it("brings a part taller than the view to the top, so its title stays in sight", () => {
    expect(revealBy({ top: 600, bottom: 1600 }, view)).toBe(536);
  });
  it("never scrolls up", () => {
    expect(revealBy({ top: 20, bottom: 900 }, view)).toBe(0);
  });
});
