import { FACTS, asset, type Quote } from "@unpair/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changenow, status } from "./changenow.js";
import { providers } from "./registry.js";
import { ProviderError, isOutage } from "./types.js";

const user = { ip: "203.0.113.9", userAgent: "secret browser", timezone: "Asia/Test" };
const XMR = "44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A";
const BTC = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";

interface Seen { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> | undefined }
/** Every call is answered by `reply`; the calls are kept. No call leaves the process. */
function mock(reply: (url: string, method: string) => { status?: number; body: unknown; text?: true }): Seen[] {
  const seen: Seen[] = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    seen.push({ url: String(u), method, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const r = reply(String(u), method);
    return new Response(r.text ? String(r.body) : JSON.stringify(r.body), { status: r.status ?? 200 });
  }));
  return seen;
}
afterEach(() => vi.unstubAllGlobals());

const quote = (over: Partial<Quote> = {}): Quote => ({
  routeId: "changenow", provider: "changenow", from: asset("xmr"), to: asset("btc"), amountIn: "1.5", amountOut: "0.0105", etaMinutes: 20,
  sourceEndpoint: "x", fetchedAt: "2026-12-10T10:00:00.000Z", rateType: "float",
  ref: { fromCurrency: "xmr", fromNetwork: "xmr", toCurrency: "btc", toNetwork: "btc" }, facts: FACTS.changenow, notes: [], ...over,
});
const made = (over: Record<string, unknown> = {}) => ({
  id: "3a2360771439a3", fromAmount: 1.5, toAmount: 0.0105, flow: "standard", type: "direct", payinAddress: "8BxDeposit", payoutAddress: BTC,
  fromCurrency: "xmr", toCurrency: "btc", fromNetwork: "xmr", toNetwork: "btc", ...over,
});

describe("ChangeNOW with a partner key", () => {
  it("is made here, sends addresses and amounts, and is not a direct connection", () => {
    const p = changenow("k");
    expect(p.facts).toMatchObject({ execution: "here", directConnection: false, dataToProvider: ["addresses", "amounts"], income: "none" });
    expect(p.createOrder).toBeTypeOf("function");
    expect(p.order).toBeTypeOf("function");
    expect(p.probeOrder).toBeTypeOf("function");
  });

  it("quotes on v2 with both networks and the key, and nothing about the user", async () => {
    const seen = mock(() => ({ body: { toAmount: 1.31, transactionSpeedForecast: "10-60" } }));
    const [q] = await changenow("k").quote({ from: asset("usdt-arb"), to: asset("xmr"), amountIn: "500", user });
    const u = new URL(seen[0]!.url);
    expect(u.origin + u.pathname).toBe("https://api.changenow.io/v2/exchange/estimated-amount");
    expect(Object.fromEntries(u.searchParams)).toEqual({ fromCurrency: "usdt", fromNetwork: "arbitrum", toCurrency: "xmr", toNetwork: "xmr", fromAmount: "500", flow: "standard" });
    expect(seen[0]!.headers["x-changenow-api-key"]).toBe("k");
    expect(JSON.stringify(seen)).not.toMatch(/203\.0\.113\.9|secret browser|Asia\/Test/);
    expect(q).toMatchObject({ amountOut: "1.31", etaMinutes: 27, ref: { fromCurrency: "usdt", fromNetwork: "arbitrum", toCurrency: "xmr", toNetwork: "xmr" } });
    expect(q!.facts.execution).toBe("here");
    // No affiliate or partner fee parameter.
    expect(seen[0]!.url).not.toMatch(/affiliate|fee|partner/i);
  });

  it("posts the order with the key and maps the answer", async () => {
    const seen = mock(() => ({ body: made() }));
    const o = await changenow("k").createOrder!({ quote: quote(), payoutAddress: BTC, refundAddress: XMR, user });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: "https://api.changenow.io/v2/exchange", method: "POST" });
    expect(seen[0]!.headers["x-changenow-api-key"]).toBe("k");
    expect(seen[0]!.headers["x-forwarded-for"]).toBeUndefined();
    expect(seen[0]!.body).toEqual({
      fromCurrency: "xmr", toCurrency: "btc", fromNetwork: "xmr", toNetwork: "btc", fromAmount: "1.5", address: BTC, refundAddress: XMR, flow: "standard", type: "direct",
    });
    expect(o).toMatchObject({
      provider: "changenow", providerOrderId: "3a2360771439a3", status: "waiting_deposit", providerStatus: "new", depositAddress: "8BxDeposit",
      amountIn: "1.5", expectedOut: "0.0105", payoutAddress: BTC, trackUrl: "https://changenow.io/exchange/txs/3a2360771439a3",
    });
    expect(o.depositMemo).toBeUndefined();
    expect(o.track["id"]).toBe("3a2360771439a3");
  });

  it("sends the payout memo as extraId, and shows the deposit memo", async () => {
    const seen = mock(() => ({ body: made({ payinAddress: "rDeposit", payinExtraId: "123456", payoutAddress: "rPayout", toCurrency: "xrp", toNetwork: "xrp" }) }));
    const q = quote({ to: asset("xrp"), ref: { fromCurrency: "xmr", fromNetwork: "xmr", toCurrency: "xrp", toNetwork: "xrp" } });
    const o = await changenow("k").createOrder!({ quote: q, payoutAddress: "rPayout", payoutMemo: "42", user });
    expect(seen[0]!.body).toMatchObject({ address: "rPayout", extraId: "42" });
    expect(seen[0]!.body).not.toHaveProperty("refundAddress");
    expect(o.depositMemo).toBe("123456");
  });

  it("refuses an order that comes back for another payout address, or with no deposit address", async () => {
    mock(() => ({ body: made({ payoutAddress: "bc1qother" }) }));
    await expect(changenow("k").createOrder!({ quote: quote(), payoutAddress: BTC, user })).rejects.toThrow(/different payout address/);
    mock(() => ({ body: made({ payinAddress: "" }) }));
    await expect(changenow("k").createOrder!({ quote: quote(), payoutAddress: BTC, user })).rejects.toThrow(/no deposit address/);
  });

  it("takes an EVM payout address back in another letter case", async () => {
    const evm = "0x57f31ad4b64095347F87eDB1675566DAfF5EC886";
    mock(() => ({ body: made({ payoutAddress: evm.toLowerCase() }) }));
    const q = quote({ to: asset("eth"), ref: { fromCurrency: "xmr", fromNetwork: "xmr", toCurrency: "eth", toNetwork: "eth" } });
    await expect(changenow("k").createOrder!({ quote: q, payoutAddress: evm, user })).resolves.toMatchObject({ payoutAddress: evm.toLowerCase() });
  });

  it("names the field of an address it refuses, and a refused key is an outage", async () => {
    mock(() => ({ status: 400, body: { error: "not_valid_address", message: "Invalid withdrawal address" } }));
    const bad = await changenow("k").createOrder!({ quote: quote(), payoutAddress: BTC, user }).catch((e: unknown) => e);
    expect(bad).toBeInstanceOf(ProviderError);
    expect((bad as ProviderError).field).toBe("payout");
    expect(isOutage(bad)).toBe(false);
    mock(() => ({ status: 400, body: { error: "not_valid_refund_address", message: "Invalid refund address" } }));
    expect(((await changenow("k").createOrder!({ quote: quote(), payoutAddress: BTC, refundAddress: XMR, user }).catch((e: unknown) => e)) as ProviderError).field).toBe("refund");
    mock(() => ({ status: 401, body: "Unauthorized", text: true }));
    const key = await changenow("k").createOrder!({ quote: quote(), payoutAddress: BTC, user }).catch((e: unknown) => e);
    expect(isOutage(key)).toBe(true);
    expect((key as Error).message).toMatch(/ChangeNOW did not take the order \(HTTP 401\)/);
  });

  it("reads the order by id with the key, and keeps the amounts the answer leaves out", async () => {
    const seen = mock(() => ({ body: { id: "81cc9c3a9157a6", status: "finished", expectedAmountFrom: null, expectedAmountTo: null, amountFrom: null, amountTo: 0.0107, payinAddress: "8BxDeposit", payoutAddress: BTC, payinHash: "in", payoutHash: "out" } }));
    const o = await changenow("k").order!({ id: "81cc9c3a9157a6", amountIn: "1.5", expectedOut: "0.0105", payout: BTC }, user);
    expect(seen[0]).toMatchObject({ url: "https://api.changenow.io/v2/exchange/by-id?id=81cc9c3a9157a6", method: "GET" });
    expect(seen[0]!.headers["x-changenow-api-key"]).toBe("k");
    expect(o).toMatchObject({ status: "done", providerStatus: "finished", amountIn: "1.5", expectedOut: "0.0105", actualOut: "0.0107", depositTxId: "in", payoutTxId: "out" });
    // amountFrom null: the deposit that arrived is not known.
    expect(o.receivedIn).toBeUndefined();
    mock(() => ({ body: { id: "81cc9c3a9157a6", status: "finished", expectedAmountFrom: 1.5, amountFrom: 1.49, amountTo: 0.0104, payinAddress: "8BxDeposit", payoutAddress: BTC } }));
    const got = await changenow("k").order!({ id: "81cc9c3a9157a6", amountIn: "1.5", expectedOut: "0.0105", payout: BTC }, user);
    expect(got).toMatchObject({ receivedIn: "1.49", actualOut: "0.0104" });
  });

  it("maps every status word from its docs", () => {
    expect(["new", "waiting", "confirming", "exchanging", "sending", "finished", "failed", "refunded", "verifying", "expired"].map(status)).toEqual([
      "waiting_deposit", "waiting_deposit", "confirming", "exchanging", "exchanging", "done", "failed", "refunded", "action_required", "expired",
    ]);
  });
});

describe("ChangeNOW without a key", () => {
  it("stays on changenow.io: no order, no probe, the v1 estimate", async () => {
    const p = changenow(undefined);
    expect(p.facts).toBe(FACTS.changenow);
    expect(p.facts.execution).toBe("external");
    expect(p.createOrder).toBeUndefined();
    expect(p.order).toBeUndefined();
    expect(p.probeOrder).toBeUndefined();
    const seen = mock(() => ({ body: { estimatedAmount: 0.01 } }));
    const [q] = await p.quote({ from: asset("xmr"), to: asset("btc"), amountIn: "1", user });
    expect(seen[0]!.url).toBe("https://api.changenow.io/v1/exchange-amount/1/xmr_btc");
    expect(q!.ref).toEqual({ url: "https://changenow.io/?from=xmr&to=btc&amount=1" });
  });
  it("the registry makes it orderable only with CHANGENOW_API_KEY", () => {
    expect(providers({}).find((p) => p.id === "changenow")!.facts.execution).toBe("external");
    expect(providers({ CHANGENOW_API_KEY: "k" }).find((p) => p.id === "changenow")!.facts.execution).toBe("here");
  });
});
