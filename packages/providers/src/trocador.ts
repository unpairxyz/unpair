import { FACTS, type Asset, type KycLevel, type Quote, type RouteFacts } from "@unpair/core";
import { ProviderError, cached, endpoint, getJson, stamp, trim, type Order, type OrderRequest, type OrderStatus, type Provider, type QuoteRequest } from "./types.js";

const BASE = "https://api.trocador.app";

/** Trocador network names to try for each chain, in order. Natives use "Mainnet". */
const NETWORKS: Record<Asset["chain"], string[]> = {
  monero: ["Mainnet"], bitcoin: ["Mainnet"], litecoin: ["Mainnet"], zcash: ["Mainnet"],
  ethereum: ["ERC20", "Mainnet"], base: ["Base"], arbitrum: ["Arbitrum", "ARB"], solana: ["Solana", "SPL", "Mainnet"], tron: ["TRC20"], bsc: ["BEP20", "BSC", "Mainnet"],
  // Trocador's coin list needs a key, so the names on these chains are not read yet. Only a chain's own coin is
  // tried, as "Mainnet" (see NATIVE_ONLY). AVAX is left out: its "Mainnet" can be the X-Chain.
  optimism: [], polygon: [], avalanche: [], dogecoin: [], xrp: [], ton: [], cardano: [], bitcoincash: [],
};
/** Coins on their own chain that Trocador lists as "Mainnet". A token never falls back to this. */
const NATIVE_ONLY: Record<string, string> = { trx: "Mainnet", pol: "Mainnet", doge: "Mainnet", xrp: "Mainnet", ton: "Mainnet", ada: "Mainnet", bch: "Mainnet" };

interface TCoin { name: string; ticker: string; network: string; memo?: boolean | string; minimum?: number; maximum?: number }
interface TQuote { provider: string; amount_to: string | number; eta?: number | string; kycrating?: string; logpolicy?: string; fixed?: string | boolean; waste?: string | number }
interface TRate { trade_id?: string; quotes?: { quotes?: TQuote[] }; error?: string; message?: string }
interface TTrade {
  trade_id: string; provider: string; status: string; amount_from: number | string; amount_to: number | string;
  address_provider: string; address_provider_memo?: string | null; address_user: string; id_provider?: string;
  details?: { hashout?: string | null; expiresAt?: string | null } | null; error?: string; message?: string;
}

/** Trocador's KYC grades, from its docs: A never asks, B rarely, C may hold funds and ask, D may hold until you verify. */
const GRADE: Record<string, { kyc: KycLevel; canHold: boolean; text: string }> = {
  A: { kyc: 1, canHold: true, text: "Trocador grades this exchange A: it does not ask for identity." },
  B: { kyc: 2, canHold: true, text: "Trocador grades this exchange B: it asks for identity only in rare compliance cases." },
  C: { kyc: 3, canHold: true, text: "Trocador grades this exchange C: it can hold a deposit and ask for identity." },
  D: { kyc: 3, canHold: true, text: "Trocador grades this exchange D: it can hold a deposit until you prove your identity." },
};

/**
 * Trocador, the aggregator: one call prices about thirty exchanges, each
 * graded by Trocador for KYC. Needs a partner key. Markup stays 0, so the
 * user sees Trocador's own rates; Trocador pays the partner from its share.
 */
export function trocador(apiKey: string, minKyc: "A" | "B" | "C" | "D" = "C"): Provider {
  const headers = { "API-Key": apiKey, accept: "application/json" };

  const coins = cached(24 * 3600_000, async () => {
    const r = await getJson<TCoin[] | { error?: string }>(`${BASE}/coins`, { headers, timeoutMs: 30_000 });
    if (r.status !== 200 || !Array.isArray(r.body)) throw new ProviderError("trocador", `coins ${r.status}`, r.status);
    return r.body;
  });

  async function coin(a: Asset): Promise<TCoin | undefined> {
    const list = (await coins()).filter((c) => c.ticker.toLowerCase() === a.symbol.toLowerCase());
    for (const n of NATIVE_ONLY[a.id] ? [NATIVE_ONLY[a.id]!] : NETWORKS[a.chain]) {
      const hit = list.find((c) => c.network.toLowerCase() === n.toLowerCase());
      if (hit) return hit;
    }
    return undefined;
  }

  const p: Provider = {
    id: "trocador",
    facts: FACTS.trocador,
    supports: (from, to) => from.id === "xmr" || to.id === "xmr",
    async quote(req: QuoteRequest): Promise<Quote[]> {
      const [f, t] = await Promise.all([coin(req.from), coin(req.to)]);
      if (!f || !t) return [];
      const q = new URLSearchParams({ ticker_from: f.ticker, network_from: f.network, ticker_to: t.ticker, network_to: t.network, amount_from: req.amountIn, min_kycrating: minKyc, markup: "0" });
      const url = `${BASE}/new_rate?${q}`;
      const r = await getJson<TRate>(url, { headers, timeoutMs: 40_000 });
      const fetchedAt = stamp();
      if (r.status !== 200) throw new ProviderError("trocador", `new_rate ${r.status}: ${r.body?.error ?? r.body?.message ?? ""}`, r.status);
      if (r.body.error) {
        if (/min|max/i.test(r.body.error)) throw new ProviderError("trocador", r.body.error);
        return [];
      }
      const id = r.body.trade_id;
      if (!id) return [];
      return (r.body.quotes?.quotes ?? []).filter((x) => Number(x.amount_to) > 0).map((x) => {
        const fixed = x.fixed === true || String(x.fixed).toLowerCase() === "true";
        const g = GRADE[(x.kycrating ?? "").toUpperCase()];
        const facts: RouteFacts = {
          ...FACTS.trocador,
          holders: [x.provider],
          rate: fixed ? "fixed" : "floating",
          ...(g ? { kyc: g.kyc, canHold: g.canHold, kycNote: `No account. ${g.text} The grade is not a fixed rule: any exchange can hold a deposit.` } : {}),
        };
        const eta = Number(x.eta);
        return {
          routeId: `trocador:${x.provider}`,
          provider: "trocador" as const,
          via: x.provider,
          from: req.from,
          to: req.to,
          amountIn: req.amountIn,
          amountOut: trim(Number(x.amount_to)),
          etaMinutes: Number.isFinite(eta) && eta > 0 ? Math.round(eta) : null,
          sourceEndpoint: endpoint("GET", url),
          fetchedAt,
          rateType: fixed ? ("fixed" as const) : ("float" as const),
          ref: { tradeId: id, provider: x.provider, fixed: fixed ? "True" : "False", tickerFrom: f.ticker, networkFrom: f.network, tickerTo: t.ticker, networkTo: t.network, memoTo: t.memo === true || String(t.memo).toLowerCase() === "true" ? "1" : "0" },
          facts,
          notes: x.logpolicy ? [`Trocador's log grade for ${x.provider}: ${x.logpolicy.toUpperCase()}.`] : [],
        };
      });
    },
    async createOrder(req: OrderRequest): Promise<Order> {
      const q = req.quote;
      const params: Record<string, string> = {
        id: String(q.ref["tradeId"]), provider: String(q.ref["provider"]), fixed: String(q.ref["fixed"]),
        ticker_from: String(q.ref["tickerFrom"]), network_from: String(q.ref["networkFrom"]), ticker_to: String(q.ref["tickerTo"]), network_to: String(q.ref["networkTo"]),
        amount_from: q.amountIn, address: req.payoutAddress, markup: "0",
      };
      if (req.payoutMemo || q.ref["memoTo"] === "1") params["address_memo"] = req.payoutMemo ?? "0";
      if (req.refundAddress) params["refund"] = req.refundAddress;
      const r = await getJson<TTrade>(`${BASE}/new_trade?${new URLSearchParams(params)}`, { headers, timeoutMs: 60_000, queue: false });
      if (r.status !== 200 || r.body.error) throw new ProviderError("trocador", `new_trade ${r.status}: ${r.body?.error ?? r.body?.message ?? ""}`, r.status);
      if (r.body.address_user !== req.payoutAddress) throw new ProviderError("trocador", "order came back with a different payout address");
      return toOrder(r.body);
    },
    async order(track): Promise<Order> {
      const r = await getJson<TTrade | TTrade[]>(`${BASE}/trade?id=${encodeURIComponent(track["id"] ?? "")}`, { headers, queue: false });
      const t = Array.isArray(r.body) ? r.body[0] : r.body;
      if (r.status !== 200 || !t || t.error) throw new ProviderError("trocador", `trade ${r.status}`, r.status);
      return toOrder(t);
    },
  };
  return p;
}

function toOrder(t: TTrade): Order {
  return {
    provider: "trocador",
    via: t.provider,
    providerOrderId: t.trade_id,
    status: status(t.status),
    providerStatus: t.status,
    depositAddress: t.address_provider,
    ...(t.address_provider_memo && t.address_provider_memo !== "0" ? { depositMemo: t.address_provider_memo } : {}),
    amountIn: trim(Number(t.amount_from)),
    expectedOut: trim(Number(t.amount_to)),
    payoutAddress: t.address_user,
    ...(t.details?.expiresAt ? { expiresAt: t.details.expiresAt } : {}),
    ...(t.details?.hashout ? { payoutTxId: t.details.hashout } : {}),
    track: { id: t.trade_id },
  };
}

/**
 * Trocador's words. Its API docs (https://trocador.app/en/docs/) give no list; its AnonPay docs
 * (https://trocador.app/anonpaydocumentation) name anonpaynew, waiting, confirming, sending, finished, paid partially,
 * failed, expired, halted and refunded. new, exchanging and error come from its swaps.
 */
export function status(s: string): OrderStatus {
  switch (s) {
    case "new": case "anonpaynew": case "waiting": return "waiting_deposit";
    case "confirming": return "confirming";
    case "exchanging": case "sending": return "exchanging";
    case "finished": return "done";
    case "expired": return "expired";
    case "refunded": return "refunded";
    // "paid partially": a payout went out, but less than asked. "halted": the docs say to contact support.
    case "paid partially": case "halted": return "action_required";
    case "failed": case "error": return "failed";
    // A word the docs do not name: ask the person to look at the company's page. The order is read again.
    default: return "action_required";
  }
}
