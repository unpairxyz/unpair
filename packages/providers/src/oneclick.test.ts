import { asset, type Quote } from "@unpair/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkAddress, decodeUnified } from "./address.js";
import { CAPACITY_NOTE, eigenwallet, makerNotes, olderThan } from "./eigenwallet.js";
import { ONECLICK_BASE, exactOutDrift, mapTokens, oneclick, status, toOrder, type OneClickQuote, type OneClickQuoteRequest, type TokenInfo } from "./oneclick.js";
import { providers } from "./registry.js";
import type { UserContext } from "./types.js";

const NOW = Date.parse("2026-12-03T11:00:00.000Z");
const user: UserContext = { ip: "0.0.0.0", userAgent: "test", timezone: "UTC" };

const TOKENS: TokenInfo[] = [
  { assetId: "nep141:btc.omft.near", decimals: 8, blockchain: "btc", symbol: "BTC" },
  { assetId: "nep141:zec.omft.near", decimals: 8, blockchain: "zec", symbol: "ZEC" },
  { assetId: "nep141:eth.omft.near", decimals: 18, blockchain: "eth", symbol: "ETH" },
  { assetId: "nep141:arb.omft.near", decimals: 18, blockchain: "arb", symbol: "ETH" },
  { assetId: "nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near", decimals: 6, blockchain: "arb", symbol: "USDC", contractAddress: "0xaf88d065e77c8cc2239327c5edb3a432268e5831" },
  { assetId: "nep141:bnb.omdep.near", decimals: 18, blockchain: "bsc", symbol: "BNB" },
  { assetId: "nep141:bnb-0x8ac7.omdep.near", decimals: 18, blockchain: "bsc", symbol: "USDC", contractAddress: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d" },
  { assetId: "1cs_v1:sol:spl:A7bd", decimals: 8, blockchain: "sol", symbol: "ZEC", contractAddress: "A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS" },
];

const ORCHARD_ONLY = "u1gsqvqxx6lmmqg05uvx57gjdg5j3a54nxw09z4vq4z0yp7dfdcjrqk5wq64quwzrufmujd5e8xu5jn7cyewjaptxc8lsqwa2lk559u4cd";
const T_AND_O = "u16sw4v6wy7f4jzdny55yzl020tp3yqg3c85dc6n7mmq0urfm6adqg79hxmyk85ufn4lun4pfh5q48cc3kvxhxm3w978eqqecdd260gkzjrkun6z7m9mcrt2zszaj0mvk6ufux2zteqwh57cq906hz3rkg63duaeqsvjelv9h5srct0zq8rvlv23wz5hed7zuatqd7p6p4ztugc4t4w2g";
const T1 = "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs";
const BTC_REFUND = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

interface Call { url: string; method: string; headers: Record<string, string>; body?: OneClickQuoteRequest }

/** A fake 1Click: the token list, quotes that echo the request, and a status. */
function fake1Click(opts: { amountOut?: string; amountIn?: string; minAmountIn?: string; quoteStatus?: number; message?: string; echoFee?: number; echoRecipient?: string } = {}) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    const body = init?.body ? (JSON.parse(String(init.body)) as OneClickQuoteRequest) : undefined;
    calls.push({ url, method: init?.method ?? "GET", headers, ...(body ? { body } : {}) });
    if (url === `${ONECLICK_BASE}/tokens`) return json(TOKENS);
    if (url === `${ONECLICK_BASE}/quote` && body) {
      if (opts.quoteStatus && opts.quoteStatus !== 200) return json({ message: opts.message ?? "bad" }, opts.quoteStatus);
      const out = opts.amountOut ?? "24252307";
      return json({
        correlationId: "c1", timestamp: new Date(NOW).toISOString(), signature: "ed25519:x",
        quoteRequest: { ...body, recipient: opts.echoRecipient ?? body.recipient, appFees: opts.echoFee ? [{ recipient: "x.near", fee: opts.echoFee }] : [] },
        quote: {
          amountIn: body.swapType === "EXACT_OUTPUT" ? opts.amountIn ?? "330000" : body.amount, amountInFormatted: "0.0033",
          ...(body.swapType === "FLEX_INPUT" ? { minAmountIn: "326700" } : body.swapType === "EXACT_OUTPUT" && opts.minAmountIn ? { minAmountIn: opts.minAmountIn } : {}),
          amountOut: body.swapType === "EXACT_OUTPUT" ? body.amount : out, amountOutFormatted: "0.24252307", minAmountOut: "24009783",
          timeEstimate: 920,
          ...(body.dry ? {} : { depositAddress: "bc1qdeposit", deadline: "2026-12-03T11:10:00.000Z" }),
        },
      });
    }
    if (url.startsWith(`${ONECLICK_BASE}/status?`)) {
      return json({
        correlationId: "c1", status: "SUCCESS", updatedAt: "2026-12-03T11:20:00.000Z",
        quoteResponse: { correlationId: "c1", timestamp: "", signature: "", quoteRequest: { recipient: ORCHARD_ONLY }, quote: { amountIn: "330000", amountInFormatted: "0.0033", amountOut: "24252307", amountOutFormatted: "0.24252307", minAmountOut: "1", timeEstimate: 1, depositAddress: "bc1qdeposit" } },
        swapDetails: { originChainTxHashes: [{ hash: "aa" }], destinationChainTxHashes: [{ hash: "bb" }], amountOutFormatted: "0.2425", depositedAmountFormatted: "0.0034" },
      });
    }
    return json({ message: "not found" }, 404);
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("1Click token map", () => {
  it("maps natives by symbol and tokens by contract, per chain", () => {
    const m = mapTokens(TOKENS);
    expect(m.get("btc")?.assetId).toBe("nep141:btc.omft.near");
    expect(m.get("zec")?.assetId).toBe("nep141:zec.omft.near");
    expect(m.get("eth")?.assetId).toBe("nep141:eth.omft.near");
    expect(m.get("usdc-arb")?.decimals).toBe(6);
    expect(m.get("bnb")?.assetId).toBe("nep141:bnb.omdep.near");
    // ZEC on Solana is not our ZEC, and there is no XMR.
    expect([...m.values()].some((t) => t.assetId.startsWith("1cs_v1"))).toBe(false);
    expect(m.has("xmr")).toBe(false);
  });
});

describe("1Click dry quotes", () => {
  const req = { from: asset("btc"), to: asset("zec"), amountIn: "0.0033", user };

  it("prices EXACT_INPUT with burn addresses, no fee, no key, and full provenance", async () => {
    const calls = fake1Click();
    const [q] = await oneclick(undefined, () => NOW).quote(req);
    const sent = calls.find((c) => c.url.endsWith("/quote"))!;
    expect(sent.method).toBe("POST");
    expect(sent.body).toMatchObject({ dry: true, swapType: "EXACT_INPUT", amount: "330000", appFees: [], refundType: "ORIGIN_CHAIN", recipientType: "DESTINATION_CHAIN" });
    expect(sent.body?.recipient).toBe(T1);
    expect(sent.body?.refundTo).toBe("1111111111111111111114oLvT2");
    expect(sent.body?.deadline).toBe("2026-12-03T11:10:00.000Z");
    expect(sent.headers["authorization"]).toBeUndefined();
    expect(q).toMatchObject({ provider: "oneclick", routeId: "oneclick", amountIn: "0.0033", amountOut: "0.24252307", etaMinutes: 15, rateType: "float", fetchedAt: "2026-12-03T11:00:00.000Z" });
    expect(q?.sourceEndpoint).toBe("POST https://1click.chaindefuser.com/v0/quote");
    expect(q?.notes[0]).toBe("You get at least 0.24009783 ZEC, or a refund.");
    expect(q?.notes.join(" ")).toMatch(/shielded-only unified address/);
    expect(q?.facts.sources.some((s) => /s\.4\.1\(b\)/.test(s.about))).toBe(true);
  });

  it("uses placeholders that pass our own address checks", async () => {
    const calls = fake1Click();
    await oneclick(undefined, () => NOW).quote({ from: asset("usdc-arb"), to: asset("zec"), amountIn: "1000", user });
    const sent = calls.find((c) => c.url.endsWith("/quote"))!.body!;
    expect(sent.refundTo).toBe("0x0000000000000000000000000000000000000001");
    expect(checkAddress("arbitrum", sent.refundTo).ok).toBe(true);
    expect(checkAddress("zcash", sent.recipient).ok).toBe(true);
    expect(checkAddress("solana", "11111111111111111111111111111112").ok).toBe(true);
  });

  it("sends the partner key when there is one", async () => {
    const calls = fake1Click();
    await oneclick("jwt-1", () => NOW).quote(req);
    expect(calls.every((c) => c.headers["authorization"] === "Bearer jwt-1")).toBe(true);
  });

  it("prices EXACT_OUTPUT in the destination unit", async () => {
    const calls = fake1Click();
    const [q] = await oneclick(undefined, () => NOW).quoteExactOut(req, "0.25");
    expect(calls.find((c) => c.url.endsWith("/quote"))?.body).toMatchObject({ swapType: "EXACT_OUTPUT", amount: "25000000" });
    expect(q).toMatchObject({ routeId: "oneclick:out", amountIn: "0.0033", amountOut: "0.25" });
  });

  it("returns no quote when 1Click has no liquidity, and fails on other errors", async () => {
    fake1Click({ quoteStatus: 400, message: "No liquidity available" });
    expect(await oneclick(undefined, () => NOW).quote(req)).toEqual([]);
    fake1Click({ quoteStatus: 400, message: "Quoting for this pair is not available" });
    expect(await oneclick(undefined, () => NOW).quote(req)).toEqual([]);
    fake1Click({ quoteStatus: 400, message: "Amount is too low for bridge" });
    await expect(oneclick(undefined, () => NOW).quote(req)).rejects.toThrow(/too low/);
  });

  it("refuses a quote that carries a fee", async () => {
    fake1Click({ echoFee: 25 });
    await expect(oneclick(undefined, () => NOW).quote(req)).rejects.toThrow(/fee/);
  });

  it("supports no Monero pair", () => {
    const p = oneclick();
    expect(p.supports(asset("btc"), asset("xmr"))).toBe(false);
    expect(p.supports(asset("usdc-arb"), asset("zec"))).toBe(true);
    expect(p.supports(asset("zec"), asset("zec"))).toBe(false);
  });

  it("is in the registry without a key", () => {
    expect(providers({}).some((p) => p.id === "oneclick")).toBe(true);
  });
});

describe("1Click orders", () => {
  const base = async (): Promise<Quote> => {
    fake1Click();
    const [q] = await oneclick(undefined, () => NOW).quote({ from: asset("btc"), to: asset("zec"), amountIn: "0.0033", user });
    return q!;
  };

  it("pays a shielded-only address and refunds to the sender", async () => {
    const quote = await base();
    const calls = fake1Click();
    const o = await oneclick(undefined, () => NOW).createOrder!({ quote, payoutAddress: ORCHARD_ONLY, refundAddress: BTC_REFUND, user });
    const sent = calls.find((c) => c.url.endsWith("/quote"))!.body!;
    expect(sent).toMatchObject({ dry: false, recipient: ORCHARD_ONLY, refundTo: BTC_REFUND, appFees: [] });
    expect(o).toMatchObject({ provider: "oneclick", status: "waiting_deposit", depositAddress: "bc1qdeposit", expectedOut: "0.24252307", expiresAt: "2026-12-03T11:10:00.000Z" });
    expect(o.track["depositAddress"]).toBe("bc1qdeposit");
  });

  it("needs a refund address and valid addresses, before any call", async () => {
    const quote = await base();
    const calls = fake1Click();
    const p = oneclick(undefined, () => NOW);
    await expect(p.createOrder!({ quote, payoutAddress: ORCHARD_ONLY, user })).rejects.toThrow(/refund address/);
    await expect(p.createOrder!({ quote, payoutAddress: "zs1notpayable", refundAddress: BTC_REFUND, user })).rejects.toThrow(/payout address/);
    await expect(p.createOrder!({ quote, payoutAddress: T1, refundAddress: T1, user })).rejects.toThrow(/refund address/);
    expect(calls.filter((c) => c.url.endsWith("/quote"))).toHaveLength(0);
  });

  it("refuses when the price moved or the echo differs", async () => {
    const quote = await base();
    fake1Click({ amountOut: "23000000" });
    await expect(oneclick(undefined, () => NOW).createOrder!({ quote, payoutAddress: T1, refundAddress: BTC_REFUND, user })).rejects.toThrow(/price moved/);
    fake1Click({ echoRecipient: "t1other" });
    await expect(oneclick(undefined, () => NOW).createOrder!({ quote, payoutAddress: T1, refundAddress: BTC_REFUND, user })).rejects.toThrow(/does not match/);
  });

  it("pays an exact amount into the next step's deposit, and refuses when it asks for more", async () => {
    const quote = await base();
    // 0.12126153 ZEC is half the quoted output, so about 0.00165 BTC in.
    let calls = fake1Click({ amountIn: "165500" });
    const o = await oneclick(undefined, () => NOW).createOrder!({ quote, payoutAddress: T1, refundAddress: BTC_REFUND, user, exactOut: "0.12126153", depositWindowMs: 3600_000 });
    const sent = calls.find((c) => c.url.endsWith("/quote"))!.body!;
    expect(sent).toMatchObject({ dry: false, swapType: "EXACT_OUTPUT", amount: "12126153", recipient: T1, appFees: [], deadline: "2026-12-03T12:00:00.000Z" });
    expect(o.amountIn).toBe("0.001655");
    calls = fake1Click({ amountIn: "170000" });
    await expect(oneclick(undefined, () => NOW).createOrder!({ quote, payoutAddress: T1, refundAddress: BTC_REFUND, user, exactOut: "0.12126153" })).rejects.toThrow(/price moved/);
  });

  it("does not count 1Click's slippage on the amount in as a price move", async () => {
    const quote = await base();
    // Half the output is 0.00165 BTC at the quote. 1Click adds 1% slippage on top: 0.0016665 asked, 0.00165 at least.
    fake1Click({ amountIn: "166650", minAmountIn: "165000" });
    await expect(oneclick(undefined, () => NOW).createOrder!({ quote, payoutAddress: T1, refundAddress: BTC_REFUND, user, exactOut: "0.12126153" })).resolves.toMatchObject({ amountIn: "0.0016665" });
    // No minAmountIn: the slippage is taken off the padded amount first.
    fake1Click({ amountIn: "166650" });
    await expect(oneclick(undefined, () => NOW).createOrder!({ quote, payoutAddress: T1, refundAddress: BTC_REFUND, user, exactOut: "0.12126153" })).resolves.toBeTruthy();
    // A real move under the slippage still shows: 2% more with no slippage is refused.
    fake1Click({ amountIn: "170000", minAmountIn: "168300" });
    await expect(oneclick(undefined, () => NOW).createOrder!({ quote, payoutAddress: T1, refundAddress: BTC_REFUND, user, exactOut: "0.12126153" })).rejects.toThrow(/price moved/);
  });

  it("compares two exact-out quotes padded the same way", () => {
    const seen = { amountIn: "0.00333", amountOut: "0.24252307", ref: { swapType: "EXACT_OUTPUT" } } as unknown as Quote;
    expect(exactOutDrift(seen, "0.24252307", { amountIn: "333000" } as OneClickQuote, 8)).toBeCloseTo(0, 6);
    const withMin = { ...seen, ref: { swapType: "EXACT_OUTPUT", minAmountIn: "330000" } } as unknown as Quote;
    expect(exactOutDrift(withMin, "0.24252307", { amountIn: "336600", minAmountIn: "333300" } as OneClickQuote, 8)).toBeCloseTo(1, 6);
  });

  it("takes whatever arrives with a flexible input, and says the least", async () => {
    const quote = await base();
    const calls = fake1Click();
    const o = await oneclick(undefined, () => NOW).createOrder!({ quote, payoutAddress: T1, refundAddress: BTC_REFUND, user, flexIn: true });
    expect(calls.find((c) => c.url.endsWith("/quote"))!.body).toMatchObject({ swapType: "FLEX_INPUT", amount: "330000" });
    expect(o.minIn).toBe("0.003267");
    await expect(oneclick(undefined, () => NOW).createOrder!({ quote, payoutAddress: T1, refundAddress: BTC_REFUND, user, flexIn: true, exactOut: "0.1" })).rejects.toThrow(/not both/);
  });

  it("reads the status by deposit address", async () => {
    const calls = fake1Click();
    const o = await oneclick(undefined, () => NOW).order!({ depositAddress: "bc1qdeposit", fromDecimals: "8", toDecimals: "8" }, user);
    expect(calls[0]?.url).toBe(`${ONECLICK_BASE}/status?depositAddress=bc1qdeposit`);
    expect(o).toMatchObject({ status: "done", actualOut: "0.2425", depositTxId: "aa", payoutTxId: "bb", payoutAddress: ORCHARD_ONLY });
    // What arrived at the deposit address, as 1Click reports it: the quote is compared at that amount.
    expect(o.receivedIn).toBe("0.0034");
  });

  it("maps every status", () => {
    expect(status("PENDING_DEPOSIT")).toBe("waiting_deposit");
    expect(status("KNOWN_DEPOSIT_TX")).toBe("confirming");
    expect(status("INCOMPLETE_DEPOSIT")).toBe("action_required");
    expect(status("PROCESSING")).toBe("exchanging");
    expect(status("SUCCESS")).toBe("done");
    expect(status("REFUNDED")).toBe("refunded");
    expect(status("FAILED")).toBe("failed");
    expect(toOrder({ correlationId: "", status: "PENDING_DEPOSIT", updatedAt: "", quoteResponse: { correlationId: "", timestamp: "", signature: "", quoteRequest: { recipient: T1 } as OneClickQuoteRequest, quote: { amountIn: "1", amountInFormatted: "1", amountOut: "2", amountOutFormatted: "2", minAmountOut: "1", timeEstimate: 1 } } }, { depositAddress: "d" }).depositAddress).toBe("d");
  });
});

describe("address checks", () => {
  it("Zcash: transparent and unified with Orchard or transparent receivers", () => {
    expect(checkAddress("zcash", T1)).toEqual({ ok: true, kind: "p2pkh", landing: "transparent" });
    expect(checkAddress("zcash", ORCHARD_ONLY)).toEqual({ ok: true, kind: "unified", landing: "shielded" });
    expect(checkAddress("zcash", T_AND_O)).toEqual({ ok: true, kind: "unified", landing: "transparent" });
    expect(decodeUnified(T_AND_O)?.receivers).toEqual({ p2pkh: true, p2sh: false, sapling: true, orchard: true, unknown: [] });
    expect(checkAddress("zcash", T_AND_O.replace("u16sw", "u16sx")).ok).toBe(false);
    expect(checkAddress("zcash", T1.slice(0, -1) + "t").ok).toBe(false);
    expect(checkAddress("zcash", "zs1abc").ok).toBe(false);
    expect(checkAddress("zcash", "tmBsTi2xWTjUdEXnuTceL7fecEQKeWaPDJd").ok).toBe(false);
  });
  it("Bitcoin and Litecoin: legacy, segwit and taproot", () => {
    expect(checkAddress("bitcoin", "1111111111111111111114oLvT2")).toMatchObject({ ok: true, kind: "p2pkh" });
    expect(checkAddress("bitcoin", BTC_REFUND)).toMatchObject({ ok: true, kind: "p2wpkh" });
    expect(checkAddress("bitcoin", "bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297")).toMatchObject({ ok: true, kind: "p2tr" });
    expect(checkAddress("bitcoin", "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5").ok).toBe(false);
    expect(checkAddress("bitcoin", T1).ok).toBe(false);
    expect(checkAddress("litecoin", "LKDxGDJq5fF4FohAB8zJH24mDDNHDNtqsE")).toMatchObject({ ok: true, kind: "p2pkh" });
    expect(checkAddress("litecoin", "1111111111111111111114oLvT2").ok).toBe(false);
  });
  it("EVM with the EIP-55 checksum, Solana and Tron", () => {
    expect(checkAddress("ethereum", "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed").ok).toBe(true);
    expect(checkAddress("arbitrum", "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed").ok).toBe(true);
    expect(checkAddress("base", "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD").ok).toBe(false);
    expect(checkAddress("bsc", "0x1234").ok).toBe(false);
    expect(checkAddress("solana", "11111111111111111111111111111111").ok).toBe(true);
    expect(checkAddress("solana", "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed").ok).toBe(false);
    expect(checkAddress("tron", "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb").ok).toBe(true);
    expect(checkAddress("tron", "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwc").ok).toBe(false);
  });
});

describe("eigenwallet makers", () => {
  const RATES = async () => ({ state: "live" as const, fast: 6, halfHour: 5, source: "https://feed.test", at: 0 });
  const maker = (over: Record<string, unknown> = {}) => ({
    peerId: "12D3KooWMZrmvHL42KwLUxaLEuHd5pundNgxKCbA62fnFeZSXRVj", multiAddr: "/dns4/maker.example/tcp/443/wss/p2p/x", testnet: false,
    version: "5.1.0", price: 670_000, minSwapAmount: 100_000, maxSwapAmount: 300_000_000, age: 1, recommended: false, ...over,
  });

  it("gives price, limits, provenance and a stated, not proven, capacity", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([maker(), maker({ peerId: "testnetpeer00000", testnet: true }), maker({ peerId: "tinypeer00000000", maxSwapAmount: 200_000 })])));
    const qs = await eigenwallet(RATES).quote({ from: asset("btc"), to: asset("xmr"), amountIn: "0.01", user });
    expect(qs).toHaveLength(1);
    const q = qs[0]!;
    expect(q).toMatchObject({ via: "maker.example", minIn: "0.00109074", maxIn: "3.00009074", capacity: CAPACITY_NOTE, sourceEndpoint: "GET https://api.eigenwallet.org/api/list", rateType: "float" });
    expect(q.provenMaxIn).toBeUndefined();
    // 6 sat/vB for the lock (184 vB), 5 for the backup (1594 vB), and the Monero sweep.
    expect(Number(q.quotedOut)).toBeCloseTo(1_000_000 / 670_000, 9);
    expect(Number(q.amountOut)).toBeCloseTo((1_000_000 - 1104 - 7970) / 670_000 - 0.00015, 9);
    expect(q.networkFees).toMatchObject({ state: "live", inTotal: "0.00009074", outTotal: "0.00015", pct: 0.92, ifFails: "0.00002172", source: "https://feed.test" });
    expect(q.notes).toContain("Maker runs version 5.1.0.");
  });

  it("checks the maker's limits after the fees, and drops an amount smaller than the fees", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([maker({ minSwapAmount: 100_000, maxSwapAmount: 200_000 })])));
    const p = eigenwallet(RATES);
    const at = (sats: number) => p.quote({ from: asset("btc"), to: asset("xmr"), amountIn: (sats / 1e8).toFixed(8), user });
    expect(await at(105_000)).toHaveLength(0);
    expect(await at(109_074)).toHaveLength(1);
    const [top] = await at(209_074);
    expect(top).toMatchObject({ minIn: "0.00109074", maxIn: "0.00209074" });
    expect(await at(209_075)).toHaveLength(0);
    expect(await at(5_000)).toHaveLength(0);
  });

  it("flags makers older than the fixed version", () => {
    expect(olderThan("4.6.6", "5.0.1")).toBe(true);
    expect(olderThan("5.0.1", "5.0.1")).toBe(false);
    expect(olderThan("5.1.0-rc1", "5.0.1")).toBe(false);
    expect(makerNotes("m", "4.9.0", "0.00002").join(" ")).toMatch(/older than 5\.0\.1/);
    expect(makerNotes("m", "5.1.0", "0.00002").join(" ")).not.toMatch(/older than/);
  });
});
