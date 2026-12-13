import { FACTS, asset, fixedReference, directRoute, rankRoutes, type Quote } from "@unpair/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FALLBACK_RATE, FEE_FEEDS, allIn, btcFeeRates, swapFees, type FeeRates } from "./btcfees.js";
import { cached } from "./types.js";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const [A, B, C] = FEE_FEEDS.map((f) => f.url) as [string, string, string];
let answers: Record<string, unknown> = {};
function mock() {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    calls.push(u);
    if (!(u in answers)) throw new Error("down");
    return json(answers[u]);
  }));
  return calls;
}
afterEach(() => { vi.unstubAllGlobals(); answers = {}; });
const good = { fastestFee: 6, halfHourFee: 5, minimumFee: 1 };
const live = (fast: number, halfHour = fast): FeeRates => ({ state: "live", fast, halfHour, source: "https://feed.test", at: 0 });

describe("Bitcoin fee rate", () => {
  it("reads the feeds once a minute, the first one wins, and one call serves all", async () => {
    answers = { [A]: good };
    const calls = mock();
    let t = 1e12;
    const rates = btcFeeRates(undefined, () => t);
    const [x, y] = await Promise.all([rates(), rates()]);
    expect(x).toEqual({ state: "live", fast: 6, halfHour: 5, source: A, at: 1e12 });
    expect(y).toEqual(x);
    t += 59_000;
    await rates();
    expect(calls).toEqual([A, B, C]);
    t += 2_000;
    await rates();
    expect(calls).toEqual([A, B, C, A, B, C]);
  });
  it("uses another feed on an error or a number out of bounds", async () => {
    answers = { [A]: { fastestFee: 9999, halfHourFee: 5 }, [B]: { fastestFee: -1, halfHourFee: "5" }, [C]: { "1": 6.493, "3": 6.125 } };
    mock();
    expect(await btcFeeRates()()).toMatchObject({ state: "live", fast: 7, halfHour: 7, source: C });
  });
  it("uses a real spike as it is, and the fee amounts keep their ceiling", async () => {
    answers = { [A]: { fastestFee: 800, halfHourFee: 700 } };
    mock();
    const r = await btcFeeRates()();
    expect(r).toMatchObject({ state: "live", fast: 800, halfHour: 700 });
    expect(allIn(1_000_000, 670_000, r)!.fees).toMatchObject({ state: "live", pct: 20.01, inTotal: "0.002" });
  });
  it("feeds that never answer cost one timeout, and one second with a last good rate", async () => {
    vi.useFakeTimers();
    try {
      const hang = () => vi.stubGlobal("fetch", vi.fn((_u: string, o?: RequestInit) => new Promise((_, no) => { o?.signal?.addEventListener("abort", () => no(new Error("abort"))); })));
      const took = async (f: () => Promise<FeeRates>): Promise<[FeeRates, number]> => {
        const t0 = Date.now();
        let done: number | undefined;
        const p = f().then((x) => { done = Date.now() - t0; return x; });
        await vi.advanceTimersByTimeAsync(10_000);
        return [await p, done!];
      };
      hang();
      const [none, ms] = await took(btcFeeRates());
      expect(none.state).toBe("fallback");
      expect(ms).toBeLessThanOrEqual(3_100);
      answers = { [A]: good };
      mock();
      const rates = btcFeeRates();
      await rates();
      await vi.advanceTimersByTimeAsync(61_000);
      hang();
      const [last, ms2] = await took(rates);
      expect(last.state).toBe("last");
      expect(ms2).toBeLessThanOrEqual(1_000);
    } finally {
      vi.useRealTimers();
    }
  });
  it("does not wait for a slow first feed when another one answered", async () => {
    vi.stubGlobal("fetch", vi.fn((u: string) => u === A ? new Promise(() => {}) : Promise.resolve(json(u === B ? good : {}))));
    expect(await btcFeeRates()()).toMatchObject({ state: "live", source: B });
  });
  it("raises a rate under the relay floor, and the fast rate is never under the slower one", async () => {
    answers = { [A]: { fastestFee: 0.2, halfHourFee: 4, minimumFee: 2 } };
    mock();
    expect(await btcFeeRates()()).toMatchObject({ fast: 4, halfHour: 4 });
  });
  it("uses the last good rate for 30 minutes, then the high fallback, and does not ask on each quote", async () => {
    answers = { [A]: good };
    const calls = mock();
    let t = 1e12;
    const rates = btcFeeRates(undefined, () => t);
    await rates();
    answers = {};
    t += 5 * 60_000;
    expect(await rates()).toMatchObject({ state: "last", fast: 6, at: 1e12 });
    const n = calls.length;
    t += 10_000;
    await rates();
    expect(calls.length).toBe(n);
    t += 30 * 60_000;
    expect(await rates()).toEqual({ state: "fallback", fast: FALLBACK_RATE, halfHour: FALLBACK_RATE, source: "" });
  });
});

describe("fees of one swap", () => {
  it("caps the lock fee at 20% of the amount, and keeps the app's floor and ceiling", () => {
    expect(swapFees(1_000_000, live(6, 5))).toEqual({ lock: 1104, backup: 7970, fail: 2172 });
    expect(swapFees(1_000_000, live(1)).lock).toBe(1000);
    expect(swapFees(1_000, live(6)).lock).toBe(200);
    expect(swapFees(1e9, live(500))).toMatchObject({ lock: 92_000, backup: 100_000 });
  });
  it("gives nothing when the amount is smaller than the fees", () => {
    expect(allIn(8_000, 670_000, live(6, 5))).toBeNull();
    // What is left is worth less than the Monero fee.
    expect(allIn(9_100, 670_000, live(6, 5))).toBeNull();
    expect(allIn(0, 670_000, live(6))).toBeNull();
  });
  it("says when the rate is not live, and never gives zero fees", () => {
    const x = allIn(1_000_000, 670_000, { state: "fallback", fast: FALLBACK_RATE, halfHour: FALLBACK_RATE, source: "" })!;
    expect(x.fees).toMatchObject({ state: "fallback", inTotal: "0.0003556", source: "" });
    expect(x.fees.readAt).toBeUndefined();
    expect(x.fees.note).toMatch(/No live Bitcoin fee rate now/);
  });
});

describe("ranking with the fees in", () => {
  const ref = fixedReference({ btc: 80000, xmr: 600 });
  const q = (over: Partial<Quote>): Quote => ({
    routeId: "exolix", provider: "exolix", from: asset("btc"), to: asset("xmr"), amountIn: "0.002", amountOut: "0.2640", etaMinutes: 20, ref: {}, facts: FACTS.exolix, notes: [],
    sourceEndpoint: "GET https://x.test", fetchedAt: new Date().toISOString(), rateType: "float", ...over,
  });
  it("a maker inside 1% at its list price is over the limit with its fees", () => {
    const n = allIn(200_000, 757_000, live(6, 5))!;
    const maker = (amountOut: number) => q({ routeId: "eigenwallet:m", provider: "eigenwallet", via: "m", facts: FACTS.eigenwallet, amountOut: String(amountOut) });
    const pick = (out: number) => rankRoutes([directRoute(q({})), directRoute(maker(out))], { reference: ref }).pick;
    expect(pick(n.gross)?.routeId).toBe("eigenwallet:m");
    expect(pick(n.out)).toMatchObject({ routeId: "exolix", alternative: { routeId: "eigenwallet:m" } });
  });
});

describe("cached", () => {
  it("keeps the old value when a refresh fails, until the age limit", async () => {
    let t = 1e12;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => t);
    let ok = true;
    const get = cached(1_000, async () => { if (!ok) throw new Error("down"); return 1; }, 5_000);
    expect(await get()).toBe(1);
    ok = false;
    t += 2_000;
    expect(await get()).toBe(1);
    await new Promise((r) => setTimeout(r, 0));
    t += 4_000;
    await expect(get()).rejects.toThrow("down");
    clock.mockRestore();
  });
});
