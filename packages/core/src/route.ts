import type { Asset } from "./assets.js";
import { PAYS_SHIELDED_ZEC, factsStale, recentBadFill, tierOf, type Custody, type ProviderId, type Tier } from "./facts.js";
import { ourFeePct } from "./fee.js";
import { legsOf, seesBothEnds } from "./knowledge.js";
import { isMiddle, switchStart } from "./middle.js";
import { sameBackend } from "./ownership.js";
import type { Leg, Quote } from "./quote.js";
import { pairNoisePct, ratesOf, type Reference } from "./reference.js";
import { DEFAULT_PROFILE, SPLIT_SWITCH_POINTS, annotate, choose, clamp, costPct, isNewService, pickInOrder, pickSwitch, round2, type Candidate, type Pick, type Picks, type Priority, type Profile, type SwitchCandidate } from "./score.js";

/**
 * A route is 1 to 3 legs. Each leg is one provider's quote. The next leg is
 * quoted on the previous leg's output, less the network fee the user pays when
 * the coins pass through a wallet the user holds.
 *
 * Kinds, from the route plan (section 5.2):
 * - R1 Direct: one exchange.
 * - R2 Two parts: A to XMR at one exchange, paid to your own Monero wallet. Later, when you choose,
 *   XMR to B at an exchange, with an amount you type. Each part is a swap the app runs today.
 * - R3 Shielded Exit: XMR to ETH at an exchange, to a fresh wallet you hold, then 1Click to shielded ZEC.
 * - R4 Shielded Entry: 1Click to your own shielded ZEC wallet. Step 2, ZEC to XMR at an exchange, comes later.
 * - R5 Two Doors: 1Click to BTC, paid straight to an exchange's deposit, then BTC to XMR.
 * - R6 Pool Crossing: your shielded ZEC to a 1Click deposit, ZEC to BTC, then BTC to XMR at an exchange.
 * - R7 Split, 2 companies: A to M at one exchange, paid straight to a second, unrelated exchange's deposit,
 *   then M to B there. M is XMR or ZEC. No wait in the user's wallet.
 * - R8 Via another coin: the wide search. A to a middle coin, and on to B, each step paid straight to the next
 *   company's deposit. 2 steps, or 3 when the third step pays clearly more. Found for price only.
 * - R9 Atomic: one eigenwallet maker.
 * - R10 ZEC hop: 1Click on both sides of your own shielded ZEC wallet. One operator sees both ends.
 * - SP: one slice of a split order. See `planSplit`.
 */
export type RouteKind = "R1" | "R2" | "R3" | "R4" | "R5" | "R6" | "R7" | "R8" | "R9" | "R10" | "SP";

/** L0: quotes and link-out, keys stay with the user. L1: we create orders by API, never hold coins. */
export type LegalClass = "L0" | "L1";

export const ROUTE_NAMES: Record<RouteKind, string> = {
  R1: "Direct", R2: "2 parts", R3: "Shielded Exit", R4: "Shielded Entry", R5: "Two Doors", R6: "Pool Crossing", R7: "Split, 2 companies", R8: "Via another coin", R9: "Atomic swap", R10: "ZEC hop, one company", SP: "Split for price",
};

export const MAX_LEGS = 3;

/** One step of a route, for the page. */
export interface RouteStep {
  kind: "send" | "swap" | "hold" | "receive" | "app";
  /** "You" or an operator name. */
  who: string;
  /** Asset id the step moves. */
  asset: string;
  amount?: string;
  text: string;
}

export interface RouteLeg {
  quote: Quote;
  custody: Custody;
  /** Who can hold the coins during this leg. */
  holder: string;
  /** The output of this leg goes to a wallet the user holds, not straight to the next operator. */
  userHeld: boolean;
  /** Network fee the user pays to send this leg's output on, in its `to` unit. */
  networkFee?: string;
  /** Priced now, ordered later when the user comes back. */
  deferred?: boolean;
}

/**
 * Where the user holds the coins between legs. The user picks when to send them on, and how much.
 * The software never suggests a wait time or an amount.
 */
export interface WaitLadder {
  /** Index of the leg whose output the user holds. */
  afterLeg: number;
  asset: string;
  note: string;
}

export interface Route {
  routeId: string;
  kind: RouteKind;
  name: string;
  from: Asset;
  to: Asset;
  amountIn: string;
  amountOut: string;
  legs: RouteLeg[];
  /** Sum of the legs' minutes. Null when a leg does not say. The user's own wait is not in it. */
  etaMinutes: number | null;
  /** Operator names in path order. */
  operators: string[];
  /** No single operator, and no two with one backend, sees both the input and the final output. */
  splitKnowledge: boolean;
  /** Backends that see both ends. Empty when split. */
  seesBoth: string[];
  whoSees: string[];
  legal: LegalClass;
  steps: RouteStep[];
  waitLadder?: WaitLadder;
  /** Orders for this route run here. False: the page shows the steps and the quotes only. */
  orderable: boolean;
  /** The addresses an order for this route asks for. Set when `orderable`. */
  needs?: RouteNeeds;
  notes: string[];
  /** Filled by the ranker. */
  costPct?: number;
  trust?: number;
  privacy?: number;
  ourFee?: number;
  ourIncome?: string;
  tier?: Tier;
  factsStale?: boolean;
  badges?: string[];
  quarantine?: string;
  /**
   * Set by the ranker when a company on the route does not take orders from us now. `orderable` is then false too.
   * The route still shows, so prices compare, and it is never the pick.
   */
  orderNote?: string;
  pick?: boolean;
  /** SP only: which part, and of how many. */
  part?: { index: number; of: number };
}

/**
 * Network fees a user pays to send on from a wallet the user holds, in the asset's unit.
 * Zcash: ZIP 317 asks 5000 zatoshi per logical action; a shielded spend to a transparent
 * address is about 3 actions. Ether: a plain send at up to about 14 gwei, an estimate.
 */
export const NETWORK_FEES: Record<string, { amount: string; source: string }> = {
  zec: { amount: "0.00015", source: "ZIP 317: 5000 zatoshi per action, about 3 actions (https://zips.z.cash/zip-0317)" },
  eth: { amount: "0.0003", source: "Estimate: 21000 gas at up to about 14 gwei" },
};

export interface LegInput {
  quote: Quote;
  userHeld?: boolean;
  deferred?: boolean;
  /** What this operator sees, when the default sentence is wrong for the route. */
  sees?: string;
}

export interface ComposeInput {
  kind: RouteKind;
  legs: LegInput[];
  routeId?: string;
  notes?: string[];
  /** Text for the first step, when the user sends in a special way (for example from a shielded wallet). */
  sendText?: string;
}

/** Floor a positive number to `places` decimals, as a plain decimal string. */
export function floorTo(n: number, places: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  const f = 10 ** places;
  const v = Math.floor(n * f + 1e-6) / f;
  return v.toFixed(places).replace(/\.?0+$/, "") || "0";
}

/** The amount the next leg is quoted on: this leg's output less the user's send fee, floored to the asset's decimals (8 at most). Null when nothing is left. */
export function nextAmountIn(prev: Quote, networkFee: string | undefined): string | null {
  const left = Number(prev.amountOut) - Number(networkFee ?? 0);
  const out = floorTo(left, Math.min(prev.to.decimals, 8));
  return Number(out) > 0 ? out : null;
}

/** The fee the user pays to send `asset` on from a held wallet. */
export function heldFee(asset: Asset): string | undefined {
  return NETWORK_FEES[asset.id]?.amount;
}

/** Round sizes: 1, 2 and 5 times a power of ten. */
export function ladderFloor(x: number): number {
  if (!(x > 0)) return 0;
  const p = 10 ** Math.floor(Math.log10(x) + 1e-12);
  for (const m of [5, 2, 1]) if (m * p <= x * (1 + 1e-12)) return tidy(m * p);
  return tidy(p / 2);
}

/** Greedy ladder parts of `amount`, each at most `cap`, at most `maxParts` of them. */
export function ladderParts(amount: number, maxParts: number, cap = Infinity): { parts: number[]; kept: number } {
  const parts: number[] = [];
  let left = amount;
  while (parts.length < maxParts) {
    const v = ladderFloor(Math.min(left, cap));
    if (!(v > 0) || v > left * (1 + 1e-12) || v < amount * 1e-6) break;
    parts.push(v);
    left = tidy(left - v);
  }
  return { parts, kept: tidy(Math.max(0, left)) };
}

function tidy(n: number): number {
  return Number(n.toPrecision(12));
}

function str(n: number): string {
  return floorTo(n, 12);
}

/** Data for a held hop. Nothing is held by us. No wait time and no amount: those are the user's own choice. */
export function waitLadder(afterLeg: number, held: Quote): WaitLadder {
  return {
    afterLeg,
    asset: held.to.id,
    note: "You hold these coins in your own wallet. You choose when to send them on, and how much. We hold nothing.",
  };
}

/** The legs of a route as knowledge legs: only the first leg can see the input, only the last the output. */
export function routeKnowledge(legs: RouteLeg[], sees: (string | undefined)[] = []): Leg[] {
  if (legs.length === 1) return legsOf(legs[0]!.quote);
  const last = legs.length - 1;
  return legs.flatMap((l, i) => legsOf(l.quote).map((k) => ({
    ...k,
    seesInput: i === 0 && k.seesInput,
    seesOutput: i === last && k.seesOutput,
    sees: sees[i] ?? defaultSees(legs, i),
  })));
}

function defaultSees(legs: RouteLeg[], i: number): string {
  const l = legs[i]!;
  const q = l.quote;
  const next = legs[i + 1];
  const pays = !next ? `your ${q.to.symbol} address` : l.userHeld ? `your own ${q.to.symbol} wallet` : `the deposit address of ${operatorName(next.quote)}`;
  const refund = refundSees(legs, i);
  if (i === 0) return list([`where your ${q.from.symbol} comes from`, "the amount", pays, ...refund]);
  const prev = legs[i - 1]!;
  const comes = prev.userHeld ? `your own ${q.from.symbol} wallet` : `${operatorName(prev.quote)}'s payout`;
  return list([`a deposit from ${comes}`, "the amount", pays, ...refund]);
}

/** "a, b, and c". */
function list(xs: string[]): string {
  return xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")}, and ${xs[xs.length - 1]}`;
}

/** The refund address this step's order gets, when orders run here and its provider takes one. Empty or one item. */
export function refundSees(legs: { quote: Quote; userHeld: boolean }[], i: number): string[] {
  const q = legs[i]!.quote;
  return chainable(legs) && TAKES_REFUND.includes(q.provider) ? [`your ${q.from.symbol} refund address`] : [];
}

/** The operator's name for a quote: the exchange behind an aggregator when it names one. */
export function operatorName(q: Quote): string {
  if (q.facts.kind === "atomic_swap") return q.via ? `Maker ${q.via}` : q.facts.name;
  return q.via ? `${q.facts.name} via ${q.via}` : q.facts.name;
}

/** Build a route from its legs. Throws when the legs do not connect, or a leg asks for more than the one before it paid. */
export function composeRoute(input: ComposeInput): Route {
  const n = input.legs.length;
  if (n < 1 || n > MAX_LEGS) throw new Error(`a route has 1 to ${MAX_LEGS} legs`);
  const legs: RouteLeg[] = input.legs.map((l, i) => {
    const q = l.quote;
    const next = input.legs[i + 1];
    if (next) {
      if (next.quote.from.id !== q.to.id) throw new Error(`leg ${i + 2} starts with ${next.quote.from.id}, leg ${i + 1} pays ${q.to.id}`);
      const fee = l.userHeld ? heldFee(q.to) : undefined;
      const most = Number(q.amountOut) - Number(fee ?? 0);
      if (Number(next.quote.amountIn) > most * (1 + 1e-9)) throw new Error(`leg ${i + 2} asks for more than leg ${i + 1} pays`);
    }
    const fee = next && l.userHeld ? heldFee(q.to) : undefined;
    return {
      quote: q,
      custody: q.facts.custody,
      holder: q.facts.custody === "none" ? "No one: the protocol locks both sides" : q.facts.holders[0] ?? q.facts.name,
      userHeld: !!next && !!l.userHeld,
      ...(fee ? { networkFee: fee } : {}),
      ...(l.deferred ? { deferred: true } : {}),
    };
  });
  const first = legs[0]!.quote;
  const last = legs[n - 1]!.quote;
  const know = routeKnowledge(legs, input.legs.map((l) => l.sees));
  const both = seesBothEnds(know);
  const etas = legs.map((l) => l.quote.etaMinutes);
  const held = legs.findIndex((l) => l.userHeld);
  const notes = [...(input.notes ?? [])];
  if (legs.some((l) => l.deferred)) notes.push("Step 2 is priced again when you come back. The amount shown for it is today's price.");
  const route: Route = {
    routeId: input.routeId ?? (n === 1 ? first.routeId : `${input.kind.toLowerCase()}:${legs.map((l) => l.quote.routeId).join("+")}`),
    kind: input.kind,
    name: ROUTE_NAMES[input.kind],
    from: first.from,
    to: last.to,
    amountIn: first.amountIn,
    amountOut: last.amountOut,
    legs,
    etaMinutes: etas.some((e) => e === null) ? null : etas.reduce<number>((s, e) => s + (e ?? 0), 0),
    operators: legs.map((l) => operatorName(l.quote)),
    splitKnowledge: both.length === 0,
    seesBoth: both,
    whoSees: whoSeesRoute(know, legs),
    legal: chainable(legs) ? "L1" : "L0",
    steps: stepsOf(legs, input.sendText),
    ...(held >= 0 ? { waitLadder: waitLadder(held, legs[held]!.quote) } : {}),
    orderable: chainable(legs),
    notes,
  };
  if (route.orderable) route.needs = routeNeeds(legs);
  return route;
}

/** Providers whose orders take a refund address from us. The others refund through their support. */
export const TAKES_REFUND: readonly ProviderId[] = ["exolix", "wizardswap", "godex", "trocador", "houdini", "oneclick", "relay"];

/**
 * Exchanges that the step before can not pay into. 1Click pays up to an hour after the exchange order
 * is made, plus its own swap time, and an exchange pays after its own confirmations. WizardSwap asks
 * for the deposit within 15 minutes.
 */
export const SHORT_WINDOW_IDS: readonly ProviderId[] = ["wizardswap"];

/** A quote whose order swaps what arrives: a float rate, at an exchange with no short deposit window. */
export function takesAnyAmount(q: Quote): boolean {
  return q.rateType === "float" && !SHORT_WINDOW_IDS.includes(q.provider);
}

/**
 * Orders for these legs can run here, without our hands on any coin. Every leg's
 * orders run here, and every link that does not pass through the user's own
 * wallet has 1Click on one side (1Click can pay an exact amount into the next
 * deposit, or take whatever the leg before it pays), or ends at an exchange
 * whose order swaps any amount that arrives.
 */
export function chainable(legs: { quote: Quote; userHeld: boolean }[]): boolean {
  if (legs.length === 0 || !legs.every((l) => l.quote.facts.execution === "here")) return false;
  return legs.every((l, i) => {
    const next = legs[i + 1];
    return !next || l.userHeld || l.quote.provider === "oneclick" || next.quote.provider === "oneclick" || takesAnyAmount(next.quote);
  });
}

/** An exchange pays this leg's deposit straight from its own order: no user wallet and no 1Click between them. */
export function paidByExchange(legs: { quote: Quote; userHeld: boolean }[], i: number): boolean {
  const prev = legs[i - 1];
  return !!prev && !prev.userHeld && prev.quote.provider !== "oneclick" && legs[i]!.quote.provider !== "oneclick";
}

/** What an order asks the user for. Asset ids. */
export interface RouteNeeds {
  /** The final payout. */
  payout: string;
  /** One refund address per asset a leg takes in, when that leg's provider refunds to an address. */
  refunds: string[];
  /**
   * Refund addresses the user may leave empty: a coin the user never held, paid by one exchange into the
   * next (R7). With none, a refund goes through that exchange's support.
   */
  optionalRefunds?: string[];
  /** The user's own wallet for each asset the user holds between steps. A held ZEC wallet is shielded-only when its company pays one. */
  holds: string[];
  /** The ZEC payout must be shielded-only: the route promises a shielded exit, and its last company pays one. */
  shieldedPayout?: true;
  /** The ZEC payout must be transparent (t1 or t3): the last company is not known to pay a shielded address. */
  transparentPayout?: true;
  /** Refund addresses that must be shielded-only: 1Click takes ZEC in and would refund it on chain. */
  shieldedRefunds?: string[];
  /** Held coins that must go to a transparent address (t1 or t3): the company that pays them is not known to pay a shielded one. */
  transparentHolds?: string[];
  /** Refund addresses that must be transparent, for the same reason. */
  transparentRefunds?: string[];
}

export function routeNeeds(legs: RouteLeg[]): RouteNeeds {
  const refundLegs = legs.map((l, i) => ({ l, i })).filter(({ l }) => TAKES_REFUND.includes(l.quote.provider));
  const optional = new Set(refundLegs.filter(({ i }) => paidByExchange(legs, i)).map(({ l }) => l.quote.from.id));
  const required = new Set(refundLegs.filter(({ i }) => !paidByExchange(legs, i)).map(({ l }) => l.quote.from.id));
  for (const id of required) optional.delete(id);
  const refunds = [...required];
  const optionalRefunds = [...optional];
  const holds = [...new Set(legs.filter((l) => l.userHeld).map((l) => l.quote.to.id))];
  const last = legs[legs.length - 1]!.quote;
  // A route that ends in ZEC: shielded only when the company that pays it is known to pay a shielded address.
  const zecOut = legs.length > 1 && last.to.chain === "zcash";
  const shieldedPayout = zecOut && PAYS_SHIELDED_ZEC.includes(last.provider);
  const transparentPayout = zecOut && !shieldedPayout;
  const shieldedRefunds = [...new Set(legs.filter((l) => l.quote.provider === "oneclick" && l.quote.from.chain === "zcash").map((l) => l.quote.from.id))];
  const transparentHolds = [...new Set(legs.filter((l) => l.userHeld && l.quote.to.chain === "zcash" && !PAYS_SHIELDED_ZEC.includes(l.quote.provider)).map((l) => l.quote.to.id))];
  const transparentRefunds = [...new Set(refundLegs.filter(({ l }) => l.quote.from.chain === "zcash" && !PAYS_SHIELDED_ZEC.includes(l.quote.provider)).map(({ l }) => l.quote.from.id))];
  return {
    payout: last.to.id, refunds, holds,
    ...(optionalRefunds.length > 0 ? { optionalRefunds } : {}),
    ...(shieldedPayout ? { shieldedPayout: true as const } : {}),
    ...(transparentPayout ? { transparentPayout: true as const } : {}),
    ...(shieldedRefunds.length > 0 ? { shieldedRefunds } : {}),
    ...(transparentHolds.length > 0 ? { transparentHolds } : {}),
    ...(transparentRefunds.length > 0 ? { transparentRefunds } : {}),
  };
}

/** A one-provider quote as a route: R9 for an atomic maker, else R1. */
export function directRoute(q: Quote): Route {
  return composeRoute({ kind: q.facts.kind === "atomic_swap" ? "R9" : "R1", legs: [{ quote: q }] });
}

function whoSeesRoute(know: Leg[], legs: RouteLeg[]): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const k of know) {
    const line = `${k.operator}: ${k.sees}.`;
    if (!seen.has(line)) {
      seen.add(line);
      lines.push(line);
    }
  }
  lines.push(!chainable(legs)
    ? "This site: only the pair and the amount."
    : legs.length === 1
      ? "This site: the pair and the amount. For an order here, also both addresses, only while it makes the order. It keeps none of it."
      : "This site: the pair and the amount. For an order here, also your addresses and each step's order, only while it makes them. It keeps none of it.");
  return lines;
}

function stepsOf(legs: RouteLeg[], sendText: string | undefined): RouteStep[] {
  const first = legs[0]!.quote;
  const steps: RouteStep[] = [];
  if (legs.length === 1 && first.facts.kind === "atomic_swap") {
    steps.push({ kind: "app", who: "You", asset: first.from.id, amount: first.amountIn, text: `Open the ${first.facts.name} app and swap with ${operatorName(first)}.` });
    steps.push({ kind: "swap", who: operatorName(first), asset: first.to.id, amount: first.amountOut, text: `The protocol locks your ${first.from.symbol} and the maker's ${first.to.symbol}. No one holds both.` });
    steps.push({ kind: "receive", who: "You", asset: first.to.id, amount: first.amountOut, text: `You get about ${first.amountOut} ${first.to.symbol} in your own wallet.` });
    return steps;
  }
  const where = first.facts.execution === "external" ? ` on ${first.facts.name}'s website` : "";
  const send = first.facts.execution === "sign"
    ? `Sign in your phone wallet. It sends ${first.amountIn} ${first.from.symbol} to the ${operatorName(first)} contract.`
    : `Send ${first.amountIn} ${first.from.symbol} from your wallet to ${operatorName(first)}${where}.`;
  steps.push({ kind: "send", who: "You", asset: first.from.id, amount: first.amountIn, text: sendText ?? send });
  legs.forEach((l, i) => {
    const q = l.quote;
    const next = legs[i + 1];
    const op = operatorName(q);
    const to = !next ? `pays your ${q.to.symbol} address` : l.userHeld ? `pays your own ${q.to.symbol} wallet` : `pays it to the deposit address of ${operatorName(next.quote)}`;
    steps.push({ kind: "swap", who: op, asset: q.to.id, amount: q.amountOut, text: `${op} swaps ${q.from.symbol} to about ${q.amountOut} ${q.to.symbol} and ${to}.` });
    if (next && l.userHeld) {
      steps.push({ kind: "hold", who: "You", asset: q.to.id, amount: q.amountOut, text: `You hold the ${q.to.symbol} in your own wallet. You choose when to send it on.` });
      const fee = l.networkFee ? ` The network fee is about ${l.networkFee} ${q.to.symbol}.` : "";
      const later = next.deferred ? " This step is priced when you come back." : "";
      steps.push({ kind: "send", who: "You", asset: q.to.id, amount: next.quote.amountIn, text: `Send ${next.quote.amountIn} ${q.to.symbol} to ${operatorName(next.quote)}.${fee}${later}` });
    }
  });
  const last = legs[legs.length - 1]!.quote;
  steps.push({ kind: "receive", who: "You", asset: last.to.id, amount: last.amountOut, text: `You get about ${last.amountOut} ${last.to.symbol}.` });
  return steps;
}

const TIER_ORDER: Record<Tier, number> = { T1: 1, T2: 2, T3: 3 };

/** What a route or quote says when its company does not take orders from us now. */
export function notTakingNote(name: string): string {
  return `${name} is not taking orders from us right now. Pick another route.`;
}

/** The note for a route with a company in `closed` on it, or undefined. The first such company in path order is named. */
export function closedNote(legs: { quote: Quote }[], closed: ReadonlySet<string> | undefined): string | undefined {
  if (!closed || closed.size === 0) return undefined;
  const leg = legs.find((l) => closed.has(l.quote.provider));
  return leg ? notTakingNote(leg.quote.facts.name) : undefined;
}

/**
 * Fill the ranker fields on a route and on each leg's quote. Income is copied for display only.
 * `closed`: companies that do not take orders from us now. A route with one of them gets `orderNote`, and is not orderable.
 */
export function annotateRoute(r: Route, ref: Reference | undefined, now: number, closed?: ReadonlySet<string>): Route {
  const legs = r.legs.map((l) => ({ ...l, quote: annotate(l.quote, ref, now) }));
  const qs = legs.map((l) => l.quote);
  const c = costPct(r, ratesOf(ref));
  const tier = qs.map((q) => q.tier ?? tierOf(q.facts, now)).reduce<Tier>((w, t) => (TIER_ORDER[t] > TIER_ORDER[w] ? t : w), "T1");
  const stale = qs.some((q) => factsStale(q.facts, now));
  const quarantine = routeQuarantine(r, legs.map((l) => l.quote), c, ref, now);
  const incomes = [...new Set(qs.filter((q) => q.facts.income !== "none").map((q) => `${q.facts.name}: ${q.facts.income}`))];
  const { quarantine: _q, pick: _p, orderNote: _n, ...rest } = r;
  const out: Route = {
    ...rest,
    legs,
    ...(c === null ? {} : { costPct: round2(c) }),
    trust: clamp(Math.min(...qs.map((q) => q.trust ?? 0))),
    privacy: clamp(Math.min(...qs.map((q) => q.privacy ?? 0))),
    ourFee: ourFeePct(),
    ourIncome: incomes.length > 0 ? incomes.join(" ") : "none",
    tier,
    factsStale: stale,
    ...(quarantine ? { quarantine } : {}),
  };
  const shut = closedNote(legs, closed);
  if (shut) {
    out.orderNote = shut;
    out.orderable = false;
  }
  out.badges = routeBadges(out, c, now);
  return out;
}

function routeQuarantine(r: Route, qs: Quote[], c: number | null, ref: Reference | undefined, now: number): string | undefined {
  for (const q of qs) {
    const bad = recentBadFill(q.facts, now);
    if (bad) return `${q.facts.name} had a bad fill on ${bad.at}: ${bad.note}`;
  }
  const noise = pairNoisePct(ref, r.from.reference, r.to.reference);
  if (c !== null && noise !== null && c < -noise) {
    return `It pays ${round2(-c)}% more than the market price. The price noise is ${round2(noise)}%, so it may not pay this.`;
  }
  if (qs.length > 1) {
    const leg = qs.find((q) => q.quarantine);
    if (leg) return `${operatorName(leg)}: ${leg.quarantine}`;
  }
  return undefined;
}

function routeBadges(r: Route, c: number | null, now: number): string[] {
  const qs = r.legs.map((l) => l.quote);
  const b: string[] = [];
  if (r.splitKnowledge) b.push("Split knowledge");
  b.push(r.tier === "T1" ? "Reviewed by us" : r.tier === "T2" ? "Not reviewed by us yet" : "Known disputes or freezes");
  if (r.legs.length > 1) b.push(`${r.legs.length} steps`);
  if (r.waitLadder) b.push("You hold the coins between steps");
  if (r.legs.some((l) => l.deferred)) b.push("Step 2 later");
  if (qs.some((q) => q.rateType === "float") && c !== null && c < 0) b.push("May reprice at deposit");
  if (r.quarantine) b.push("Not picked for you");
  if (r.factsStale) b.push("Terms not checked lately");
  if (qs.some((q) => q.facts.dataToProvider.includes("ip"))) b.push("Gets your IP address when it quotes");
  if (qs.some((q) => q.facts.directConnection && q.facts.kind !== "atomic_swap" && !q.facts.dataToProvider.includes("ip"))) b.push(qs.length > 1 ? "You open a company's site" : "You open its site");
  if (qs.some((q) => q.facts.directConnection && q.facts.kind === "atomic_swap")) b.push("You use its app");
  if (qs.some((q) => isNewService(q.facts, now))) b.push("New service");
  if (r.ourIncome !== "none") b.push("Pays us from its own fee");
  if (r.orderNote) b.push("Not taking orders now");
  else if (!r.orderable && r.legs.length > 1) b.push("Steps only, no order here yet");
  return b;
}

export interface RankRouteOptions {
  priority?: Priority;
  profile?: Profile;
  reference?: Reference;
  now?: number;
  /** The USD value of the amount in. Under JOIN_MIN_USD the switch starts off. */
  usdIn?: number | null;
  /** "now": the pick is never a route that waits in the user's wallet, while another route exists. */
  mode?: "now" | "parts";
  /** Companies that do not take orders from us now. Their routes stay in the list, marked, and are never picked. */
  closed?: ReadonlySet<string>;
}

/** The coin between the 2 exchanges of an R7 route. */
export function middleOf(r: { kind: RouteKind; legs: { quote: Quote }[] }): "xmr" | "zec" | undefined {
  const m = r.kind === "R7" ? r.legs[0]?.quote.to.id : undefined;
  return isMiddle(m) ? m : undefined;
}

/** Two unrelated companies, one after the other, with no wait in the user's wallet: what "Use 2 unrelated companies" means. */
export function twoCompanies(r: { legs: { userHeld: boolean }[]; splitKnowledge: boolean }): boolean {
  return r.legs.length > 1 && r.splitKnowledge && !r.legs.some((l) => l.userHeld);
}

/** The sort key of a route: lower comes first. */
function sortKey(r: Route, priority: Priority): number {
  const out = Number(r.amountOut);
  switch (priority) {
    case "price": return -out;
    case "speed": return r.etaMinutes ?? 1e9;
    case "trust": return -(r.trust ?? 0) * 1e6 - out * 1e-9;
    case "privacy": return -(r.splitKnowledge ? 1e9 : 0) - (r.privacy ?? 0) * 1e6 - out * 1e-9;
  }
}

/**
 * Annotate, pick for the profile, then sort for the priority with the pick first. Income is not an input.
 * `picks` are the two picks behind the "Use 2 unrelated companies" switch, so a page can flip it with no new request.
 * The switch works for every sort. For the price sort its picks pay the most. For another sort they are the first
 * routes in that sort. For another sort the switch starts on only when the price rule starts it on, and the "on" pick
 * of that sort costs at most SPLIT_SWITCH_POINTS more than its "off" pick. Swap in 2 parts keeps the pick for its profile.
 */
export function rankRoutes(routes: Route[], opts: RankRouteOptions = {}): { routes: Route[]; pick: Pick | null; picks: Picks } {
  const now = opts.now ?? Date.now();
  const priority = opts.priority ?? "price";
  const scored = routes.map((r) => annotateRoute(r, opts.reference, now, opts.closed));
  // Swap now: a route that waits in the user's wallet is picked only when no other route can be.
  const held = (r: Route): boolean => r.legs.some((l) => l.userHeld);
  const candidate = (r: Route): Candidate => ({
    routeId: r.routeId, amountOut: r.amountOut, split: r.splitKnowledge,
    ...(r.costPct !== undefined ? { costPct: r.costPct } : {}),
    // A route no order can be made for now is left out of every pick, as a quarantined one is.
    ...(r.quarantine || r.orderNote ? { quarantine: r.quarantine ?? r.orderNote! } : {}),
    ...(r.tier ? { tier: r.tier } : {}),
  });
  const profile = opts.profile ?? DEFAULT_PROFILE;
  const pickPool = opts.mode === "now" ? scored.filter((r) => !held(r)) : scored;
  let pick = choose(pickPool.map(candidate), profile) ?? (opts.mode === "now" ? choose(scored.map(candidate), profile) : null);
  const switchList: SwitchCandidate[] = scored.map((r) => ({
    ...candidate(r), two: twoCompanies(r), held: held(r),
    ...(middleOf(r) ? { middle: middleOf(r)! } : {}),
    ...(r.kind === "R8" ? { wide: true } : {}),
  }));
  let picks = pickSwitch(switchList);
  // A small swap, or stablecoin to stablecoin: the switch starts off, whatever the cost.
  const first = routes[0];
  const start = first ? switchStart(first.from, first.to, opts.usdIn) : "cost";
  if (start !== "cost" && picks.split && picks.cheapest && picks.cheapest.routeId !== picks.split.routeId) {
    picks.splitOn = false;
    picks.why = start;
  }
  const sorted0 = scored.sort((a, b) => sortKey(a, priority) - sortKey(b, priority));
  if (priority !== "price" && opts.mode === "now") {
    // Another sort: the switch picks are the first routes in that sort. The switch starts on only when the price rule
    // starts it on, and this sort's "on" pick costs at most SPLIT_SWITCH_POINTS more than its "off" pick.
    const inOrder = sorted0.map((r) => switchList.find((c) => c.routeId === r.routeId)!);
    const own = pickInOrder(inOrder, priority);
    const extra = own.cheapest?.alternative?.extraPct;
    const splitOn = picks.splitOn && (extra === undefined || extra <= SPLIT_SWITCH_POINTS);
    picks = { ...own, splitOn, ...(picks.why ? { why: picks.why } : {}) };
    pick = (picks.splitOn && picks.split ? picks.split : picks.cheapest) ?? pick;
  }
  const sorted = sorted0.map((r) => (pick && r.routeId === pick.routeId ? { ...r, pick: true } : r));
  const i = sorted.findIndex((r) => r.pick);
  if (i > 0) sorted.unshift(...sorted.splice(i, 1));
  // The split route passed over for its cost comes right after the pick.
  const alt = sorted.findIndex((r) => r.routeId === pick?.alternative?.routeId);
  if (alt > 1) sorted.splice(1, 0, ...sorted.splice(alt, 1));
  return { routes: sorted, pick, picks };
}

/** Split only when the curve bends by more than this many points. */
export const SPLIT_BEND_POINTS = 0.3;
/** Split only orders worth at least this many USD. */
export const SPLIT_MIN_USD = 10_000;
export const SPLIT_MAX_PARTS = 4;

/** Slice sizes for a split: round sizes, each at most half the amount, 2 to 4 parts. The rest stays with the user. */
export function splitSizes(amount: number): { sizes: string[]; kept: string } {
  const cap = ladderFloor(amount / 2);
  const { parts, kept } = ladderParts(amount, SPLIT_MAX_PARTS, cap);
  if (parts.length < 2) return { sizes: [], kept: str(amount) };
  return { sizes: parts.map(str), kept: str(kept) };
}

export interface SplitPlan {
  /** Each slice is its own route, at its own unrelated venue. */
  slices: Route[];
  amountIn: string;
  amountOut: string;
  /** Part of the amount not in any slice: it stays in the user's wallet. */
  kept: string;
  /** How many points better the slices pay than the best single route at the full size. */
  bendPoints: number;
  /** The best single route at the full size, for the comparison. */
  againstRouteId: string;
  note: string;
}

/**
 * Pick one venue per slice, largest slice first: the best route at that size whose operators share no
 * backend with a venue already used. Returns null when the slices cannot all go to unrelated venues,
 * or when they do not beat the best single route by more than SPLIT_BEND_POINTS.
 */
export function planSplit(sizes: string[], kept: string, bySize: Map<string, Route[]>, full: Route[], now = Date.now()): SplitPlan | null {
  if (sizes.length < 2) return null;
  const usable = (r: Route): boolean => r.legs.length === 1 && !r.quarantine && tierOf(r.legs[0]!.quote.facts, now) !== "T3" && Number(r.amountOut) > 0;
  const best = [...full].filter(usable).sort((a, b) => rateOf(b) - rateOf(a))[0];
  if (!best) return null;
  const used: string[] = [];
  const chosen: Route[] = [];
  for (const size of sizes) {
    const options = (bySize.get(size) ?? []).filter(usable).sort((a, b) => Number(b.amountOut) - Number(a.amountOut));
    const hit = options.find((r) => {
      const bs = routeKnowledge(r.legs).map((k) => k.backend);
      return bs.every((x) => used.every((u) => !sameBackend(x, u)));
    });
    if (!hit) return null;
    used.push(...routeKnowledge(hit.legs).map((k) => k.backend));
    chosen.push(hit);
  }
  const inSum = chosen.reduce((s, r) => s + Number(r.amountIn), 0);
  const outSum = chosen.reduce((s, r) => s + Number(r.amountOut), 0);
  const bend = ((outSum / inSum - rateOf(best)) / rateOf(best)) * 100;
  if (!(bend > SPLIT_BEND_POINTS)) return null;
  const of = chosen.length;
  const slices = chosen.map((r, i) => ({ ...r, kind: "SP" as const, name: `${ROUTE_NAMES.SP} ${i + 1} of ${of}`, routeId: `sp${i + 1}:${r.routeId}`, part: { index: i + 1, of }, pick: false }));
  return {
    slices,
    amountIn: str(inSum),
    amountOut: str(outSum),
    kept,
    bendPoints: round2(bend),
    againstRouteId: best.routeId,
    note: "Each part goes to a different company. Together the parts pay more than one swap of the whole amount. This split is for price only.",
  };
}

function rateOf(r: Route): number {
  return Number(r.amountOut) / Number(r.amountIn);
}
