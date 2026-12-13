import { FACTS, type Asset, type Quote } from "@unpair/core";
import { checkAddress } from "./address.js";
import { ProviderError, endpoint, getJson, probePost, stamp, trim, type Order, type OrderRequest, type OrderStatus, type Provider, type QuoteRequest } from "./types.js";

const BASE = "https://exolix.com/api/v2";

/** Exolix coin and network codes, from GET /currencies/{coin}/networks. */
const CODE: Record<string, { coin: string; network: string }> = {
  xmr: { coin: "XMR", network: "XMR" }, btc: { coin: "BTC", network: "BTC" }, ltc: { coin: "LTC", network: "LTC" }, zec: { coin: "ZEC", network: "ZEC" },
  eth: { coin: "ETH", network: "ETH" }, sol: { coin: "SOL", network: "SOL" }, bnb: { coin: "BNB", network: "BSC" },
  "usdc-eth": { coin: "USDC", network: "ETH" }, "usdc-base": { coin: "USDC", network: "BASE" }, "usdc-arb": { coin: "USDC", network: "ARBITRUM" }, "usdc-sol": { coin: "USDC", network: "SOL" },
  "usdt-eth": { coin: "USDT", network: "ETH" }, "usdt-tron": { coin: "USDT", network: "TRX" }, "usdt-sol": { coin: "USDT", network: "SOL" },
  "eth-base": { coin: "ETH", network: "BASE" }, "eth-arb": { coin: "ETH", network: "ARBITRUM" }, "eth-op": { coin: "ETH", network: "OPTIMISM" },
  "usdc-bsc": { coin: "USDC", network: "BSC" }, "usdc-pol": { coin: "USDC", network: "MATIC" }, "usdc-op": { coin: "USDC", network: "OPTIMISM" }, "usdc-avax": { coin: "USDC", network: "AVAXC" },
  "usdt-bsc": { coin: "USDT", network: "BSC" }, "usdt-pol": { coin: "USDT", network: "MATIC" }, "usdt-arb": { coin: "USDT", network: "ARBITRUM" }, "usdt-avax": { coin: "USDT", network: "AVAXC" },
  "dai-eth": { coin: "DAI", network: "ETH" }, pol: { coin: "POL", network: "MATIC" }, avax: { coin: "AVAX", network: "AVAXC" }, trx: { coin: "TRX", network: "TRX" },
  doge: { coin: "DOGE", network: "DOGE" }, xrp: { coin: "XRP", network: "XRP" }, ada: { coin: "ADA", network: "ADA" }, bch: { coin: "BCH", network: "BCH" },
  // No usdt-op: Exolix lists the old bridged USDT on Optimism (0x94b0...), not USDT0. No TON: Exolix lists no native TON.
};

/** Exolix is not known to pay a shielded ZEC address. */
export const ZEC_T_NOTE = "Exolix pays only a t-address for ZEC. Coins at a t-address are public.";

interface XRate { fromAmount: number; toAmount: number; message?: string | null; minAmount?: number; maxAmount?: number }
interface XTx { id: string; amount: number; amountTo: number; status: string; depositAddress: string; depositExtraId?: string | null; withdrawalAddress: string; hashIn?: { hash?: string | null } | null; hashOut?: { hash?: string | null } | null; message?: string; error?: string; errors?: Record<string, string> }

/**
 * Exolix, floating rate, pairs with XMR or ZEC on one side. Quotes and orders need no key. The fixed rate costs
 * about 5% more than the floating one, so only the floating rate is offered.
 */
export function exolix(): Provider {
  const p: Provider = {
    id: "exolix",
    facts: FACTS.exolix,
    // XMR or ZEC on one side: that is all a route with XMR or ZEC in the middle needs.
    supports: (from, to) => from.id !== to.id && from.id in CODE && to.id in CODE && [from.id, to.id].some((id) => id === "xmr" || id === "zec"),
    async quote(req: QuoteRequest): Promise<Quote[]> {
      const f = CODE[req.from.id];
      const t = CODE[req.to.id];
      if (!f || !t) return [];
      const q = new URLSearchParams({ coinFrom: f.coin, networkFrom: f.network, coinTo: t.coin, networkTo: t.network, amount: req.amountIn, rateType: "float" });
      const url = `${BASE}/rate?${q}`;
      const r = await getJson<XRate>(url);
      const fetchedAt = stamp();
      if (r.status === 422 && r.body?.minAmount && Number(req.amountIn) < r.body.minAmount) throw new ProviderError("exolix", `minimum ${trim(r.body.minAmount, 6)} ${req.from.symbol}`, 422);
      if (r.status === 422 && r.body?.maxAmount && Number(req.amountIn) > r.body.maxAmount) throw new ProviderError("exolix", `maximum ${trim(r.body.maxAmount, 6)} ${req.from.symbol}`, 422);
      if (r.status === 400 || r.status === 404 || r.status === 422) return [];
      if (r.status !== 200) throw new ProviderError("exolix", `rate ${r.status}: ${r.body?.message ?? ""}`, r.status);
      if (!r.body.toAmount) return [];
      return [{
        routeId: "exolix",
        provider: "exolix",
        from: req.from,
        to: req.to,
        amountIn: req.amountIn,
        amountOut: trim(r.body.toAmount),
        etaMinutes: 20,
        sourceEndpoint: endpoint("GET", url),
        fetchedAt,
        rateType: "float",
        ...(r.body.minAmount ? { minIn: trim(r.body.minAmount) } : {}),
        ...(r.body.maxAmount ? { maxIn: trim(r.body.maxAmount) } : {}),
        ref: { coinFrom: f.coin, networkFrom: f.network, coinTo: t.coin, networkTo: t.network },
        facts: FACTS.exolix,
        notes: req.to.id === "zec" ? [ZEC_T_NOTE] : [],
      }];
    },
    async createOrder(req: OrderRequest): Promise<Order> {
      const q = req.quote;
      // Exolix is not known to pay a shielded address: a ZEC payout must be a t-address.
      if (q.to.id === "zec") {
        const c = checkAddress("zcash", req.payoutAddress);
        if (!c.ok || (c.kind !== "p2pkh" && c.kind !== "p2sh")) throw new ProviderError("exolix", "Exolix pays only a t-address. Paste one from your Zcash wallet (it starts with t).", undefined, "payout");
      }
      const body: Record<string, string> = {
        coinFrom: String(q.ref["coinFrom"]), networkFrom: String(q.ref["networkFrom"]), coinTo: String(q.ref["coinTo"]), networkTo: String(q.ref["networkTo"]),
        amount: q.amountIn, withdrawalAddress: req.payoutAddress, rateType: "float",
      };
      if (req.payoutMemo) body["withdrawalExtraId"] = req.payoutMemo;
      if (req.refundAddress) body["refundAddress"] = req.refundAddress;
      const r = await getJson<XTx>(`${BASE}/transactions`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body), timeoutMs: 30_000, queue: false });
      if (r.status !== 200 && r.status !== 201) throw new ProviderError("exolix", refusal(r.status, r.body), r.status);
      if (r.body.withdrawalAddress !== req.payoutAddress) throw new ProviderError("exolix", "order came back with a different payout address");
      return toOrder(r.body);
    },
    // Amount 0 and no payout address: Exolix answers 400 JSON ("amount must be a positive number", "withdrawalAddress
    // should not be empty") before any order exists. Read on 2026-12-10.
    probeOrder: () => probePost(`${BASE}/transactions`, EXOLIX_PROBE),
    async order(track): Promise<Order> {
      const id = track["id"] ?? "";
      const r = await getJson<XTx>(`${BASE}/transactions/${encodeURIComponent(id)}`, { headers: { accept: "application/json" }, queue: false });
      if (r.status !== 200) throw new ProviderError("exolix", `transaction ${r.status}: ${r.body?.message ?? ""}`, r.status);
      return toOrder(r.body);
    },
  };
  return p;
}

/** The body of the Exolix probe. It can never make an order: the amount is 0 and there is no payout address. */
export const EXOLIX_PROBE = { coinFrom: "XMR", networkFrom: "XMR", coinTo: "BTC", networkTo: "BTC", amount: "0", withdrawalAddress: "", rateType: "float" } as const;

/**
 * Exolix's reason for a refused order. A page in place of JSON (a 403 from the firewall in front of Exolix) has no
 * reason in it: say so in plain words, and keep its title for the operator log.
 */
export function refusal(status: number, body: unknown): string {
  if (typeof body === "string") {
    const title = /<title>([^<]{1,80})<\/title>/i.exec(body)?.[1]?.trim();
    return `Exolix did not take the order (HTTP ${status}${title ? `, "${title}"` : ""}). Its firewall may have stopped our server. Pick another route.`;
  }
  const b = (body ?? {}) as { error?: string; message?: string; errors?: Record<string, string> };
  const why = b.error ?? b.message ?? Object.values(b.errors ?? {}).join(" ");
  return why ? `transactions ${status}: ${why}` : `Exolix did not take the order (HTTP ${status}) and gave no reason. Pick another route.`;
}

function toOrder(x: XTx): Order {
  return {
    provider: "exolix",
    providerOrderId: x.id,
    status: status(x.status),
    providerStatus: x.status,
    depositAddress: x.depositAddress,
    ...(x.depositExtraId ? { depositMemo: x.depositExtraId } : {}),
    amountIn: trim(Number(x.amount)),
    expectedOut: trim(Number(x.amountTo)),
    payoutAddress: x.withdrawalAddress,
    ...(x.hashIn?.hash ? { depositTxId: x.hashIn.hash } : {}),
    ...(x.hashOut?.hash ? { payoutTxId: x.hashOut.hash } : {}),
    track: { id: x.id },
    trackUrl: `https://exolix.com/transaction/${encodeURIComponent(x.id)}`,
  };
}

/**
 * Exolix's words, from its API v2 docs (https://exolix.com/developers): wait, confirmation, confirmed, exchanging,
 * sending, success, overdue, refund, refunded. "refund" is a refund on its way, not yet sent.
 */
export function status(s: string): OrderStatus {
  switch (s) {
    case "wait": return "waiting_deposit";
    case "confirmation": return "confirming";
    case "confirmed": case "exchanging": case "sending": return "exchanging";
    case "success": return "done";
    case "overdue": return "expired";
    case "refund": return "action_required";
    case "refunded": return "refunded";
    // A word the docs do not name: ask the person to look at the company's page. The order is read again.
    default: return "action_required";
  }
}

export type { Asset };
