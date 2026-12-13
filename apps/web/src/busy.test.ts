import { describe, expect, it } from "vitest";
import { failure, retryAfterOf, tooMany } from "./api";
import { afterFailure } from "./form";
import { MAX_BUSY_WAIT_MS, isBusy, nextWait } from "./poll";

const NOW = Date.parse("2026-12-13T10:00:00Z");

describe("429 answers", () => {
  it("shows a plain message when the edge answers 429 with no JSON and no Retry-After", () => {
    const e = failure(429, {}, new Headers(), NOW);
    expect(e.message).toBe("Too many requests came from your network. Wait a few seconds and try again. On a shared network (Tor, VPN or mobile data), you can get to this limit sooner.");
    expect(e.message).not.toMatch(/answered 429/);
    expect(e).toMatchObject({ status: 429, answered: true });
    expect(e.retryAfterMs).toBeUndefined();
    expect(isBusy(e)).toBe(true);
  });
  it("shows the wait from Retry-After, and uses the same text for our server's own 429", () => {
    const e = failure(429, { error: "Too many requests came from your network. Wait 40 s and try again." }, new Headers({ "retry-after": "40" }), NOW);
    expect(e.message).toBe(tooMany(40_000));
    expect(e.message).toMatch(/^Too many requests came from your network\. Wait 40 s and try again\./);
    expect(e.retryAfterMs).toBe(40_000);
  });
  it("reads Retry-After as seconds or as a date", () => {
    expect(retryAfterOf("7", NOW)).toBe(7000);
    expect(retryAfterOf(" 0 ", NOW)).toBe(0);
    expect(retryAfterOf(new Date(NOW + 12_000).toUTCString(), NOW)).toBe(12_000);
    expect(retryAfterOf(new Date(NOW - 5_000).toUTCString(), NOW)).toBe(0);
    expect(retryAfterOf("99999", NOW)).toBe(600_000);
    expect(retryAfterOf("soon", NOW)).toBeUndefined();
    expect(retryAfterOf(null, NOW)).toBeUndefined();
  });
  it("keeps other errors as they are", () => {
    const e = failure(502, { error: "Exolix: down" }, new Headers({ "retry-after": "5" }), NOW);
    expect(e).toMatchObject({ message: "Exolix: down", status: 502, answered: true });
    expect(e.retryAfterMs).toBeUndefined();
    expect(isBusy(e)).toBe(false);
    expect(failure(524, {}, new Headers(), NOW)).toMatchObject({ message: "The server answered 524.", answered: false });
    expect(isBusy(new Error("x"))).toBe(false);
    expect(isBusy(null)).toBe(false);
  });
  it("frees the order key after a 429: no order was made, so the user can try again", () => {
    const e = failure(429, {}, new Headers({ "retry-after": "9" }), NOW);
    expect(afterFailure(e, "k-429")).toEqual({ free: true, again: false, message: tooMany(9000) });
  });
  it("uses no words the copy rules forbid, and no em dash", () => {
    for (const m of [tooMany(), tooMany(3000)]) expect(m).not.toMatch(/—|trustless|custodial|anonymous|untraceable|\bmix|unlink/i);
  });
});

describe("wait before the next automatic request", () => {
  it("is the normal wait when the last answer was good", () => {
    expect(nextWait(7000, 0)).toBe(7000);
    expect(nextWait(7000, 0, 60_000)).toBe(7000);
  });
  it("doubles with each 429, up to the cap", () => {
    expect([1, 2, 3, 4, 5].map((n) => nextWait(7000, n))).toEqual([14_000, 28_000, 56_000, 112_000, MAX_BUSY_WAIT_MS]);
  });
  it("is never shorter than Retry-After", () => {
    expect(nextWait(5000, 1, 30_000)).toBe(30_000);
    expect(nextWait(5000, 1, 2_000)).toBe(10_000);
    expect(nextWait(7000, 6, 300_000)).toBe(300_000);
  });
});
