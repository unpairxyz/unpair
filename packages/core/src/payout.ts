/**
 * The payout address on a made order is the one the user typed. EVM addresses can come back in another letter case.
 * The server checks each order with this rule, and the page checks the answer from the server with the same rule.
 */
export function samePayout(got: unknown, sent: string): boolean {
  if (typeof got !== "string") return false;
  const a = got.trim(), b = sent.trim();
  if (!a || !b) return false;
  return b.startsWith("0x") ? a.toLowerCase() === b.toLowerCase() : a === b;
}
