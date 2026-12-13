import { asset } from "@unpair/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NANSWAP_LIMITS_TTL_MS, nanswap } from "./nanswap.js";

const user = { ip: "", userAgent: "", timezone: "" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("Nanswap limits", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it("asks for a pair's limits once in 10 minutes, and the price every time", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      urls.push(u);
      return u.includes("get-limits") ? json({ min: 0.01, max: null }) : json({ amountTo: 1.3, amountFrom: 0.05, transactionSpeedForecast: "1-15" });
    }));
    let t = 0;
    const n = nanswap("key", () => t);
    const ask = (amountIn: string) => n.quote({ from: asset("xmr"), to: asset("eth"), amountIn, user });
    await ask("1");
    await ask("2");
    expect(urls.filter((u) => u.includes("get-limits")).length).toBe(1);
    expect(urls.filter((u) => u.includes("get-estimate")).length).toBe(2);
    // The kept limits still guard the amount.
    await expect(ask("0.001")).rejects.toThrow(/minimum/);
    t = NANSWAP_LIMITS_TTL_MS;
    await ask("1");
    expect(urls.filter((u) => u.includes("get-limits")).length).toBe(2);
  });
  it("does not keep limits that did not come back with status 200", async () => {
    let limitsAsked = 0;
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      if (u.includes("get-limits")) { limitsAsked++; return json({ error: "busy" }, 503); }
      return json({ amountTo: 1.3, amountFrom: 1 });
    }));
    const n = nanswap("key");
    await n.quote({ from: asset("xmr"), to: asset("eth"), amountIn: "1", user });
    await n.quote({ from: asset("xmr"), to: asset("eth"), amountIn: "1", user });
    expect(limitsAsked).toBe(2);
  });
});
