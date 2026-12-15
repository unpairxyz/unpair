import { FACTS, type Asset, type Quote } from "@unpair/core";
import { ProviderError, endpoint, getJson, probePost, stamp, trim, type Order, type OrderRequest, type OrderStatus, type Provider, type QuoteRequest } from "./types.js";

const V2 = "https://api.changenow.io/v2";

/**
 * ChangeNOW v2 ticker and network for each asset. Each pair checked against GET /v2/exchange/currencies on 2026-12-10.
 * usdt on "op" is USDT0 (0x01bf...), usdt on "arbitrum" is 0xFd08..., the same contracts as our assets.
 */
const TICKER: Record<string, { ticker: string; network: string }> = {
  xmr: { ticker: "xmr", network: "xmr" }, btc: { ticker: "btc", network: "btc" }, ltc: { ticker: "ltc", network: "ltc" }, zec: { ticker: "zec", network: "zec" },
  eth: { ticker: "eth", network: "eth" }, sol: { ticker: "sol", network: "sol" }, bnb: { ticker: "bnb", network: "bsc" },
  "usdc-eth": { ticker: "usdc", network: "eth" }, "usdc-base": { ticker: "usdc", network: "base" }, "usdc-arb": { ticker: "usdc", network: "arbitrum" }, "usdc-sol": { ticker: "usdc", network: "sol" },
  "usdt-eth": { ticker: "usdt", network: "eth" }, "usdt-tron": { ticker: "usdt", network: "trx" }, "usdt-sol": { ticker: "usdt", network: "sol" },
  "eth-base": { ticker: "eth", network: "base" }, "eth-arb": { ticker: "eth", network: "arbitrum" }, "eth-op": { ticker: "eth", network: "op" },
  "usdc-bsc": { ticker: "usdc", network: "bsc" }, "usdc-pol": { ticker: "usdc", network: "matic" }, "usdc-op": { ticker: "usdc", network: "op" }, "usdc-avax": { ticker: "usdc", network: "avaxc" },
  "usdt-bsc": { ticker: "usdt", network: "bsc" }, "usdt-pol": { ticker: "usdt", network: "matic" }, "usdt-arb": { ticker: "usdt", network: "arbitrum" }, "usdt-op": { ticker: "usdt", network: "op" }, "usdt-avax": { ticker: "usdt", network: "avaxc" },
  "dai-eth": { ticker: "dai", network: "eth" }, pol: { ticker: "matic", network: "matic" }, avax: { ticker: "avax", network: "cchain" },
  trx: { ticker: "trx", network: "trx" }, doge: { ticker: "doge", network: "doge" }, xrp: { ticker: "xrp", network: "xrp" }, ton: { ticker: "ton", network: "ton" },
  ada: { ticker: "ada", network: "ada" }, bch: { ticker: "bch", network: "bch" },
};

/** Without a key only the v1 public estimate works, and only for coins with a plain ticker. */
const V1_ONLY = new Set(["xmr", "btc", "ltc", "zec", "eth", "sol", "trx", "doge", "xrp", "ton", "ada", "bch"]);

interface CTx {
  id?: string; status?: string; fromAmount?: number | null; toAmount?: number | null; expectedAmountFrom?: number | null; expectedAmountTo?: number | null;
  amountFrom?: number | null; amountTo?: number | null; payinAddress?: string; payinExtraId?: string | null; payoutAddress?: string;
  validUntil?: string | null; payinHash?: string | null; payoutHash?: string | null; error?: string; message?: string;
}

/**
 * ChangeNOW, floating rate. Without a key: the v1 public estimate, and the trade is finished on changenow.io. With a
 * partner key (header x-changenow-api-key): v2 quotes with both networks, and orders are created here. We add no
 * partner fee: no affiliate parameter is sent.
 */
export function changenow(apiKey: string | undefined): Provider {
  const headers: Record<string, string> = apiKey ? { "content-type": "application/json", accept: "application/json", "x-changenow-api-key": apiKey } : {};
  const p: Provider = {
    id: "changenow",
    facts: apiKey ? { ...FACTS.changenow, execution: "here", directConnection: false, dataToProvider: ["addresses", "amounts"] } : FACTS.changenow,
    supports: (from, to) => (apiKey ? from.id in TICKER && to.id in TICKER : V1_ONLY.has(from.id) && V1_ONLY.has(to.id)),
    async quote(req: QuoteRequest): Promise<Quote[]> {
      const f = TICKER[req.from.id];
      const t = TICKER[req.to.id];
      if (!f || !t) return [];
      let out: number;
      let eta: number | null = null;
      let url: string;
      if (apiKey) {
        // Both networks every time: without them v2 answered 401 "Unauthorized" in a live check with our key.
        const q = new URLSearchParams({ fromCurrency: f.ticker, fromNetwork: f.network, toCurrency: t.ticker, toNetwork: t.network, fromAmount: req.amountIn, flow: "standard" });
        url = `${V2}/exchange/estimated-amount?${q}`;
        const r = await getJson<{ toAmount?: number; transactionSpeedForecast?: string; warningMessage?: string | null; message?: string }>(url, { headers: { "x-changenow-api-key": apiKey } });
        if (r.status === 400) return [];
        if (r.status !== 200) throw new ProviderError("changenow", `estimate ${r.status}: ${r.body?.message ?? ""}`, r.status);
        if (!r.body.toAmount) return [];
        out = r.body.toAmount;
        eta = speed(r.body.transactionSpeedForecast);
      } else {
        url = `https://api.changenow.io/v1/exchange-amount/${encodeURIComponent(req.amountIn)}/${f.ticker}_${t.ticker}`;
        const r = await getJson<{ estimatedAmount?: number; transactionSpeedForecast?: string; error?: string; message?: string }>(url);
        if (r.status === 400 || r.body?.error) return [];
        if (r.status !== 200) throw new ProviderError("changenow", `estimate ${r.status}: ${r.body?.message ?? ""}`, r.status);
        if (!r.body.estimatedAmount) return [];
        out = r.body.estimatedAmount;
        eta = speed(r.body.transactionSpeedForecast);
      }
      const fetchedAt = stamp();
      const link = `https://changenow.io/?from=${f.ticker}&to=${t.ticker}&amount=${encodeURIComponent(req.amountIn)}`;
      return [{
        routeId: "changenow",
        provider: "changenow",
        from: req.from,
        to: req.to,
        amountIn: req.amountIn,
        amountOut: trim(out),
        etaMinutes: eta,
        sourceEndpoint: endpoint("GET", url),
        fetchedAt,
        rateType: "float",
        ref: apiKey ? { fromCurrency: f.ticker, fromNetwork: f.network, toCurrency: t.ticker, toNetwork: t.network } : { url: link },
        facts: p.facts,
        notes: [],
      }];
    },
  };
  if (apiKey) {
    p.createOrder = async (req: OrderRequest): Promise<Order> => {
      const q = req.quote;
      const body: Record<string, string> = {
        fromCurrency: String(q.ref["fromCurrency"]), toCurrency: String(q.ref["toCurrency"]), fromNetwork: String(q.ref["fromNetwork"]), toNetwork: String(q.ref["toNetwork"]),
        fromAmount: q.amountIn, address: req.payoutAddress, flow: "standard", type: "direct",
      };
      if (req.payoutMemo) body["extraId"] = req.payoutMemo;
      if (req.refundAddress) body["refundAddress"] = req.refundAddress;
      // No x-forwarded-for: ChangeNOW's docs show it for the user's IP address, and we do not send that.
      const r = await getJson<CTx>(`${V2}/exchange`, { method: "POST", headers, body: JSON.stringify(body), timeoutMs: 30_000, queue: false });
      if ((r.status !== 200 && r.status !== 201) || typeof r.body !== "object" || !r.body?.id) throw refused(r.status, r.body);
      if (!sameAddress(r.body.payoutAddress, req.payoutAddress)) throw new ProviderError("changenow", "order came back with a different payout address");
      if (!r.body.payinAddress) throw new ProviderError("changenow", "order came back with no deposit address");
      return toOrder(r.body, { id: r.body.id, amountIn: q.amountIn, expectedOut: q.amountOut, payout: req.payoutAddress });
    };
    // Amount 0 and no payout address, with our key: an order with no payout address cannot exist, and 0 is under
    // every minimum. A refused key (401) or a firewall page is down.
    p.probeOrder = () => probePost(`${V2}/exchange`, CHANGENOW_PROBE, { "x-changenow-api-key": apiKey });
    p.order = async (track): Promise<Order> => {
      const id = track["id"] ?? "";
      const r = await getJson<CTx>(`${V2}/exchange/by-id?${new URLSearchParams({ id })}`, { headers, queue: false });
      if (r.status !== 200 || typeof r.body !== "object" || !r.body) throw new ProviderError("changenow", `by-id ${r.status}: ${typeof r.body === "object" ? r.body?.message ?? r.body?.error ?? "" : ""}`, r.status);
      return toOrder(r.body, track);
    };
  }
  return p;
}

/** The body of the ChangeNOW probe. It can never make an order: the amount is 0 and there is no payout address. */
export const CHANGENOW_PROBE = {
  fromCurrency: "xmr", toCurrency: "btc", fromNetwork: "xmr", toNetwork: "btc", fromAmount: "0", address: "", flow: "standard", type: "direct",
} as const;

/** EVM addresses can come back in another letter case. Others must match exactly. */
function sameAddress(got: string | undefined, sent: string): boolean {
  if (typeof got !== "string") return false;
  return sent.startsWith("0x") ? got.toLowerCase() === sent.toLowerCase() : got === sent;
}

/** ChangeNOW's refusal of an order. Errors are {error, message}. An address it refuses is shown at that field. */
export function refused(status: number, body: unknown): ProviderError {
  if (typeof body === "string") {
    const title = /<title>([^<]{1,80})<\/title>/i.exec(body)?.[1]?.trim();
    return new ProviderError("changenow", `ChangeNOW did not take the order (HTTP ${status}${title ? `, "${title}"` : ""}). Pick another route.`, status);
  }
  const b = (body ?? {}) as { error?: string; message?: string };
  const why = [b.error, b.message].filter((x) => typeof x === "string" && x).join(": ");
  const text = `${b.error ?? ""} ${b.message ?? ""}`;
  const field = status >= 400 && status < 500 && /address/i.test(text) ? (/refund/i.test(text) ? "refund" : "payout") : undefined;
  return new ProviderError("changenow", why ? `exchange ${status}: ${why}` : `ChangeNOW did not take the order (HTTP ${status}) and gave no reason. Pick another route.`, status, field);
}

const num = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : undefined);

/** `track` keeps what the status answer can leave out (it gives null amounts in some states). */
function toOrder(x: CTx, track: Record<string, string>): Order {
  const id = x.id ?? track["id"] ?? "";
  const st = x.status ?? "new";
  const amountIn = num(x.amountFrom) ?? num(x.expectedAmountFrom) ?? num(x.fromAmount);
  const expected = num(x.expectedAmountTo) ?? num(x.toAmount);
  const actual = st === "finished" ? num(x.amountTo) : undefined;
  // amountFrom is the deposit that arrived (expectedAmountFrom is the amount asked for). Null until it arrives.
  const received = num(x.amountFrom);
  return {
    provider: "changenow",
    providerOrderId: id,
    status: status(st),
    providerStatus: st,
    depositAddress: x.payinAddress ?? "",
    ...(x.payinExtraId ? { depositMemo: x.payinExtraId } : {}),
    amountIn: amountIn !== undefined ? trim(amountIn) : track["amountIn"] ?? "",
    expectedOut: expected !== undefined ? trim(expected) : track["expectedOut"] ?? "",
    ...(actual !== undefined ? { actualOut: trim(actual) } : {}),
    ...(received !== undefined ? { receivedIn: trim(received) } : {}),
    payoutAddress: x.payoutAddress ?? track["payout"] ?? "",
    ...(x.validUntil ? { expiresAt: x.validUntil } : {}),
    ...(x.payinHash ? { depositTxId: x.payinHash } : {}),
    ...(x.payoutHash ? { payoutTxId: x.payoutHash } : {}),
    track: { id, ...(track["amountIn"] ? { amountIn: track["amountIn"] } : {}), ...(track["expectedOut"] ? { expectedOut: track["expectedOut"] } : {}), ...(track["payout"] ? { payout: track["payout"] } : {}) },
    trackUrl: `https://changenow.io/exchange/txs/${encodeURIComponent(id)}`,
  };
}

/**
 * ChangeNOW's words, from its API docs (https://documenter.getpostman.com/view/8180765/SVfTPnM8): new, waiting,
 * confirming, exchanging, sending, finished, failed, refunded, verifying, expired. Some of its lists leave out
 * "expired", so a list there is not a promise that no other word comes.
 */
export function status(s: string): OrderStatus {
  switch (s) {
    case "new": case "waiting": return "waiting_deposit";
    case "confirming": return "confirming";
    case "exchanging": case "sending": return "exchanging";
    case "finished": return "done";
    case "failed": return "failed";
    case "refunded": return "refunded";
    case "verifying": return "action_required";
    case "expired": return "expired";
    // A word the docs do not name: ask the person to look at the company's page. The order is read again.
    default: return "action_required";
  }
}

/** "10-60" means 10 to 60 minutes; take the low end plus a third of the range. */
export function speed(s: string | undefined): number | null {
  if (!s) return null;
  const m = /^(\d+)(?:-(\d+))?$/.exec(s.trim());
  if (!m) return null;
  const lo = Number(m[1]);
  const hi = m[2] ? Number(m[2]) : lo;
  return Math.round(lo + (hi - lo) / 3);
}

export type { Asset };
