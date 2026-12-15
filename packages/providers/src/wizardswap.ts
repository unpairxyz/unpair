import { FACTS, type Quote } from "@unpair/core";
import { ProviderError, endpoint, getJson, stamp, trim, type Order, type OrderRequest, type OrderStatus, type Provider, type QuoteRequest } from "./types.js";

const BASE = "https://www.wizardswap.io/api";

/** WizardSwap pairs every coin with XMR; these are the ones we price. */
const TICKER: Record<string, string> = { xmr: "xmr", btc: "btc", ltc: "ltc", zec: "zec", eth: "eth", doge: "doge", bch: "bch" };

interface WEx {
  id: string; status: string; amount_from?: string | null; expected_amount?: string | null; amount_to?: string | null;
  address_from?: string | null; address_to?: string | null; extra_id_from?: string | null; tx_from?: string | null; tx_to?: string | null;
  currencies?: { symbol: string; validation_address?: string | null }[]; error?: string; message?: string;
}

/**
 * WizardSwap, floating rate. No key for quotes or orders. Its API creates an
 * order even for a wrong address, so we check the address against its own
 * pattern first and refuse an order that comes back without a deposit address.
 */
export function wizardswap(): Provider {
  const p: Provider = {
    id: "wizardswap",
    facts: FACTS.wizardswap,
    supports: (from, to) => from.id in TICKER && to.id in TICKER && (from.id === "xmr" || to.id === "xmr"),
    async quote(req: QuoteRequest): Promise<Quote[]> {
      const f = TICKER[req.from.id];
      const t = TICKER[req.to.id];
      if (!f || !t) return [];
      const r = await getJson<{ estimated_amount?: string; error?: string; message?: string }>(`${BASE}/estimate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ currency_from: f, currency_to: t, amount_from: req.amountIn }) });
      if (r.status !== 200) throw new ProviderError("wizardswap", `estimate ${r.status}: ${r.body?.error ?? r.body?.message ?? ""}`, r.status);
      const fetchedAt = stamp();
      const out = Number(r.body.estimated_amount);
      if (!(out > 0)) {
        const msg = r.body?.error ?? r.body?.message ?? "";
        if (msg) throw new ProviderError("wizardswap", msg);
        return [];
      }
      return [{
        routeId: "wizardswap",
        provider: "wizardswap",
        from: req.from,
        to: req.to,
        amountIn: req.amountIn,
        amountOut: trim(out),
        etaMinutes: 30,
        sourceEndpoint: endpoint("POST", `${BASE}/estimate`),
        fetchedAt,
        rateType: "float",
        ref: { from: f, to: t },
        facts: FACTS.wizardswap,
        notes: ["Send the deposit within 15 minutes."],
      }];
    },
    async createOrder(req: OrderRequest): Promise<Order> {
      const q = req.quote;
      const to = String(q.ref["to"]);
      const pattern = await addressPattern(to);
      if (pattern && !pattern.test(req.payoutAddress)) throw new ProviderError("wizardswap", `that is not a valid ${q.to.symbol} address`);
      const body: Record<string, string> = { currency_from: String(q.ref["from"]), currency_to: to, amount_from: q.amountIn, address_to: req.payoutAddress };
      if (req.refundAddress) body["refund_address"] = req.refundAddress;
      if (req.payoutMemo) body["extra_id_to"] = req.payoutMemo;
      const r = await getJson<WEx>(`${BASE}/exchange`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), timeoutMs: 30_000, queue: false });
      if (r.status !== 200 || !r.body.id) throw new ProviderError("wizardswap", `exchange ${r.status}: ${r.body?.error ?? r.body?.message ?? ""}`, r.status);
      if (!r.body.address_from || r.body.address_to !== req.payoutAddress) throw new ProviderError("wizardswap", "order came back without a deposit address or with a different payout address");
      return toOrder(r.body);
    },
    async order(track): Promise<Order> {
      // WizardSwap's "Retrieve exchange" is a POST to /exchange with the id alone (its API page, updated 2026-10-23).
      // A GET with the id in the path answers 200 with "Check API documentation for recent changes", not the order.
      // With no coins and no address in the body, this call cannot make an order. An error, or another order's
      // answer, is thrown, so the last state is kept and the failure shows.
      const id = track["id"] ?? "";
      if (!id) throw new ProviderError("wizardswap", "no order id");
      const r = await getJson<WEx>(`${BASE}/exchange`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }), queue: false });
      if (r.status !== 200 || r.body?.id !== id) throw new ProviderError("wizardswap", `exchange ${r.status}: ${r.body?.error ?? r.body?.message ?? "not the order asked for"}`, r.status);
      return toOrder(r.body);
    },
  };
  return p;
}

/** The address pattern WizardSwap publishes for a coin. Its patterns are written for PHP, so a bad one is skipped. */
async function addressPattern(symbol: string): Promise<RegExp | undefined> {
  const r = await getJson<{ validation_address?: string | null }>(`${BASE}/currency/${encodeURIComponent(symbol)}`);
  const src = r.status === 200 ? r.body?.validation_address : undefined;
  if (!src) return undefined;
  try {
    // The patterns arrive with doubled backslashes, \\d where \d is meant.
    return new RegExp(src.replace(/\\\\/g, "\\"));
  } catch {
    return undefined;
  }
}

/**
 * The deposit that arrived. WizardSwap's API page (https://www.wizardswap.io/api, "Retrieve exchange") says amount_from
 * is the "Amount in the base currency that exactly was sent by the user", and expected_amount the amount asked for. It
 * is read only once a deposit is seen (a status past "waiting", or tx_from), so an echo of the amount asked for on a
 * new order is not taken as a deposit. The amount sent is not given: amount_to is the "Expected amount in quote
 * currency that the user will receive", so it is never read as `actualOut`.
 */
function received(w: WEx): string | undefined {
  if (w.status === "waiting" && !w.tx_from) return undefined;
  const n = Number(w.amount_from);
  return Number.isFinite(n) && n > 0 ? trim(n) : undefined;
}

function toOrder(w: WEx): Order {
  const got = received(w);
  return {
    provider: "wizardswap",
    providerOrderId: w.id,
    status: status(w.status),
    providerStatus: w.status,
    depositAddress: w.address_from ?? "",
    ...(w.extra_id_from ? { depositMemo: w.extra_id_from } : {}),
    amountIn: trim(Number(w.expected_amount ?? w.amount_from ?? 0)),
    expectedOut: trim(Number(w.amount_to ?? 0)),
    ...(got ? { receivedIn: got } : {}),
    payoutAddress: w.address_to ?? "",
    ...(w.tx_from ? { depositTxId: w.tx_from } : {}),
    ...(w.tx_to ? { payoutTxId: w.tx_to } : {}),
    track: { id: w.id },
    trackUrl: `https://www.wizardswap.io/id=${encodeURIComponent(w.id)}`,
  };
}

/**
 * WizardSwap's words, from its API docs (https://www.wizardswap.io/api): waiting, confirming, exchanging, sending,
 * finished, failed, refunded, verifying. The docs name no word for an order that timed out.
 */
export function status(s: string): OrderStatus {
  switch (s) {
    case "waiting": return "waiting_deposit";
    case "confirming": return "confirming";
    case "exchanging": case "sending": return "exchanging";
    case "finished": return "done";
    case "failed": return "failed";
    case "refunded": return "refunded";
    case "verifying": return "action_required";
    // A word the docs do not name: ask the person to look at the company's page. The order is read again.
    default: return "action_required";
  }
}
