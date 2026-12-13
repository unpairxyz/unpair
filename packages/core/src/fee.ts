/** What this site adds on top of the provider's price. Fixed by policy, shown on the page and in the API. */
export const FEE_POLICY = {
  /** Our fee on every route now, in percent. */
  ourFeePct: 0,
  /** The 0% holds until this day, inclusive. */
  zeroUntil: "2027-06-30",
  /** The most we may add after that day, in percent. */
  maxAfterPct: 0.3,
  text: "Unpair adds 0% until 2027-06-30. After that, at most 0.3%.",
} as const;

/** Our fee on a route. 0 in this build, on every route. */
export function ourFeePct(): number {
  return FEE_POLICY.ourFeePct;
}
