import { buildReference, usdPin, type PriceSample, type RefKey, type Reference } from "@unpair/core";
import { cached, getJson } from "./types.js";

type Coin = Exclude<RefKey, "usd">;
const COINS: Coin[] = ["xmr", "btc", "ltc", "zec", "eth", "sol", "bnb", "pol", "avax", "trx", "doge", "xrp", "ton", "ada", "bch"];

/** A public, read-only price endpoint and how to read it. USDT markets count as USD. */
export interface Venue {
  name: string;
  url: string;
  body?: unknown;
  read(body: unknown, at: string): PriceSample[];
}

const mid = (bid: unknown, ask: unknown): number => {
  const b = Number(bid);
  const a = Number(ask);
  return b > 0 && a > 0 && a >= b ? (b + a) / 2 : Number.NaN;
};

// Kraken and Bitfinex use their own names for some coins: XDG is DOGE on Kraken, BCHN is BCH on Bitfinex.
const KRAKEN_URL = "https://api.kraken.com/0/public/Ticker?pair=XMRUSD,XBTUSD,LTCUSD,ZECUSD,ETHUSD,SOLUSD,BNBUSD,POLUSD,AVAXUSD,TRXUSD,XDGUSD,XRPUSD,TONUSD,ADAUSD,BCHUSD";
const KRAKEN: Record<string, Coin> = {
  XXMRZUSD: "xmr", XXBTZUSD: "btc", XLTCZUSD: "ltc", XZECZUSD: "zec", XETHZUSD: "eth", SOLUSD: "sol", BNBUSD: "bnb",
  POLUSD: "pol", AVAXUSD: "avax", TRXUSD: "trx", XDGUSD: "doge", XXRPZUSD: "xrp", TONUSD: "ton", ADAUSD: "ada", BCHUSD: "bch",
};
const BITFINEX_URL = "https://api-pub.bitfinex.com/v2/tickers?symbols=tXMRUSD,tBTCUSD,tLTCUSD,tZECUSD,tETHUSD,tSOLUSD,tPOLUSD,tAVAX:USD,tTRXUSD,tDOGE:USD,tXRPUSD,tTONUSD,tADAUSD,tBCHN:USD";
const BITFINEX: Record<string, Coin> = {
  tXMRUSD: "xmr", tBTCUSD: "btc", tLTCUSD: "ltc", tZECUSD: "zec", tETHUSD: "eth", tSOLUSD: "sol",
  tPOLUSD: "pol", "tAVAX:USD": "avax", tTRXUSD: "trx", "tDOGE:USD": "doge", tXRPUSD: "xrp", tTONUSD: "ton", tADAUSD: "ada", "tBCHN:USD": "bch",
};
const HTX_URL = "https://api.huobi.pro/market/tickers";
const WHITEBIT_URL = "https://whitebit.com/api/v4/public/ticker";
const HYPERLIQUID_URL = "https://api.hyperliquid.xyz/info";

export const VENUES: Venue[] = [
  {
    name: "Kraken",
    url: KRAKEN_URL,
    read(body, at) {
      const r = (body as { result?: Record<string, { a?: string[]; b?: string[] }> }).result ?? {};
      return Object.entries(r).flatMap(([pair, v]) => {
        const key = KRAKEN[pair];
        return key ? [{ key, venue: "Kraken", market: `${key.toUpperCase()}/USD`, price: mid(v.b?.[0], v.a?.[0]), at, url: KRAKEN_URL }] : [];
      });
    },
  },
  {
    name: "Bitfinex",
    url: BITFINEX_URL,
    read(body, at) {
      if (!Array.isArray(body)) return [];
      return (body as unknown[][]).flatMap((row) => {
        const key = BITFINEX[String(row[0])];
        return key ? [{ key, venue: "Bitfinex", market: `${key.toUpperCase()}/USD`, price: mid(row[1], row[3]), at, url: BITFINEX_URL }] : [];
      });
    },
  },
  {
    name: "HTX",
    url: HTX_URL,
    read(body, at) {
      const b = body as { ts?: number; data?: { symbol: string; bid?: number; ask?: number }[] };
      const when = typeof b.ts === "number" ? new Date(b.ts).toISOString() : at;
      return (b.data ?? []).flatMap((t) => {
        const key = COINS.find((c) => `${c}usdt` === t.symbol);
        return key ? [{ key, venue: "HTX", market: `${key.toUpperCase()}/USDT`, price: mid(t.bid, t.ask), at: when, url: HTX_URL }] : [];
      });
    },
  },
  {
    name: "WhiteBIT",
    url: WHITEBIT_URL,
    read(body, at) {
      const b = (body ?? {}) as Record<string, { last_price?: string; isFrozen?: boolean }>;
      return COINS.flatMap((key) => {
        const t = b[`${key.toUpperCase()}_USDT`];
        return t && !t.isFrozen ? [{ key, venue: "WhiteBIT", market: `${key.toUpperCase()}/USDT last`, price: Number(t.last_price), at, url: WHITEBIT_URL }] : [];
      });
    },
  },
  {
    name: "Hyperliquid",
    url: HYPERLIQUID_URL,
    body: { type: "metaAndAssetCtxs" },
    read(body, at) {
      if (!Array.isArray(body) || body.length < 2) return [];
      const [meta, ctxs] = body as [{ universe?: { name: string; isDelisted?: boolean }[] }, { markPx?: string }[]];
      return (meta.universe ?? []).flatMap((u, i) => {
        // A delisted market keeps its last mark price, which can be far from today's (TON was 1.80 against 0.76).
        const key = u.isDelisted ? undefined : COINS.find((c) => c.toUpperCase() === u.name);
        return key ? [{ key, venue: "Hyperliquid", market: `${u.name} perp mark`, price: Number(ctxs[i]?.markPx), at, url: HYPERLIQUID_URL }] : [];
      });
    },
  },
];

/** Every venue at once, each with its own deadline. A venue that fails adds nothing. */
export async function fetchSamples(venues: Venue[] = VENUES): Promise<PriceSample[]> {
  const all = await Promise.all(venues.map(async (v) => {
    try {
      const r = await getJson<unknown>(v.url, v.body === undefined
        ? { timeoutMs: 8_000 }
        : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(v.body), timeoutMs: 8_000 });
      if (r.status !== 200) return [];
      return v.read(r.body, new Date().toISOString());
    } catch {
      return [];
    }
  }));
  return all.flat();
}

/**
 * Builds a reference on each call. The last price from each venue is kept, so a venue that fails
 * once still counts until its price is 5 minutes old; after that it is listed as dropped.
 */
export function referenceLoader(venues: Venue[] = VENUES): () => Promise<Reference> {
  const last = new Map<string, PriceSample>();
  return async () => {
    for (const s of await fetchSamples(venues)) if (s.price > 0) last.set(`${s.venue}:${s.key}`, s);
    const now = Date.now();
    for (const [k, s] of last) if (now - Date.parse(s.at) > 3600_000) last.delete(k);
    return buildReference([...last.values(), usdPin(now)], now);
  };
}

/** The loader behind a 30 s cache. */
export function createReference(venues: Venue[] = VENUES, ttlMs = 30_000): () => Promise<Reference> {
  return cached(ttlMs, referenceLoader(venues), 5 * 60_000);
}

/** The shared reference for the API. */
export const referencePrices: () => Promise<Reference> = createReference();
