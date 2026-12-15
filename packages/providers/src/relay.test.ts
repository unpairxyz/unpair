import { ASSETS, asset, type Quote } from "@unpair/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkAddress } from "./address.js";
import { providers } from "./registry.js";
import { DRY_ADDRESS, RELAY_BASE, currencyOf, plainDeposit, relay, status, type RelayQuote, type RelayRequestBody } from "./relay.js";
import type { UserContext } from "./types.js";

const NOW = Date.parse("2026-12-08T10:00:00.000Z");
const user: UserContext = { ip: "0.0.0.0", userAgent: "test", timezone: "UTC" };

// Deposit addresses as Relay gave them in live quotes on 2026-12-08.
const DEP: Record<string, string> = {
  evm: "0x1F502AC27B7d1aA7889Db8e1594E0914fc990B6F",
  bitcoin: "bc1q9fpsym2x7j23uqcqp0u40ruex2m45r8v4ggsqm",
  tron: "TKBmjSiMFULw2LqfBYoWKVCiei7JLAVvsE",
  solana: "11111111111111111111111111111113",
};
const SOL_PAYOUT = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
const BASE_REFUND = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const ETH_PAYOUT = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const BTC_REFUND = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";

const CHAIN_OF: Record<number, string> = { 1: "ethereum", 8453: "base", 42161: "arbitrum", 56: "bsc", 8253038: "bitcoin", 792703809: "solana", 728126428: "tron" };
const EVM_IDS = new Set([1, 8453, 42161, 56]);

/** Our decimals for a Relay currency, as Relay lists them. */
function decimalsOf(chainId: number, address: string): number {
  const a = ASSETS.find((x) => x.chain === CHAIN_OF[chainId] && currencyOf(x)?.toLowerCase() === address.toLowerCase());
  return a?.decimals ?? 18;
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A token transfer call: transfer(to, amount). */
const transfer = (to: string, amount: string) => `0xa9059cbb${to.toLowerCase().slice(2).padStart(64, "0")}${BigInt(amount).toString(16).padStart(64, "0")}`;

interface Opts {
  out?: string;
  min?: string;
  error?: { status: number; errorCode?: string; message: string };
  steps?: number;
  payTo?: string;
  echoRecipient?: string;
  echoRefund?: string;
  outDecimals?: number;
  appFee?: string;
  v3?: boolean;
  status?: Record<string, unknown>;
  requests?: unknown;
}
interface Call { url: string; method: string; headers: Record<string, string>; body?: RelayRequestBody }

/** A fake Relay: quotes that echo the request, and the two status reads. */
function fakeRelay(o: Opts = {}) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = { ...((init?.headers ?? {}) as Record<string, string>) };
    const body = init?.body ? (JSON.parse(String(init.body)) as RelayRequestBody) : undefined;
    calls.push({ url, method: init?.method ?? "GET", headers, ...(body ? { body } : {}) });
    if ((url === `${RELAY_BASE}/quote/v2` || url === `${RELAY_BASE}/quote/v3`) && body) {
      if (o.error) return json({ message: o.error.message, ...(o.error.errorCode ? { errorCode: o.error.errorCode } : {}) }, o.error.status);
      const evm = EVM_IDS.has(body.originChainId);
      const dep = evm ? DEP["evm"]! : DEP[CHAIN_OF[body.originChainId]!]!;
      const native = body.originCurrency === "0x0000000000000000000000000000000000000000";
      const payTo = o.payTo ?? dep;
      const item = evm
        ? native ? { to: payTo, data: "0x", value: body.amount } : { to: body.originCurrency, data: transfer(payTo, body.amount), value: "0" }
        : { amount: body.amount };
      const step = { id: "deposit", kind: "transaction", requestId: "0xreq1", depositAddress: o.v3 ? { address: dep, type: "strict" } : dep, items: [{ status: "incomplete", data: item }] };
      const res: RelayQuote = {
        requestId: "0xreq1",
        steps: Array.from({ length: o.steps ?? 1 }, (_, i) => (i === 0 ? step : { ...step, id: "approve" })),
        fees: { app: { amount: o.appFee ?? "0" } },
        details: {
          recipient: o.echoRecipient ?? body.recipient,
          currencyIn: { currency: { chainId: body.originChainId, address: body.originCurrency, symbol: "X", decimals: decimalsOf(body.originChainId, body.originCurrency) }, amount: body.amount },
          currencyOut: { currency: { chainId: body.destinationChainId, address: body.destinationCurrency, symbol: "Y", decimals: o.outDecimals ?? decimalsOf(body.destinationChainId, body.destinationCurrency) }, amount: o.out ?? "418072115", minimumAmount: o.min ?? "409710673" },
          timeEstimate: 1,
        },
        protocol: { v2: { orderData: { inputs: [{ refunds: [{ chainId: "origin", recipient: o.echoRefund ?? body.refundTo }, { chainId: "dest", recipient: body.recipient }] }] } } },
      };
      return json(res);
    }
    if (url.startsWith(`${RELAY_BASE}/intents/status/v3?`)) return json(o.status ?? { status: "waiting" });
    if (url.startsWith(`${RELAY_BASE}/requests/v3?`)) return json(o.requests ?? { requests: [] });
    return json({ message: "not found" }, 404);
  }));
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const usdcToSol = { from: asset("usdc-base"), to: asset("sol"), amountIn: "25", user };

describe("Relay quotes", () => {
  it("prices USDC on Base to SOL with dry addresses, a one-use address, no key and no fee", async () => {
    const calls = fakeRelay();
    const [q] = await relay(undefined, () => NOW).quote(usdcToSol);
    const sent = calls.find((c) => c.url.endsWith("/quote/v2"))!;
    expect(sent.method).toBe("POST");
    expect(sent.headers["x-api-key"]).toBeUndefined();
    expect(sent.body).toEqual({
      user: "0x0000000000000000000000000000000000000001",
      originChainId: 8453, originCurrency: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      destinationChainId: 792703809, destinationCurrency: "11111111111111111111111111111111",
      amount: "25000000", tradeType: "EXACT_INPUT",
      recipient: "11111111111111111111111111111112", refundTo: "0x0000000000000000000000000000000000000001",
      useDepositAddress: true, strict: true,
    });
    expect(q).toMatchObject({ provider: "relay", routeId: "relay", amountIn: "25", amountOut: "0.418072115", etaMinutes: 1, rateType: "float", fetchedAt: "2026-12-08T10:00:00.000Z" });
    expect(q?.sourceEndpoint).toBe("POST https://api.relay.link/quote/v2");
    expect(q?.notes[0]).toBe("You get at least 0.409710673 SOL, or a refund.");
    expect(q?.validUntil).toBeUndefined();
    // The deposit address of a price quote is never kept.
    expect(JSON.stringify(q?.ref)).not.toContain(DEP["evm"]!.toLowerCase().slice(2, 10));
    expect(JSON.stringify(q?.ref)).not.toContain(DEP["evm"]!.slice(2, 10));
  });

  it("converts decimals both ways: 8 in for BTC, 18 out for ETH", async () => {
    const calls = fakeRelay({ out: "327322710233431485", min: "320000000000000000" });
    const [q] = await relay(undefined, () => NOW).quote({ from: asset("btc"), to: asset("eth"), amountIn: "0.01", user });
    const sent = calls.find((c) => c.url.endsWith("/quote/v2"))!.body!;
    expect(sent).toMatchObject({ originChainId: 8253038, originCurrency: "bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmql8k8", amount: "1000000", destinationChainId: 1, destinationCurrency: "0x0000000000000000000000000000000000000000", user: "1111111111111111111114oLvT2", refundTo: "1111111111111111111114oLvT2" });
    expect(q?.amountOut).toBe("0.327322710233431485");
    expect(q?.notes[0]).toBe("You get at least 0.32 ETH, or a refund.");
    // Bitcoin: the wait for the deposit to confirm is added.
    expect(q?.etaMinutes).toBe(16);
  });

  it("gives no quote when Relay's decimals differ from ours", async () => {
    fakeRelay({ outDecimals: 18 });
    expect(await relay(undefined, () => NOW).quote(usdcToSol)).toEqual([]);
  });

  it("asks for no one-use address from Tron, which Relay does not take", async () => {
    const calls = fakeRelay({ out: "28292407", min: "27726559" });
    const [q] = await relay(undefined, () => NOW).quote({ from: asset("usdt-tron"), to: asset("usdc-sol"), amountIn: "30", user });
    const sent = calls.find((c) => c.url.endsWith("/quote/v2"))!.body!;
    expect(sent.strict).toBeUndefined();
    expect(sent).toMatchObject({ originChainId: 728126428, originCurrency: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", recipient: "11111111111111111111111111111112", refundTo: "TLsV52sRDL79HXGGm9yzwKibb6BeruhUzy" });
    expect(q?.amountOut).toBe("28.292407");
  });

  it("supports no Monero, Litecoin or Zcash, and no Solana source without a key", async () => {
    const p = relay();
    for (const [a, b] of [["xmr", "btc"], ["btc", "xmr"], ["zec", "eth"], ["eth", "zec"], ["ltc", "usdc-base"], ["usdc-base", "usdc-base"], ["sol", "eth"], ["usdc-sol", "btc"]] as const) {
      expect(p.supports(asset(a), asset(b))).toBe(false);
    }
    expect(p.supports(asset("eth"), asset("sol"))).toBe(true);
    expect(p.supports(asset("btc"), asset("usdt-tron"))).toBe(true);
    expect(relay("k").supports(asset("sol"), asset("eth"))).toBe(true);
    const calls = fakeRelay();
    expect(await p.quote({ from: asset("xmr"), to: asset("btc"), amountIn: "1", user })).toEqual([]);
    expect(await p.quote({ from: asset("sol"), to: asset("eth"), amountIn: "1", user })).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("gives no quote when Relay has no route, and fails on other errors", async () => {
    fakeRelay({ error: { status: 400, errorCode: "UNSUPPORTED_CURRENCY", message: "not supported" } });
    expect(await relay(undefined, () => NOW).quote(usdcToSol)).toEqual([]);
    fakeRelay({ error: { status: 400, errorCode: "UNAUTHORIZED", message: "This request is missing an api key and cannot use a deposit address" } });
    expect(await relay(undefined, () => NOW).quote(usdcToSol)).toEqual([]);
    fakeRelay({ error: { status: 400, message: "strict is not supported for this origin chain" } });
    expect(await relay(undefined, () => NOW).quote(usdcToSol)).toEqual([]);
    fakeRelay({ error: { status: 400, errorCode: "AMOUNT_TOO_LOW", message: "Amount must be greater than 50000 for deposit address quotes" } });
    await expect(relay(undefined, () => NOW).quote(usdcToSol)).rejects.toThrow(/greater than 50000/);
  });

  it("gives no quote unless the deposit is one plain send to the address", async () => {
    fakeRelay({ steps: 2 });
    expect(await relay(undefined, () => NOW).quote(usdcToSol)).toEqual([]);
    fakeRelay({ payTo: "0x0000000000000000000000000000000000000002" });
    expect(await relay(undefined, () => NOW).quote(usdcToSol)).toEqual([]);
  });

  it("refuses a quote that carries a fee", async () => {
    fakeRelay({ appFee: "50000" });
    await expect(relay(undefined, () => NOW).quote(usdcToSol)).rejects.toThrow(/fee/);
  });

  it("asks once for the same price within 15 seconds", async () => {
    const calls = fakeRelay();
    const p = relay(undefined, () => NOW);
    await p.quote(usdcToSol);
    await p.quote(usdcToSol);
    expect(calls).toHaveLength(1);
  });

  it("uses /quote/v3 and the key when there is one", async () => {
    const calls = fakeRelay({ v3: true });
    const [q] = await relay("key-1", () => NOW).quote(usdcToSol);
    expect(calls[0]?.url).toBe(`${RELAY_BASE}/quote/v3`);
    expect(calls[0]?.headers["x-api-key"]).toBe("key-1");
    expect(q?.sourceEndpoint).toBe("POST https://api.relay.link/quote/v3");
  });

  it("uses dry addresses that pass our own address checks", () => {
    for (const [chain, a] of Object.entries(DRY_ADDRESS)) expect(checkAddress(chain as never, a!).ok).toBe(true);
  });
});

describe("Relay plain deposit check", () => {
  const res = (data: Record<string, string>): RelayQuote => ({
    steps: [{ id: "deposit", depositAddress: DEP["evm"]!, items: [{ data }] }],
    details: { currencyIn: { currency: { chainId: 1, address: "", symbol: "", decimals: 18 }, amount: "5" }, currencyOut: { currency: { chainId: 1, address: "", symbol: "", decimals: 18 }, amount: "1" } },
  });
  it("takes a coin send with no call data, and nothing else", () => {
    expect(plainDeposit(res({ to: DEP["evm"]!, data: "0x", value: "5" }), asset("eth"), "5")).toBe(DEP["evm"]);
    expect(plainDeposit(res({ to: DEP["evm"]!, data: "0x1234", value: "5" }), asset("eth"), "5")).toBeNull();
    expect(plainDeposit(res({ to: DEP["evm"]!, data: "0x", value: "4" }), asset("eth"), "5")).toBeNull();
  });
  it("takes a token transfer of the amount to the address", () => {
    const usdc = asset("usdc-eth");
    expect(plainDeposit(res({ to: usdc.contract!, data: transfer(DEP["evm"]!, "5"), value: "0" }), usdc, "5")).toBe(DEP["evm"]);
    expect(plainDeposit(res({ to: usdc.contract!, data: transfer(DEP["evm"]!, "6"), value: "0" }), usdc, "5")).toBeNull();
    expect(plainDeposit(res({ to: usdc.contract!, data: transfer(DEP["evm"]!, "5") + "00", value: "0" }), usdc, "5")).toBeNull();
  });
});

describe("Relay orders", () => {
  const base = async (): Promise<Quote> => {
    fakeRelay();
    const [q] = await relay(undefined, () => NOW).quote(usdcToSol);
    return q!;
  };

  it("sends the user's payout address and refund address, and keeps no end time", async () => {
    const quote = await base();
    const calls = fakeRelay();
    const o = await relay(undefined, () => NOW).createOrder({ quote, payoutAddress: SOL_PAYOUT, refundAddress: BASE_REFUND, user });
    const sent = calls.find((c) => c.url.endsWith("/quote/v2"))!.body!;
    expect(sent).toMatchObject({ recipient: SOL_PAYOUT, refundTo: BASE_REFUND, amount: "25000000", useDepositAddress: true, strict: true, tradeType: "EXACT_INPUT" });
    expect(o).toMatchObject({ provider: "relay", providerOrderId: "0xreq1", status: "waiting_deposit", depositAddress: DEP["evm"], amountIn: "25", expectedOut: "0.418072115", payoutAddress: SOL_PAYOUT });
    expect(o.depositMemo).toBeUndefined();
    expect(o.expiresAt).toBeUndefined();
    expect(o.track).toMatchObject({ requestId: "0xreq1", depositAddress: DEP["evm"] });
  });

  it("reads a v3 deposit address", async () => {
    fakeRelay({ v3: true });
    const [quote] = await relay("k", () => NOW).quote(usdcToSol);
    fakeRelay({ v3: true });
    const o = await relay("k", () => NOW).createOrder({ quote: quote!, payoutAddress: SOL_PAYOUT, refundAddress: BASE_REFUND, user });
    expect(o.depositAddress).toBe(DEP["evm"]);
  });

  it("needs a refund address and valid addresses, and takes no memo, before any call", async () => {
    const quote = await base();
    const calls = fakeRelay();
    const p = relay(undefined, () => NOW);
    await expect(p.createOrder({ quote, payoutAddress: SOL_PAYOUT, user })).rejects.toThrow(/refund address/);
    await expect(p.createOrder({ quote, payoutAddress: ETH_PAYOUT, refundAddress: BASE_REFUND, user })).rejects.toThrow(/payout address/);
    await expect(p.createOrder({ quote, payoutAddress: SOL_PAYOUT, refundAddress: BTC_REFUND, user })).rejects.toThrow(/refund address/);
    await expect(p.createOrder({ quote, payoutAddress: SOL_PAYOUT, refundAddress: BASE_REFUND, payoutMemo: "1", user })).rejects.toThrow(/memo/);
    expect(calls).toHaveLength(0);
  });

  it("refuses when the echo differs or the price moved", async () => {
    const quote = await base();
    fakeRelay({ echoRecipient: "11111111111111111111111111111112" });
    await expect(relay(undefined, () => NOW).createOrder({ quote, payoutAddress: SOL_PAYOUT, refundAddress: BASE_REFUND, user })).rejects.toThrow(/payout address/);
    fakeRelay({ echoRefund: "0x0000000000000000000000000000000000000001" });
    await expect(relay(undefined, () => NOW).createOrder({ quote, payoutAddress: SOL_PAYOUT, refundAddress: BASE_REFUND, user })).rejects.toThrow(/refund address/);
    fakeRelay({ out: "400000000" });
    await expect(relay(undefined, () => NOW).createOrder({ quote, payoutAddress: SOL_PAYOUT, refundAddress: BASE_REFUND, user })).rejects.toThrow(/price moved/);
  });

  const track = { requestId: "0xreq1", depositAddress: DEP["evm"]!, toDecimals: "9", amountIn: "25", expectedOut: "0.418072115", payoutAddress: SOL_PAYOUT };

  it("reads the status by request id without a key", async () => {
    const calls = fakeRelay({ status: { status: "success", inTxHashes: ["0xin"], txHashes: ["sigout"] } });
    const o = await relay(undefined, () => NOW).order(track);
    expect(calls[0]?.url).toBe(`${RELAY_BASE}/intents/status/v3?requestId=0xreq1`);
    expect(o).toMatchObject({ status: "done", providerStatus: "success", depositTxId: "0xin", payoutTxId: "sigout", depositAddress: DEP["evm"], payoutAddress: SOL_PAYOUT, expectedOut: "0.418072115" });
    // Without a key the status gives no amounts: nothing to compare.
    expect(o.actualOut).toBeUndefined();
    expect(o.receivedIn).toBeUndefined();
  });

  it("reads the status by deposit address with a key, so a new request id is found", async () => {
    const calls = fakeRelay({ requests: { requests: [{ id: "0xreq2", status: "success", depositAddress: { address: DEP["evm"], depositTxHash: "0xdep" }, data: { outTxs: [{ txHash: "sigpay" }], metadata: { currencyIn: { amountFormatted: "25.5" }, currencyOut: { amountFormatted: "0.41" } } } }] } });
    const o = await relay("k", () => NOW).order(track);
    expect(calls[0]?.url).toBe(`${RELAY_BASE}/requests/v3?depositAddress=${DEP["evm"]}&sortBy=updatedAt&sortDirection=desc&limit=5`);
    expect(calls[0]?.headers["x-api-key"]).toBe("k");
    expect(o).toMatchObject({ providerOrderId: "0xreq2", status: "done", actualOut: "0.41", receivedIn: "25.5", depositTxId: "0xdep", payoutTxId: "sigpay" });
    fakeRelay({ requests: { requests: [] } });
    expect((await relay("k", () => NOW).order(track)).status).toBe("waiting_deposit");
  });

  it("maps every status", () => {
    expect(status("waiting")).toBe("waiting_deposit");
    expect(status("depositing")).toBe("confirming");
    expect(status("pending")).toBe("exchanging");
    expect(status("submitted")).toBe("exchanging");
    expect(status("success")).toBe("done");
    expect(status("refund")).toBe("refunded");
    // A failure is usually retried or refunded: keep reading. A failed refund needs a person.
    expect(status("failure")).toBe("exchanging");
    expect(status("failure", true)).toBe("action_required");
    expect(status("something new")).toBe("exchanging");
  });
});

describe("Relay registry", () => {
  it("is off unless RELAY is on", () => {
    expect(providers({}).some((p) => p.id === "relay")).toBe(false);
    expect(providers({ RELAY: "off" }).some((p) => p.id === "relay")).toBe(false);
    expect(providers({ RELAY: "on" }).some((p) => p.id === "relay")).toBe(true);
  });
});
