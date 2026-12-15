import { FACTS, type Asset, type Quote } from "@unpair/core";
import { BudgetError, QuoteCache } from "./cache.js";
import { ProviderError, endpoint, getJson, probePost, stamp, trim, type Order, type OrderRequest, type OrderStatus, type Provider, type QuoteRequest, type UserContext } from "./types.js";

const BASE = "https://api-partner.houdiniswap.com/v2";

/**
 * Houdini's token id for each of our assets. Read from Houdini's /v2/tokens list (hasCex=true) on 2026-12-10, chain by
 * chain. A token matches by contract, never by symbol alone: Houdini names USDT0 "USDT0" on Polygon and "USD₮0" on
 * Arbitrum and Optimism. Native POL has Polygon's 0x...1010 address. Native TON is listed as "GRAM (prev. Toncoin)"
 * at TON's zero address. The ids are fixed here, so a price check never reads the token list. That list has its own
 * limit of ten reads a minute, and a bridged copy found by its symbol is a different coin.
 */
export const HOUDINI_IDS: Readonly<Record<string, string>> = {
  xmr: "6689b73ec90e45f3b3e5155c", btc: "6689b73ec90e45f3b3e51551", ltc: "6689b73ec90e45f3b3e5156c", zec: "690ba9bb4f53f5543ae2a1a4",
  eth: "6689b73ec90e45f3b3e51566", sol: "6689b73ec90e45f3b3e51558", bnb: "6689b73ec90e45f3b3e51552",
  "usdc-eth": "6689b73ec90e45f3b3e51554", "usdc-base": "6689b757c90e45f3b3e51805", "usdc-arb": "6689b73ec90e45f3b3e5159d",
  "usdc-sol": "6689b73ec90e45f3b3e5159e", "usdt-eth": "6689b73ec90e45f3b3e51553", "usdt-tron": "6689b73ec90e45f3b3e5155d",
  "usdt-sol": "6689b73ec90e45f3b3e5155e", "eth-base": "6689b73ec90e45f3b3e51590", "eth-arb": "6689b73ec90e45f3b3e51564",
  "eth-op": "6689b73ec90e45f3b3e51596", "usdc-bsc": "6689b73ec90e45f3b3e51592", "usdc-pol": "6689b73ec90e45f3b3e51593",
  "usdc-op": "6689b757c90e45f3b3e52153", "usdc-avax": "6689b73ec90e45f3b3e51555", "usdt-bsc": "6689b73ec90e45f3b3e5155f",
  "usdt-pol": "6689b73ec90e45f3b3e51569", "usdt-arb": "6689b73ec90e45f3b3e51568", "usdt-op": "68c2fbd475299a9ce98c661f",
  "usdt-avax": "6689b757c90e45f3b3e516f0", "dai-eth": "6689b73ec90e45f3b3e51557", pol: "68ad923642fffa9b0f9e71a5",
  avax: "6689b73ec90e45f3b3e51560", trx: "6689b73ec90e45f3b3e51588", doge: "6689b73ec90e45f3b3e51563",
  xrp: "6689b73ec90e45f3b3e5155b", ton: "6689b73ec90e45f3b3e5157f", ada: "6689b73ec90e45f3b3e5155a", bch: "66bef724d014f595026946af",
};

export interface HToken { id: string; symbol: string; address?: string | null; chain?: { shortName?: string } | string }
interface HQuote { quoteId: string; type: string; swap: string; swapName: string; amountIn: number; amountOut: number; min?: number; max?: number; duration?: number; validUntil?: string; requiresRefundAddress?: boolean }
interface HOrder { houdiniId: string; depositAddress: string; depositTag?: string; expires?: string; inAmount: number; outAmount: number; receiverAddress: string; status: number; statusLabel?: string; displayStatus?: string; swapName?: string; refundAddress?: string; hashUrl?: string; rerouted?: boolean }

export function houdini(key: string, secret: string, quotesPerHour = 20): Provider {
  // The free tier allows 20 quote requests an hour. A quote stays usable for about a minute,
  // so one answer serves everyone asking for the same trade in the next 45 seconds.
  const cache = new QuoteCache<HQuote[]>(45_000, quotesPerHour);
  const headers = (u: UserContext): Record<string, string> => ({
    Authorization: `${key}:${secret}`,
    "x-user-ip": u.ip,
    "x-user-agent": u.userAgent,
    "x-user-timezone": u.timezone,
    accept: "application/json",
  });
  // Houdini's API needs these headers on every call. Houdini told us it accepts our server's values in their place,
  // so every call (price, order, status read, probe) is made as the server. Houdini never gets a user's IP address,
  // browser or time zone.
  const serverUser: UserContext = { ip: "0.0.0.0", userAgent: "unpair", timezone: "UTC" };

  const tokenId = (a: Asset): string | undefined => HOUDINI_IDS[a.id];

  const p: Provider = {
    id: "houdini",
    facts: FACTS.houdini,
    supports: (from, to) => from.id !== to.id && Boolean(HOUDINI_IDS[from.id] && HOUDINI_IDS[to.id]),
    async quote(req: QuoteRequest): Promise<Quote[]> {
      const from = tokenId(req.from), to = tokenId(req.to);
      if (!from || !to) return [];
      // The price is asked for the amount rounded down to 3 significant digits, and scaled to the amount asked. Amounts that
      // round the same share one answer, so many amounts cannot use up the hourly allowance. The order asks again
      // for the exact amount.
      const size = bucket(req.amountIn);
      const scale = Number(req.amountIn) / Number(size);
      const q = new URLSearchParams({ amount: size, from, to, types: "standard" });
      let got: { at: number; value: HQuote[] };
      try {
        got = await cache.get(q.toString(), async () => {
          const r = await getJson<{ quotes?: HQuote[]; code?: string; message?: string }>(`${BASE}/quotes?${q}`, { headers: headers(serverUser), timeoutMs: 20_000 });
          if (r.status === 422 || r.status === 404) return [];
          if (r.status === 429) {
            const s = /(\d+)\s*second/i.exec(r.body?.message ?? "");
            cache.block(s ? Number(s[1]) : 300);
          }
          if (r.status !== 200) throw new ProviderError("houdini", `quotes ${r.status}: ${r.body?.message ?? r.body?.code ?? ""}`, r.status);
          return r.body.quotes ?? [];
        });
      } catch (e) {
        if (e instanceof BudgetError) throw new ProviderError("houdini", e.message, 429);
        throw e;
      }
      return got.value
        .filter((h) => h.type === "standard" && h.amountOut > 0)
        .map((h) => ({
          routeId: `houdini:${h.swap}`,
          provider: "houdini",
          via: h.swapName,
          from: req.from,
          to: req.to,
          amountIn: req.amountIn,
          amountOut: trim(h.amountOut * scale),
          etaMinutes: h.duration ?? null,
          ...(h.min ? { minIn: trim(h.min) } : {}),
          // A max near the float ceiling means the provider has none.
          ...(h.max && h.max < 1e9 ? { maxIn: trim(h.max) } : {}),
          sourceEndpoint: endpoint("GET", `${BASE}/quotes?${q}`),
          fetchedAt: stamp(got.at),
          rateType: "float" as const,
          // Houdini says a standard quote stays usable for about a minute.
          validUntil: stamp(got.at + 55_000),
          ref: { quoteId: h.quoteId, swap: h.swap, swapName: h.swapName },
          facts: { ...FACTS.houdini, holders: [h.swapName] },
          notes: ["Houdini does not do swaps above 400,000 USD."],
        }));
    },
    async createOrder(req: OrderRequest): Promise<Order> {
      // Our order call sends no payout memo or tag to Houdini. Coins sent without it to an exchange can be lost.
      if (req.payoutMemo) throw new ProviderError("houdini", "Houdini cannot send a memo or tag with the payout here");
      // Always a fresh quote for the order, asked as the server like every Houdini call.
      const from = tokenId(req.quote.from), to = tokenId(req.quote.to);
      if (!from || !to) throw new ProviderError("houdini", "pair no longer listed");
      const q = new URLSearchParams({ amount: req.quote.amountIn, from, to, types: "standard" });
      const fresh = await getJson<{ quotes?: HQuote[]; code?: string; message?: string }>(`${BASE}/quotes?${q}`, { headers: headers(serverUser), timeoutMs: 20_000, queue: false });
      const same = (fresh.body?.quotes ?? []).find((h) => h.type === "standard" && h.swap === req.quote.ref["swap"]);
      if (fresh.status !== 200 || !same) throw new ProviderError("houdini", "this route has no fresh price; go back and pick again", fresh.status);
      // Never hand out less than the person saw.
      if (same.amountOut < Number(req.quote.amountOut) * 0.995) throw new ProviderError("houdini", "the price moved; go back for a new quote", 409);
      const quoteId = same.quoteId;
      const body: Record<string, string> = { quoteId, addressTo: req.payoutAddress };
      if (req.refundAddress) body["refundAddress"] = req.refundAddress;
      const r = await getJson<HOrder & { code?: string; message?: string }>(`${BASE}/exchanges`, {
        method: "POST", headers: { ...headers(serverUser), "content-type": "application/json" }, body: JSON.stringify(body), timeoutMs: 30_000, queue: false,
      });
      if (r.status !== 200 && r.status !== 201) throw new ProviderError("houdini", `exchanges ${r.status}: ${r.body?.message ?? r.body?.code ?? ""}`, r.status);
      return toOrder(r.body, req.quote.via);
    },
    // No quote id and no payout address: an exchange is made only from a quote id, so none can exist. Asked as the
    // server, like every Houdini call. A refused key answers 401 or 402, which is down.
    probeOrder: () => probePost(`${BASE}/exchanges`, HOUDINI_PROBE, headers(serverUser)),
    async order(track): Promise<Order> {
      const id = track["houdiniId"] ?? "";
      const r = await getJson<HOrder & { code?: string; message?: string }>(`${BASE}/orders/${encodeURIComponent(id)}`, { headers: headers(serverUser), queue: false });
      if (r.status !== 200) throw new ProviderError("houdini", `orders ${r.status}: ${r.body?.message ?? r.body?.code ?? ""}`, r.status);
      return toOrder(r.body, r.body.swapName);
    },
  };
  return p;
}

/** The body of the Houdini probe. It can never make an order: there is no quote id and no payout address. */
export const HOUDINI_PROBE = { quoteId: "", addressTo: "" } as const;

/**
 * An amount rounded down to 3 significant digits, as a plain decimal string. "0.123456" is "0.123", "12399" is
 * "12300". Always down, never up: the price for the rounded amount is scaled up to the amount asked, and a fixed fee
 * scaled up is a little more fee, not less. So the price shown is never more than the exact order pays for a fee.
 */
export function bucket(amount: string): string {
  const n = Number(amount);
  if (!(n > 0) || !Number.isFinite(n)) return amount;
  const p = Math.floor(Math.log10(n)) - 2;
  // toPrecision first: 0.123 / 0.001 is 122.99999999999999 in floating point, and must stay 123.
  const r = Math.floor(Number((n / 10 ** p).toPrecision(12))) * 10 ** p;
  const s = r.toFixed(Math.max(0, -p));
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}

/**
 * The Houdini token for our asset in a token list, as used to check HOUDINI_IDS. A token with a contract must match
 * that contract exactly, whatever its symbol: a bridged copy has the same symbol on the same chain, but is a different
 * coin. A native coin must have our symbol, or the new name Houdini lists, and no contract address or one of the
 * usual stand-ins for "native": all zeros, all e's, Polygon's 0x...1010, TON's zero address.
 */
export function pickToken(list: HToken[], a: Pick<Asset, "symbol" | "contract">): HToken | undefined {
  if (a.contract) return list.find((t) => (t.address ?? "").toLowerCase() === a.contract!.toLowerCase());
  const names = [a.symbol.toUpperCase(), ...(RENAMED[a.symbol.toUpperCase()] ?? [])];
  return list.find((t) => names.includes(t.symbol.toUpperCase()) && (!t.address || NATIVE.test(t.address)));
}
const NATIVE = /^(0x(0{40}|e{40}|0{36}1010)|EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c)$/i;
/** Native coins Houdini lists under a new name. */
const RENAMED: Record<string, string[]> = { TON: ["GRAM"] };

function toOrder(h: HOrder, via: string | undefined): Order {
  return {
    provider: "houdini",
    ...(via ? { via } : {}),
    providerOrderId: h.houdiniId,
    status: status(h.status),
    providerStatus: h.displayStatus ?? h.statusLabel ?? String(h.status),
    depositAddress: h.depositAddress,
    ...(h.depositTag ? { depositMemo: h.depositTag } : {}),
    amountIn: trim(h.inAmount),
    expectedOut: trim(h.outAmount),
    ...(h.status === 4 ? { actualOut: trim(h.outAmount) } : {}),
    payoutAddress: h.receiverAddress,
    ...(h.expires ? { expiresAt: h.expires } : {}),
    track: { houdiniId: h.houdiniId },
    trackUrl: `https://houdiniswap.com/status/${h.houdiniId}`,
  };
}

/** Houdini's numeric states: -2 initializing, -1 created, 0 waiting, 1 confirming, 2 exchanging, 3 anonymizing, 4 finished, 5 expired, 6 failed, 7 refunded. */
export function status(n: number): OrderStatus {
  if (n <= 0) return "waiting_deposit";
  if (n === 1) return "confirming";
  if (n === 2 || n === 3) return "exchanging";
  if (n === 4) return "done";
  if (n === 5) return "expired";
  if (n === 6) return "failed";
  if (n === 7) return "refunded";
  return "action_required";
}
