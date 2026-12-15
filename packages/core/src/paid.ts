/**
 * How close a payment came to the quote. The page shows it on a finished order, and the API counts it per company and
 * day (aggregate only). The numbers come from the company's own status answer, and the quote from the sealed order
 * record, which the company cannot change.
 */

/** The quote when the order was made. Sealed into the order token, so a later status read cannot change it. */
export interface Quoted {
  /** Decimal strings in the asset's unit. */
  amountIn: string;
  amountOut: string;
  rateType: "fixed" | "float";
}

export interface PaidRatio {
  /** actual / expected. 1 is the quote exactly. */
  ratio: number;
  /** The output we compare with: the quoted output, scaled to the amount received when the company says it. */
  expected: number;
  actual: number;
  /**
   * True when the company said how much it received and that was not the quoted input, so `expected` is scaled.
   * False when the received amount is the quoted one, or is not known: then the quote is used as it is.
   */
  scaled: boolean;
  rateType: Quoted["rateType"];
}

const pos = (s: string | undefined): number | null => {
  if (typeof s !== "string" || s.trim() === "") return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * The ratio of what the company sent to what was quoted. Null when it cannot be known: no `actualOut`, or a quote with
 * no usable amounts.
 *
 * `receivedIn`: the deposit the company says it got. When it differs from the quoted input, the quoted output is
 * scaled by received / quoted input, at the quoted rate. When the company does not say (`undefined`), the quote is
 * compared as it is: a deposit that was smaller than quoted then shows as a lower ratio.
 */
export function paidRatio(quoted: Quoted | undefined, actualOut: string | undefined, receivedIn?: string): PaidRatio | null {
  if (!quoted) return null;
  const actual = pos(actualOut);
  const qIn = pos(quoted.amountIn);
  const qOut = pos(quoted.amountOut);
  if (actual === null || qIn === null || qOut === null) return null;
  const got = pos(receivedIn);
  // Received amounts within a millionth of the quote are the quote: decimal places differ between APIs.
  const scaled = got !== null && Math.abs(got / qIn - 1) > 1e-6;
  const expected = scaled ? qOut * (got / qIn) : qOut;
  return { ratio: actual / expected, expected, actual, scaled, rateType: quoted.rateType };
}

/** The count buckets, from best to worst. */
export const PAID_BUCKETS = [">=100", "99-100", "98-99", "97-98", "<97"] as const;
export type PaidBucket = (typeof PAID_BUCKETS)[number];

/** The bucket of a ratio. A ratio within a billionth below 1 is 1: float error from the scaling. */
export function paidBucket(ratio: number): PaidBucket {
  const pct = ratio * 100 + 1e-7;
  if (pct >= 100) return ">=100";
  if (pct >= 99) return "99-100";
  if (pct >= 98) return "98-99";
  if (pct >= 97) return "97-98";
  return "<97";
}

/** A percentage with one decimal place, and none when it is .0: "99.4", "100". */
export function paidPct(ratio: number): string {
  return (Math.round(ratio * 1000) / 10).toFixed(1).replace(/\.0$/, "");
}
