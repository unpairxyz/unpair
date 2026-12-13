import { asset, type Quote } from "@unpair/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkAddress } from "./address.js";
import { providers } from "./registry.js";
import { LIFI_BASE, LIFI_DIAMOND, LIFI_DRY, dataPaysTo, lifi, lifiStatus, tokenOf, type LifiQuote } from "./lifi.js";
import { ONECLICK_BASE } from "./oneclick.js";
import { SYSTEM_PROGRAM, TOKEN_PROGRAM, encodeTx, parseTx, type SolTx } from "./solana.js";
import { SOL_TX, USDC_TX } from "./testdata/solana.js";
import type { UserContext } from "./types.js";

const NOW = Date.parse("2026-12-08T10:00:00.000Z");
const user: UserContext = { ip: "0.0.0.0", userAgent: "test", timezone: "UTC" };
const DIAMOND = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
const WALLET = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const PAYOUT = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359";
const BTC_PAYOUT = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";

/** Call data with the receiver in it, as LI.FI writes it: an EVM address as a word, a Bitcoin address as text. */
const textHex = (t: string): string => [...new TextEncoder().encode(t)].map((b) => b.toString(16).padStart(2, "0")).join("");
const dataFor = (to: string): string => `0x17917a4e${/^0x[0-9a-fA-F]{40}$/.test(to) ? to.slice(2).toLowerCase().padStart(64, "0") : textHex(to)}00`;

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const DECIMALS: Record<string, number> = {
  "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913": 6, "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48": 6, "0xdAC17F958D2ee523a2206206994597C13D831ec7": 6,
  "0x0000000000000000000000000000000000000000": 18, bitcoin: 8,
};

interface Opts {
  out?: string;
  min?: string;
  error?: { status: number; code?: number; message: string };
  echoTo?: string;
  echoToChain?: number;
  echoToToken?: string;
  echoFrom?: string;
  txTo?: string;
  txValue?: string;
  txChain?: number;
  approval?: string;
  /** The receiver written in the call data, when it is not the toAddress. */
  dataTo?: string;
  integratorFee?: string;
  status?: { http?: number; body: unknown };
}
interface Call { url: string; method: string; headers: Record<string, string> }

/** A fake LI.FI: quotes that echo the request, and the status read. */
function fakeLifi(o: Opts = {}) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", headers: { ...((init?.headers ?? {}) as Record<string, string>) } });
    if (url.startsWith(`${LIFI_BASE}/quote?`)) {
      if (o.error) return json({ message: o.error.message, ...(o.error.code ? { code: o.error.code } : {}) }, o.error.status);
      const p = new URL(url).searchParams;
      const fromToken = p.get("fromToken")!;
      const toToken = p.get("toToken")!;
      const res: LifiQuote = {
        tool: "across",
        toolDetails: { name: "Across" },
        action: {
          fromToken: { address: fromToken, chainId: Number(p.get("fromChain")), decimals: DECIMALS[fromToken] ?? 18 },
          toToken: { address: o.echoToToken ?? toToken, chainId: Number(p.get("toChain")), decimals: DECIMALS[toToken] ?? 18 },
          fromAmount: p.get("fromAmount")!,
          fromChainId: Number(p.get("fromChain")),
          toChainId: o.echoToChain ?? Number(p.get("toChain")),
          fromAddress: o.echoFrom ?? p.get("fromAddress")!,
          toAddress: o.echoTo ?? p.get("toAddress")!,
        },
        estimate: {
          toAmount: o.out ?? "99727057",
          toAmountMin: o.min ?? "99000000",
          approvalAddress: o.approval ?? DIAMOND,
          executionDuration: 10,
          feeCosts: [{ name: "LIFI Fixed Fee", amount: "250000", included: true, feeSplit: { lifiFee: "250000", integratorFee: o.integratorFee ?? "0" } }],
        },
        transactionRequest: {
          to: o.txTo ?? DIAMOND, from: p.get("fromAddress")!, data: dataFor(o.dataTo ?? p.get("toAddress")!), chainId: o.txChain ?? Number(p.get("fromChain")),
          value: o.txValue ?? (fromToken === "0x0000000000000000000000000000000000000000" ? `0x${BigInt(p.get("fromAmount")!).toString(16)}` : "0x0"),
          gasLimit: "0xb2cb1", gasPrice: "0x5b8d80",
        },
      };
      return json(res);
    }
    if (url.startsWith(`${LIFI_BASE}/status?`)) return json(o.status?.body ?? { status: "PENDING" }, o.status?.http ?? 200);
    return json({ message: "not found" }, 404);
  }));
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const baseToEth = { from: asset("usdc-base"), to: asset("usdc-eth"), amountIn: "100", user };

/** A price quote to sign later, as the API keeps it. */
async function priced(o: Opts = {}, req = baseToEth): Promise<Quote> {
  fakeLifi(o);
  const [q] = await lifi(undefined, () => NOW).quote(req);
  return q!;
}

describe("LI.FI quotes", () => {
  it("prices USDC on Base to USDC on Ethereum with placeholder addresses, integrator unpair and no fee", async () => {
    const calls = fakeLifi();
    const [q] = await lifi(undefined, () => NOW).quote(baseToEth);
    const u = new URL(calls[0]!.url);
    expect(Object.fromEntries(u.searchParams)).toEqual({
      fromChain: "8453", toChain: "1", fromToken: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", toToken: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      fromAmount: "100000000", fromAddress: "0x0000000000000000000000000000000000000001", toAddress: "0x0000000000000000000000000000000000000001", integrator: "unpair",
    });
    expect(u.searchParams.has("fee")).toBe(false);
    expect(calls[0]!.headers["x-lifi-api-key"]).toBeUndefined();
    expect(q).toMatchObject({ provider: "lifi", routeId: "lifi", via: "Across", amountIn: "100", amountOut: "99.727057", etaMinutes: 1, rateType: "float", fetchedAt: "2026-12-08T10:00:00.000Z" });
    expect(q?.facts.execution).toBe("sign");
    expect(q?.notes[0]).toBe("You get at least 99 USDC, or the coins go back to your wallet.");
    expect(q?.notes.join(" ")).toContain("approves exactly 100 USDC");
  });

  it("prices ETH to BTC paid to a Bitcoin address", async () => {
    const calls = fakeLifi({ out: "1063696", min: "1058377" });
    const [q] = await lifi(undefined, () => NOW).quote({ from: asset("eth"), to: asset("btc"), amountIn: "0.2", user });
    const p = new URL(calls[0]!.url).searchParams;
    expect(p.get("toChain")).toBe("20000000000001");
    expect(p.get("toToken")).toBe("bitcoin");
    expect(p.get("toAddress")).toBe(LIFI_DRY.bitcoin);
    expect(q?.amountOut).toBe("0.01063696");
    expect(q?.notes.join(" ")).not.toContain("approves");
  });

  it("takes EVM and Solana sources only, and no Monero, Zcash or Tron", () => {
    const p = lifi();
    for (const [a, b] of [["btc", "eth"], ["xmr", "eth"], ["eth", "xmr"], ["eth", "zec"], ["usdc-base", "usdt-tron"], ["eth", "eth"], ["sol", "usdc-sol"], ["sol", "xmr"], ["usdc-arb", "sol"], ["eth", "usdc-sol"]] as const) {
      expect(p.supports(asset(a), asset(b))).toBe(false);
    }
    expect(p.supports(asset("usdc-base"), asset("usdc-eth"))).toBe(true);
    expect(p.supports(asset("bnb"), asset("btc"))).toBe(true);
    expect(tokenOf(asset("eth"))).toBe("0x0000000000000000000000000000000000000000");
  });

  it("gives no quote when LI.FI has no route, and fails on other errors", async () => {
    fakeLifi({ error: { status: 404, code: 1002, message: "No available quotes for the requested transfer" } });
    expect(await lifi(undefined, () => NOW).quote(baseToEth)).toEqual([]);
    fakeLifi({ error: { status: 400, code: 1011, message: "Invalid amount" } });
    await expect(lifi(undefined, () => NOW).quote(baseToEth)).rejects.toThrow(/Invalid amount/);
  });

  it("refuses a quote with a fee for us, or for another pair", async () => {
    fakeLifi({ integratorFee: "1000" });
    await expect(lifi(undefined, () => NOW).quote(baseToEth)).rejects.toThrow(/fee/);
    fakeLifi({ echoToChain: 42161 });
    await expect(lifi(undefined, () => NOW).quote(baseToEth)).rejects.toThrow(/does not match/);
  });

  it("asks once for the same price, and sends the key when there is one", async () => {
    const calls = fakeLifi();
    const p = lifi(undefined, () => NOW);
    await p.quote(baseToEth);
    await p.quote(baseToEth);
    expect(calls).toHaveLength(1);
    const c2 = fakeLifi();
    await lifi("k-1", () => NOW).quote(baseToEth);
    expect(c2[0]!.headers["x-lifi-api-key"]).toBe("k-1");
  });

  it("uses placeholder addresses that pass our own checks", () => {
    for (const [chain, a] of Object.entries(LIFI_DRY)) expect(checkAddress(chain as never, a!).ok).toBe(true);
    for (const a of Object.values(LIFI_DIAMOND)) expect(a).toBe(DIAMOND);
  });

  it("is off unless LIFI=on", () => {
    expect(providers({}).some((p) => p.id === "lifi")).toBe(false);
    expect(providers({ LIFI: "on" }).some((p) => p.id === "lifi")).toBe(true);
  });
});

describe("LI.FI transaction to sign", () => {
  it("asks again with the wallet and payout address, and gives an exact approval for a token", async () => {
    const q = await priced();
    const calls = fakeLifi();
    const tx = await lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT });
    const p = new URL(calls[0]!.url).searchParams;
    expect(p.get("fromAddress")).toBe(WALLET);
    expect(p.get("toAddress")).toBe(PAYOUT);
    expect(tx).toMatchObject({
      provider: "lifi", chainId: 8453, from: WALLET, to: DIAMOND, value: "0x0", gas: "0xb2cb1",
      approval: { token: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", spender: DIAMOND, amount: "100000000" },
      amountOut: "99.727057", minOut: "99", toAddress: PAYOUT, tool: "Across",
    });
  });

  it("gives no approval for ETH, and checks the coin amount", async () => {
    const req = { from: asset("eth"), to: asset("btc"), amountIn: "0.2", user };
    const q = await priced({ out: "1063696" }, req);
    fakeLifi({ out: "1063696" });
    const tx = await lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: BTC_PAYOUT });
    expect(tx.approval).toBeUndefined();
    expect(tx.value).toBe("0x2c68af0bb140000");
    fakeLifi({ out: "1063696", txValue: "0x1" });
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: BTC_PAYOUT })).rejects.toThrow(/different amount/);
  });

  it("refuses a different payout address, chain or token", async () => {
    const q = await priced();
    fakeLifi({ echoTo: "0x0000000000000000000000000000000000000002" });
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT })).rejects.toThrow(/different payout address/);
    fakeLifi({ echoToChain: 42161 });
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT })).rejects.toThrow(/does not match/);
    fakeLifi({ echoToToken: "0xdAC17F958D2ee523a2206206994597C13D831ec7" });
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT })).rejects.toThrow(/does not match/);
    fakeLifi({ echoFrom: PAYOUT });
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT })).rejects.toThrow(/different wallet/);
  });

  it("refuses a transaction or approval to another contract, or for another chain", async () => {
    const q = await priced();
    fakeLifi({ txTo: "0x0000000000000000000000000000000000000bad" });
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT })).rejects.toThrow(/unknown contract/);
    fakeLifi({ approval: "0x0000000000000000000000000000000000000bad" });
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT })).rejects.toThrow(/approval/);
    fakeLifi({ txChain: 1 });
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT })).rejects.toThrow(/another chain/);
    fakeLifi({ txValue: "0x5" });
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT })).rejects.toThrow(/sends coins/);
  });

  it("refuses call data that pays another address", async () => {
    const q = await priced();
    fakeLifi({ dataTo: "0x0000000000000000000000000000000000000bad" });
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT })).rejects.toThrow(/does not pay your address/);
    const req = { from: asset("eth"), to: asset("btc"), amountIn: "0.2", user };
    const qb = await priced({ out: "1063696" }, req);
    fakeLifi({ out: "1063696", dataTo: "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh" });
    await expect(lifi(undefined, () => NOW).signTx({ quote: qb, fromAddress: WALLET, toAddress: BTC_PAYOUT })).rejects.toThrow(/does not pay your address/);
  });

  it("finds a Bitcoin address as text, as 5-bit groups or as program bytes", () => {
    // From a real NEAR Intents transaction: the 5-bit groups of the address after "bc1q", without the checksum.
    const near = "0x00001d030f100303031e0609160c04141f1a15111f040d130e0503191405080b020200";
    expect(dataPaysTo("bitcoin", near, BTC_PAYOUT)).toBe(true);
    expect(dataPaysTo("bitcoin", near, "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh")).toBe(false);
    // The witness program of bc1qar0s... is e8df018c7e326cc253faac7e46cdc51e68542c42.
    expect(dataPaysTo("bitcoin", "0x00e8df018c7e326cc253faac7e46cdc51e68542c4200", BTC_PAYOUT)).toBe(true);
    expect(dataPaysTo("bitcoin", `0x${textHex(BTC_PAYOUT)}`, BTC_PAYOUT)).toBe(true);
    expect(dataPaysTo("ethereum", `0x${"0".repeat(24)}${PAYOUT.slice(2)}`, PAYOUT)).toBe(true);
    expect(dataPaysTo("ethereum", "0x00", PAYOUT)).toBe(false);
  });

  it("sets the allowance to 0 first for USDT on Ethereum", async () => {
    const req = { from: asset("usdt-eth"), to: asset("usdc-base"), amountIn: "100", user };
    const q = await priced({}, req);
    fakeLifi();
    const tx = await lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT });
    expect(tx.approval).toEqual({ token: "0xdAC17F958D2ee523a2206206994597C13D831ec7", spender: DIAMOND, amount: "100000000", resetFirst: true });
    const usdc = await priced();
    fakeLifi();
    expect((await lifi(undefined, () => NOW).signTx({ quote: usdc, fromAddress: WALLET, toAddress: PAYOUT })).approval?.resetFirst).toBeUndefined();
  });

  it("keeps a budget for real transactions apart from prices, and stops after it", async () => {
    const q = await priced();
    const calls = fakeLifi();
    const p = lifi(undefined, () => NOW);
    for (let i = 0; i < 20; i++) await p.signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT });
    await expect(p.signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT })).rejects.toThrow(/too many swaps/);
    expect(calls).toHaveLength(20);
    // Prices still work.
    await expect(p.quote(baseToEth)).resolves.toHaveLength(1);
  });

  it("refuses when the amount out drops more than 0.5%", async () => {
    const q = await priced();
    // 99.727057 seen. 99.30 is 0.43% less: fine. 99.20 is 0.53% less: refused.
    fakeLifi({ out: "99300000" });
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT })).resolves.toMatchObject({ amountOut: "99.3" });
    fakeLifi({ out: "99200000" });
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: PAYOUT })).rejects.toThrow(/price moved/);
  });

  it("refuses bad addresses before any call", async () => {
    const q = await priced();
    const calls = fakeLifi();
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: "0x123", toAddress: PAYOUT })).rejects.toThrow(/wallet address/);
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: BTC_PAYOUT })).rejects.toThrow(/payout address/);
    expect(calls).toHaveLength(0);
  });
});

describe("LI.FI status", () => {
  it("maps status and substatus to ours", () => {
    expect(lifiStatus("NOT_FOUND")).toBe("confirming");
    expect(lifiStatus("PENDING", "WAIT_DESTINATION_TRANSACTION")).toBe("exchanging");
    expect(lifiStatus("DONE", "COMPLETED")).toBe("done");
    expect(lifiStatus("DONE", "PARTIAL")).toBe("action_required");
    expect(lifiStatus("DONE", "REFUNDED")).toBe("refunded");
    expect(lifiStatus("FAILED")).toBe("failed");
    expect(lifiStatus("FAILED", "REFUNDED")).toBe("refunded");
    expect(lifiStatus("INVALID")).toBe("failed");
  });

  const HASH = `0x${"ab".repeat(32)}`;

  it("reads a done transfer with its payout and LI.FI's link", async () => {
    const calls = fakeLifi({ status: { body: { status: "DONE", substatus: "COMPLETED", receiving: { txHash: "0xpay", amount: "99727057", token: { address: "x", chainId: 1, decimals: 6 } }, lifiExplorerLink: "https://scan.li.fi/tx/0xabc" } } });
    const s = await lifi().signStatus(HASH, "base");
    expect(new URL(calls[0]!.url).searchParams.get("fromChain")).toBe("8453");
    expect(s).toEqual({ status: "done", providerStatus: "DONE/COMPLETED", amountOut: "99.727057", payoutTxId: "0xpay", trackUrl: "https://scan.li.fi/tx/0xabc" });
  });

  it("names the token of a refund, so the page does not show it as the token asked for", async () => {
    fakeLifi({ status: { body: { status: "DONE", substatus: "REFUNDED", receiving: { txHash: "0xback", amount: "50000000", token: { address: "x", chainId: 42161, symbol: "USDC", decimals: 6 } } } } });
    expect(await lifi().signStatus(HASH, "arbitrum")).toEqual({ status: "refunded", providerStatus: "DONE/REFUNDED", amountOut: "50", amountSymbol: "USDC", payoutTxId: "0xback" });
    fakeLifi({ status: { body: { status: "DONE", substatus: "PARTIAL", receiving: { amount: "7", token: { address: "x", chainId: 1, symbol: "<b>x</b>", decimals: 0 } } } } });
    expect(await lifi().signStatus(HASH, "base")).toEqual({ status: "action_required", providerStatus: "DONE/PARTIAL", amountOut: "7" });
  });

  it("waits while LI.FI has not seen the transaction, and refuses a bad hash", async () => {
    fakeLifi({ status: { http: 404, body: { message: "not found", code: 1003 } } });
    expect(await lifi().signStatus(HASH, "base")).toEqual({ status: "confirming", providerStatus: "NOT_FOUND" });
    await expect(lifi().signStatus("0x12", "base")).rejects.toThrow(/hash/);
    await expect(lifi().signStatus(HASH, "bitcoin")).rejects.toThrow(/chain/);
  });
});

const SOL_WALLET = "11111111111111111111111111111112";
const SOL_CHAIN = "1151111081099710";
const USDC_SOL = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const NEAR_TOKENS = [
  { assetId: "nep141:sol.omft.near", decimals: 9, blockchain: "sol", symbol: "SOL" },
  { assetId: "nep141:sol-usdc.omft.near", decimals: 6, blockchain: "sol", symbol: "USDC", contractAddress: USDC_SOL },
  { assetId: "nep141:btc.omft.near", decimals: 8, blockchain: "btc", symbol: "BTC" },
  { assetId: "nep141:eth.omft.near", decimals: 18, blockchain: "eth", symbol: "ETH" },
];
/** The two LI.FI transactions of the test data, and what LI.FI and NEAR Intents said with them. */
const SOL_CASES = {
  sol: { tx: SOL_TX, id: "0x5582941ba85ec700", out: "123814", deposit: "2fUbxiAfpTzZuvoPiMcfUcqbpaqGgQr88vYfrQY3eqn4", depositIn: "997500000", origin: "nep141:sol.omft.near", dest: "nep141:btc.omft.near" },
  usdc: { tx: USDC_TX, id: "0x25ab9440af05e600", out: "20000000000000000", deposit: "CfpPxKkQjbRq52x8Hb2mn3iJPe43dBe1S7m4TQAhf6mX", depositIn: "49875000", origin: "nep141:sol-usdc.omft.near", dest: "nep141:eth.omft.near" },
} as const;
type NearOver = Partial<{ status: string; recipient: string; recipientType: string; refundTo: string; refundType: string; originAsset: string; destinationAsset: string; depositAddress: string; amountIn: string; amountOut: string; minAmountOut: string; deadline: string }>;
interface SolOpts { tx?: string; txId?: string; tool?: string; near?: NearOver; nearHttp?: number }

/** A fake LI.FI that answers from Solana with a real transaction, and a fake NEAR Intents status and token list. */
function fakeSol(kind: keyof typeof SOL_CASES, o: SolOpts = {}) {
  const c = SOL_CASES[kind];
  const calls: Call[] = [];
  let payout = "";
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", headers: { ...((init?.headers ?? {}) as Record<string, string>) } });
    if (url.startsWith(`${LIFI_BASE}/quote?`)) {
      const p = new URL(url).searchParams;
      payout = p.get("toAddress")!;
      const fromToken = p.get("fromToken")!;
      const toToken = p.get("toToken")!;
      return json({
        id: "q-1", tool: o.tool ?? "near", toolDetails: { name: "NearIntents" }, transactionId: o.txId ?? c.id,
        action: {
          fromToken: { address: fromToken, chainId: Number(SOL_CHAIN), decimals: fromToken === USDC_SOL ? 6 : 9 },
          toToken: { address: toToken, chainId: Number(p.get("toChain")), decimals: toToken === "bitcoin" ? 8 : 18 },
          fromAmount: p.get("fromAmount")!, fromChainId: Number(SOL_CHAIN), toChainId: Number(p.get("toChain")), fromAddress: p.get("fromAddress")!, toAddress: payout,
        },
        estimate: { toAmount: c.out, toAmountMin: c.out, executionDuration: 1367, feeCosts: [{ name: "LIFI Fixed Fee", amount: "1", included: true, feeSplit: { lifiFee: "1", integratorFee: "0" } }] },
        transactionRequest: { data: o.tx ?? c.tx },
      });
    }
    if (url === `${ONECLICK_BASE}/tokens`) return json(NEAR_TOKENS);
    if (url.startsWith(`${ONECLICK_BASE}/status?`)) {
      if (o.nearHttp) return json({ message: "not found" }, o.nearHttp);
      const n = o.near ?? {};
      const out = n.amountOut ?? c.out;
      return json({
        correlationId: "c-1", status: n.status ?? "PENDING_DEPOSIT", updatedAt: "2026-12-08T10:00:00.000Z",
        quoteResponse: {
          correlationId: "c-1", timestamp: "2026-12-08T10:00:00.000Z", signature: "s",
          quoteRequest: {
            dry: false, swapType: "EXACT_INPUT", slippageTolerance: 50, originAsset: n.originAsset ?? c.origin, depositType: "ORIGIN_CHAIN", destinationAsset: n.destinationAsset ?? c.dest,
            amount: n.amountIn ?? c.depositIn, refundTo: n.refundTo ?? SOL_WALLET, refundType: n.refundType ?? "ORIGIN_CHAIN", recipient: n.recipient ?? payout, recipientType: n.recipientType ?? "DESTINATION_CHAIN",
            deadline: n.deadline ?? "2026-12-08T10:10:00.000Z", appFees: [],
          },
          quote: {
            amountIn: n.amountIn ?? c.depositIn, amountInFormatted: "1", amountOut: out, amountOutFormatted: "1", minAmountOut: n.minAmountOut ?? ((BigInt(out) * 995n) / 1000n).toString(),
            timeEstimate: 1367, depositAddress: n.depositAddress ?? new URL(url).searchParams.get("depositAddress")!, deadline: n.deadline ?? "2026-12-08T10:10:00.000Z",
          },
        },
      });
    }
    return json({ message: "not found" }, 404);
  }));
  return calls;
}

const solToBtc = { from: asset("sol"), to: asset("btc"), amountIn: "1", user };
const usdcToEth = { from: asset("usdc-sol"), to: asset("eth"), amountIn: "50", user };
async function solPriced(kind: keyof typeof SOL_CASES): Promise<Quote> {
  fakeSol(kind);
  const [q] = await lifi(undefined, () => NOW).quote(kind === "sol" ? solToBtc : usdcToEth);
  return q!;
}
/** The test transaction with one change. */
function edited(b64: string, edit: (t: SolTx) => void): string {
  const t = parseTx(b64);
  edit(t);
  return encodeTx(t);
}
const ixs = (t: SolTx, program: string) => t.instructions.filter((i) => t.keys[i.programIndex] === program);
/** Set the amount of a system transfer (after the 4-byte type) or a token TransferChecked (after the 1-byte type). */
function setAmount(ix: { data: Uint8Array }, at: number, v: bigint): void {
  for (let k = 0; k < 8; k++) ix.data[at + k] = Number((v >> BigInt(8 * k)) & 0xffn);
}

describe("LI.FI from Solana", () => {
  it("prices SOL to BTC through NEAR Intents only, with no swap before it", async () => {
    const calls = fakeSol("sol");
    const [q] = await lifi(undefined, () => NOW).quote(solToBtc);
    const p = new URL(calls[0]!.url).searchParams;
    expect(Object.fromEntries(p)).toMatchObject({
      fromChain: SOL_CHAIN, toChain: "20000000000001", fromToken: "11111111111111111111111111111111", toToken: "bitcoin", fromAmount: "1000000000",
      fromAddress: LIFI_DRY.solana, allowBridges: "near", allowExchanges: "none",
    });
    expect(q).toMatchObject({ provider: "lifi", amountOut: "0.00123814" });
    expect(q?.notes.join(" ")).toContain("NEAR Intents moves the coins");
    expect(q?.notes.join(" ")).not.toContain("approves");
    expect(lifi().supports(asset("usdc-sol"), asset("usdc-eth"))).toBe(true);
    expect(lifi().supports(asset("usdt-sol"), asset("btc"))).toBe(true);
  });

  it("gives the checked transaction for SOL to BTC, after NEAR Intents confirms the payout address", async () => {
    const q = await solPriced("sol");
    const calls = fakeSol("sol");
    const tx = await lifi(undefined, () => NOW).signSolana({ quote: q, fromAddress: SOL_WALLET, toAddress: BTC_PAYOUT });
    expect(tx).toEqual({
      provider: "lifi", kind: "solana", from: SOL_WALLET, transaction: SOL_TX, depositAddress: SOL_CASES.sol.deposit,
      amountIn: "1", amountOut: "0.00123814", minOut: "0.00123194", toAddress: BTC_PAYOUT, tool: "NearIntents", fetchedAt: "2026-12-08T10:00:00.000Z",
    });
    const near = calls.find((c) => c.url.startsWith(`${ONECLICK_BASE}/status?`))!;
    expect(new URL(near.url).searchParams.get("depositAddress")).toBe(SOL_CASES.sol.deposit);
    expect(new URL(calls[0]!.url).searchParams.get("fromAddress")).toBe(SOL_WALLET);
    // Reads only: nothing is created and nothing is sent.
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("gives the checked transaction for USDC on Solana to ETH, paid to the deposit's own token account", async () => {
    const q = await solPriced("usdc");
    fakeSol("usdc");
    const tx = await lifi(undefined, () => NOW).signSolana({ quote: q, fromAddress: SOL_WALLET, toAddress: PAYOUT });
    expect(tx).toMatchObject({ kind: "solana", depositAddress: SOL_CASES.usdc.deposit, amountOut: "0.02", toAddress: PAYOUT });
  });

  it("refuses when NEAR Intents does not pay the user's address as quoted", async () => {
    const q = await solPriced("sol");
    const cases: [SolOpts, RegExp][] = [
      [{ near: { recipient: "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh" } }, /does not pay your address/],
      [{ near: { recipientType: "INTENTS" } }, /does not pay your address/],
      [{ near: { refundTo: "2fUbxiAfpTzZuvoPiMcfUcqbpaqGgQr88vYfrQY3eqn4" } }, /refund to your wallet/],
      [{ near: { refundType: "INTENTS" } }, /refund to your wallet/],
      [{ near: { status: "PROCESSING" } }, /already in use/],
      [{ near: { destinationAsset: "nep141:eth.omft.near" } }, /different token/],
      [{ near: { originAsset: "nep141:sol-usdc.omft.near" } }, /different token/],
      [{ near: { depositAddress: "34FKjAdVcTax2DHqV2XnbXa9J3zmyKcFuFKWbcmgxjgm" } }, /different deposit address/],
      [{ near: { amountIn: "1" } }, /different amount/],
      [{ near: { deadline: "2026-12-08T10:00:30.000Z" } }, /ends too soon/],
      // 0.6% less than the 0.00123814 BTC the user saw.
      [{ near: { amountOut: "123071" } }, /price moved/],
      [{ near: { minAmountOut: "122500" } }, /least amount/],
      [{ nearHttp: 404 }, /did not confirm/],
    ];
    for (const [o, err] of cases) {
      fakeSol("sol", o);
      await expect(lifi(undefined, () => NOW).signSolana({ quote: q, fromAddress: SOL_WALLET, toAddress: BTC_PAYOUT }), JSON.stringify(o)).rejects.toThrow(err);
    }
  });

  it("refuses a transaction that sends more, pays more than LI.FI's fee, or pays two places", async () => {
    const q = await solPriced("sol");
    const cases: [SolOpts, RegExp][] = [
      [{ tool: "mayan" }, /cannot check/],
      [{ txId: "0x0000000000000001" }, /different LI\.FI id/],
      [{ tx: edited(SOL_TX, (t) => setAmount(ixs(t, SYSTEM_PROGRAM)[1]!, 4, 997_500_001n)) }, /different amount/],
      [{ tx: edited(SOL_TX, (t) => { setAmount(ixs(t, SYSTEM_PROGRAM)[0]!, 4, 3_000_000n); setAmount(ixs(t, SYSTEM_PROGRAM)[1]!, 4, 997_000_000n); }) }, /0\.25% fee/],
      // The fee paid to the deposit address too: two payments to deposit addresses.
      [{ tx: edited(SOL_TX, (t) => { ixs(t, SYSTEM_PROGRAM)[0]!.accounts = [0, ixs(t, SYSTEM_PROGRAM)[1]!.accounts[1]!]; }) }, /one deposit/],
      // The fee paid to an account that is not LI.FI's.
      [{ tx: edited(SOL_TX, (t) => { t.keys[t.keys.indexOf("34FKjAdVcTax2DHqV2XnbXa9J3zmyKcFuFKWbcmgxjgm")] = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin"; }) }, /one deposit/],
      [{ tx: edited(SOL_TX, (t) => { t.instructions[1]!.data = new Uint8Array([3, 0, 0, 0, 0, 1, 0, 0, 0]); }) }, /network fee/],
    ];
    for (const [o, err] of cases) {
      fakeSol("sol", o);
      await expect(lifi(undefined, () => NOW).signSolana({ quote: q, fromAddress: SOL_WALLET, toAddress: BTC_PAYOUT }), JSON.stringify(o).slice(0, 80)).rejects.toThrow(err);
    }
    // A transaction for another wallet.
    fakeSol("sol");
    await expect(lifi(undefined, () => NOW).signSolana({ quote: q, fromAddress: "34FKjAdVcTax2DHqV2XnbXa9J3zmyKcFuFKWbcmgxjgm", toAddress: BTC_PAYOUT })).rejects.toThrow(/different wallet/);
  });

  it("refuses a token sent from another account, or to an account the transaction does not make", async () => {
    const q = await solPriced("usdc");
    // Sent from LI.FI's fee account instead of the wallet's own USDC account.
    fakeSol("usdc", { tx: edited(USDC_TX, (t) => { ixs(t, TOKEN_PROGRAM)[0]!.accounts[0] = ixs(t, TOKEN_PROGRAM)[0]!.accounts[2]!; }) });
    await expect(lifi(undefined, () => NOW).signSolana({ quote: q, fromAddress: SOL_WALLET, toAddress: PAYOUT })).rejects.toThrow(/different token account/);
    // Paid to the deposit address itself (index 7), not to the token account the transaction makes for it.
    fakeSol("usdc", { tx: edited(USDC_TX, (t) => { ixs(t, TOKEN_PROGRAM)[1]!.accounts[2] = 7; }) });
    await expect(lifi(undefined, () => NOW).signSolana({ quote: q, fromAddress: SOL_WALLET, toAddress: PAYOUT })).rejects.toThrow(/does not make/);
  });

  it("keeps EVM and Solana signing apart", async () => {
    const q = await solPriced("sol");
    await expect(lifi(undefined, () => NOW).signTx({ quote: q, fromAddress: WALLET, toAddress: BTC_PAYOUT })).rejects.toThrow(/does not take/);
    const evm = await priced();
    await expect(lifi(undefined, () => NOW).signSolana({ quote: evm, fromAddress: SOL_WALLET, toAddress: PAYOUT })).rejects.toThrow(/does not take/);
  });

  it("reads the status of a Solana transaction by its signature", async () => {
    const sig = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";
    const calls = fakeLifi({ status: { body: { status: "PENDING", substatus: "WAIT_DESTINATION_TRANSACTION" } } });
    expect(await lifi().signStatus(sig, "solana")).toEqual({ status: "exchanging", providerStatus: "PENDING/WAIT_DESTINATION_TRANSACTION" });
    expect(Object.fromEntries(new URL(calls[0]!.url).searchParams)).toEqual({ txHash: sig, fromChain: SOL_CHAIN });
    await expect(lifi().signStatus(`0x${"ab".repeat(32)}`, "solana")).rejects.toThrow(/hash/);
    await expect(lifi().signStatus(sig, "base")).rejects.toThrow(/hash/);
  });
});
