import { describe, expect, it } from "vitest";
import { BudgetError, QuoteCache } from "./cache.js";

describe("QuoteCache", () => {
  it("serves the same key from memory and counts one request", async () => {
    let t = 0;
    let calls = 0;
    const c = new QuoteCache<number>(45_000, 20, () => t);
    const f = async () => ++calls;
    expect((await c.get("a", f)).value).toBe(1);
    t = 30_000;
    expect((await c.get("a", f)).value).toBe(1);
    t = 46_000;
    expect((await c.get("a", f)).value).toBe(2);
    expect(calls).toBe(2);
  });

  it("joins a request that is already running", async () => {
    let calls = 0;
    const c = new QuoteCache<number>(45_000, 20);
    const f = () => new Promise<number>((r) => setTimeout(() => r(++calls), 10));
    const [a, b] = await Promise.all([c.get("k", f), c.get("k", f)]);
    expect(a.value).toBe(1);
    expect(b.value).toBe(1);
    expect(calls).toBe(1);
  });

  it("stops at the hourly budget and opens again after an hour", async () => {
    let t = 0;
    const c = new QuoteCache<number>(1, 2, () => t);
    await c.get("a", async () => 1);
    t = 10;
    await c.get("b", async () => 2);
    t = 20;
    await expect(c.get("c", async () => 3)).rejects.toBeInstanceOf(BudgetError);
    t = 3600_001;
    expect((await c.get("c", async () => 3)).value).toBe(3);
  });

  it("takes a shorter window", async () => {
    let t = 0;
    const c = new QuoteCache<number>(1, 1, () => t, 60_000);
    await c.get("a", async () => 1);
    t = 59_000;
    await expect(c.get("b", async () => 2)).rejects.toThrow(/1 s/);
    t = 60_001;
    expect((await c.get("b", async () => 2)).value).toBe(2);
  });

  it("waits as long as the provider asks", async () => {
    let t = 0;
    const c = new QuoteCache<number>(1, 0, () => t);
    c.block(300);
    expect(c.wait()).toBe(300);
    await expect(c.get("a", async () => 1)).rejects.toThrow(/5 min/);
    t = 300_000;
    expect(c.wait()).toBe(0);
  });

  it("does not count or store a failed request as an answer", async () => {
    const c = new QuoteCache<number>(45_000, 20);
    await expect(c.get("a", async () => { throw new Error("down"); })).rejects.toThrow("down");
    expect(c.peek("a")).toBeUndefined();
  });
});
