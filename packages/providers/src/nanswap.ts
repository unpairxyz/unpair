import { FACTS, type Quote } from "@unpair/core";
import { checkAddress } from "./address.js";
import { speed } from "./changenow.js";
import { ProviderError, endpoint, getJson, probePost, stamp, trim, type Order, type OrderRequest, type OrderStatus, type Provider, type QuoteRequest } from "./types.js";

const BASE = "https://api.nanswap.com/v1";

/** Nanswap tickers, from GET /all-currencies. Nanswap lists no BNB. */
const TICKER: Record<string, string> = {
  xmr: "XMR", btc: "BTC", ltc: "LTC", zec: "ZEC", eth: "ETH", sol: "SOL",
  "usdc-eth": "USDC-ETH", "usdc-base": "USDC-BASE", "usdc-arb": "USDC-ARBITRUM", "usdc-sol": "USDC-SOL",
  "usdt-eth": "USDT-ETH", "usdt-tron": "USDT-TRX", "usdt-sol": "USDT-SOL",
  "eth-base": "ETH-BASE", "eth-arb": "ETH-ARBITRUM", "eth-op": "ETH-OP",
  "usdc-bsc": "USDC-BSC", "usdc-pol": "USDC-MATIC", "usdc-op": "USDC-OP", "usdc-avax": "USDC-AVAXC",
  "usdt-bsc": "USDT-BSC", "usdt-pol": "USDT-MATIC", "usdt-arb": "USDT-ARBITRUM", "usdt-op": "USDT-OP", "usdt-avax": "USDT-AVAXC",
  "dai-eth": "DAI-ETH", pol: "MATIC", avax: "AVAX-CCHAIN", trx: "TRX", doge: "DOGE", xrp: "XRP", ton: "TON", ada: "ADA", bch: "BCH",
};

interface NEstimate { amountTo?: number; amountFrom?: number; transactionSpeedForecast?: string; warningMessage?: string | null; error?: string }
interface NOrder { id: string; status?: string; expectedAmountFrom: number; expectedAmountTo: number; amountTo?: number | null; payinAddress: string; payinExtraId?: string | null; payoutAddress: string; payinHash?: string | null; payoutHash?: string | null; fullLink?: string; error?: string }

/** Nanswap is not known to pay a shielded ZEC address. */
export const NANSWAP_ZEC_T_NOTE = "Nanswap pays only a t-address for ZEC. Coins at a t-address are public.";

/**
 * Nanswap, floating rate, pairs with XMR or ZEC on one side. Its Monero trades are filled by ChangeNOW. Quotes need no key; orders need a partner key, so
 * without one the trade is finished on nanswap.com.
 */
/** Nanswap's limits for a pair change rarely: they are kept this long. */
export const NANSWAP_LIMITS_TTL_MS = 10 * 60_000;

export function nanswap(apiKey: string | undefined, now: () => number = Date.now): Provider {
  // Limits per pair. Only an answer with status 200 is kept; an ask on its way is shared.
  const limits = new Map<string, { at: number; value: Promise<{ min?: number; max?: number | null }> }>();
  const limitsOf = (f: string, t: string) => {
    const k = `${f}>${t}`;
    const hit = limits.get(k);
    if (hit && now() - hit.at < NANSWAP_LIMITS_TTL_MS) return hit.value;
    const value = getJson<{ min?: number; max?: number | null }>(`${BASE}/get-limits?${new URLSearchParams({ from: f, to: t })}`).then((r) => {
      if (r.status !== 200) limits.delete(k);
      return r.body;
    });
    value.catch(() => limits.delete(k));
    limits.set(k, { at: now(), value });
    return value;
  };
  const p: Provider = {
    id: "nanswap",
    facts: apiKey ? { ...FACTS.nanswap, execution: "here", directConnection: false, dataToProvider: ["addresses", "amounts"] } : FACTS.nanswap,
    // XMR or ZEC on one side: that is all a route with XMR or ZEC in the middle needs.
    supports: (from, to) => from.id !== to.id && from.id in TICKER && to.id in TICKER && [from.id, to.id].some((id) => id === "xmr" || id === "zec"),
    async quote(req: QuoteRequest): Promise<Quote[]> {
      const f = TICKER[req.from.id];
      const t = TICKER[req.to.id];
      if (!f || !t) return [];
      // The estimate answers even below the minimum, with a ruinous rate, so the limits are read too.
      const url = `${BASE}/get-estimate?${new URLSearchParams({ from: f, to: t, amount: req.amountIn })}`;
      const [r, lim] = await Promise.all([getJson<NEstimate>(url), limitsOf(f, t)]);
      const min = Number(lim?.min);
      const max = Number(lim?.max);
      if (min > 0 && Number(req.amountIn) < min) throw new ProviderError("nanswap", `minimum ${trim(min, 6)} ${req.from.symbol}`);
      if (max > 0 && Number(req.amountIn) > max) throw new ProviderError("nanswap", `maximum ${trim(max, 6)} ${req.from.symbol}`);
      if (r.status !== 200 || !r.body.amountTo) {
        const msg = r.body?.error ?? "";
        if (/min|max|limit/i.test(msg)) throw new ProviderError("nanswap", msg, r.status);
        if (r.status === 400 || r.status === 404) return [];
        throw new ProviderError("nanswap", `estimate ${r.status}: ${msg}`, r.status);
      }
      const fetchedAt = stamp();
      const notes = r.body.warningMessage ? [r.body.warningMessage] : [];
      if (req.to.id === "zec") notes.push(NANSWAP_ZEC_T_NOTE);
      return [{
        routeId: "nanswap",
        provider: "nanswap",
        // Every XMR price matched ChangeNOW's to the last digit on 2026-11-01.
        via: "ChangeNOW",
        from: req.from,
        to: req.to,
        amountIn: req.amountIn,
        amountOut: trim(r.body.amountTo),
        etaMinutes: speed(r.body.transactionSpeedForecast),
        sourceEndpoint: endpoint("GET", url),
        fetchedAt,
        rateType: "float",
        ...(min > 0 ? { minIn: trim(min) } : {}),
        ...(max > 0 ? { maxIn: trim(max) } : {}),
        ref: { from: f, to: t, url: `https://nanswap.com/?from=${f}&to=${t}&amount=${encodeURIComponent(req.amountIn)}` },
        facts: p.facts,
        notes,
      }];
    },
    ...(apiKey ? {
      async createOrder(req: OrderRequest): Promise<Order> {
        const q = req.quote;
        // Nanswap is not known to pay a shielded address: a ZEC payout must be a t-address.
        if (q.to.id === "zec") {
          const c = checkAddress("zcash", req.payoutAddress);
          if (!c.ok || (c.kind !== "p2pkh" && c.kind !== "p2sh")) throw new ProviderError("nanswap", "Nanswap pays only a t-address. Paste one from your Zcash wallet (it starts with t).", undefined, "payout");
        }
        const body: Record<string, string | number> = { from: String(q.ref["from"]), to: String(q.ref["to"]), amount: Number(q.amountIn), toAddress: req.payoutAddress };
        if (req.payoutMemo) body["extraId"] = req.payoutMemo;
        const r = await getJson<NOrder>(`${BASE}/create-order`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", "nanswap-api-key": apiKey }, body: JSON.stringify(body), timeoutMs: 30_000, queue: false });
        if (r.status !== 200 || r.body.error) throw new ProviderError("nanswap", `create-order ${r.status}: ${r.body?.error ?? ""}`, r.status);
        if (r.body.payoutAddress !== req.payoutAddress) throw new ProviderError("nanswap", "order came back with a different payout address");
        return toOrder(r.body);
      },
      // Amount 0 and no payout address, with our key: an order with no payout address cannot exist, and 0 is under
      // every minimum. A missing or expired key answers 401, which is down.
      probeOrder: () => probePost(`${BASE}/create-order`, NANSWAP_PROBE, { "nanswap-api-key": apiKey }),
      async order(track: Record<string, string>): Promise<Order> {
        const r = await getJson<NOrder>(`${BASE}/get-order?id=${encodeURIComponent(track["id"] ?? "")}`, { headers: { accept: "application/json" }, queue: false });
        if (r.status !== 200 || r.body.error) throw new ProviderError("nanswap", `get-order ${r.status}: ${r.body?.error ?? ""}`, r.status);
        return toOrder(r.body);
      },
    } : {}),
  };
  return p;
}

/** The body of the Nanswap probe. It can never make an order: the amount is 0 and there is no payout address. */
export const NANSWAP_PROBE = { from: "XMR", to: "BTC", amount: 0, toAddress: "" } as const;

function toOrder(n: NOrder): Order {
  return {
    provider: "nanswap",
    via: "ChangeNOW",
    providerOrderId: n.id,
    status: status(n.status ?? "waiting"),
    providerStatus: n.status ?? "waiting",
    depositAddress: n.payinAddress,
    ...(n.payinExtraId ? { depositMemo: n.payinExtraId } : {}),
    amountIn: trim(Number(n.expectedAmountFrom)),
    expectedOut: trim(Number(n.expectedAmountTo)),
    ...(n.amountTo ? { actualOut: trim(Number(n.amountTo)) } : {}),
    payoutAddress: n.payoutAddress,
    ...(n.payinHash ? { depositTxId: n.payinHash } : {}),
    ...(n.payoutHash ? { payoutTxId: n.payoutHash } : {}),
    track: { id: n.id },
    // Only the link Nanswap sends. We do not guess its page for an order.
    ...(n.fullLink ? { trackUrl: n.fullLink } : {}),
  };
}

/**
 * Nanswap's words, from its get-order docs (https://documenter.getpostman.com/view/10524662/2s7YYu63Wr):
 * waiting, exchanging, sending, completed, error.
 */
export function status(s: string): OrderStatus {
  switch (s) {
    case "waiting": return "waiting_deposit";
    case "exchanging": case "sending": return "exchanging";
    case "completed": return "done";
    case "error": return "failed";
    // A word the docs do not name: ask the person to look at the company's page. The order is read again.
    default: return "action_required";
  }
}
