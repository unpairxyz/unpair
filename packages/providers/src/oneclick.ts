import { ASSETS, FACTS, fromAtomic, toAtomic, type Asset, type Chain, type Quote } from "@unpair/core";
import { checkAddress } from "./address.js";
import { ProviderError, cached, endpoint, getJson, probePost, stamp, type Order, type OrderRequest, type OrderStatus, type Provider, type QuoteRequest } from "./types.js";

/**
 * 1Click, the NEAR Intents swap API. Types follow its OpenAPI file
 * (https://1click.chaindefuser.com/docs/v0/openapi.yaml). No XMR: 1Click
 * lists none, so it prices legs between the other assets, for example any
 * asset to shielded ZEC.
 *
 * Fees: we send no app fee, so we earn nothing here. 1Click keeps its own fee
 * inside the price. Without a partner key (ONECLICK_JWT) that fee is higher.
 *
 * Terms we follow: the refund goes to the sender's own address on the source
 * chain (s.4.1(h)); quotes are not kept past 24 h (s.4.1(e)). Prices are
 * compared like any other company's: we have 1Click's permission (s.4.1(b)).
 */
export const ONECLICK_BASE = "https://1click.chaindefuser.com/v0";

/** Our chain to 1Click's `blockchain` field. Monero is not on 1Click. */
const BLOCKCHAIN: Record<Chain, string | null> = {
  monero: null, bitcoin: "btc", litecoin: "ltc", zcash: "zec", ethereum: "eth", base: "base", arbitrum: "arb", solana: "sol", tron: "tron", bsc: "bsc",
  optimism: "op", polygon: "pol", avalanche: "avax", dogecoin: "doge", xrp: "xrp", ton: "ton", cardano: "cardano", bitcoincash: "bch",
};

/**
 * A dry quote needs a valid address on each side. These are addresses no one
 * holds a key for (zero hashes, 0x...01, the Solana key of value 1). 1Click
 * refuses the well-known burn addresses (0x...dEaD, the Solana system program).
 * A dry quote creates nothing, so no user address leaves our server before an order.
 */
const DRY_ADDRESS: Record<Exclude<Chain, "monero">, string> = {
  bitcoin: "1111111111111111111114oLvT2",
  litecoin: "LKDxGDJq5fF4FohAB8zJH24mDDNHDNtqsE",
  zcash: "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs",
  ethereum: "0x0000000000000000000000000000000000000001",
  base: "0x0000000000000000000000000000000000000001",
  arbitrum: "0x0000000000000000000000000000000000000001",
  bsc: "0x0000000000000000000000000000000000000001",
  solana: "11111111111111111111111111111112",
  tron: "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb",
  optimism: "0x0000000000000000000000000000000000000001",
  polygon: "0x0000000000000000000000000000000000000001",
  avalanche: "0x0000000000000000000000000000000000000001",
  // The key hash of value 1 in each format.
  dogecoin: "D596YFweJQuHY1BbjazZYmAbt8jJXaDhSF",
  xrp: "rrrrrrrrrrrrrrrrrrrrBZbvji",
  ton: "UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAYK4",
  cardano: "addr1vyqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqggemc9n",
  bitcoincash: "bitcoincash:qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqyhlgn0k34",
};

/** Basis points. The order is refunded when the fill would pay less than this below the quote. */
const SLIPPAGE_BPS = 100;
/** The deposit must arrive within this time of the quote. */
const DEADLINE_MS = 10 * 60_000;
/** An order is refused when its live quote pays this much less than the quote the user saw, in percent. */
const MAX_DRIFT_PCT = 1;

export type SwapType = "EXACT_INPUT" | "EXACT_OUTPUT" | "FLEX_INPUT";
export type SwapStatus = "KNOWN_DEPOSIT_TX" | "PENDING_DEPOSIT" | "INCOMPLETE_DEPOSIT" | "PROCESSING" | "SUCCESS" | "REFUNDED" | "FAILED";

export interface TokenInfo { assetId: string; decimals: number; blockchain: string; symbol: string; price?: number; priceUpdatedAt?: string; contractAddress?: string }

export interface OneClickQuoteRequest {
  dry: boolean;
  swapType: SwapType;
  slippageTolerance: number;
  originAsset: string;
  depositType: "ORIGIN_CHAIN";
  destinationAsset: string;
  /** Integer string in base units: of the origin asset for EXACT_INPUT, of the destination asset for EXACT_OUTPUT. */
  amount: string;
  refundTo: string;
  refundType: "ORIGIN_CHAIN";
  recipient: string;
  recipientType: "DESTINATION_CHAIN";
  deadline: string;
  /** Always empty: we add no fee. */
  appFees: { recipient: string; fee: number }[];
}

export interface OneClickQuote {
  amountIn: string; amountInFormatted: string; amountOut: string; amountOutFormatted: string; minAmountOut: string; minAmountIn?: string;
  /** Seconds. */
  timeEstimate: number;
  depositAddress?: string; depositMemo?: string; deadline?: string; refundFee?: string; withdrawFee?: string;
}

export interface OneClickQuoteResponse { correlationId: string; timestamp: string; signature: string; quoteRequest: OneClickQuoteRequest; quote: OneClickQuote }

export interface OneClickStatus {
  correlationId: string;
  quoteResponse: OneClickQuoteResponse;
  status: SwapStatus;
  updatedAt: string;
  swapDetails?: {
    originChainTxHashes?: { hash: string; explorerUrl?: string }[];
    destinationChainTxHashes?: { hash: string; explorerUrl?: string }[];
    amountOutFormatted?: string;
    /** From 1Click's OpenAPI (SwapDetails): what arrived at the deposit address, and the part that was swapped. */
    depositedAmountFormatted?: string;
    amountInFormatted?: string;
    refundReason?: string;
  };
}

/**
 * Our asset id to 1Click's token, matched by chain and contract, or by symbol for a native coin. A token whose symbol
 * says DEPRECATED is skipped: on BNB Chain, Polygon and Avalanche 1Click lists an old copy of USDC and USDT, with the
 * same contract, before the one in use.
 */
export function mapTokens(tokens: TokenInfo[], assets: readonly Asset[] = ASSETS): Map<string, TokenInfo> {
  const out = new Map<string, TokenInfo>();
  const live = tokens.filter((t) => !/deprecated/i.test(t.symbol));
  for (const a of assets) {
    const chain = BLOCKCHAIN[a.chain];
    if (!chain) continue;
    const hit = live.find((t) => t.blockchain === chain && (a.contract
      ? (t.contractAddress ?? "").toLowerCase() === a.contract.toLowerCase()
      : !t.contractAddress && t.symbol.toUpperCase() === a.symbol));
    if (hit) out.set(a.id, hit);
  }
  return out;
}

export function status(s: SwapStatus | string): OrderStatus {
  switch (s) {
    case "PENDING_DEPOSIT": return "waiting_deposit";
    case "KNOWN_DEPOSIT_TX": return "confirming";
    case "INCOMPLETE_DEPOSIT": return "action_required";
    case "PROCESSING": return "exchanging";
    case "SUCCESS": return "done";
    case "REFUNDED": return "refunded";
    case "FAILED": return "failed";
    default: return "exchanging";
  }
}

/** Reject what 1Click would reject, and any fee, before the request leaves. */
export function validateRequest(r: OneClickQuoteRequest): void {
  if (!/^\d+$/.test(r.amount) || /^0+$/.test(r.amount)) throw new ProviderError("oneclick", "amount must be a positive integer in base units");
  if (!Number.isInteger(r.slippageTolerance) || r.slippageTolerance < 0) throw new ProviderError("oneclick", "slippage must be whole basis points");
  if (r.appFees.length > 0) throw new ProviderError("oneclick", "no app fee may be sent");
  if (Number.isNaN(Date.parse(r.deadline))) throw new ProviderError("oneclick", "bad deadline");
}

export interface OneClickProvider extends Provider {
  /** A dry quote for an exact amount out, in `to`'s unit. The amount in is what 1Click asks for it. */
  quoteExactOut(req: QuoteRequest, amountOut: string): Promise<Quote[]>;
}

/** The 1Click adapter. `jwt` is the optional partner key from ONECLICK_JWT. */
export function oneclick(jwt?: string, now: () => number = Date.now): OneClickProvider {
  const headers = (json: boolean): Record<string, string> => ({
    accept: "application/json",
    ...(json ? { "content-type": "application/json" } : {}),
    ...(jwt ? { authorization: `Bearer ${jwt}` } : {}),
  });

  const tokens = cached(3600_000, async () => {
    const r = await getJson<TokenInfo[]>(`${ONECLICK_BASE}/tokens`, { headers: headers(false) });
    if (r.status !== 200 || !Array.isArray(r.body)) throw new ProviderError("oneclick", `tokens ${r.status}`, r.status);
    return mapTokens(r.body);
  });

  async function post(body: OneClickQuoteRequest): Promise<OneClickQuoteResponse> {
    validateRequest(body);
    const r = await getJson<OneClickQuoteResponse & { message?: string }>(`${ONECLICK_BASE}/quote`, { method: "POST", headers: headers(true), body: JSON.stringify(body), timeoutMs: 30_000, queue: body.dry });
    if (r.status === 200 || r.status === 201) {
      const echo = r.body.quoteRequest;
      if (!echo || echo.originAsset !== body.originAsset || echo.destinationAsset !== body.destinationAsset || echo.amount !== body.amount || echo.recipient !== body.recipient || echo.refundTo !== body.refundTo) {
        throw new ProviderError("oneclick", "the quote does not match the request");
      }
      if ((echo.appFees ?? []).some((f) => f.fee > 0)) throw new ProviderError("oneclick", "the quote carries a fee we did not ask for");
      return r.body;
    }
    const msg = typeof r.body === "object" && r.body ? String(r.body.message ?? "") : "";
    throw new ProviderError("oneclick", msg ? `quote ${r.status}: ${msg}` : `quote ${r.status}`, r.status);
  }

  function request(swapType: SwapType, origin: TokenInfo, dest: TokenInfo, amount: string, recipient: string, refundTo: string, dry: boolean, windowMs = DEADLINE_MS): OneClickQuoteRequest {
    return {
      dry, swapType, slippageTolerance: SLIPPAGE_BPS,
      originAsset: origin.assetId, depositType: "ORIGIN_CHAIN",
      destinationAsset: dest.assetId, amount,
      refundTo, refundType: "ORIGIN_CHAIN",
      recipient, recipientType: "DESTINATION_CHAIN",
      deadline: new Date(now() + windowMs).toISOString(),
      appFees: [],
    };
  }

  async function dry(req: QuoteRequest, swapType: SwapType, amountDecimal: string): Promise<Quote[]> {
    const map = await tokens();
    const origin = map.get(req.from.id);
    const dest = map.get(req.to.id);
    if (!origin || !dest || req.from.chain === "monero" || req.to.chain === "monero") return [];
    const unit = swapType === "EXACT_INPUT" ? origin.decimals : dest.decimals;
    const amount = toAtomic(amountDecimal, unit);
    if (/^0+$/.test(amount)) return [];
    const body = request(swapType, origin, dest, amount, DRY_ADDRESS[req.to.chain], DRY_ADDRESS[req.from.chain], true);
    let res: OneClickQuoteResponse;
    try {
      res = await post(body);
    } catch (e) {
      // No route for this pair or size: no quote, not a failure.
      if (e instanceof ProviderError && /no liquidity|not available|not supported|unsupported/i.test(e.message)) return [];
      throw e;
    }
    const fetchedAt = stamp(now());
    const amountIn = fromAtomic(res.quote.amountIn, origin.decimals);
    const amountOut = fromAtomic(res.quote.amountOut, dest.decimals);
    const minOut = fromAtomic(res.quote.minAmountOut, dest.decimals);
    const notes = [`You get at least ${minOut} ${req.to.symbol}, or a refund.`];
    if (req.to.chain === "zcash") notes.push("Give a shielded-only unified address (u1) to be paid into the shielded pool. A transparent address is paid in the open.");
    if (req.from.chain === "zcash") notes.push("You pay a transparent Zcash deposit address.");
    return [{
      routeId: swapType === "EXACT_INPUT" ? "oneclick" : "oneclick:out",
      provider: "oneclick",
      from: req.from,
      to: req.to,
      amountIn,
      amountOut,
      etaMinutes: Math.max(1, Math.round(res.quote.timeEstimate / 60)),
      sourceEndpoint: endpoint("POST", `${ONECLICK_BASE}/quote`),
      fetchedAt,
      rateType: "float",
      ref: {
        swapType, originAsset: origin.assetId, destinationAsset: dest.assetId,
        amount: res.quote.amountIn, amountOut: res.quote.amountOut, minAmountOut: res.quote.minAmountOut, ...(res.quote.minAmountIn ? { minAmountIn: res.quote.minAmountIn } : {}),
        fromDecimals: origin.decimals, toDecimals: dest.decimals, correlationId: res.correlationId,
      },
      facts: FACTS.oneclick,
      notes,
    }];
  }

  const p: OneClickProvider = {
    id: "oneclick",
    facts: FACTS.oneclick,
    supports: (from, to) => from.id !== to.id && BLOCKCHAIN[from.chain] !== null && BLOCKCHAIN[to.chain] !== null,
    quote: (req) => dry(req, "EXACT_INPUT", req.amountIn),
    quoteExactOut: (req, amountOut) => dry(req, "EXACT_OUTPUT", amountOut),

    async createOrder(req: OrderRequest): Promise<Order> {
      const q = req.quote;
      if (q.from.chain === "monero" || q.to.chain === "monero") throw new ProviderError("oneclick", "no Monero on 1Click");
      // 1Click's quote request has no field for a payout memo or tag. Coins sent without it to an exchange can be lost.
      if (req.payoutMemo) throw new ProviderError("oneclick", "1Click cannot send a memo or tag with the payout");
      // s.4.1(h): the refund goes back to the sender, on the source chain.
      if (!req.refundAddress) throw new ProviderError("oneclick", `needs your own ${q.from.symbol} refund address on ${q.from.chain}`, undefined, "refund");
      const payout = checkAddress(q.to.chain, req.payoutAddress);
      if (!payout.ok) throw new ProviderError("oneclick", `payout address: ${payout.reason}`, undefined, "payout");
      const refund = checkAddress(q.from.chain, req.refundAddress);
      if (!refund.ok) throw new ProviderError("oneclick", `refund address: ${refund.reason}`, undefined, "refund");
      const map = await tokens();
      const origin = map.get(q.from.id);
      const dest = map.get(q.to.id);
      if (!origin || !dest || origin.assetId !== q.ref["originAsset"] || dest.assetId !== q.ref["destinationAsset"]) throw new ProviderError("oneclick", "the token list changed. Ask for a new quote");
      if (req.exactOut && req.flexIn) throw new ProviderError("oneclick", "an order is exact out or flexible in, not both");
      const swapType: SwapType = req.exactOut ? "EXACT_OUTPUT" : req.flexIn ? "FLEX_INPUT" : "EXACT_INPUT";
      const amount = req.exactOut ? toAtomic(req.exactOut, dest.decimals) : toAtomic(q.amountIn, origin.decimals);
      const body = request(swapType, origin, dest, amount, req.payoutAddress.trim(), req.refundAddress.trim(), false, req.depositWindowMs ?? DEADLINE_MS);
      const res = await post(body);
      if (!res.quote.depositAddress) throw new ProviderError("oneclick", "no deposit address in the quote");
      if (req.exactOut) {
        // The user pays what 1Click asks for the exact amount. Refuse when that is more than the quote the user saw.
        if (exactOutDrift(q, req.exactOut, res.quote, origin.decimals) > MAX_DRIFT_PCT) throw new ProviderError("oneclick", "the price moved. Ask for a new quote");
      } else {
        const seen = Number(q.amountOut);
        const live = Number(fromAtomic(res.quote.amountOut, dest.decimals));
        if (seen > 0 && ((seen - live) / seen) * 100 > MAX_DRIFT_PCT) throw new ProviderError("oneclick", "the price moved. Ask for a new quote");
      }
      const minIn = swapType === "FLEX_INPUT" && res.quote.minAmountIn ? fromAtomic(res.quote.minAmountIn, origin.decimals) : undefined;
      return {
        provider: "oneclick",
        providerOrderId: res.quote.depositAddress,
        status: "waiting_deposit",
        providerStatus: "PENDING_DEPOSIT",
        depositAddress: res.quote.depositAddress,
        ...(res.quote.depositMemo ? { depositMemo: res.quote.depositMemo } : {}),
        amountIn: fromAtomic(res.quote.amountIn, origin.decimals),
        expectedOut: fromAtomic(res.quote.amountOut, dest.decimals),
        payoutAddress: res.quoteRequest.recipient,
        ...(res.quote.deadline ? { expiresAt: res.quote.deadline } : {}),
        ...(minIn ? { minIn } : {}),
        track: { depositAddress: res.quote.depositAddress, ...(res.quote.depositMemo ? { depositMemo: res.quote.depositMemo } : {}), fromDecimals: String(origin.decimals), toDecimals: String(dest.decimals) },
      };
    },

    // A dry request with no asset, amount or address: 1Click answers 400 JSON with its list of missing fields. A dry
    // quote never gives a deposit address, and this one has nothing to quote. Same endpoint and key as an order.
    probeOrder: () => probePost(`${ONECLICK_BASE}/quote`, ONECLICK_PROBE, headers(true)),

    async order(track): Promise<Order> {
      const depositAddress = track["depositAddress"] ?? "";
      const params = new URLSearchParams({ depositAddress });
      if (track["depositMemo"]) params.set("depositMemo", track["depositMemo"]);
      const r = await getJson<OneClickStatus & { message?: string }>(`${ONECLICK_BASE}/status?${params}`, { headers: headers(false), queue: false });
      if (r.status !== 200) throw new ProviderError("oneclick", `status ${r.status}`, r.status);
      return toOrder(r.body, track);
    },
  };
  return p;
}

/** The body of the 1Click probe. It can never make an order: it is dry, and has no asset, amount or address. */
export const ONECLICK_PROBE = { dry: true } as const;

/**
 * How much more, in percent, an exact-out order asks the user to pay than the quote the user saw, for `exactOut`.
 * For an exact output, 1Click can add its slippage to the amount in (`amountIn`), and give the amount with no
 * slippage as `minAmountIn`. Like is compared with like: amounts with no slippage when both are known, both padded
 * amounts when the quote seen was an exact-out quote with no `minAmountIn`. Else the padded live amount is compared
 * with a plain one, and the slippage is taken off first.
 */
export function exactOutDrift(seen: Quote, exactOut: string, live: OneClickQuote, fromDecimals: number): number {
  const scale = Number(exactOut) / Number(seen.amountOut);
  const seenPadded = seen.ref["swapType"] === "EXACT_OUTPUT";
  const seenMin = typeof seen.ref["minAmountIn"] === "string" ? Number(fromAtomic(seen.ref["minAmountIn"], fromDecimals)) : null;
  const seenIn = (seenPadded && seenMin !== null ? seenMin : Number(seen.amountIn)) * scale;
  if (!(seenIn > 0)) return 0;
  let liveIn: number;
  if (seenPadded && seenMin === null) liveIn = Number(fromAtomic(live.amountIn, fromDecimals));
  else if (live.minAmountIn) liveIn = Number(fromAtomic(live.minAmountIn, fromDecimals));
  else liveIn = Number(fromAtomic(live.amountIn, fromDecimals)) / (1 + SLIPPAGE_BPS / 10_000);
  return ((liveIn - seenIn) / seenIn) * 100;
}

export function toOrder(s: OneClickStatus, track: Record<string, string>): Order {
  const qr = s.quoteResponse;
  const fromDecimals = Number(track["fromDecimals"] ?? 0);
  const toDecimals = Number(track["toDecimals"] ?? 0);
  const amt = (atomic: string | undefined, formatted: string | undefined, d: number): string => (formatted ?? (atomic && d > 0 ? fromAtomic(atomic, d) : atomic ?? "0"));
  const deposit = s.swapDetails?.originChainTxHashes?.[0]?.hash;
  const payout = s.swapDetails?.destinationChainTxHashes?.[0]?.hash;
  const received = [s.swapDetails?.depositedAmountFormatted, s.swapDetails?.amountInFormatted].find((v) => typeof v === "string" && Number(v) > 0);
  return {
    provider: "oneclick",
    providerOrderId: track["depositAddress"] ?? qr.quote.depositAddress ?? "",
    status: status(s.status),
    providerStatus: s.status,
    depositAddress: qr.quote.depositAddress ?? track["depositAddress"] ?? "",
    ...(qr.quote.depositMemo ? { depositMemo: qr.quote.depositMemo } : {}),
    amountIn: amt(qr.quote.amountIn, qr.quote.amountInFormatted, fromDecimals),
    expectedOut: amt(qr.quote.amountOut, qr.quote.amountOutFormatted, toDecimals),
    ...(s.status === "SUCCESS" && s.swapDetails?.amountOutFormatted ? { actualOut: s.swapDetails.amountOutFormatted } : {}),
    ...(received ? { receivedIn: received } : {}),
    payoutAddress: qr.quoteRequest.recipient,
    ...(qr.quote.deadline ? { expiresAt: qr.quote.deadline } : {}),
    ...(deposit ? { depositTxId: deposit } : {}),
    ...(payout ? { payoutTxId: payout } : {}),
    track,
  };
}
