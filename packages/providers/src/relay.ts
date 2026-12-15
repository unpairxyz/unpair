import { FACTS, fromAtomic, toAtomic, type Asset, type Chain, type Quote } from "@unpair/core";
import { checkAddress } from "./address.js";
import { BudgetError, QuoteCache } from "./cache.js";
import { ProviderError, endpoint, getJson, stamp, type Order, type OrderRequest, type OrderStatus, type Provider, type QuoteRequest } from "./types.js";

/**
 * Relay (relay.link), a network of solvers. We use only its deposit addresses:
 * the user sends a plain transfer to one address, with no memo and no contract
 * call. A quote that needs anything else gives no quote here.
 *
 * Keys: without RELAY_API_KEY we call POST /quote/v2, which needs no key. Relay
 * says v2 is slowed from 2027-01-09 and turned off on 2027-02-23. With a key we
 * call POST /quote/v3. Without a key Relay also refuses deposit addresses on
 * Solana, so Solana sources are left out.
 *
 * Fees: we send no app fee and no referrer, so we earn nothing here.
 *
 * Time limit: Relay gives no deposit window. A deposit that comes late is priced
 * again when it arrives. So an order has no expiresAt, and it must never be a
 * step that another step pays into (RouteOrder refuses an order with no end time).
 */
export const RELAY_BASE = "https://api.relay.link";

/** Our chain to Relay's chain id, from GET /chains. Relay has no Monero, Litecoin or Zcash. */
export const RELAY_CHAIN: Record<Chain, number | null> = {
  monero: null, litecoin: null, zcash: null,
  bitcoin: 8253038, ethereum: 1, base: 8453, arbitrum: 42161, bsc: 56, solana: 792703809, tron: 728126428,
  // Not mapped yet: the chains added on 2026-12-09.
  optimism: null, polygon: null, avalanche: null, dogecoin: null, xrp: null, ton: null, cardano: null, bitcoincash: null,
};

const EVM: readonly Chain[] = ["ethereum", "base", "arbitrum", "bsc"];

/** Relay's id for a chain's own coin. */
const NATIVE: Partial<Record<Chain, string>> = {
  ethereum: "0x0000000000000000000000000000000000000000",
  base: "0x0000000000000000000000000000000000000000",
  arbitrum: "0x0000000000000000000000000000000000000000",
  bsc: "0x0000000000000000000000000000000000000000",
  bitcoin: "bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmql8k8",
  solana: "11111111111111111111111111111111",
  tron: "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb",
};

/**
 * Addresses no one holds a key for, for a price quote. Each price quote makes a
 * deposit address at Relay, so a refund to it would be lost: that address is
 * never shown to anyone. The Tron one is the usual Tron burn address: Relay
 * refuses T9yD14... as a recipient because it is the TRX token id.
 */
export const DRY_ADDRESS: Partial<Record<Chain, string>> = {
  ethereum: "0x0000000000000000000000000000000000000001",
  base: "0x0000000000000000000000000000000000000001",
  arbitrum: "0x0000000000000000000000000000000000000001",
  bsc: "0x0000000000000000000000000000000000000001",
  bitcoin: "1111111111111111111114oLvT2",
  solana: "11111111111111111111111111111112",
  tron: "TLsV52sRDL79HXGGm9yzwKibb6BeruhUzy",
};

/** Relay does not take a one-use (strict) address from a Tron source. */
const NO_STRICT: readonly Chain[] = ["tron"];

/** Errors that mean Relay has no deposit-address route for this pair: no quote, not a failure. */
const NO_ROUTE = new Set([
  "UNSUPPORTED_ROUTE", "UNSUPPORTED_CHAIN", "UNSUPPORTED_CURRENCY", "CHAIN_DISABLED", "NO_QUOTES", "NO_SWAP_ROUTES_FOUND",
  "NO_INTERNAL_SWAP_ROUTES_FOUND", "INVALID_INPUT_CURRENCY", "INVALID_OUTPUT_CURRENCY", "INSUFFICIENT_LIQUIDITY", "UNAUTHORIZED",
]);

/** An order is refused when its live quote pays this much less than the quote the user saw, in percent. */
const MAX_DRIFT_PCT = 1;
/** Quote calls allowed per minute. Relay's limit is 50. */
export const RELAY_QUOTES_PER_MINUTE = 40;
/** Minutes before Relay sees a Bitcoin deposit as confirmed. Its time estimate leaves this out. */
const BTC_CONFIRM_MIN = 15;

export interface RelayCurrency { chainId: number; address: string; symbol: string; decimals: number }
export interface RelayAmount { currency: RelayCurrency; amount: string; amountFormatted?: string; minimumAmount?: string }
export interface RelayStep {
  id: string;
  kind?: string;
  requestId?: string;
  /** v2: the address. v3: an object with the address. */
  depositAddress?: string | { address: string; type?: string } | null;
  items?: { status?: string; data?: { to?: string; data?: string; value?: string; amount?: string } & Record<string, unknown> }[];
}
export interface RelayQuote {
  requestId?: string;
  steps: RelayStep[];
  fees?: { app?: { amount?: string } };
  details: {
    recipient?: string;
    currencyIn: RelayAmount;
    currencyOut: RelayAmount;
    /** Seconds. */
    timeEstimate?: number;
  };
  protocol?: { v2?: { orderData?: { inputs?: { refunds?: { chainId: string; recipient: string }[] }[] } } };
}

export interface RelayRequestBody {
  user: string;
  originChainId: number;
  originCurrency: string;
  destinationChainId: number;
  destinationCurrency: string;
  /** Integer string in the origin token's base units. */
  amount: string;
  tradeType: "EXACT_INPUT";
  recipient: string;
  refundTo: string;
  useDepositAddress: true;
  strict?: true;
}

/** Relay's id for our asset: the contract, or the chain's own coin. EVM ids are lower case. */
export function currencyOf(a: Asset): string | null {
  if (RELAY_CHAIN[a.chain] === null) return null;
  if (!a.contract) return NATIVE[a.chain] ?? null;
  return EVM.includes(a.chain) ? a.contract.toLowerCase() : a.contract;
}

const same = (a: string | undefined, b: string | undefined, evm: boolean): boolean =>
  !!a && !!b && (evm ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * The deposit address, when the quote asks only for a plain send to it. Null
 * when there is more than one step, or on an EVM chain when the step is not a
 * plain coin send or a plain token transfer to that address.
 */
export function plainDeposit(res: RelayQuote, from: Asset, amount: string): string | null {
  if (!Array.isArray(res.steps) || res.steps.length !== 1) return null;
  const step = res.steps[0]!;
  if (step.id !== "deposit") return null;
  const d = step.depositAddress;
  const address = typeof d === "string" ? d : d?.address;
  if (!address || !checkAddress(from.chain, address).ok) return null;
  if (!EVM.includes(from.chain)) return address;
  const tx = step.items?.length === 1 ? step.items[0]!.data : undefined;
  if (!tx) return null;
  if (!from.contract) {
    // A coin send: to the address, no call data.
    return same(tx.to, address, true) && (!tx.data || tx.data === "0x") && tx.value === amount ? address : null;
  }
  // A token send: transfer(address, amount) on the token contract, no coin.
  const call = (tx.data ?? "").toLowerCase();
  const ok = same(tx.to, from.contract, true) && (tx.value ?? "0") === "0" && call.length === 2 + 8 + 64 + 64 && call.startsWith("0xa9059cbb")
    && call.slice(10 + 24, 74) === address.toLowerCase().slice(2) && BigInt(`0x${call.slice(74)}`) === BigInt(amount);
  return ok ? address : null;
}

export function status(s: string, refundFailed = false): OrderStatus {
  switch (s) {
    case "waiting": return "waiting_deposit";
    case "depositing": return "confirming";
    case "pending": case "submitted": return "exchanging";
    case "success": return "done";
    case "refund": return "refunded";
    // A failure is usually retried or refunded. Only a failed refund needs a person.
    case "failure": return refundFailed ? "action_required" : "exchanging";
    default: return "exchanging";
  }
}

interface RelayIntentStatus { status: string; inTxHashes?: string[]; txHashes?: string[]; refundFailReason?: string | null }
interface RelayRequest {
  id: string;
  status: string;
  recipient?: string;
  depositAddress?: { address: string; depositTxHash?: string | null };
  data?: { refundFailReason?: string | null; outTxs?: { txHash?: string; hash?: string }[]; metadata?: { currencyIn?: { amountFormatted?: string }; currencyOut?: { amountFormatted?: string } } };
}

export interface RelayProvider extends Provider {
  createOrder(req: OrderRequest): Promise<Order>;
  order(track: Record<string, string>): Promise<Order>;
}

/** The Relay adapter. `apiKey` is the optional RELAY_API_KEY. */
export function relay(apiKey?: string, now: () => number = Date.now): RelayProvider {
  const path = apiKey ? "/quote/v3" : "/quote/v2";
  const headers = (json: boolean): Record<string, string> => ({
    accept: "application/json",
    ...(json ? { "content-type": "application/json" } : {}),
    ...(apiKey ? { "x-api-key": apiKey } : {}),
  });
  const quotes = new QuoteCache<RelayQuote | null>(15_000, RELAY_QUOTES_PER_MINUTE, now, 60_000);

  function fail(msg: string, code?: number): ProviderError {
    return new ProviderError("relay", msg, code);
  }

  /** One quote. Null when Relay has no route for it. `dry`: a price only, shared through the cache. */
  async function post(body: RelayRequestBody, dry: boolean): Promise<RelayQuote | null> {
    if (!/^\d+$/.test(body.amount) || /^0+$/.test(body.amount)) throw fail("amount must be a positive integer in base units");
    const call = async (): Promise<RelayQuote | null> => {
      const r = await getJson<RelayQuote & { message?: string; errorCode?: string }>(`${RELAY_BASE}${path}`, { method: "POST", headers: headers(true), body: JSON.stringify(body), timeoutMs: 20_000, queue: dry });
      if (r.status === 200) {
        if (!r.body || typeof r.body !== "object" || !r.body.details) throw fail("bad answer");
        return r.body;
      }
      const b: { message?: string; errorCode?: string } = typeof r.body === "object" && r.body ? r.body : {};
      if (r.status === 429) quotes.block(60);
      if (b.errorCode && NO_ROUTE.has(b.errorCode)) return null;
      if (/strict is not supported/i.test(b.message ?? "")) return null;
      const msg = String(b.message ?? "").slice(0, 160);
      throw fail(msg ? `quote ${r.status}: ${msg}` : `quote ${r.status}`, r.status);
    };
    if (!dry) return call();
    try {
      return (await quotes.get(JSON.stringify(body), call)).value;
    } catch (e) {
      if (e instanceof BudgetError) throw fail(e.message, 429);
      throw e;
    }
  }

  function body(from: Asset, to: Asset, amount: string, recipient: string, refundTo: string): RelayRequestBody | null {
    const originChainId = RELAY_CHAIN[from.chain];
    const destinationChainId = RELAY_CHAIN[to.chain];
    const originCurrency = currencyOf(from);
    const destinationCurrency = currencyOf(to);
    const user = DRY_ADDRESS[from.chain];
    if (!originChainId || !destinationChainId || !originCurrency || !destinationCurrency || !user) return null;
    return {
      user, originChainId, originCurrency, destinationChainId, destinationCurrency, amount,
      tradeType: "EXACT_INPUT", recipient, refundTo, useDepositAddress: true,
      ...(NO_STRICT.includes(from.chain) ? {} : { strict: true as const }),
    };
  }

  /** The answer must be for the pair and amount we asked, in our decimals, with no app fee. */
  function check(res: RelayQuote, b: RelayRequestBody, from: Asset, to: Asset): void {
    const { currencyIn, currencyOut } = res.details;
    const evmIn = EVM.includes(from.chain);
    const evmOut = EVM.includes(to.chain);
    if (currencyIn.currency.chainId !== b.originChainId || !same(currencyIn.currency.address, b.originCurrency, evmIn) || currencyIn.amount !== b.amount) throw fail("the quote does not match the request");
    if (currencyOut.currency.chainId !== b.destinationChainId || !same(currencyOut.currency.address, b.destinationCurrency, evmOut)) throw fail("the quote does not match the request");
    if (currencyIn.currency.decimals !== from.decimals || currencyOut.currency.decimals !== to.decimals) throw fail("the token has other decimals than ours");
    if (res.fees?.app?.amount && !/^0+$/.test(res.fees.app.amount)) throw fail("the quote carries a fee we did not ask for");
  }

  function eta(res: RelayQuote, from: Asset): number {
    const m = Math.max(1, Math.ceil((res.details.timeEstimate ?? 60) / 60));
    return from.chain === "bitcoin" ? m + BTC_CONFIRM_MIN : m;
  }

  const p: RelayProvider = {
    id: "relay",
    facts: FACTS.relay,
    supports: (from, to) => from.id !== to.id && currencyOf(from) !== null && currencyOf(to) !== null && !!DRY_ADDRESS[from.chain] && (!!apiKey || from.chain !== "solana"),

    async quote(req: QuoteRequest): Promise<Quote[]> {
      if (!p.supports(req.from, req.to)) return [];
      const amount = toAtomic(req.amountIn, req.from.decimals);
      if (/^0+$/.test(amount)) return [];
      const b = body(req.from, req.to, amount, DRY_ADDRESS[req.to.chain]!, DRY_ADDRESS[req.from.chain]!);
      if (!b) return [];
      const res = await post(b, true);
      if (!res) return [];
      try {
        check(res, b, req.from, req.to);
      } catch (e) {
        // Other decimals than ours: no quote, so no amount is read wrong.
        if (e instanceof ProviderError && /decimals/.test(e.message)) return [];
        throw e;
      }
      // Only a plain send. Anything else gives no quote.
      if (!plainDeposit(res, req.from, amount)) return [];
      const out = res.details.currencyOut;
      const amountOut = fromAtomic(out.amount, req.to.decimals);
      const minOut = fromAtomic(out.minimumAmount ?? out.amount, req.to.decimals);
      const notes = [
        `You get at least ${minOut} ${req.to.symbol}, or a refund.`,
        "Send the exact amount. Relay prices what arrives, at the rate when it arrives.",
      ];
      if (req.from.chain === "bitcoin") notes.push("Relay starts after your Bitcoin deposit confirms.");
      return [{
        routeId: "relay",
        provider: "relay",
        from: req.from,
        to: req.to,
        amountIn: req.amountIn,
        amountOut,
        etaMinutes: eta(res, req.from),
        sourceEndpoint: endpoint("POST", `${RELAY_BASE}${path}`),
        fetchedAt: stamp(now()),
        rateType: "float",
        // The deposit address of a price quote is never kept or shown.
        ref: { originCurrency: b.originCurrency, destinationCurrency: b.destinationCurrency, amount, amountOut: out.amount },
        facts: FACTS.relay,
        notes,
      }];
    },

    async createOrder(req: OrderRequest): Promise<Order> {
      const q = req.quote;
      if (!p.supports(q.from, q.to)) throw fail("Relay does not take this pair");
      if (req.payoutMemo) throw fail("Relay takes no memo");
      if (req.exactOut || req.flexIn) throw fail("Relay orders here are for the amount quoted only");
      if (!req.refundAddress) throw fail(`needs your own ${q.from.symbol} refund address on ${q.from.chain}`);
      const payoutAddress = req.payoutAddress.trim();
      const refundAddress = req.refundAddress.trim();
      const payout = checkAddress(q.to.chain, payoutAddress);
      if (!payout.ok) throw fail(`payout address: ${payout.reason}`);
      const refund = checkAddress(q.from.chain, refundAddress);
      if (!refund.ok) throw fail(`refund address: ${refund.reason}`);
      const amount = toAtomic(q.amountIn, q.from.decimals);
      const b = body(q.from, q.to, amount, payoutAddress, refundAddress);
      if (!b || b.originCurrency !== q.ref["originCurrency"] || b.destinationCurrency !== q.ref["destinationCurrency"]) throw fail("the token changed. Ask for a new quote");
      const res = await post(b, false);
      if (!res) throw fail("no route for this pair now. Ask for a new quote");
      check(res, b, q.from, q.to);
      const depositAddress = plainDeposit(res, q.from, amount);
      if (!depositAddress) throw fail("Relay did not give a plain deposit address");
      const evmOut = EVM.includes(q.to.chain);
      if (res.details.recipient && !same(res.details.recipient, payoutAddress, evmOut)) throw fail("order came back with a different payout address");
      // Relay lists where a refund goes. The one on the source chain must be the user's address.
      const refunds = res.protocol?.v2?.orderData?.inputs?.[0]?.refunds;
      if (refunds && refunds.length > 0 && !refunds.some((r) => same(r.recipient, refundAddress, EVM.includes(q.from.chain)))) throw fail("order came back with a different refund address");
      const seen = Number(q.amountOut);
      const live = Number(fromAtomic(res.details.currencyOut.amount, q.to.decimals));
      if (seen > 0 && ((seen - live) / seen) * 100 > MAX_DRIFT_PCT) throw fail("the price moved. Ask for a new quote");
      const requestId = res.steps[0]!.requestId ?? res.requestId ?? "";
      if (!requestId) throw fail("no request id in the quote");
      return {
        provider: "relay",
        providerOrderId: requestId,
        status: "waiting_deposit",
        providerStatus: "waiting",
        depositAddress,
        amountIn: q.amountIn,
        expectedOut: fromAtomic(res.details.currencyOut.amount, q.to.decimals),
        payoutAddress,
        // No expiresAt: Relay gives no deposit window. See the note at the top.
        track: { requestId, depositAddress, toDecimals: String(q.to.decimals), amountIn: q.amountIn, expectedOut: fromAtomic(res.details.currencyOut.amount, q.to.decimals), payoutAddress },
      };
    },

    async order(track: Record<string, string>): Promise<Order> {
      const base = {
        provider: "relay" as const,
        providerOrderId: track["requestId"] ?? "",
        depositAddress: track["depositAddress"] ?? "",
        amountIn: track["amountIn"] ?? "0",
        expectedOut: track["expectedOut"] ?? "0",
        payoutAddress: track["payoutAddress"] ?? "",
        track,
      };
      if (apiKey) {
        // With a key: read by deposit address, so a deposit Relay priced again under a new request id is still found.
        const params = new URLSearchParams({ depositAddress: base.depositAddress, sortBy: "updatedAt", sortDirection: "desc", limit: "5" });
        const r = await getJson<{ requests?: RelayRequest[] }>(`${RELAY_BASE}/requests/v3?${params}`, { headers: headers(false), queue: false });
        if (r.status !== 200) throw fail(`requests ${r.status}`, r.status);
        const top = r.body.requests?.[0];
        if (!top) return { ...base, status: "waiting_deposit", providerStatus: "waiting" };
        const deposit = top.depositAddress?.depositTxHash ?? undefined;
        const payout = top.data?.outTxs?.[0]?.txHash ?? top.data?.outTxs?.[0]?.hash;
        const got = top.data?.metadata?.currencyOut?.amountFormatted;
        const sent = top.data?.metadata?.currencyIn?.amountFormatted;
        return {
          ...base,
          providerOrderId: top.id || base.providerOrderId,
          status: status(top.status, !!top.data?.refundFailReason),
          providerStatus: top.status,
          ...(top.status === "success" && got ? { actualOut: got } : {}),
          ...(top.status === "success" && sent && Number(sent) > 0 ? { receivedIn: sent } : {}),
          ...(deposit ? { depositTxId: deposit } : {}),
          ...(payout ? { payoutTxId: payout } : {}),
        };
      }
      // Without a key: read by request id. If Relay priced the deposit again, this id can stay at waiting.
      const r = await getJson<RelayIntentStatus>(`${RELAY_BASE}/intents/status/v3?${new URLSearchParams({ requestId: base.providerOrderId })}`, { headers: headers(false), queue: false });
      if (r.status !== 200 || typeof r.body?.status !== "string") throw fail(`status ${r.status}`, r.status);
      const deposit = r.body.inTxHashes?.[0];
      const payout = r.body.txHashes?.[0];
      return {
        ...base,
        status: status(r.body.status, !!r.body.refundFailReason),
        providerStatus: r.body.status,
        ...(deposit ? { depositTxId: deposit } : {}),
        ...(payout ? { payoutTxId: payout } : {}),
      };
    },
  };
  return p;
}
