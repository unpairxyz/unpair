import { samePayout } from "@unpair/core";
import type { OrderView, RouteOrderView } from "./api";

/** The parts of a route step that this check reads. */
type PayLeg = Pick<RouteOrderView["legs"][number], "payTo" | "to"> & { order: Pick<OrderView, "payoutAddress"> | null };

/** The page shows this, and no deposit address, when an order pays an address that the user did not type. */
export const PAYOUT_CHANGED = "The company sent back a different payout address. Do not send anything. Get a new price.";

/** A one-step order pays the payout address the user typed. The server checks this too. The page does not trust it. */
export function orderPaysYou(order: Pick<OrderView, "payoutAddress"> | null | undefined, typed: string): boolean {
  return !!order && samePayout(order.payoutAddress, typed);
}

/**
 * Each step of a route that has an order pays the address the user typed for it: the last step pays the payout
 * address, a step that pays the user's own wallet pays that hold address (by asset id). A step that pays the next
 * company's deposit has no address from the user, so it is not checked here.
 */
export function routePaysYou(legs: PayLeg[], payout: string, holds: Record<string, string>): boolean {
  return legs.every((l) => {
    if (!l.order || l.payTo === "next") return true;
    return samePayout(l.order.payoutAddress, l.payTo === "user" ? payout : holds[l.to] ?? "");
  });
}

/**
 * After the user changes an address on a route that runs: the steps that pay that address pay the new one.
 * `k` is the field key ("payout", "hold:xmr", "refund:btc", "memo"). A refund or a memo is not a payout address.
 */
export function changePaysYou(legs: PayLeg[], k: string, typed: string): boolean {
  const hold = /^hold:(.+)$/.exec(k)?.[1];
  return legs.every((l) => {
    if (!l.order) return true;
    if (k === "payout" && l.payTo === "user") return samePayout(l.order.payoutAddress, typed);
    if (hold && l.payTo === "held" && l.to === hold) return samePayout(l.order.payoutAddress, typed);
    return true;
  });
}
