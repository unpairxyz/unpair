import type { FeePolicy, PublicQuote, PublicRoute, QuotesResponse } from "./api";
import { longDate } from "./format";

/** One card: a route, its one-step quote when it has one, and the eigenwallet makers it stands for. */
export interface Item {
  /** Stays the same on a refresh. The eigenwallet card keeps its key when another maker ranks first. */
  key: string;
  r: PublicRoute;
  q?: PublicQuote;
  group?: PublicQuote[];
}

/**
 * The cards in the order the server ranked the routes: the pick first, then the sort.
 * The eigenwallet makers share one card, placed where the first maker ranks.
 */
export function listOf(res: Pick<QuotesResponse, "routes" | "quotes">): Item[] {
  const quotes = new Map(res.quotes.map((q) => [q.routeId, q]));
  const out: Item[] = [];
  let grouped = false;
  for (const r of res.routes) {
    const q = r.legs.length === 1 ? quotes.get(r.routeId) : undefined;
    if (q?.provider === "eigenwallet") {
      if (grouped) continue;
      grouped = true;
      const makers = res.quotes.filter((x) => x.provider === "eigenwallet").sort((a, b) => Number(b.amountOut) - Number(a.amountOut));
      out.push({ key: "eigenwallet", r, q, group: makers });
      continue;
    }
    out.push({ key: r.routeId, r, ...(q ? { q } : {}) });
  }
  return out;
}

/** The radio an arrow key goes to in a group of `n`, or null for another key. */
export function radioStep(key: string, i: number, n: number): number | null {
  if (n < 1) return null;
  if (key === "ArrowRight" || key === "ArrowDown") return (i + 1) % n;
  if (key === "ArrowLeft" || key === "ArrowUp") return (i - 1 + n) % n;
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  return null;
}

/** The fee banner, two lines, from the policy the server sends. */
export function feeLines(p: Pick<FeePolicy, "ourFeePct" | "zeroUntil" | "maxAfterPct">): [string, string] {
  return [`Unpair adds ${p.ourFeePct}% until ${longDate(p.zeroUntil)}.`, `After that, at most ${p.maxAfterPct}%.`];
}
