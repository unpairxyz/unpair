import type { NetworkFees } from "@unpair/core";
import { getJson, stamp, trim } from "./types.js";

/**
 * The network fees a person pays for an eigenwallet swap, on top of the maker's price.
 * Sizes and rules: eigenwallet/core at 93839a2d (version 5.1.0), read 2026-12-03.
 */
const LOCK_VB = 184;
const BACKUP_VB = 1594;
/** Cancel, then refund: the app plans the largest size for both. */
const FAIL_VB = 2 * 181;
const MIN_FEE = 1_000;
const MAX_FEE = 100_000;
const LOCK_MAX_SHARE = 0.2;
/** One input, two outputs, about 1.5 kB at the normal priority. An estimate. */
export const XMR_SWEEP = 0.00015;

export const MIN_RATE = 1;
/** Over this a number is nonsense. A spike under it is used as it is: the amounts have their own ceiling. */
export const MAX_RATE = 5_000;
/** Used when no feed answers. High on purpose, so a route never looks cheaper than it is. */
export const FALLBACK_RATE = 20;
const TTL_MS = 60_000;
const RETRY_MS = 30_000;
/** How long the first feed has before the others count, and how long a quote waits when there is a last good rate. */
const GRACE_MS = 1_000;
const KEEP_MS = 30 * 60_000;

export interface FeeRates {
  state: NetworkFees["state"];
  /** Satoshi per vB: for the next block, and for about 3 blocks. */
  fast: number;
  halfHour: number;
  /** The public feed. Empty for the fallback. */
  source: string;
  at?: number;
}

export interface FeeFeed {
  url: string;
  read(body: unknown): { fast: number; halfHour: number } | null;
}

/** A rate in whole sat/vB, or null when it is not a number or is out of bounds. */
function sane(x: unknown): number | null {
  return typeof x === "number" && Number.isFinite(x) && x > 0 && x <= MAX_RATE ? Math.max(MIN_RATE, Math.ceil(x)) : null;
}

function pair(a: unknown, b: unknown): { fast: number; halfHour: number } | null {
  const fast = sane(a);
  const halfHour = sane(b);
  return fast === null || halfHour === null ? null : { fast: Math.max(fast, halfHour), halfHour };
}

const mempool = (body: unknown): { fast: number; halfHour: number } | null => {
  const b = (body ?? {}) as Record<string, unknown>;
  // The relay floor counts too, when the feed gives one.
  const floor = sane(b["minimumFee"]) ?? MIN_RATE;
  const p = pair(b["fastestFee"], b["halfHourFee"]);
  return p && { fast: Math.max(p.fast, floor), halfHour: Math.max(p.halfHour, floor) };
};

/** Keyless. The first one is the feed the app itself uses. */
export const FEE_FEEDS: FeeFeed[] = [
  { url: "https://mempool.space/api/v1/fees/recommended", read: mempool },
  { url: "https://mempool.emzy.de/api/v1/fees/recommended", read: mempool },
  { url: "https://blockstream.info/api/fee-estimates", read: (body) => pair((body as Record<string, unknown> | null)?.["1"], (body as Record<string, unknown> | null)?.["3"]) },
];

/** The promise, or an error after `ms`. */
function within<T>(ms: number, p: Promise<T>): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { t = setTimeout(() => no(new Error("late")), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(t));
}

/**
 * The Bitcoin fee rate: read at most once a minute. When every feed is down, the last good rate is
 * used for 30 minutes, then FALLBACK_RATE. Never throws, never gives 0. All feeds are asked at once, so
 * dead feeds cost one timeout, and one second when there is a last good rate.
 */
export function btcFeeRates(feeds: FeeFeed[] = FEE_FEEDS, now: () => number = Date.now): () => Promise<FeeRates> {
  let good: { fast: number; halfHour: number; source: string; at: number } | undefined;
  let failedAt = -Infinity;
  let pending: Promise<void> | null = null;

  async function ask(f: FeeFeed): Promise<NonNullable<typeof good>> {
    const r = await getJson<unknown>(f.url, { timeoutMs: 3_000 });
    const v = r.status === 200 ? f.read(r.body) : null;
    if (!v) throw new Error("no rate");
    return { ...v, source: f.url, at: now() };
  }

  async function read(): Promise<void> {
    const asks = feeds.map(ask);
    const any = Promise.any(asks);
    any.catch(() => {});
    try {
      // The first feed wins when it answers in time: the app uses it.
      good = await within(GRACE_MS, asks[0] ?? any).catch(() => any);
    } catch {
      failedAt = now();
    }
  }

  return async () => {
    const fresh = good && now() - good.at < TTL_MS;
    // After a full failure, wait a little: quotes must not wait for dead feeds each time.
    if (!fresh && now() - failedAt >= RETRY_MS) {
      pending ??= read().finally(() => { pending = null; });
      const usable = good && now() - good.at <= KEEP_MS;
      // With a last good rate the read goes on behind the quote.
      await (usable ? within(GRACE_MS, pending).catch(() => {}) : pending);
    }
    if (!good || now() - good.at > KEEP_MS) return { state: "fallback", fast: FALLBACK_RATE, halfHour: FALLBACK_RATE, source: "" };
    return { ...good, state: now() - good.at < TTL_MS ? "live" : "last" };
  };
}

const clamp = (n: number): number => Math.min(MAX_FEE, Math.max(MIN_FEE, n));

/** Fees in satoshi for `sats` in the app. The lock fee is capped at 20% of the amount before the floor, as the app does. */
export function swapFees(sats: number, rates: Pick<FeeRates, "fast" | "halfHour">): { lock: number; backup: number; fail: number } {
  const raw = Math.ceil(rates.fast * LOCK_VB);
  const share = Math.ceil(LOCK_MAX_SHARE * sats);
  return {
    lock: raw > share ? Math.min(share, MAX_FEE) : clamp(raw),
    backup: clamp(Math.ceil(rates.halfHour * BACKUP_VB)),
    fail: Math.ceil(rates.fast * FAIL_VB),
  };
}

export interface AllIn {
  /** Satoshi that reach the swap itself. */
  lockSats: number;
  /** XMR that arrives in the user's wallet. */
  out: number;
  /** XMR at the maker's price with no network fee. */
  gross: number;
  feeSats: number;
  fees: NetworkFees;
}

/** What the user really gets for `sats` at `price` satoshi per XMR. Null when the fees eat the whole amount. */
export function allIn(sats: number, price: number, rates: FeeRates): AllIn | null {
  const f = swapFees(sats, rates);
  const feeSats = f.lock + f.backup;
  const lockSats = sats - feeSats;
  const gross = sats / price;
  const out = lockSats / price - XMR_SWEEP;
  if (!(lockSats > 0) || !(out > 0)) return null;
  const btc = (n: number): string => trim(n / 1e8, 8);
  const how = rates.state === "live" ? "From the live Bitcoin fee rate."
    : rates.state === "last" ? "From the last Bitcoin fee rate we could read."
      : `No live Bitcoin fee rate now. We use ${FALLBACK_RATE} sat per vB, a high guess.`;
  return {
    lockSats, out, gross, feeSats,
    fees: {
      state: rates.state,
      items: [
        { key: "lock", label: "Bitcoin fee to start the swap", amount: btc(f.lock), asset: "btc" },
        { key: "backup", label: "Bitcoin fee for the app's on-chain backup", amount: btc(f.backup), asset: "btc" },
        { key: "sweep", label: "Monero fee to move the coins to your wallet", amount: trim(XMR_SWEEP), asset: "xmr" },
      ],
      inTotal: btc(feeSats),
      outTotal: trim(XMR_SWEEP),
      pct: Math.round(((gross - out) / gross) * 10_000) / 100,
      ifFails: btc(f.fail),
      rate: { fast: rates.fast, backup: rates.halfHour, unit: "sat/vB" },
      source: rates.source,
      ...(rates.at !== undefined ? { readAt: stamp(rates.at) } : {}),
      note: `Estimate. ${how} The amount you get already has these fees taken out. Your own wallet's fee to send Bitcoin to the app is extra.`,
    },
  };
}
