import type { PublicRoute } from "./api";

/** What one company on a route can see: the end the coins come from, the end they go to, or both. */
export interface Know {
  leg: number;
  operator: string;
  seesInput: boolean;
  seesOutput: boolean;
  sees: string;
}

/**
 * Who sees what, for each step, from what the server says about the route.
 * The rule is the server's own (routeKnowledge in core): on a route with more steps only the first step can see
 * where the coins come from, and only the last where they go. On a one-step route every company sees both ends,
 * unless the server marks it split: then it is an atomic swap and the maker sees the sending side only.
 * Null when the server's lines do not fit the steps. The page then shows no bars.
 */
export function knowsOf(r: Pick<PublicRoute, "legs" | "whoSees" | "splitKnowledge">): Know[] | null {
  const lines = r.whoSees.filter((w) => !w.startsWith("This site:")).map((w) => {
    const at = w.indexOf(": ");
    return at < 1 ? null : { operator: w.slice(0, at), sees: w.slice(at + 2).replace(/\.$/, "") };
  });
  if (r.legs.length === 0 || lines.length === 0 || lines.some((l) => !l)) return null;
  const all = lines as { operator: string; sees: string }[];
  if (r.legs.length === 1) {
    const atomic = r.legs[0]!.custody === "none";
    if (r.splitKnowledge !== atomic) return null;
    return all.map((l) => ({ ...l, leg: 0, seesInput: true, seesOutput: !atomic }));
  }
  const out: Know[] = [];
  const last = r.legs.length - 1;
  let at = 0;
  for (const [i, leg] of r.legs.entries()) {
    const from = at;
    // The company of this step first, then the exchange behind it when it has its own line.
    while (at < all.length && all[at]!.operator === (at === from ? leg.name : leg.via)) {
      out.push({ ...all[at]!, leg: i, seesInput: i === 0, seesOutput: i === last });
      at++;
    }
    if (at === from) return null;
  }
  return at === all.length ? out : null;
}

/** What this site sees, in the server's words. */
export const siteSees = (r: Pick<PublicRoute, "whoSees">): string =>
  (r.whoSees.find((w) => w.startsWith("This site:")) ?? "").replace(/^This site:\s*/, "");

/** "Split", or who sees both ends. Words, so color is never the only sign. */
export function splitWord(r: Pick<PublicRoute, "legs" | "splitKnowledge">): string {
  if (r.splitKnowledge) return "Split";
  return r.legs.length > 1 ? "Same company, both ends" : "Sees both";
}

/** The company of a step, with the one behind it. */
export const legName = (l: Pick<PublicRoute["legs"][number], "name" | "via">): string => (l.via ? `${l.name} via ${l.via}` : l.name);

/**
 * Under each address: who gets it. "never" only where the server says the route is split, and never for a wallet
 * the next step can see a payment from.
 */
export function seenBy(r: Pick<PublicRoute, "legs" | "whoSees" | "splitKnowledge">, what: "payout" | "refund" | "hold", asset?: string): string | null {
  if (!knowsOf(r)) return null;
  const last = r.legs.length - 1;
  const at = what === "payout" ? last : r.legs.findIndex((l) => (what === "refund" ? l.from : l.to) === asset);
  const leg = r.legs[at];
  if (!leg) return null;
  const others = [...new Set(r.legs.filter((l) => l.name !== leg.name).map(legName))];
  const never = what !== "hold" && r.splitKnowledge && others.length > 0;
  return `${legName(leg)} gets it. This site passes it on and keeps no copy.${never ? ` ${others.join(" and ")} never ${others.length > 1 ? "get" : "gets"} it.` : ""}`;
}

/** Makers with one name also show the last 6 characters of their address or id. */
export function makerName(m: { via?: string; peer?: string; routeId: string }, all: { via?: string }[]): string {
  const name = m.via ?? "Maker";
  return all.filter((x) => x.via === m.via).length > 1 ? `${name} …${(m.peer ?? m.routeId).slice(-6)}` : name;
}
