import { ASSETS, FACTS, asset } from "@unpair/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { speed } from "./changenow.js";
import { hostOf } from "./eigenwallet.js";
import { HOUDINI_IDS, bucket, houdini, pickToken, status as houdiniStatus } from "./houdini.js";
import { HOUDINI_TOKENS } from "./testdata/houdini.js";
import { exolix, status as exolixStatus } from "./exolix.js";
import { godex, status as godexStatus } from "./godex.js";
import { nanswap, status as nanswapStatus } from "./nanswap.js";
import { status as trocadorStatus } from "./trocador.js";
import { status as wizardStatus, wizardswap } from "./wizardswap.js";

describe("status maps", () => {
  it("houdini numeric states", () => {
    expect(houdiniStatus(0)).toBe("waiting_deposit");
    expect(houdiniStatus(1)).toBe("confirming");
    expect(houdiniStatus(3)).toBe("exchanging");
    expect(houdiniStatus(4)).toBe("done");
    expect(houdiniStatus(7)).toBe("refunded");
  });
  it("exolix quotes pairs with XMR or ZEC on one side, so ZEC can be the middle coin", () => {
    const ex = exolix();
    expect(ex.supports(asset("btc"), asset("zec"))).toBe(true);
    expect(ex.supports(asset("zec"), asset("usdt-tron"))).toBe(true);
    expect(ex.supports(asset("btc"), asset("xmr"))).toBe(true);
    expect(ex.supports(asset("btc"), asset("eth"))).toBe(false);
    expect(ex.supports(asset("btc"), asset("btc"))).toBe(false);
  });
  it("exolix refuses a ZEC payout that is not a t-address, before it calls Exolix", async () => {
    const ex = exolix();
    const quote = { routeId: "exolix", provider: "exolix" as const, from: asset("btc"), to: asset("zec"), amountIn: "0.1", amountOut: "20", etaMinutes: 20, sourceEndpoint: "x", fetchedAt: "2026-12-05T10:00:00.000Z", rateType: "float" as const, ref: {}, facts: FACTS.exolix, notes: [] };
    const u1 = "u1gsqvqxx6lmmqg05uvx57gjdg5j3a54nxw09z4vq4z0yp7dfdcjrqk5wq64quwzrufmujd5e8xu5jn7cyewjaptxc8lsqwa2lk559u4cd";
    await expect(ex.createOrder!({ quote, payoutAddress: u1, user: { ip: "", userAgent: "", timezone: "" } })).rejects.toThrow(/only a t-address/);
  });
  it("nanswap quotes pairs with XMR or ZEC on one side, so ZEC in the middle can find 2 companies", () => {
    const n = nanswap(undefined);
    expect(n.supports(asset("btc"), asset("zec"))).toBe(true);
    expect(n.supports(asset("zec"), asset("eth"))).toBe(true);
    expect(n.supports(asset("zec"), asset("usdt-tron"))).toBe(true);
    expect(n.supports(asset("eth"), asset("xmr"))).toBe(true);
    expect(n.supports(asset("btc"), asset("eth"))).toBe(false);
    expect(n.supports(asset("zec"), asset("zec"))).toBe(false);
  });
  it("nanswap refuses a ZEC payout that is not a t-address, before it calls Nanswap", async () => {
    const n = nanswap("key");
    const quote = { routeId: "nanswap", provider: "nanswap" as const, from: asset("btc"), to: asset("zec"), amountIn: "0.1", amountOut: "20", etaMinutes: 20, sourceEndpoint: "x", fetchedAt: "2026-12-05T10:00:00.000Z", rateType: "float" as const, ref: { from: "BTC", to: "ZEC" }, facts: FACTS.nanswap, notes: [] };
    const u1 = "u1gsqvqxx6lmmqg05uvx57gjdg5j3a54nxw09z4vq4z0yp7dfdcjrqk5wq64quwzrufmujd5e8xu5jn7cyewjaptxc8lsqwa2lk559u4cd";
    await expect(n.createOrder!({ quote, payoutAddress: u1, user: { ip: "", userAgent: "", timezone: "" } })).rejects.toThrow(/only a t-address/);
  });
  it("exolix words", () => {
    expect(exolixStatus("wait")).toBe("waiting_deposit");
    expect(exolixStatus("confirmation")).toBe("confirming");
    expect(exolixStatus("success")).toBe("done");
    expect(exolixStatus("overdue")).toBe("expired");
  });
  it("trocador words, and halted needs support", () => {
    expect(trocadorStatus("waiting")).toBe("waiting_deposit");
    expect(trocadorStatus("finished")).toBe("done");
    expect(trocadorStatus("halted")).toBe("action_required");
    expect(trocadorStatus("failed")).toBe("failed");
  });
  it("nanswap and wizardswap words", () => {
    expect(nanswapStatus("completed")).toBe("done");
    expect(nanswapStatus("error")).toBe("failed");
    expect(wizardStatus("waiting")).toBe("waiting_deposit");
    expect(wizardStatus("verifying")).toBe("action_required");
  });
  it("godex words, and orders only with a key", () => {
    expect(godexStatus("wait")).toBe("waiting_deposit");
    expect(godexStatus("sending_confirmation")).toBe("exchanging");
    expect(godexStatus("error")).toBe("failed");
    expect(godex().createOrder).toBeUndefined();
    expect(godex().facts.execution).toBe("external");
    expect(godex("k").createOrder).toBeTypeOf("function");
    expect(godex("k").facts.execution).toBe("here");
  });
});

describe("helpers", () => {
  it("reads ChangeNOW's speed range", () => {
    expect(speed("10-60")).toBe(27);
    expect(speed("5")).toBe(5);
    expect(speed(undefined)).toBeNull();
  });
  it("shortens maker hosts", () => {
    expect(hostOf("/dns4/xmrxmrxmr.xyz/tcp/443/wss/p2p/12D3")).toBe("xmrxmrxmr.xyz");
    expect(hostOf("/onion3/27fjo3av4xq2ljraqxfw6x2oofadiwkpsuhjswxe5ohfonmnrtx7xpyd:9939/p2p/x")).toMatch(/…/);
  });
});

describe("houdini token lookup", () => {
  const usdcEth = asset("usdc-eth");
  it("takes only the token with the exact contract", () => {
    const bridged = { id: "b", symbol: "USDC", address: "0x1111111111111111111111111111111111111111" };
    const real = { id: "r", symbol: "usdc", address: usdcEth.contract!.toLowerCase() };
    expect(pickToken([bridged, real], usdcEth)?.id).toBe("r");
    expect(pickToken([bridged], usdcEth)).toBeUndefined();
  });
  it("takes a native coin only with no contract", () => {
    expect(pickToken([{ id: "w", symbol: "ETH", address: "0x2222222222222222222222222222222222222222" }], asset("eth"))).toBeUndefined();
    expect(pickToken([{ id: "w", symbol: "ETH", address: "0x2222222222222222222222222222222222222222" }, { id: "n", symbol: "ETH", address: null }], asset("eth"))?.id).toBe("n");
    expect(pickToken([{ id: "z", symbol: "ETH", address: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" }], asset("eth"))?.id).toBe("z");
  });
  it("maps all our assets to the token Houdini lists on the right chain", () => {
    for (const a of ASSETS) {
      const list = HOUDINI_TOKENS[a.chain] ?? [];
      expect(HOUDINI_IDS[a.id], a.id).toBe(pickToken(list, a)?.id);
      // The id is on this chain only: USDC on Arbitrum is not USDC on Ethereum or Solana.
      for (const [chain, other] of Object.entries(HOUDINI_TOKENS)) if (chain !== a.chain) expect(other.some((t) => t.id === HOUDINI_IDS[a.id]), `${a.id} on ${chain}`).toBe(false);
    }
    expect(Object.keys(HOUDINI_IDS).sort()).toEqual(ASSETS.map((a) => a.id).sort());
    expect(new Set(Object.values(HOUDINI_IDS)).size).toBe(ASSETS.length);
  });
  it("matches a token by contract when Houdini gives it another symbol", () => {
    expect(pickToken(HOUDINI_TOKENS["arbitrum"]!, asset("usdt-arb"))?.symbol).toBe("USD₮0");
    expect(pickToken(HOUDINI_TOKENS["polygon"]!, asset("usdt-pol"))?.symbol).toBe("USDT0");
    expect(pickToken(HOUDINI_TOKENS["polygon"]!, asset("pol"))?.id).toBe("68ad923642fffa9b0f9e71a5");
    expect(pickToken(HOUDINI_TOKENS["ton"]!, asset("ton"))?.symbol).toBe("GRAM");
    // A wrapped coin is not the native coin.
    expect(pickToken([{ id: "w", symbol: "POL", address: "0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270" }], asset("pol"))).toBeUndefined();
  });
});

describe("wizardswap order status", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  it("reads the order the way its API page says: a POST with the id alone, no coins and no address", async () => {
    const calls: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(u), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return answer({ id: "abc", status: "confirming", address_from: "dep", address_to: "pay", expected_amount: "1", amount_to: "2" });
    }));
    const o = await wizardswap().order!({ id: "abc" }, { ip: "0.0.0.0", userAgent: "t", timezone: "UTC" });
    expect(calls).toEqual([{ url: "https://www.wizardswap.io/api/exchange", method: "POST", body: { id: "abc" } }]);
    expect(o.status).toBe("confirming");
  });
  it("throws on the page a GET by path gets now, so the last state is kept", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("\t\tCheck API documentation for recent changes.", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } })));
    await expect(wizardswap().order!({ id: "abc" }, { ip: "0.0.0.0", userAgent: "t", timezone: "UTC" })).rejects.toThrow(/not the order/);
    await expect(wizardswap().order!({}, { ip: "0.0.0.0", userAgent: "t", timezone: "UTC" })).rejects.toThrow(/no order id/);
  });
  it("throws on an error or on another order's answer, so the last state is kept", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer({ error: "not found" }, 404)));
    await expect(wizardswap().order!({ id: "abc" }, { ip: "0.0.0.0", userAgent: "t", timezone: "UTC" })).rejects.toThrow(/404/);
    vi.stubGlobal("fetch", vi.fn(async () => answer({ id: "other", status: "waiting" })));
    await expect(wizardswap().order!({ id: "abc" }, { ip: "0.0.0.0", userAgent: "t", timezone: "UTC" })).rejects.toThrow(/not the order/);
  });
});

describe("houdini price allowance", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("never reads the token list, and asks a price only for the new assets it maps", async () => {
    const asked: URL[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
      asked.push(new URL(String(u)));
      return new Response(JSON.stringify({ quotes: [{ quoteId: "q", type: "standard", swap: "s", swapName: "S", amountIn: 1, amountOut: 2 }] }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const h = houdini("k", "s", 20);
    const user = { ip: "0.0.0.0", userAgent: "t", timezone: "UTC" };
    for (const [from, to] of [["usdc-arb", "xmr"], ["sol", "xmr"], ["xmr", "ton"], ["usdt-op", "xmr"]] as const) {
      expect(h.supports(asset(from), asset(to))).toBe(true);
      const [got] = await h.quote({ from: asset(from), to: asset(to), amountIn: "1", user });
      expect(got?.routeId).toBe("houdini:s");
    }
    expect(asked.every((u) => u.pathname === "/v2/quotes")).toBe(true);
    expect(asked.map((u) => [u.searchParams.get("from"), u.searchParams.get("to")])).toEqual([
      [HOUDINI_IDS["usdc-arb"], HOUDINI_IDS["xmr"]], [HOUDINI_IDS["sol"], HOUDINI_IDS["xmr"]], [HOUDINI_IDS["xmr"], HOUDINI_IDS["ton"]], [HOUDINI_IDS["usdt-op"], HOUDINI_IDS["xmr"]],
    ]);
    expect(h.supports(asset("xmr"), asset("xmr"))).toBe(false);
  });
  it("rounds an amount down to 3 significant digits", () => {
    expect(bucket("0.123456")).toBe("0.123");
    expect(bucket("12345")).toBe("12300");
    expect(bucket("12399")).toBe("12300");
    expect(bucket("1")).toBe("1");
    expect(bucket("0.123")).toBe("0.123");
    expect(bucket("0.0009996")).toBe("0.000999");
    expect(bucket("999.6")).toBe("999");
    expect(bucket("1000")).toBe("1000");
  });
  it("never shows more than the exact amount pays when the company takes a fixed fee", async () => {
    // 100 out for 1 in, less a fixed fee of 1.
    const exact = (amount: number) => amount * 100 - 1;
    vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
      const amount = Number(new URL(String(u)).searchParams.get("amount"));
      return new Response(JSON.stringify({ quotes: [{ quoteId: "q", type: "standard", swap: "s", swapName: "S", amountIn: amount, amountOut: exact(amount) }] }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const h = houdini("k", "s", 20);
    const user = { ip: "0.0.0.0", userAgent: "t", timezone: "UTC" };
    for (const a of ["0.1231", "0.1236", "0.1239", "0.0999", "1.004", "7.77"]) {
      const [got] = await h.quote({ from: asset("btc"), to: asset("xmr"), amountIn: a, user });
      expect(Number(got!.amountOut)).toBeLessThanOrEqual(exact(Number(a)) + 1e-9);
    }
  });
  it("shares one answer among amounts that round the same, scaled to each amount", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
      const url = new URL(String(u));
      asked.push(url.searchParams.get("amount") ?? "");
      const amount = Number(url.searchParams.get("amount"));
      return new Response(JSON.stringify({ quotes: [{ quoteId: "q", type: "standard", swap: "s", swapName: "S", amountIn: amount, amountOut: amount * 100 }] }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const h = houdini("k", "s", 20);
    const user = { ip: "0.0.0.0", userAgent: "t", timezone: "UTC" };
    const a = await h.quote({ from: asset("btc"), to: asset("xmr"), amountIn: "0.1231", user });
    const b = await h.quote({ from: asset("btc"), to: asset("xmr"), amountIn: "0.1234", user });
    expect(asked).toEqual(["0.123"]);
    expect(a[0]).toMatchObject({ amountIn: "0.1231", amountOut: "12.31" });
    expect(b[0]).toMatchObject({ amountIn: "0.1234", amountOut: "12.34" });
  });
});
