import { FACTS, asset, type Quote } from "@unpair/core";
import { describe, expect, it, vi } from "vitest";
import { LEG_TTL_MS, LegCache, rescalable, rescale } from "./legs.js";
import { HostGate, PER_HOST, getJson } from "./types.js";

const q = (over: Partial<Quote> = {}): Quote => ({
  routeId: "exolix", provider: "exolix", from: asset("xmr"), to: asset("eth"), amountIn: "10", amountOut: "2", etaMinutes: 20,
  sourceEndpoint: "GET https://x.test", fetchedAt: "2026-12-05T10:00:00.000Z", rateType: "float", ref: {}, facts: FACTS.exolix, notes: [], ...over,
});

describe("rescale", () => {
  it("keeps the rate and puts the new amount in a link", () => {
    const a = rescale(q({ ref: { url: "https://nanswap.com/?from=XMR&to=ETH&amount=10" } }), "10.1");
    expect(a.amountIn).toBe("10.1");
    expect(a.amountOut).toBe("2.02");
    expect(a.ref["url"]).toBe("https://nanswap.com/?from=XMR&to=ETH&amount=10.1");
  });
  it("scales only a float rate with nothing tied to the amount", () => {
    expect(rescalable(q())).toBe(true);
    expect(rescalable(q({ rateType: "fixed" }))).toBe(false);
    expect(rescalable(q({ provider: "trocador" }))).toBe(false);
    expect(rescalable(q({ provider: "oneclick" }))).toBe(false);
  });
});

describe("LegCache", () => {
  it("scales the float quote of a near amount and leaves out the fixed one asked with it", async () => {
    const c = new LegCache();
    let n = 0;
    const f = async () => { n++; return [q(), q({ routeId: "exolix:fixed", rateType: "fixed", amountOut: "1.95" })]; };
    expect(await c.get("exolix", "xmr", "eth", "10", f)).toHaveLength(2);
    const near = await c.get("exolix", "xmr", "eth", "10.1", f);
    expect(n).toBe(1);
    expect(near.map((x) => [x.routeId, x.amountOut])).toEqual([["exolix", "2.02"]]);
  });
  it("asks once for the same leg while the first ask is on its way", async () => {
    const c = new LegCache();
    let n = 0;
    const f = async () => { n++; await new Promise((r) => setTimeout(r, 10)); return [q()]; };
    const rs = await Promise.all([c.get("exolix", "xmr", "eth", "10", f), c.get("exolix", "xmr", "eth", "10", f), c.get("exolix", "xmr", "eth", "10.1", f)]);
    expect(n).toBe(1);
    expect(rs[2]![0]!.amountIn).toBe("10.1");
    expect(rs[2]![0]!.amountOut).toBe("2.02");
  });
  it("asks again past 3%, for a fixed rate at another amount, and after the time window", async () => {
    let t = 0;
    const c = new LegCache(() => t);
    let n = 0;
    const f = (over: Partial<Quote> = {}) => async () => { n++; return [q(over)]; };
    await c.get("exolix", "xmr", "eth", "10", f());
    await c.get("exolix", "xmr", "eth", "10.4", f({ amountIn: "10.4" }));
    expect(n).toBe(2);
    await c.get("godex", "xmr", "eth", "10", f({ rateType: "fixed" }));
    await c.get("godex", "xmr", "eth", "10.1", f({ rateType: "fixed", amountIn: "10.1" }));
    expect(n).toBe(4);
    t = LEG_TTL_MS;
    await c.get("exolix", "xmr", "eth", "10", f());
    expect(n).toBe(5);
  });
  it("never scales a price down to a smaller amount, or below the quote's minimum", async () => {
    const c = new LegCache();
    let n = 0;
    const f = (over: Partial<Quote> = {}) => async () => { n++; return [q(over)]; };
    await c.get("exolix", "xmr", "eth", "10", f());
    // 2% smaller: asked again, so the payout shown is never above a fresh quote.
    const small = await c.get("exolix", "xmr", "eth", "9.8", f({ amountIn: "9.8", amountOut: "1.95" }));
    expect(n).toBe(2);
    expect(small[0]!.amountOut).toBe("1.95");
    // Larger, but past the quote's maximum: asked again.
    await c.get("nanswap", "xmr", "eth", "10", f({ provider: "nanswap", maxIn: "10.05" }));
    await c.get("nanswap", "xmr", "eth", "10.1", f({ provider: "nanswap", amountIn: "10.1" }));
    expect(n).toBe(4);
    // Larger and inside the limits: scaled.
    await c.get("godex", "xmr", "eth", "10", f({ provider: "godex", minIn: "5" }));
    const up = await c.get("godex", "xmr", "eth", "10.2", f());
    expect(n).toBe(5);
    expect(up[0]!.amountIn).toBe("10.2");
  });
  it("does not keep a failed ask", async () => {
    const c = new LegCache();
    await expect(c.get("exolix", "xmr", "eth", "10", async () => { throw new Error("down"); })).rejects.toThrow("down");
    let n = 0;
    await c.get("exolix", "xmr", "eth", "10", async () => { n++; return [q()]; });
    expect(n).toBe(1);
  });
});

describe("HostGate", () => {
  it("lets at most the limit in at one host, and the next in when one leaves", async () => {
    const g = new HostGate(2);
    const a = await g.enter("a.test");
    const b = await g.enter("a.test");
    let third = false;
    const c = g.enter("a.test").then((leave) => { third = true; return leave; });
    // Another host is not held up.
    const other = await g.enter("b.test");
    await new Promise((r) => setTimeout(r, 5));
    expect(third).toBe(false);
    expect(g.inFlight("a.test")).toBe(2);
    a();
    a();
    const leave = await c;
    expect(third).toBe(true);
    expect(g.inFlight("a.test")).toBe(2);
    b();
    leave();
    other();
    expect(g.inFlight("a.test")).toBe(0);
  });
});

describe("quoteAll time limit", () => {
  it("answers at the limit with the quotes found so far, and names the late provider", async () => {
    const { quoteAll } = await import("./registry.js");
    const mk = (id: "exolix" | "changenow", ms: number) => ({
      id, facts: FACTS[id], supports: () => true,
      quote: async () => { await new Promise((r) => setTimeout(r, ms)); return [q({ provider: id, routeId: id })]; },
    });
    const req = { from: asset("btc"), to: asset("xmr"), amountIn: "0.1", user: { ip: "", userAgent: "", timezone: "" } };
    const t = Date.now();
    const r = await quoteAll([mk("exolix", 5), mk("changenow", 2_000)], req, { budgetMs: 100 });
    expect(Date.now() - t).toBeLessThan(1_000);
    expect(r.quotes.map((x) => x.provider)).toEqual(["exolix"]);
    expect(r.failures).toEqual([{ provider: "changenow", message: "no answer in the time limit" }]);
    const all = await quoteAll([mk("exolix", 5), mk("changenow", 20)], req);
    expect(all.quotes.map((x) => x.provider)).toEqual(["exolix", "changenow"]);
  });
  it("still shows a provider that answers in 9 s under the API's one-step limit", async () => {
    const { quoteAll } = await import("./registry.js");
    vi.useFakeTimers();
    try {
      const p = { id: "trocador" as const, facts: FACTS.trocador, supports: () => true,
        quote: async () => { await new Promise((r) => setTimeout(r, 9_000)); return [q({ provider: "trocador", routeId: "trocador" })]; } };
      const req = { from: asset("btc"), to: asset("xmr"), amountIn: "0.1", user: { ip: "", userAgent: "", timezone: "" } };
      // The same value as ONE_STEP_BUDGET_MS in apps/api/src/app.ts.
      const got = quoteAll([p], req, { budgetMs: 15_000 });
      await vi.advanceTimersByTimeAsync(9_000);
      const r = await got;
      expect(r.quotes.map((x) => x.provider)).toEqual(["trocador"]);
      expect(r.failures).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("HostGate time limit", () => {
  it("drops a waiter whose time is up, and the next waiter still gets its turn", async () => {
    const g = new HostGate(1);
    const first = await g.enter("a.test");
    const ctl = new AbortController();
    const late = g.enter("a.test", ctl.signal);
    let nextIn = false;
    const next = g.enter("a.test").then((leave) => { nextIn = true; return leave; });
    ctl.abort();
    await expect(late).rejects.toThrow(/aborted/);
    first();
    const leave = await next;
    expect(nextIn).toBe(true);
    expect(g.inFlight("a.test")).toBe(1);
    leave();
    expect(g.inFlight("a.test")).toBe(0);
  });
});

describe("getJson queue", () => {
  it("lets an order call skip the queue when price calls fill every turn at the host", async () => {
    const hang: (() => void)[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async () => {
      await new Promise<void>((r) => hang.push(r));
      return new Response("{}");
    }) as typeof fetch;
    try {
      const prices = Array.from({ length: PER_HOST }, () => getJson("https://q.test/rate"));
      await new Promise((r) => setTimeout(r, 5));
      const order = getJson("https://q.test/order", { method: "POST", queue: false });
      await new Promise((r) => setTimeout(r, 5));
      // The order call reached fetch while every price call still holds its turn.
      expect(hang).toHaveLength(PER_HOST + 1);
      for (const h of hang) h();
      await Promise.all([...prices, order]);
    } finally {
      globalThis.fetch = real;
    }
  });
});
