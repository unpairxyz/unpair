import { asset, fixedReference, whoSees, isSplit } from "@unpair/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { beluga } from "./beluga.js";
import { EXCHANGE_IDS, composeRoutes } from "./compose.js";
import { providers } from "./registry.js";

const NOW = Date.parse("2026-12-03T15:00:00Z");
const REF = fixedReference({ btc: 80000, xmr: 600, eth: 3000, sol: 150, usd: 1 }, NOW);
const user = { ip: "203.0.113.9", userAgent: "secret browser", timezone: "Asia/Test" };
const iso = (ago = 0) => new Date(NOW - ago).toISOString();
const status = (over: Record<string, unknown> = {}) => ({ network: "mainnet", pausedPairs: [], vault: { xmr: 2357, unlocked: 2000, at: iso() }, proof: { taken_at: iso() }, ...over });
const answer = (over: Record<string, unknown> = {}) => ({
  from: "XMR", to: "BTC", amount: 10, limits: { min: 0.296, max: 1000 }, rate: { px: 0.0064, hl: 0.0065, kucoin: 0.0099 }, ours: { out: 0.0744, feePct: 0 }, market: { out: 0.0744 },
  wagyu: { out: 0.0991, tool: "near", costPct: -33 }, at: iso(1000), ...over,
});

function mock(opts: { status?: unknown; statusCode?: number; quote?: unknown; quoteCode?: number } = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, ...(init ? { init } : {}) });
    const st = url.endsWith("/exchange/status");
    return new Response(JSON.stringify(st ? (opts.status ?? status()) : "quote" in opts ? opts.quote : answer()), { status: (st ? opts.statusCode : opts.quoteCode) ?? 200 });
  }));
  return calls;
}
const make = (now: () => number = () => NOW) => beluga(async () => REF, now);
const req = (from = "xmr", to = "btc", amountIn = "10") => ({ from: asset(from), to: asset(to), amountIn, user });
afterEach(() => vi.unstubAllGlobals());

describe("Beluga quote", () => {
  it("prices through the keyless API and sends nothing about the user", async () => {
    const calls = mock();
    const [q] = await make().quote(req());
    expect(q).toMatchObject({ routeId: "beluga", provider: "beluga", amountIn: "10", amountOut: "0.0744", minIn: "0.296", maxIn: "16.66666666", rateType: "float", etaMinutes: null, sourceEndpoint: "GET https://beluga.to/api/quote?from=XMR&to=BTC&amount=10" });
    expect(q!.ref).toEqual({ url: "https://beluga.to/#exchange" });
    expect(q!.notes[0]).toBe("New service since November 2026. Operator not named. Holds your coins for minutes.");
    expect(q!.notes).toContain("Beluga takes no fee on this pair now.");
    const sent = JSON.stringify(calls);
    expect(sent).not.toMatch(/203\.0\.113\.9|secret browser|Asia\/Test/);
    expect(calls.map((c) => c.url)).toEqual(["https://beluga.to/api/exchange/status", "https://beluga.to/api/quote?from=XMR&to=BTC&amount=10"]);
  });
  it("never passes on the prices of other services", async () => {
    mock();
    expect(JSON.stringify(await make().quote(req()))).not.toMatch(/wagyu|kucoin|0\.0991|0\.0099/i);
  });
  it("shows Hyperliquid in who sees what, and is not split", async () => {
    mock();
    const [q] = await make().quote(req());
    expect(whoSees(q!).join(" ")).toMatch(/Hyperliquid and the bridges Beluga uses/);
    expect(isSplit(q!)).toBe(false);
  });
  it("covers the app's assets with XMR on one side only, and has no orders", () => {
    const p = make();
    expect(p.supports(asset("usdt-sol"), asset("xmr"))).toBe(true);
    expect(p.supports(asset("xmr"), asset("xmr"))).toBe(false);
    expect(p.supports(asset("btc"), asset("eth"))).toBe(false);
    for (const id of ["zec", "ltc", "bnb", "usdc-base", "usdt-tron"]) expect(p.supports(asset("xmr"), asset(id))).toBe(false);
    expect(p.createOrder).toBeUndefined();
    expect(EXCHANGE_IDS).not.toContain("beluga");
    expect(providers({}).map((x) => x.id)).toContain("beluga");
  });
  it("is never a step of a longer route", async () => {
    mock();
    const r = await composeRoutes([make()], req("xmr", "zec"), [], { reference: REF, now: NOW });
    expect(r.routes).toEqual([]);
  });
});

describe("Beluga refusals", () => {
  const refuses = async (opts: Parameters<typeof mock>[0], re: RegExp, r = req()) => {
    mock(opts);
    await expect(make().quote(r)).rejects.toThrow(re);
  };
  it("a paused pair, and any pause list it cannot read", async () => {
    await refuses({ status: status({ pausedPairs: ["XMR>BTC"] }) }, /paused/);
    await refuses({ status: status({ pausedPairs: [{ pair: "XMR>BTC" }] }) }, /not clear/);
    await refuses({ status: status({ pausedPairs: ["all"] }) }, /not clear/);
    await refuses({ status: status({ pausedPairs: undefined }) }, /not clear/);
    await refuses({ status: status({ network: "stagenet" }) }, /not clear/);
    mock({ status: status({ pausedPairs: ["BTC>XMR"] }) });
    expect(await make().quote(req())).toHaveLength(1);
  });
  it("an old or missing reserve proof, and an unknown vault", async () => {
    await refuses({ status: status({ proof: { taken_at: iso(16 * 60_000) } }) }, /older than 15 minutes/);
    await refuses({ status: status({ proof: null }) }, /older than 15 minutes/);
    await refuses({ status: status({ vault: { unlocked: 2000, at: iso(16 * 60_000) } }) }, /older than 15 minutes/);
    await refuses({ status: status({ vault: { unlocked: null, at: iso() } }) }, /vault size/);
  });
  it("more than 5% of the unlocked vault", async () => {
    await refuses({ status: status({ vault: { unlocked: 199, at: iso() } }) }, /too large/);
  });
  it("more than 10,000 USD, with no call to Beluga, and no market price", async () => {
    const calls = mock();
    await expect(make().quote(req("xmr", "btc", "16.7"))).rejects.toThrow(/10,000 USD/);
    await expect(beluga(async () => fixedReference({ btc: 80000 }, NOW), () => NOW).quote(req())).rejects.toThrow(/no market price/);
    await expect(beluga(async () => { throw new Error("down"); }, () => NOW).quote(req())).rejects.toThrow(/no market price/);
    expect(calls).toHaveLength(0);
  });
  it("a null, empty, stale or mismatched quote", async () => {
    await refuses({ quote: null }, /no answer/);
    await refuses({ quote: answer({ ours: null }) }, /no price/);
    await refuses({ quote: answer({ ours: { out: null } }) }, /no price/);
    await refuses({ quote: answer({ ours: { out: "0.07" } }) }, /no price/);
    await refuses({ quote: answer({ limits: null }) }, /no price/);
    await refuses({ quote: answer({ at: iso(61_000) }) }, /too old/);
    await refuses({ quote: answer({ at: iso(-120_000) }) }, /too old/);
    await refuses({ quote: answer({ at: undefined }) }, /too old/);
    await refuses({ quote: answer({ to: "ETH" }) }, /another order/);
    await refuses({ quote: answer({ amount: 11 }) }, /another order/);
  });
  it("an amount outside its limits", async () => {
    await refuses({ quote: answer({ limits: { min: 11, max: 1000 } }) }, /smallest amount is 11 XMR/);
    await refuses({ quote: answer({ limits: { min: 1, max: 9 } }) }, /largest amount is 9 XMR/);
    await refuses({ quote: { error: "amount must be 0.295 to 1000 XMR (minimum $100)" }, quoteCode: 400 }, /minimum \$100/);
  });
  it("a 503, and after a 429 it waits a minute before it asks again", async () => {
    await refuses({ quote: { error: "price sources disagree" }, quoteCode: 503 }, /disagree/);
    let t = NOW;
    const p = make(() => t);
    const calls = mock({ quote: { error: "rate limit" }, quoteCode: 429 });
    await expect(p.quote(req())).rejects.toThrow(/429/);
    const n = calls.length;
    t += 10_000;
    await expect(p.quote(req("xmr", "eth"))).rejects.toThrow(/busy/);
    expect(calls.length).toBe(n);
  });
  it("stays under its rate limit, and serves the same order from memory", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const u = new URL(url);
      return new Response(JSON.stringify(u.pathname.endsWith("status") ? status() : answer({ amount: Number(u.searchParams.get("amount")) })));
    }));
    const p = make();
    for (let i = 0; i < 60; i++) await p.quote(req("xmr", "btc", String(1 + i / 100)));
    expect(await p.quote(req("xmr", "btc", "1"))).toHaveLength(1);
    await expect(p.quote(req("xmr", "btc", "2"))).rejects.toThrow(/busy/);
    expect(vi.mocked(fetch).mock.calls.length).toBe(61);
  });
});
