import { FACTS, type Quote } from "@unpair/core";
import { ProviderError, endpoint, firewallPage, firewallText, getJson, probePost, stamp, trim, type Order, type OrderRequest, type OrderStatus, type Provider, type QuoteRequest } from "./types.js";

/** The API host in the Godex docs. Every call sends the key (header public-key), as the docs ask. */
const BASE = "https://api.godex.io/api/v1";

/** Godex coin and network codes, from GET /api/v1/coins. Godex lists no Solana. */
const CODE: Record<string, { coin: string; network: string }> = {
  xmr: { coin: "XMR", network: "XMR" }, btc: { coin: "BTC", network: "BTC" }, ltc: { coin: "LTC", network: "LTC" }, zec: { coin: "ZEC", network: "ZEC" },
  eth: { coin: "ETH", network: "ETH" }, bnb: { coin: "BNB", network: "BSC" },
  "usdc-eth": { coin: "USDC", network: "ETH" }, "usdc-base": { coin: "USDC", network: "BASE" }, "usdc-arb": { coin: "USDC", network: "ARBITRUM" }, "usdc-sol": { coin: "USDC", network: "SOL" },
  "usdt-eth": { coin: "USDT", network: "ETH" }, "usdt-tron": { coin: "USDT", network: "TRX" }, "usdt-sol": { coin: "USDT", network: "SOL" },
  "eth-base": { coin: "ETH", network: "BASE" }, "eth-arb": { coin: "ETH", network: "ARBITRUM" }, "eth-op": { coin: "ETH", network: "OPTIMISM" },
  "usdc-bsc": { coin: "USDC", network: "BSC" }, "usdc-pol": { coin: "USDC", network: "MATIC" }, "usdc-op": { coin: "USDC", network: "OPTIMISM" }, "usdc-avax": { coin: "USDC", network: "AVAXC" },
  "usdt-bsc": { coin: "USDT", network: "BSC" }, "usdt-pol": { coin: "USDT", network: "MATIC" }, "usdt-arb": { coin: "USDT", network: "ARBITRUM" }, "usdt-op": { coin: "USDT", network: "OPTIMISM" }, "usdt-avax": { coin: "USDT", network: "AVAXC" },
  "dai-eth": { coin: "DAI", network: "ETH" }, pol: { coin: "POL", network: "MATIC" }, avax: { coin: "AVAX", network: "AVAXC" }, trx: { coin: "TRX", network: "TRX" },
  doge: { coin: "DOGE", network: "DOGE" }, xrp: { coin: "XRP", network: "XRP" }, ton: { coin: "TON", network: "TON" }, ada: { coin: "ADA", network: "ADA" }, bch: { coin: "BCH", network: "BCH" },
};

interface GInfo { min_amount?: string; max_amount?: string; amount?: string; rate?: string; withdrawal_fee?: string; rate_expired_at?: string; error?: string; message?: string }
interface GTx { transaction_id: string; status: string; deposit: string; deposit_extra_id?: string | null; withdrawal: string; deposit_amount: string | number; withdrawal_amount: string | number; hash_in?: string | null; hash_out?: string | null; error?: string; message?: string;
  /** From Godex's API docs: the deposit that arrived, and the amount sent for it at the same rate. "0" until known. */
  real_deposit_amount?: string | number | null; real_withdrawal_amount?: string | number | null }

/**
 * Godex, fixed rate. Quotes need no key. With a partner key (header
 * public-key) orders are created here; without one the trade is finished on godex.io.
 */
export function godex(apiKey?: string): Provider {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json", ...(apiKey ? { "public-key": apiKey } : {}) };
  const p: Provider = {
    id: "godex",
    facts: apiKey ? { ...FACTS.godex, execution: "here", directConnection: false, dataToProvider: ["addresses", "amounts"] } : FACTS.godex,
    supports: (from, to) => from.id in CODE && to.id in CODE && (from.id === "xmr" || to.id === "xmr"),
    async quote(req: QuoteRequest): Promise<Quote[]> {
      const f = CODE[req.from.id];
      const t = CODE[req.to.id];
      if (!f || !t) return [];
      const body = { from: f.coin, to: t.coin, amount: Number(req.amountIn), coin_from_network: f.network, coin_to_network: t.network };
      const r = await getJson<GInfo>(`${BASE}/info`, { method: "POST", headers, body: JSON.stringify(body) });
      if (r.status === 400 || r.status === 404 || r.status === 422) return [];
      if (r.status !== 200 || typeof r.body !== "object") throw new ProviderError("godex", `info ${r.status}: ${why(r)}`, r.status);
      const fetchedAt = stamp();
      const out = Number(r.body.amount);
      const until = Number(r.body.rate_expired_at);
      const min = Number(r.body.min_amount);
      const max = Number(r.body.max_amount);
      if (!(out > 0)) {
        if (min > 0 && Number(req.amountIn) < min) throw new ProviderError("godex", `minimum ${trim(min, 6)} ${req.from.symbol}`);
        if (max > 0 && Number(req.amountIn) > max) throw new ProviderError("godex", `maximum ${trim(max, 6)} ${req.from.symbol}`);
        return [];
      }
      const notes: string[] = [];
      if (Number(r.body.withdrawal_fee) > 0) notes.push(`Payout fee ${trim(Number(r.body.withdrawal_fee), 8)} ${req.to.symbol}, already in the price.`);
      notes.push("Send the exact amount, or it is refunded.");
      return [{
        routeId: "godex",
        provider: "godex",
        from: req.from,
        to: req.to,
        amountIn: req.amountIn,
        amountOut: trim(out),
        etaMinutes: 30,
        sourceEndpoint: endpoint("POST", `${BASE}/info`),
        fetchedAt,
        rateType: "fixed",
        ...(until > 1e9 ? { validUntil: new Date(until * 1000).toISOString() } : {}),
        ...(min > 0 ? { minIn: trim(min) } : {}),
        ...(max > 0 ? { maxIn: trim(max) } : {}),
        ref: apiKey ? { coinFrom: f.coin, networkFrom: f.network, coinTo: t.coin, networkTo: t.network } : { url: "https://godex.io/" },
        facts: p.facts,
        notes,
      }];
    },
  };
  if (apiKey) {
    p.createOrder = async (req: OrderRequest): Promise<Order> => {
      const q = req.quote;
      const body: Record<string, string | boolean> = {
        coin_from: String(q.ref["coinFrom"]), coin_to: String(q.ref["coinTo"]), coin_from_network: String(q.ref["networkFrom"]), coin_to_network: String(q.ref["networkTo"]),
        deposit_amount: q.amountIn, withdrawal: req.payoutAddress, withdrawal_extra_id: req.payoutMemo ?? "", float: false,
      };
      if (req.refundAddress) body["return"] = req.refundAddress;
      const r = await getJson<GTx>(`${BASE}/transaction`, { method: "POST", headers, body: JSON.stringify(body), timeoutMs: 30_000, queue: false });
      if ((r.status !== 200 && r.status !== 201) || typeof r.body !== "object" || !r.body.transaction_id) throw new ProviderError("godex", `transaction ${r.status}: ${why(r)}`, r.status);
      if (r.body.withdrawal !== req.payoutAddress) throw new ProviderError("godex", "order came back with a different payout address");
      if (!r.body.deposit) throw new ProviderError("godex", "order came back with no deposit address");
      return toOrder(r.body);
    };
    // Amount 0 and no payout address, with our key: an order with no payout address cannot exist, and 0 is under
    // every minimum. A firewall page or a refused key is down.
    p.probeOrder = () => probePost(`${BASE}/transaction`, GODEX_PROBE, headers);
    p.order = async (track): Promise<Order> => {
      const id = track["id"] ?? "";
      const r = await getJson<GTx>(`${BASE}/transaction/${encodeURIComponent(id)}`, { headers, queue: false });
      if (r.status !== 200 || typeof r.body !== "object") throw new ProviderError("godex", `transaction ${r.status}: ${why(r)}`, r.status);
      return toOrder(r.body);
    };
  }
  return p;
}

/** The body of the Godex probe. It can never make an order: the amount is 0 and there is no payout address. */
export const GODEX_PROBE = {
  coin_from: "XMR", coin_to: "BTC", coin_from_network: "XMR", coin_to_network: "BTC", deposit_amount: "0", withdrawal: "", withdrawal_extra_id: "", float: false,
} as const;

/** Why a call failed, in plain text: the company's own message, or that its firewall stopped the call. Never the page. */
function why(r: { status: number; body: unknown }): string {
  const wall = firewallPage(r.body);
  if (wall) return firewallText(r.status, wall);
  if (typeof r.body !== "object" || r.body === null) return "not JSON";
  const b = r.body as { message?: unknown; error?: unknown };
  return String(b.message ?? b.error ?? "");
}

function toOrder(x: GTx): Order {
  const real = (v: string | number | null | undefined): string | undefined => (v !== null && v !== undefined && Number(v) > 0 ? trim(Number(v)) : undefined);
  const received = real(x.real_deposit_amount);
  const sent = x.status === "success" ? real(x.real_withdrawal_amount) : undefined;
  return {
    provider: "godex",
    providerOrderId: x.transaction_id,
    status: status(x.status),
    providerStatus: x.status,
    depositAddress: x.deposit,
    ...(x.deposit_extra_id ? { depositMemo: x.deposit_extra_id } : {}),
    amountIn: trim(Number(x.deposit_amount)),
    expectedOut: trim(Number(x.withdrawal_amount)),
    ...(sent ? { actualOut: sent } : {}),
    ...(received ? { receivedIn: received } : {}),
    payoutAddress: x.withdrawal,
    ...(x.hash_in ? { depositTxId: x.hash_in } : {}),
    ...(x.hash_out ? { payoutTxId: x.hash_out } : {}),
    track: { id: x.transaction_id },
  };
}

/**
 * Godex's words, from its API docs (https://api.godex.io/api, "Transaction statuses"): wait, confirmation, confirmed,
 * exchanging, sending, sending_confirmation, success, overdue, error, refunded.
 */
export function status(s: string): OrderStatus {
  switch (s) {
    case "wait": return "waiting_deposit";
    case "confirmation": return "confirming";
    case "confirmed": case "exchanging": case "sending": case "sending_confirmation": return "exchanging";
    case "success": return "done";
    case "overdue": return "expired";
    case "refunded": return "refunded";
    case "error": return "failed";
    // A word the docs do not name: ask the person to look at the company's page. The order is read again.
    default: return "action_required";
  }
}
