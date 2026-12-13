import type { Asset } from "./assets.js";

/**
 * The middle coin of a route at 2 companies, or of Swap in 2 parts (route plan, section 4.3).
 * XMR first: a Monero send between two exchanges hides the amount. A Zcash send between two
 * exchanges uses their transparent addresses, so that step is public. Both give "no swap company
 * sees both sides". Only XMR also hides the middle step.
 */
export type Middle = "xmr" | "zec";
export const MIDDLES: readonly Middle[] = ["xmr", "zec"];

/** Below this, one company is the default. An estimate. */
export const JOIN_MIN_USD = 200;
/** XMR is picked over ZEC when it costs at most this many points more. */
export const MIDDLE_PREF_POINTS = 0.5;

export function isMiddle(id: string | undefined): id is Middle {
  return id === "xmr" || id === "zec";
}

/** Middle coins that fit a pair: XMR and ZEC, less any coin that is a side. None for the same coin twice. */
export function middlesFor(from: string, to: string): Middle[] {
  if (from === to) return [];
  return MIDDLES.filter((m) => m !== from && m !== to);
}

/**
 * The same coin on both sides (BTC to a new BTC address): only Swap in 2 parts has it, with XMR or ZEC in the
 * user's own wallet between the parts. Never XMR to XMR or ZEC to ZEC: the middle coin cannot be a side.
 */
export function sameCoinParts(from: string, to: string): boolean {
  return from === to && !isMiddle(from);
}

/** Middle coins that fit a pair in 2 parts. The same coin twice gets both, when that coin is not a middle coin. */
export function partsMiddlesFor(from: string, to: string): Middle[] {
  if (from === to) return sameCoinParts(from, to) ? [...MIDDLES] : [];
  return middlesFor(from, to);
}

/**
 * Where the "Use 2 unrelated companies" switch starts, before the cost check.
 * "small": the swap is worth less than JOIN_MIN_USD. "stable": both sides are pinned to the US dollar.
 * "cost": the cost rule decides.
 */
export function switchStart(from: Pick<Asset, "reference">, to: Pick<Asset, "reference">, usdIn: number | null | undefined): "cost" | "small" | "stable" {
  if (usdIn != null && Number.isFinite(usdIn) && usdIn < JOIN_MIN_USD) return "small";
  if (from.reference === "usd" && to.reference === "usd") return "stable";
  return "cost";
}

/** For 2 parts: the asked middle when it fits, else XMR when it fits, else ZEC, else null. */
export function partsMiddle(from: string, to: string, asked?: string): Middle | null {
  const fit = partsMiddlesFor(from, to);
  if (isMiddle(asked) && fit.includes(asked)) return asked;
  return fit[0] ?? null;
}
