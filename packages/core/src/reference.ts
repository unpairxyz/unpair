import type { Asset } from "./assets.js";

export type RefKey = Asset["reference"];

/** USD per unit for each reference key; stablecoins pinned at 1. */
export type ReferenceRates = Partial<Record<RefKey, number>>;

/** One venue's price for one asset. */
export interface PriceSample {
  key: RefKey;
  /** Venue name, for example "Kraken". */
  venue: string;
  /** The venue's own market, for example "XMR/USD" or "XMR perp mark". */
  market: string;
  /** USD per unit. USDT markets are read as USD. */
  price: number;
  /** ISO time of the price: the venue's own time when it gives one, else when we read it. */
  at: string;
  /** The public endpoint the price came from. */
  url: string;
}

export interface ReferencePrice {
  key: RefKey;
  median: number;
  min: number;
  max: number;
  /** (max - min) / median, in percent. The noise of this reference. */
  spreadPct: number;
  count: number;
  /** Fewer than REFERENCE_MIN_SOURCES fresh sources. */
  weak: boolean;
  sources: PriceSample[];
  /** Sources left out, and why. */
  dropped: { venue: string; market: string; reason: string }[];
}

export interface Reference {
  method: string;
  /** ISO time this reference was built. */
  at: string;
  prices: Partial<Record<RefKey, ReferencePrice>>;
}

export const REFERENCE_METHOD = "Median of recent prices from several public venues: mid, last trade or mark price, as each venue gives it. A price older than 5 minutes is left out. KuCoin is never used.";
export const REFERENCE_MAX_AGE_MS = 5 * 60_000;
export const REFERENCE_MIN_SOURCES = 3;
/** Never used: its XMR/USDT print was stale and 5.3% high on 2026-12-01. */
export const EXCLUDED_VENUES: readonly string[] = ["kucoin"];
/** A quote better than the reference by less than this is inside its noise. Kraken XMR/BTC alone was 53 to 70 bps wide. */
export const NOISE_FLOOR_PCT = 0.3;

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return Number.NaN;
  const mid = Math.floor(n / 2);
  return n % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Build the reference from raw samples. Stale, excluded and bad samples are dropped and listed. */
export function buildReference(samples: PriceSample[], now: number): Reference {
  const prices: Partial<Record<RefKey, ReferencePrice>> = {};
  const byKey = new Map<RefKey, PriceSample[]>();
  for (const s of samples) byKey.set(s.key, [...(byKey.get(s.key) ?? []), s]);
  for (const [key, list] of byKey) {
    const keep: PriceSample[] = [];
    const dropped: ReferencePrice["dropped"] = [];
    for (const s of list) {
      const age = now - Date.parse(s.at);
      if (EXCLUDED_VENUES.includes(s.venue.toLowerCase())) dropped.push({ venue: s.venue, market: s.market, reason: "never used" });
      else if (!(s.price > 0) || !Number.isFinite(s.price)) dropped.push({ venue: s.venue, market: s.market, reason: "no price" });
      else if (!(age <= REFERENCE_MAX_AGE_MS)) dropped.push({ venue: s.venue, market: s.market, reason: "older than 5 minutes" });
      else if (keep.some((k) => k.venue === s.venue)) dropped.push({ venue: s.venue, market: s.market, reason: "one price per venue" });
      else keep.push(s);
    }
    if (keep.length === 0) continue;
    const ps = keep.map((k) => k.price);
    const m = median(ps);
    const min = Math.min(...ps);
    const max = Math.max(...ps);
    prices[key] = { key, median: m, min, max, spreadPct: ((max - min) / m) * 100, count: keep.length, weak: key !== "usd" && keep.length < REFERENCE_MIN_SOURCES, sources: keep, dropped };
  }
  return { method: REFERENCE_METHOD, at: new Date(now).toISOString(), prices };
}

/** Stablecoins are pinned at 1 USD. */
export function usdPin(now: number): PriceSample {
  return { key: "usd", venue: "pinned", market: "1 USD", price: 1, at: new Date(now).toISOString(), url: "" };
}

/** The medians only, for the cost numbers. */
export function ratesOf(ref: Reference | undefined): ReferenceRates {
  const out: ReferenceRates = {};
  for (const [k, v] of Object.entries(ref?.prices ?? {})) if (v) out[k as RefKey] = v.median;
  return out;
}

/** A reference with one source per key, for tests and fixed prices. A fixed price is set on purpose, so it is not weak. */
export function fixedReference(rates: ReferenceRates, now = Date.now()): Reference {
  const at = new Date(now).toISOString();
  const samples: PriceSample[] = Object.entries(rates).map(([key, price]) => ({ key: key as RefKey, venue: "fixed", market: key, price: price ?? 0, at, url: "" }));
  const ref = buildReference(samples, now);
  for (const p of Object.values(ref.prices)) if (p) p.weak = false;
  return ref;
}

/** True when a side of the pair has fewer than REFERENCE_MIN_SOURCES venues. */
export function pairWeak(ref: Reference | undefined, from: RefKey, to: RefKey): boolean {
  return !!(ref?.prices[from]?.weak || ref?.prices[to]?.weak);
}

/**
 * Percent of noise for a pair: both sides' spreads, never under NOISE_FLOOR_PCT. Null without both
 * sides, and null when a side is weak: one or two venues give no spread to trust, so no route is
 * set aside for beating such a price.
 */
export function pairNoisePct(ref: Reference | undefined, from: RefKey, to: RefKey): number | null {
  const a = ref?.prices[from];
  const b = ref?.prices[to];
  if (!a || !b || a.weak || b.weak) return null;
  return Math.max(NOISE_FLOOR_PCT, a.spreadPct + b.spreadPct);
}
