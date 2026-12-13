import { backendOf, sameBackend } from "./ownership.js";
import type { Leg, Quote } from "./quote.js";

const BOTH = "both addresses, the amounts and the time";

/** The operators on a route and what each one sees. From the adapter when it gives legs, else from the facts. */
export function legsOf(q: Quote): Leg[] {
  if (q.legs && q.legs.length > 0) return q.legs;
  const f = q.facts;
  if (f.kind === "atomic_swap") {
    const who = q.via ? `Maker ${q.via}` : "The maker";
    return [{ operator: who, backend: `maker:${q.via ?? q.routeId}`, seesInput: true, seesOutput: false, sees: `your ${q.from.symbol} side, the amount and the ${q.to.symbol} it locks. Not the wallet you sweep it to` }];
  }
  const extra = f.dataToProvider.filter((d) => d === "ip" || d === "user_agent" || d === "timezone");
  let sees = BOTH;
  if (extra.length > 0) sees += ", and your IP address, browser identity and time zone, which its API requires";
  else if (f.directConnection) sees += ", and your IP address, because you open its site";
  const legs: Leg[] = [{ operator: f.name, backend: f.backend, seesInput: true, seesOutput: true, sees }];
  if (q.via && backendOf(q.via) !== f.backend) legs.push({ operator: q.via, backend: backendOf(q.via), seesInput: true, seesOutput: true, sees: BOTH });
  return legs;
}

/**
 * Backends that see both the input and the output of the route. Empty means split knowledge.
 * A leg that sees the input and a leg that sees the output count as one when `sameBackend` ties them.
 */
export function seesBothEnds(legs: Leg[]): string[] {
  const input = legs.filter((l) => l.seesInput);
  const both = new Set<string>();
  for (const o of legs) {
    if (!o.seesOutput) continue;
    for (const i of input) {
      if (sameBackend(i.backend, o.backend)) {
        both.add(i.backend);
        both.add(o.backend);
      }
    }
  }
  return [...both];
}

/** No single operator, and no two operators with one backend, sees both input and output. */
export function isSplit(q: Quote): boolean {
  return seesBothEnds(legsOf(q)).length === 0;
}

/** One line per operator, then one for this site. */
export function whoSees(q: Quote): string[] {
  const lines = legsOf(q).map((l) => `${l.operator}: ${l.sees}.`);
  lines.push(q.facts.execution === "here"
    ? "This site: the pair and the amount. For an order here, also both addresses, only while it makes the order. It keeps none of it."
    : q.facts.execution === "sign"
      ? "This site: the pair, the amount, your wallet address and your payout address, only while it gets the transaction. It keeps none of it."
      : "This site: only the pair and the amount.");
  return lines;
}
