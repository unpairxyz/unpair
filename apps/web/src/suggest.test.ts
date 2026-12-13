import { describe, expect, it } from "vitest";
import { MIN_WAIT_MS, SAME_WINDOW, WINDOWS, firstAmount, firstTime, icsFold, icsText, isRound, pickTime, roundDown, roundHint, seedRandom } from "./suggest";

describe("round amounts", () => {
  it("offers round amounts below what you hold, largest first", () => {
    expect(roundDown("0.3712")).toEqual(["0.35", "0.3"]);
    expect(roundDown("12.3")).toEqual(["10"]);
    expect(roundDown("0.1999")).toEqual(["0.15", "0.1"]);
    expect(roundDown("1.9")).toEqual(["1.5", "1"]);
    expect(roundDown("0.0109")).toEqual(["0.01"]);
  });
  it("offers nothing when the amount is already round, or not a number", () => {
    expect(roundDown("1")).toEqual([]);
    expect(roundDown("0.35")).toEqual(["0.3"]);
    expect(roundDown("0")).toEqual([]);
    expect(roundDown("abc")).toEqual([]);
  });
  it("never offers less than half, so most of the coins still go", () => {
    for (const v of ["0.3712", "0.19", "7.7", "123.4"]) for (const c of roundDown(v)) expect(Number(c)).toBeGreaterThanOrEqual(Number(v) / 2);
  });
  it("tells a round amount from one that is not", () => {
    expect(["0.35", "1500", "0.01", "2", "0.5"].map(isRound)).toEqual([true, true, true, true, true]);
    expect(["0.3712", "0.0123", "1.23", "0.37"].map(isRound)).toEqual([false, false, false, false]);
  });
  it("hints a round amount for part 1 only when the typed amount is not round", () => {
    expect(roundHint("0.3712")).toBe("0.35");
    expect(roundHint("0.5")).toBeNull();
    expect(roundHint("")).toBeNull();
  });
});

describe("pick a time for me", () => {
  const now = Date.parse("2026-12-06T10:00:30Z");
  it("picks a time inside the window, an hour from now at the earliest, on a whole minute", () => {
    for (const w of WINDOWS) {
      for (const r of [0, 0.25, 0.5, 0.999999]) {
        const t = pickTime(now, w.ms, () => r).getTime();
        expect(t).toBeGreaterThanOrEqual(now + MIN_WAIT_MS - 6e4);
        expect(t).toBeLessThanOrEqual(now + w.ms);
        expect(t % 6e4).toBe(0);
      }
    }
  });
  it("spreads the time over the window with the random number", () => {
    const day = WINDOWS[0]!.ms;
    expect(pickTime(now, day, () => 0).toISOString()).toBe("2026-12-06T11:00:00.000Z");
    expect(pickTime(now, day, () => 0.5).toISOString()).toBe("2026-12-06T22:30:00.000Z");
  });
  it("uses the browser's random numbers by default", () => {
    const a = pickTime(now, WINDOWS[2]!.ms).getTime();
    expect(a).toBeGreaterThan(now);
  });
});

describe("the first time for part 2", () => {
  const made = Date.parse("2026-12-06T10:00:00Z");
  const ms = WINDOWS.find((w) => w.key === SAME_WINDOW)!.ms;
  const id = "8f3a1c0e5b7d9f21a4c6e8b0d2f4a6c8";
  it("is the same each time the order opens", () => {
    const a = firstTime(id, made, ms, made + 6e4);
    expect(a).not.toBeNull();
    expect(firstTime(id, made, ms, made + 36e5)?.getTime()).toBe(a!.getTime());
    expect(a!.getTime()).toBeGreaterThanOrEqual(made + MIN_WAIT_MS - 6e4);
    expect(a!.getTime()).toBeLessThanOrEqual(made + ms);
  });
  it("is different for another order", () => {
    const times = new Set(["a1", "b2", "c3", "d4", "e5", "f6"].map((x) => firstTime(x.repeat(16), made, ms, made)!.getTime()));
    expect(times.size).toBeGreaterThan(1);
  });
  it("is null when the time is past", () => {
    expect(firstTime(id, made, ms, made + ms + 1)).toBeNull();
    expect(firstTime(id, Number.NaN, ms, made)).toBeNull();
  });
  it("gives numbers in [0, 1)", () => {
    for (const x of ["", "a", id]) {
      const r = seedRandom(x)();
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThan(1);
    }
  });
});

describe("the calendar file", () => {
  const ics = icsText({ start: new Date("2026-12-09T14:05:00Z"), now: new Date("2026-12-06T10:00:00Z"), uid: "abc@unpair.xyz", title: "Unpair: start part 2", body: "Open the link you saved, then start part 2; we keep no copy." });
  it("has one event at the time picked, 30 minutes long, with an alarm", () => {
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics).toContain("DTSTART:20261209T140500Z\r\n");
    expect(ics).toContain("DTEND:20261209T143500Z\r\n");
    expect(ics).toContain("DTSTAMP:20261206T100000Z\r\n");
    expect(ics).toContain("TRIGGER:PT0M");
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
  it("escapes text and folds long lines", () => {
    expect(ics.replace(/\r\n /g, "")).toContain("DESCRIPTION:Open the link you saved\\, then start part 2\\; we keep no copy.");
    for (const line of ics.split("\r\n")) expect(line.length).toBeLessThanOrEqual(75);
    const long = "X".repeat(200);
    expect(icsFold(long).replace(/\r\n /g, "")).toBe(long);
  });
});

describe("the same coin on both sides", () => {
  it("starts part 2 with a round amount, and other pairs with none", () => {
    expect(firstAmount("0.3712", true)).toBe("0.35");
    expect(firstAmount("0.35", true)).toBe("0.35");
    expect(firstAmount("1", true)).toBe("1");
    expect(firstAmount("0.3712", false)).toBe("");
    expect(firstAmount(undefined, true)).toBe("");
    expect(firstAmount("0", true)).toBe("");
  });
  it("starts Pick a time on a window the user can choose", () => {
    expect(WINDOWS.map((w) => w.key)).toContain(SAME_WINDOW);
  });
});
