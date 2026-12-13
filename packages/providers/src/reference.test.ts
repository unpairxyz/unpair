import { ASSETS, asset } from "@unpair/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changenow } from "./changenow.js";
import { eigenwallet } from "./eigenwallet.js";
import { exolix } from "./exolix.js";
import { godex } from "./godex.js";
import { createReference, fetchSamples, referenceLoader } from "./reference.js";
import { endpoint } from "./types.js";
import { wizardswap } from "./wizardswap.js";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Answers by URL prefix; anything else is a 404. Records every call. */
function mockFetch(routes: Record<string, unknown>) {
  const calls: { url: string; method: string }[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET" });
    const hit = Object.keys(routes).find((k) => url.startsWith(k));
    return hit ? json(routes[hit]) : json({ error: "not found" }, 404);
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const VENUE_BODIES = {
  "https://api.kraken.com/": { error: [], result: { XXMRZUSD: { b: ["342.0"], a: ["342.4"] }, XXBTZUSD: { b: ["52900"], a: ["52910"] } } },
  "https://api-pub.bitfinex.com/": [["tXMRUSD", 342.01, 1, 342.35, 1], ["tBTCUSD", 52906, 1, 52938, 1]],
  "https://api.huobi.pro/": { status: "ok", ts: Date.parse("2026-12-03T10:00:00Z"), data: [{ symbol: "xmrusdt", bid: 351.2, ask: 352.5 }, { symbol: "btcusdt", bid: 52942, ask: 52951 }] },
  "https://whitebit.com/": { XMR_USDT: { last_price: "342.24", isFrozen: false }, BTC_USDT: { last_price: "52932.8", isFrozen: false }, KUCOIN_USDT: { last_price: "1" } },
  "https://api.hyperliquid.xyz/": [{ universe: [{ name: "BTC" }, { name: "XMR" }] }, [{ markPx: "52881.0" }, { markPx: "343.81" }]],
};

describe("reference venues", () => {
  it("reads all five venues and builds a median per coin", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T10:00:10Z"));
    const calls = mockFetch(VENUE_BODIES);
    const ref = await createReference()();
    const x = ref.prices.xmr!;
    expect(x.count).toBe(5);
    expect(x.sources.map((s) => s.venue).sort()).toEqual(["Bitfinex", "HTX", "Hyperliquid", "Kraken", "WhiteBIT"]);
    expect(x.median).toBeCloseTo(342.24, 2);
    expect(x.max).toBeCloseTo(351.85, 2);
    expect(x.weak).toBe(false);
    expect(ref.prices.usd?.median).toBe(1);
    expect(calls.find((c) => c.url.startsWith("https://api.hyperliquid.xyz/"))?.method).toBe("POST");
    expect(calls.some((c) => /kucoin/i.test(c.url))).toBe(false);
  });
  it("is weak with fewer than three venues, and keeps a failed venue's last price under 5 minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T10:00:00Z"));
    mockFetch(VENUE_BODIES);
    const get = referenceLoader();
    await get();
    // Kraken and Bitfinex only, two minutes later: the rest are kept from the first read.
    vi.setSystemTime(new Date("2026-12-03T10:02:00Z"));
    mockFetch({ "https://api.kraken.com/": VENUE_BODIES["https://api.kraken.com/"], "https://api-pub.bitfinex.com/": VENUE_BODIES["https://api-pub.bitfinex.com/"] });
    expect((await get()).prices.xmr?.count).toBe(5);
    // Six minutes after the first read, the others are stale and dropped.
    vi.setSystemTime(new Date("2026-12-03T10:06:01Z"));
    const r = await get();
    expect(r.prices.xmr?.count).toBe(2);
    expect(r.prices.xmr?.weak).toBe(true);
    expect(r.prices.xmr?.dropped.map((d) => d.reason)).toEqual(["older than 5 minutes", "older than 5 minutes", "older than 5 minutes"]);
  });
  it("reads every coin in the asset list at 2 venues or more", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T10:00:10Z"));
    // Market names as each venue gave them on 2026-12-09. TON is not on HTX or WhiteBIT, and is delisted on Hyperliquid.
    const kraken = { POLUSD: 0.0615, AVAXUSD: 5.71, TRXUSD: 0.268, XDGUSD: 0.0489, XXRPZUSD: 0.79, TONUSD: 0.76, ADAUSD: 0.129, BCHUSD: 187.1 };
    const bitfinex = { tPOLUSD: 0.0614, "tAVAX:USD": 5.72, tTRXUSD: 0.269, "tDOGE:USD": 0.0488, tXRPUSD: 0.792, tTONUSD: 0.761, tADAUSD: 0.1294, "tBCHN:USD": 188 };
    const plain = ["pol", "avax", "trx", "doge", "xrp", "ada", "bch"];
    mockFetch({
      "https://api.kraken.com/": { error: [], result: Object.fromEntries(Object.entries(kraken).map(([k, p]) => [k, { b: [String(p)], a: [String(p * 1.001)] }])) },
      "https://api-pub.bitfinex.com/": Object.entries(bitfinex).map(([k, p]) => [k, p, 1, p * 1.001, 1]),
      "https://api.huobi.pro/": { status: "ok", ts: Date.parse("2026-12-09T10:00:00Z"), data: plain.map((c) => ({ symbol: `${c}usdt`, bid: 1, ask: 1.001 })) },
      "https://whitebit.com/": Object.fromEntries(plain.map((c) => [`${c.toUpperCase()}_USDT`, { last_price: "1", isFrozen: false }])),
      "https://api.hyperliquid.xyz/": [{ universe: [{ name: "TON", isDelisted: true }, { name: "DOGE" }] }, [{ markPx: "1.8014" }, { markPx: "0.0489" }]],
    });
    const ref = await createReference()();
    const fresh = new Set(["pol", "avax", "trx", "doge", "xrp", "ton", "ada", "bch"]);
    for (const a of ASSETS.filter((x) => fresh.has(x.reference))) expect(ref.prices[a.reference]?.count ?? 0, a.id).toBeGreaterThanOrEqual(2);
    expect(ref.prices.ton?.sources.map((s) => s.venue).sort()).toEqual(["Bitfinex", "Kraken"]);
    expect(ref.prices.ton?.median).toBeLessThan(1);
    // ETH on Base, Arbitrum and Optimism has the ETH price; DAI and the new USDC and USDT are pinned to 1 USD.
    for (const id of ["eth-base", "eth-arb", "eth-op"]) expect(asset(id).reference).toBe("eth");
    for (const id of ["dai-eth", "usdc-pol", "usdt-bsc", "usdt-op"]) expect(asset(id).reference).toBe("usd");
  });
  it("a venue that fails adds nothing", async () => {
    mockFetch({});
    expect(await fetchSamples()).toEqual([]);
  });
});

describe("provenance", () => {
  const req = { from: asset("btc"), to: asset("xmr"), amountIn: "0.05", user: { ip: "1.2.3.4", userAgent: "x", timezone: "UTC" } };
  it("hides key-like query values in the endpoint", () => {
    expect(endpoint("GET", "https://a.test/rate?amount=1&api_key=s3cret&token=t")).toBe("GET https://a.test/rate?amount=1&api_key=hidden&token=hidden");
    expect(endpoint("POST", "https://u:p@a.test/x")).toBe("POST https://a.test/x");
  });
  it("ChangeNOW: endpoint, time and float rate", async () => {
    mockFetch({ "https://api.changenow.io/v1/exchange-amount/": { estimatedAmount: 7.2, transactionSpeedForecast: "10-60" } });
    const [q] = await changenow(undefined).quote(req);
    expect(q?.sourceEndpoint).toBe("GET https://api.changenow.io/v1/exchange-amount/0.05/btc_xmr");
    expect(q?.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(q?.rateType).toBe("float");
  });
  it("Godex: fixed rate with the provider's own expiry", async () => {
    mockFetch({ "https://api.godex.io/": { amount: "7.37", min_amount: "0.003", max_amount: "35.9", rate_expired_at: "1796295902" } });
    const [q] = await godex().quote(req);
    expect(q?.sourceEndpoint).toBe("POST https://api.godex.io/api/v1/info");
    expect(q?.rateType).toBe("fixed");
    expect(q?.validUntil).toBe(new Date(1796295902 * 1000).toISOString());
  });
  it("Exolix and WizardSwap: endpoint and float rate", async () => {
    mockFetch({ "https://exolix.com/": { fromAmount: 0.05, toAmount: 7.1 }, "https://www.wizardswap.io/": { estimated_amount: "7.0" } });
    const [a] = await exolix().quote(req);
    expect(a?.sourceEndpoint).toMatch(/^GET https:\/\/exolix\.com\/api\/v2\/rate\?coinFrom=BTC/);
    const [b] = await wizardswap().quote(req);
    expect(b?.sourceEndpoint).toBe("POST https://www.wizardswap.io/api/estimate");
    expect(b?.rateType).toBe("float");
  });
  it("eigenwallet: the time the maker list was read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T10:00:00Z"));
    mockFetch({ "https://api.eigenwallet.org/api/list": [{ peerId: "12D3abcdefgh", multiAddr: "/dns4/m.example/tcp/1", testnet: false, version: "4.6.6", price: 690000, minSwapAmount: 100000, maxSwapAmount: 100000000, age: 1 }] });
    const [q] = await eigenwallet().quote(req);
    expect(q?.sourceEndpoint).toBe("GET https://api.eigenwallet.org/api/list");
    expect(q?.fetchedAt).toBe("2026-12-03T10:00:00.000Z");
  });
});
