import { factsStale, recentBadFill, tierOf, type Tier } from "./facts.js";
import { MIDDLE_PREF_POINTS, type Middle } from "./middle.js";
import { ourFeePct } from "./fee.js";
import { isSplit, whoSees } from "./knowledge.js";
import type { Quote } from "./quote.js";
import { pairNoisePct, ratesOf, type Reference, type ReferenceRates } from "./reference.js";

export type Priority = "price" | "speed" | "trust" | "privacy";

/**
 * split: the cheapest route where no single operator, and no two with one backend, sees both ends,
 * when it costs at most SPLIT_CAP_POINTS percent more than the cheapest route. Else the cheapest route.
 * cheapest: the cheapest route, or a split one when it costs at most SPLIT_SWITCH_POINTS percent more.
 */
export type Profile = "split" | "cheapest";
export const PROFILES: readonly Profile[] = ["split", "cheapest"];
export const DEFAULT_PROFILE: Profile = "split";
export const SPLIT_SWITCH_POINTS = 0.5;
export const SPLIT_CAP_POINTS = 1;

/** The parts of a quote or a route that set its cost. */
export interface Priced { from: Quote["from"]; to: Quote["to"]; amountIn: string; amountOut: string }

/** Percent below (positive) or above (negative) the reference rate. Null when a side has no reference. */
export function costPct(q: Priced, ref: ReferenceRates): number | null {
  const pin = ref[q.from.reference];
  const pout = ref[q.to.reference];
  if (!pin || !pout) return null;
  const fair = (Number(q.amountIn) * pin) / pout;
  if (!(fair > 0)) return null;
  return ((fair - Number(q.amountOut)) / fair) * 100;
}

/** 0 to 100. Who can hold your funds, and under what rules. */
export function trustScore(q: Quote): number {
  const f = q.facts;
  let s = 100;
  if (f.custody === "transit") s -= 30;
  if (f.custody === "full") s -= 45;
  s -= Math.max(0, f.holders.length - 1) * 4;
  s -= f.kyc * 5;
  if (f.canHold) s -= 8;
  if (!f.openSource) s -= 4;
  if (f.rate === "floating") s -= 2;
  return clamp(s);
}

/** 0 to 100. What the route learns about you beyond the trade itself. */
export function privacyScore(q: Quote): number {
  const f = q.facts;
  let s = 100;
  for (const d of f.dataToProvider) {
    if (d === "ip") s -= 25;
    if (d === "user_agent") s -= 10;
    if (d === "timezone") s -= 5;
  }
  if (f.directConnection) s -= 20;
  if (f.custody === "full") s -= 15;
  if (f.custody === "transit") s -= 5;
  return clamp(s);
}

/** Why a quote is shown but never picked: a recent bad fill, or a price better than the market by more than its noise. */
export function quarantineOf(q: Quote, cost: number | null, ref: Reference | undefined, now: number): string | undefined {
  const bad = recentBadFill(q.facts, now);
  if (bad) return `Bad fill on ${bad.at}: ${bad.note}`;
  const noise = pairNoisePct(ref, q.from.reference, q.to.reference);
  if (cost !== null && noise !== null && cost < -noise) {
    return `It pays ${round2(-cost)}% more than the market price. The price noise is ${round2(noise)}%, so it may not pay this.`;
  }
  return undefined;
}

/** Fill every ranker field on one quote. Our income is copied for display only; nothing below reads it. */
export function annotate(q: Quote, ref: Reference | undefined, now: number): Quote {
  const c = costPct(q, ratesOf(ref));
  const split = isSplit(q);
  const tier = tierOf(q.facts, now);
  const stale = factsStale(q.facts, now);
  const quarantine = quarantineOf(q, c, ref, now);
  const { quarantine: _q, pick: _p, ...rest } = q;
  return {
    ...rest,
    ...(c === null ? {} : { costPct: round2(c) }),
    trust: trustScore(q),
    privacy: privacyScore(q),
    ourFee: ourFeePct(),
    ourIncome: q.facts.income,
    whoSees: whoSees(q),
    split,
    tier,
    factsStale: stale,
    badges: badges(q, c, split, tier, stale, quarantine, now),
    ...(quarantine ? { quarantine } : {}),
  };
}

/** Started this year or last year. */
export function isNewService(f: { sinceYear: number }, now: number): boolean {
  return f.sinceYear >= new Date(now).getUTCFullYear() - 1;
}

function badges(q: Quote, c: number | null, split: boolean, tier: Tier, stale: boolean, quarantine: string | undefined, now: number): string[] {
  const f = q.facts;
  const b: string[] = [];
  if (split) b.push("Split knowledge");
  b.push(tier === "T1" ? "Reviewed by us" : tier === "T2" ? "Not reviewed by us yet" : "Known disputes or freezes");
  if (q.rateType === "float" && c !== null && c < 0) b.push("May reprice at deposit");
  if (quarantine) b.push("Not picked for you");
  if (stale) b.push("Terms not checked lately");
  if (f.dataToProvider.includes("ip")) b.push("Gets your IP address when it quotes");
  else if (f.directConnection) b.push(f.kind === "atomic_swap" ? "You use its app" : "You open its site");
  if (isNewService(f, now)) b.push("New service");
  if (f.income !== "none") b.push("Pays us from its own fee");
  return b;
}

export interface Pick {
  routeId: string;
  profile: Profile;
  reason: string;
  /** The split route passed over for its cost, shown next to the pick, and how much more it costs. */
  alternative?: { routeId: string; extraPct: number };
}

export interface RankOptions {
  priority?: Priority;
  profile?: Profile;
  reference?: Reference;
  now?: number;
}

/** What the picker reads from a quote or a route. */
export interface Candidate {
  routeId: string;
  amountOut: string;
  costPct?: number;
  quarantine?: string;
  tier?: Tier;
  split?: boolean;
}

/**
 * The route a profile picks. Never a quarantined route and never T3. T1 routes first; when there is
 * no T1 route, the best T2 route. The split profile looks for a split route first, in T1 and then in
 * T2, before it gives up on split. A split route more than SPLIT_CAP_POINTS dearer than the cheapest
 * is not picked: it is returned as the alternative. Income is not an input.
 */
export function pickRoute(quotes: Quote[], profile: Profile): Pick | null {
  return choose(quotes.map((q) => ({
    routeId: q.routeId, amountOut: q.amountOut,
    ...(q.costPct !== undefined ? { costPct: q.costPct } : {}),
    ...(q.quarantine ? { quarantine: q.quarantine } : {}),
    ...(q.tier ? { tier: q.tier } : {}),
    ...(q.split !== undefined ? { split: q.split } : {}),
  })), profile);
}

/** Pick reasons. Every route is compared on price the same way. */
export const PICK_REASONS = {
  split: "The cheapest route where no single company sees both sides.",
  capped: `The cheapest route. The route where no single company sees both sides costs more than ${SPLIT_CAP_POINTS}% more, so it is shown next and not picked.`,
  noSplit: "No route here splits what the companies see. This is the cheapest one.",
  switch: `A route where no single company sees both sides costs at most ${SPLIT_SWITCH_POINTS}% more, so it is picked.`,
  cheapest: "The cheapest route.",
  two: "The best route where no swap company sees both sides.",
} as const;

/** The pick rule on plain candidates, shared by quotes and multi-step routes. */
export function choose(list: Candidate[], profile: Profile): Pick | null {
  const able = list.filter((q) => !q.quarantine && q.tier !== "T3" && Number(q.amountOut) > 0);
  const byOut = (xs: Candidate[]): Candidate[] => [...xs].sort((a, b) => Number(b.amountOut) - Number(a.amountOut));
  const t1 = able.filter((q) => q.tier === "T1");
  const pool = byOut(t1.length > 0 ? t1 : able);
  const cheapest = pool[0];
  if (!cheapest) return null;
  if (profile === "split") {
    // Split comes before the tier: the best T1 split route, else the best split route at all.
    const splits = [...byOut(t1), ...byOut(able)].filter((q) => q.split);
    // With no common price the gap is measured in coins, so the cap always applies.
    const split = splits.find((q) => pointsMore(q, cheapest) <= SPLIT_CAP_POINTS);
    if (split) return { routeId: split.routeId, profile, reason: PICK_REASONS.split };
    const over = byOut(splits)[0];
    if (over) {
      return {
        routeId: cheapest.routeId, profile, reason: PICK_REASONS.capped,
        alternative: { routeId: over.routeId, extraPct: round2(pointsMore(over, cheapest)) },
      };
    }
    return { routeId: cheapest.routeId, profile, reason: PICK_REASONS.noSplit };
  }
  const split = pool.find((q) => q.split);
  if (split && split !== cheapest && pointsMore(split, cheapest) <= SPLIT_SWITCH_POINTS) {
    return { routeId: split.routeId, profile, reason: PICK_REASONS.switch };
  }
  return { routeId: cheapest.routeId, profile, reason: PICK_REASONS.cheapest };
}

/** What the "Use 2 unrelated companies" switch reads from a route. */
export interface SwitchCandidate extends Candidate {
  /** Two unrelated companies, one after the other, and no wait in the user's own wallet. */
  two: boolean;
  /** The coins wait in the user's own wallet between steps. Never a "Swap now" pick. */
  held: boolean;
  /** The coin between the 2 companies, for a route at 2 exchanges (R7). */
  middle?: Middle;
  /** A route from the wide search (R8): its middle coin is not XMR or ZEC. */
  wide?: boolean;
}

/** The two picks behind the switch, and where the switch starts. */
export interface Picks {
  /** Switch on: the best route at 2 unrelated companies. Null when the pair has none. */
  split: Pick | null;
  /** Switch off: the pick among the other routes, with the split route as its alternative. */
  cheapest: Pick | null;
  /**
   * The switch starts on: a split route exists, and it costs at most SPLIT_SWITCH_POINTS more than the off pick.
   * When `cheapest` is the same route as `split`, on and off are the same and a page shows no switch.
   */
  splitOn: boolean;
  /** Why the switch starts off before any cost check: a small swap, or stablecoin to stablecoin. */
  why?: "small" | "stable";
}

/**
 * The picks for the "Use 2 unrelated companies" switch. Never a quarantined route and never T3, T1 first.
 * Off: the same rule as the cheapest profile, among routes that are not split over 2 companies and do not wait.
 * On: the route at 2 unrelated companies that pays the most. Income is not an input.
 */
export function pickSwitch(list: SwitchCandidate[]): Picks {
  const able = list.filter((q) => !q.quarantine && q.tier !== "T3" && Number(q.amountOut) > 0);
  const byOut = <T extends Candidate>(xs: T[]): T[] => [...xs].sort((a, b) => Number(b.amountOut) - Number(a.amountOut));
  const twos = able.filter((q) => q.two);
  const t1 = twos.filter((q) => q.tier === "T1");
  const pool = byOut(t1.length > 0 ? t1 : twos);
  // XMR in the middle hides the amount between the 2 companies. It is picked unless ZEC, or a route from the wide
  // search, pays more than MIDDLE_PREF_POINTS better.
  const top = pool[0];
  const xmr = top && (top.middle === "zec" || top.wide) ? pool.find((q) => q.middle === "xmr") : undefined;
  const best = xmr && top && pointsMore(xmr, top) <= MIDDLE_PREF_POINTS ? xmr : top;
  const split: Pick | null = best ? { routeId: best.routeId, profile: "split", reason: PICK_REASONS.two } : null;
  // Off picks among the routes that use 1 company and do not wait. choose() drops quarantined and T3 routes itself.
  const off = choose(list.filter((q) => !q.two && !q.held), "cheapest");
  const offC = off ? list.find((q) => q.routeId === off.routeId) : undefined;
  if (!off || !offC) {
    // Nothing usable for off. With a split route, on and off are the same route, so there is no switch to show.
    // With none, the off pick is the best route that does not wait in the wallet.
    return best ? { split, cheapest: split, splitOn: true } : { split: null, cheapest: choose(list.filter((q) => !q.held), "cheapest"), splitOn: false };
  }
  if (!best) return { split: null, cheapest: off, splitOn: false };
  // Every route is compared the same way: the switch starts on when the split route costs at most SPLIT_SWITCH_POINTS more.
  const extraPct = round2(pointsMore(best, offC));
  const cheapest: Pick = { ...off, alternative: { routeId: best.routeId, extraPct } };
  return { split, cheapest, splitOn: pointsMore(best, offC) <= SPLIT_SWITCH_POINTS };
}

/** Pick reasons for the sorts other than price. */
export const SORT_REASONS: Record<Exclude<Priority, "price">, { one: string; two: string }> = {
  speed: { one: "The fastest route.", two: "The fastest route where no swap company sees both sides." },
  trust: { one: "The route with the best trust score.", two: "The route with the best trust score where no swap company sees both sides." },
  privacy: { one: "The route with the best privacy score.", two: "The route with the best privacy score where no swap company sees both sides." },
};

/**
 * The switch picks for a sort other than price. `list` is in the order of that sort. Never a quarantined route and
 * never T3. T1 first, as for price. On: the first route at 2 unrelated companies. Off: the first route at 1 company
 * that does not wait in the user's wallet. `alternative` gives the price gap, so the page says what the switch costs.
 * `splitOn` is false here: the caller sets it from the price rule and the price gap of these picks.
 */
export function pickInOrder(list: SwitchCandidate[], priority: Exclude<Priority, "price">): Picks {
  const able = list.filter((q) => !q.quarantine && q.tier !== "T3" && Number(q.amountOut) > 0);
  const first = <T extends Candidate>(xs: T[]): T | undefined => xs.find((q) => q.tier === "T1") ?? xs[0];
  const reason = SORT_REASONS[priority];
  const two = first(able.filter((q) => q.two));
  const one = first(able.filter((q) => !q.two && !q.held));
  const split: Pick | null = two ? { routeId: two.routeId, profile: "split", reason: reason.two } : null;
  if (!one) {
    if (split) return { split, cheapest: split, splitOn: false };
    const any = first(able.filter((q) => !q.held)) ?? first(able);
    return { split: null, cheapest: any ? { routeId: any.routeId, profile: "cheapest", reason: reason.one } : null, splitOn: false };
  }
  const cheapest: Pick = { routeId: one.routeId, profile: "cheapest", reason: reason.one, ...(two ? { alternative: { routeId: two.routeId, extraPct: round2(pointsMore(two, one)) } } : {}) };
  return { split, cheapest, splitOn: false };
}

/** How many percentage points more `a` costs than `b`. */
export function pointsMore(a: Candidate, b: Candidate): number {
  if (a.costPct !== undefined && b.costPct !== undefined) return a.costPct - b.costPct;
  const ob = Number(b.amountOut);
  return ob > 0 ? ((ob - Number(a.amountOut)) / ob) * 100 : Infinity;
}

/** Annotate, pick for the profile, then sort for the priority with the pick first. The order is stable for ties. */
export function rank(quotes: Quote[], opts: RankOptions = {}): { quotes: Quote[]; pick: Pick | null } {
  const now = opts.now ?? Date.now();
  const priority = opts.priority ?? "price";
  const scored = quotes.map((q) => annotate(q, opts.reference, now));
  const pick = pickRoute(scored, opts.profile ?? DEFAULT_PROFILE);
  const key = (q: Quote): number => {
    switch (priority) {
      case "price": return Number(q.amountOut) * -1;
      case "speed": return q.etaMinutes ?? 1e9;
      case "trust": return -(q.trust ?? 0) * 1e6 + Number(q.amountOut) * -1e-9;
      case "privacy": return -(q.privacy ?? 0) * 1e6 + Number(q.amountOut) * -1e-9;
    }
  };
  const sorted = scored.sort((a, b) => key(a) - key(b)).map((q) => (pick && q.routeId === pick.routeId ? { ...q, pick: true } : q));
  const i = sorted.findIndex((q) => q.pick);
  if (i > 0) sorted.unshift(...sorted.splice(i, 1));
  return { quotes: sorted, pick };
}

export function clamp(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
