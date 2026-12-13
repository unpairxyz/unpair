import { describe, expect, it } from "vitest";
import { QUOTES_TIME_LIMIT_MS, SLOW_QUOTES, withTimeLimit } from "./api";
import { pricesOld } from "./view";

describe("time limit on the quotes fetch", () => {
  it("is 25 s, and says plainly what to do", () => {
    expect(QUOTES_TIME_LIMIT_MS).toBe(25_000);
    expect(SLOW_QUOTES).toMatch(/Try again/);
  });
  it("stops the fetch and fails with the message when the time is up", async () => {
    let stopped = false;
    const never = (signal: AbortSignal) => new Promise<string>(() => { signal.addEventListener("abort", () => { stopped = true; }); });
    await expect(withTimeLimit(20, never, SLOW_QUOTES)).rejects.toThrow(SLOW_QUOTES);
    expect(stopped).toBe(true);
  });
  it("fails with the message even when the fetch does not stop on the signal", async () => {
    await expect(withTimeLimit(20, () => new Promise<string>(() => {}), SLOW_QUOTES)).rejects.toThrow(SLOW_QUOTES);
  });
  it("gives the answer, or the server's own error, before the time is up", async () => {
    await expect(withTimeLimit(1_000, async () => "ok", SLOW_QUOTES)).resolves.toBe("ok");
    await expect(withTimeLimit(1_000, async () => { throw new Error("Unknown asset."); }, SLOW_QUOTES)).rejects.toThrow("Unknown asset.");
  });
});

describe("old prices", () => {
  const base = { fits: true, quiet: true, paused: false, busy: false, gotAt: 0, life: 60_000, now: 1_000 };
  it("are live while their time runs", () => {
    expect(pricesOld(base)).toBe(false);
    expect(pricesOld({ ...base, busy: true })).toBe(false);
  });
  it("are dimmed when their time is up and new ones are on the way", () => {
    expect(pricesOld({ ...base, busy: true, now: 60_000 })).toBe(true);
    expect(pricesOld({ ...base, busy: true, now: 85_000 })).toBe(true);
  });
  it("are dimmed for another amount, or while they wait for a tap", () => {
    expect(pricesOld({ ...base, quiet: false })).toBe(true);
    expect(pricesOld({ ...base, paused: true })).toBe(true);
  });
});
