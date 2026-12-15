import {
  PAYS_SHIELDED_ZEC, TAKES_REFUND, asset, floorTo, heldFee, operatorName,
  type ProviderId, type Quote, type Quoted, type Route, type RouteKind,
} from "@unpair/core";
import { checkAddress } from "./address.js";
import { checkMemo, fieldKey, firstFieldProblem, needsOfLegs, type AddressNeeds } from "./fields.js";
import { NO_USER, takesAnyAmount } from "./compose.js";
import { readGapOf } from "./demand.js";
import { ProviderError, isFinal, type Order, type OrderRequest, type OrderStatus, type Provider } from "./types.js";

/**
 * Orders for a route with more than one step. We never hold a coin: each
 * provider pays the next provider's deposit address, or the user's own wallet.
 *
 * A route runs in segments. A segment ends where the user holds the coins
 * (Wait and Ladder, or a step priced later). Inside a segment the orders are
 * created from the last step back to the first, so each step knows where to
 * pay before the user sends anything:
 * - an exchange step after 1Click: the exchange order first, then 1Click pays
 *   it an exact amount (R5, R6);
 * - a 1Click step after an exchange: the 1Click order first, with a flexible
 *   input, then the exchange pays its deposit address (R3);
 * - an exchange step after an exchange: the second order first, at a float
 *   rate, then the first exchange pays its deposit address (R7).
 * The next segment starts when the user comes back to the order link.
 */

export type RouteStatus = OrderStatus | "waiting_you";

/** Every address an order for the route needs. Keys of `refunds` and `holds` are asset ids. */
export interface RouteAddresses {
  payout: string;
  payoutMemo?: string;
  refunds: Record<string, string>;
  holds: Record<string, string>;
}

export interface LegOrder {
  index: number;
  segment: number;
  provider: ProviderId;
  /** The operator, as the route names it. */
  name: string;
  /** The quote's route id, to find the same venue again later. */
  quoteRouteId: string;
  from: string;
  to: string;
  /** What the step was priced at when its order was made, or at quote time for a step not started. */
  amountIn: string;
  amountOut: string;
  /** Where this step pays: the user's final address, the user's own wallet, or the next step's deposit. */
  payTo: "user" | "held" | "next";
  /** How 1Click takes the amount. */
  mode?: "exact_in" | "exact_out" | "flex_in";
  /** Set once the order exists. */
  order?: Order;
  /**
   * The quote this step's order was made from, set once with the order and never changed by a status read: the page
   * and the payout counts compare the company's payment with it.
   */
  quoted?: Quoted;
  /** When the order was last read from the provider (ms). */
  checkedAt?: number;
  /** When the order was first read as ended ("expired"), in ms. */
  endedAt?: number;
  /**
   * Send to this step by this time (ISO), so its company can pay the next step before that order ends. Set when the
   * step pays the next step's deposit and that order, or a later one, has an end time. Earlier than `order.expiresAt`
   * when the company gives no end time, or a later one.
   */
  sendBy?: string;
}

export interface RouteOrder {
  routeId: string;
  kind: RouteKind;
  name: string;
  from: string;
  to: string;
  amountIn: string;
  amountOut: string;
  legs: LegOrder[];
  /** Leg indexes per segment. */
  segments: number[][];
  /** The next segment to start. Equal to `segments.length` when every order exists. */
  next: number;
  addresses: RouteAddresses;
  splitKnowledge: boolean;
  seesBoth: string[];
  /** Who sees what, as planned at quote time. */
  planned: string[];
  notes: string[];
}

/**
 * A failure while creating orders. `created` lists the orders that exist anyway.
 * `input` is true when the request was wrong (an address, an amount, a step not
 * ready), not a provider.
 */
export class RouteOrderError extends Error {
  /** `field`: the address field the error is about ("payout", "refund:btc", "hold:zec", "memo"), so the page can show it there. */
  /** `failed`: the company whose order call failed, and its error, so the API can tell an outage from a refusal. */
  constructor(message: string, public readonly created: LegOrder[], public readonly input = false, public readonly field?: string, public readonly failed?: { provider: ProviderId; error: unknown }) {
    super(message);
  }
}

/** The user sends to a 1Click deposit: this long to do it. */
export const USER_WINDOW_MS = 60 * 60_000;
/** An exchange sends to a 1Click deposit: its own confirmations come first. */
export const EXCHANGE_WINDOW_MS = 3 * 60 * 60_000;
/** The shortest time the user gets to send to a 1Click deposit that pays an exchange order with an end time. */
export const MIN_USER_WINDOW_MS = 20 * 60_000;
/** 1Click's swap time when its quote does not say. */
export const ONECLICK_ETA_MS = 15 * 60_000;
/** An exchange that the step before pays (R7) must keep its order open at least this long. */
export const MIN_EXCHANGE_WINDOW_MS = 90 * 60_000;
/** How long a company can take to pay the next step after the user sends: the least we count, whatever its quote says. */
export const PAY_ETA_MS = 60 * 60_000;
/** An exchange order that ended after the step before it paid in is read again for this long: a late deposit can still be processed. */
export const LATE_GRACE_MS = 3 * 24 * 3600_000;

const SETTLED: OrderStatus[] = ["done", "expired", "failed", "refunded"];
const BAD: OrderStatus[] = ["expired", "failed", "refunded", "action_required"];

/** Leg indexes per segment: a segment ends at a leg whose output the user holds. */
export function segmentsOf(route: Pick<Route, "legs">): number[][] {
  const out: number[][] = [[]];
  route.legs.forEach((l, i) => {
    out[out.length - 1]!.push(i);
    if (l.userHeld && i < route.legs.length - 1) out.push([]);
  });
  return out;
}

/** Transparent Zcash address kinds (t1, t3). */
const TRANSPARENT = ["p2pkh", "p2sh"];

/** Why `payer` cannot pay this deposit address of the next company, or null. */
export function depositProblem(coin: string, payer: ProviderId, address: string): string | null {
  const c = checkAddress(asset(coin).chain, address);
  if (!c.ok) return `its deposit address did not pass the check (${c.reason})`;
  if (asset(coin).chain === "zcash" && !PAYS_SHIELDED_ZEC.includes(payer) && !TRANSPARENT.includes(c.kind)) return "its ZEC deposit address is not a t-address, and the step before may not pay a shielded one.";
  return null;
}

/**
 * Check every address the route needs, with the same field rules as the page. Returns the first problem, with the
 * key of its field ("payout", "refund:btc", "hold:zec"), or null.
 */
export function routeAddressProblem(route: Route, a: RouteAddresses): { field?: string; error: string } | null {
  const needs = route.needs;
  if (!route.orderable || !needs) return { error: "Orders for this route are not made here." };
  const bad = firstFieldProblem(needs, a);
  if (bad) return bad;
  if (a.payoutMemo?.trim()) {
    const m = checkMemo(route.to.chain, a.payoutMemo);
    if (!m.ok) return { field: "memo", error: m.reason };
  }
  return null;
}

/** Check every address the route needs. Returns the first problem, or null. */
export function checkRouteAddresses(route: Route, a: RouteAddresses): string | null {
  return routeAddressProblem(route, a)?.error ?? null;
}

/** The route as an order record, before any order exists. */
export function planRouteOrder(route: Route, a: RouteAddresses): RouteOrder {
  const segments = segmentsOf(route);
  const segOf = (i: number): number => segments.findIndex((s) => s.includes(i));
  const n = route.legs.length;
  return {
    routeId: route.routeId,
    kind: route.kind,
    name: route.name,
    from: route.from.id,
    to: route.to.id,
    amountIn: route.amountIn,
    amountOut: route.amountOut,
    legs: route.legs.map((l, i) => ({
      index: i,
      segment: segOf(i),
      provider: l.quote.provider,
      name: operatorName(l.quote),
      quoteRouteId: l.quote.routeId,
      from: l.quote.from.id,
      to: l.quote.to.id,
      amountIn: l.quote.amountIn,
      amountOut: l.quote.amountOut,
      payTo: i === n - 1 ? "user" : l.userHeld ? "held" : "next",
    })),
    segments,
    next: 0,
    addresses: clean(a, route),
    splitKnowledge: route.splitKnowledge,
    seesBoth: route.seesBoth,
    planned: route.whoSees,
    notes: [
      ...route.notes,
      ...segments.filter((s) => s.length > 1).map((s) => {
        const legs = s.map((i) => route.legs[i]!.quote);
        if (legs.some((q) => q.provider === "oneclick")) return "The exchange order waits for 1Click's payment. If 1Click is slow and that order ends first, ask the exchange's support with its order id.";
        return `The ${operatorName(legs[legs.length - 1]!)} order waits for the payment from ${operatorName(legs[0]!)}. If that payment is slow and the order ends first, ask ${operatorName(legs[legs.length - 1]!)} support with its order id.`;
      }),
    ],
  };
}

/** Keep only the addresses this route uses. */
function clean(a: RouteAddresses, route: Route): RouteAddresses {
  const pick = (m: Record<string, string>, ids: string[]): Record<string, string> => Object.fromEntries(ids.filter((id) => m[id]).map((id) => [id, m[id]!.trim()]));
  return {
    payout: a.payout.trim(),
    ...(a.payoutMemo?.trim() ? { payoutMemo: a.payoutMemo.trim() } : {}),
    refunds: pick(a.refunds, [...(route.needs?.refunds ?? []), ...(route.needs?.optionalRefunds ?? [])]),
    holds: pick(a.holds, route.needs?.holds ?? []),
  };
}

/**
 * Create the orders of one segment, last step first. `quotes` are the
 * segment's quotes in path order. On a failure nothing is changed in `rec`,
 * and the error lists the orders that exist anyway.
 */
export async function runSegment(rec: RouteOrder, seg: number, quotes: Quote[], list: Provider[]): Promise<LegOrder[]> {
  const idx = rec.segments[seg];
  if (!idx || idx.length !== quotes.length) throw new RouteOrderError("This step does not match the route.", []);
  const created: LegOrder[] = [];
  let downstream: Order | undefined;
  /** The latest time the step after this one can take a payment: its order's end, or its own send-by time. */
  let downstreamBy: number | undefined;
  for (let k = idx.length - 1; k >= 0; k--) {
    const leg = rec.legs[idx[k]!]!;
    const q = quotes[k]!;
    const p = list.find((x) => x.id === leg.provider);
    if (!p?.createOrder) throw new RouteOrderError(`${leg.name}: orders for it are not made here now.`, created);
    const last = k === idx.length - 1;
    const prev = k > 0 ? rec.legs[idx[k - 1]!]! : undefined;
    let payout: string;
    let memo: string | undefined;
    if (last) {
      payout = leg.payTo === "user" ? rec.addresses.payout : rec.addresses.holds[leg.to] ?? "";
      memo = leg.payTo === "user" ? rec.addresses.payoutMemo : undefined;
    } else {
      payout = downstream!.depositAddress;
      memo = downstream!.depositMemo;
      // The next company's deposit address must be one this company can pay. A ZEC deposit from a company that is
      // not known to pay a shielded address must be transparent. Nothing is paid yet: the orders made so far stay unpaid.
      const bad = depositProblem(leg.to, p.id, payout);
      if (bad) throw new RouteOrderError(`${rec.legs[idx[k + 1]!]!.name}: ${bad}`, created);
    }
    const refund = TAKES_REFUND.includes(p.id) ? rec.addresses.refunds[leg.from] : undefined;
    const req: OrderRequest = { quote: q, payoutAddress: payout, user: NO_USER, ...(memo ? { payoutMemo: memo } : {}), ...(refund ? { refundAddress: refund } : {}) };
    let mode: LegOrder["mode"];
    if (p.id === "oneclick") {
      if (!last) {
        // 1Click pays an exact amount into the next step's deposit. It cannot add a memo.
        const nextName = rec.legs[idx[k + 1]!]!.name;
        if (memo) throw new RouteOrderError(`${nextName} asks for a memo, and 1Click cannot send one.`, created);
        if (!takesAnyAmount(quotes[k + 1]!)) throw new RouteOrderError(`${nextName}: its order can end before 1Click pays it.`, created);
        mode = "exact_out";
        req.exactOut = downstream!.amountIn;
        req.depositWindowMs = USER_WINDOW_MS;
        // 1Click must pay before the exchange order ends: the user's window plus 1Click's swap time fit inside it.
        const ends = downstream!.expiresAt ? Date.parse(downstream!.expiresAt) : Number.NaN;
        if (Number.isFinite(ends)) {
          const fit = ends - Date.now() - (q.etaMinutes ? q.etaMinutes * 60_000 : ONECLICK_ETA_MS);
          if (fit < MIN_USER_WINDOW_MS) throw new RouteOrderError(`${nextName}: its order ends too soon for 1Click to pay it.`, created);
          req.depositWindowMs = Math.min(USER_WINDOW_MS, fit);
        }
      } else if (prev && prev.provider !== "oneclick") {
        // An exchange pays this deposit. Its amount can move a little, so 1Click takes what arrives.
        mode = "flex_in";
        req.flexIn = true;
        req.depositWindowMs = EXCHANGE_WINDOW_MS;
      } else {
        mode = "exact_in";
        req.depositWindowMs = USER_WINDOW_MS;
      }
    } else if (!last && rec.legs[idx[k + 1]!]!.provider !== "oneclick") {
      // An exchange pays the next exchange's deposit (R7). The next order must swap what arrives, and stay open long enough.
      const nextLeg = rec.legs[idx[k + 1]!]!;
      if (!takesAnyAmount(quotes[k + 1]!)) throw new RouteOrderError(`${leg.name} cannot pay ${nextLeg.name} an exact amount.`, created);
      // An end time that is missing is unknown, not long: the order is refused.
      const ends = downstream!.expiresAt ? Date.parse(downstream!.expiresAt) : Number.NaN;
      if (!Number.isFinite(ends)) throw new RouteOrderError(`${nextLeg.name}: its order gave no end time, so it can end before step 1 pays it.`, created);
      if (ends - Date.now() < MIN_EXCHANGE_WINDOW_MS) throw new RouteOrderError(`${nextLeg.name}: its order can end before step 1 pays it.`, created);
    }
    let order: Order;
    try {
      order = await p.createOrder(req);
    } catch (e) {
      const msg = e instanceof ProviderError || e instanceof Error ? e.message : String(e);
      // A company that refused one of the user's own addresses: the page shows the error at that field.
      const f = e instanceof ProviderError ? e.field : undefined;
      const field = f === "refund" ? `refund:${leg.from}` : f === "payout" && last && leg.payTo === "user" ? "payout" : f === "payout" && last && leg.payTo === "held" ? `hold:${leg.to}` : undefined;
      throw new RouteOrderError(`${leg.name}: ${msg}`, created, false, field, { provider: p.id, error: e });
    }
    if (order.payoutAddress.trim() !== payout.trim()) {
      created.unshift({ ...leg, order });
      throw new RouteOrderError(`${leg.name}: the order came back with a different payout address.`, created);
    }
    // The user sends early enough for this company to pay the next order before it ends. Unknown is not a time.
    // A quote's time is a typical one, not the longest, and some are fixed numbers (Exolix says 20 minutes, while 10
    // Monero confirmations alone take about 20). So the pay time is never less than PAY_ETA_MS.
    const sendBy = !last && downstreamBy !== undefined ? downstreamBy - Math.max(q.etaMinutes ? q.etaMinutes * 60_000 : 0, PAY_ETA_MS) : undefined;
    // An exact output (1Click pays the next step) is quoted at that amount, for the input 1Click asked for.
    const quoted: Quoted = mode === "exact_out" && req.exactOut
      ? { amountIn: order.amountIn, amountOut: req.exactOut, rateType: q.rateType }
      : { amountIn: q.amountIn, amountOut: q.amountOut, rateType: q.rateType };
    created.unshift({ ...leg, ...(mode ? { mode } : {}), amountIn: order.amountIn, amountOut: order.expectedOut, order, quoted, checkedAt: Date.now(), ...(sendBy !== undefined ? { sendBy: new Date(sendBy).toISOString() } : {}) });
    downstream = order;
    downstreamBy = earliest(order.expiresAt, sendBy);
  }
  return created;
}

/** Validate, plan, and create the first segment's orders. */
export async function startRoute(route: Route, a: RouteAddresses, list: Provider[]): Promise<RouteOrder> {
  const bad = routeAddressProblem(route, a);
  if (bad) throw new RouteOrderError(bad.error, [], true, bad.field);
  const rec = planRouteOrder(route, a);
  const quotes = rec.segments[0]!.map((i) => route.legs[i]!.quote);
  const made = await runSegment(rec, 0, quotes, list);
  return apply(rec, made, 0);
}

/** The earlier of an ISO end time and a time in ms. Undefined when neither is known. */
function earliest(iso: string | undefined, ms: number | undefined): number | undefined {
  const t = iso ? Date.parse(iso) : Number.NaN;
  const all = [Number.isFinite(t) ? t : undefined, ms].filter((x): x is number => x !== undefined);
  return all.length ? Math.min(...all) : undefined;
}

/** When the user must send to this step at the latest: its order's end time or its send-by time, the earlier one. */
export function depositDeadline(l: LegOrder): string | undefined {
  const t = earliest(l.order?.expiresAt, l.sendBy ? Date.parse(l.sendBy) : undefined);
  return t === undefined ? undefined : new Date(t).toISOString();
}

function apply(rec: RouteOrder, made: LegOrder[], seg: number): RouteOrder {
  const legs = rec.legs.map((l) => made.find((m) => m.index === l.index) ?? l);
  return { ...rec, legs, next: seg + 1 };
}

/** The amount the user holds for the next segment, less the send fee: from the last order's payout, else its expected amount. */
export function heldAmount(rec: RouteOrder): string | null {
  const seg = rec.segments[rec.next];
  if (!seg) return null;
  const before = rec.legs[seg[0]! - 1];
  const o = before?.order;
  if (!before || !o) return null;
  const got = Number(o.actualOut ?? o.expectedOut) - Number(heldFee(asset(before.to)) ?? 0);
  const out = floorTo(got, Math.min(asset(before.to).decimals, 8));
  return Number(out) > 0 ? out : null;
}

/**
 * Start the next segment, when the user is back and the coins have arrived.
 * Each step is priced again now, at the same venue, with no user context.
 */
export async function resumeRoute(before: RouteOrder, list: Provider[], amount?: string, change?: AddressChange): Promise<RouteOrder> {
  const { status } = routeStatus(before);
  if (status !== "waiting_you") throw new RouteOrderError(status === "done" ? "This route is finished." : "The step before is not finished yet.", [], true);
  const seg = before.next;
  const idx = before.segments[seg]!;
  // The user can change an address this segment uses, for example after a company refused it.
  const rec = change ? { ...before, addresses: applyChange(before.addresses, change) } : before;
  const bad = segmentAddressProblem(rec, seg);
  if (bad) throw new RouteOrderError(bad.error, [], true, bad.field);
  let amt = amount?.trim() || heldAmount(rec);
  if (!amt || !/^\d+(\.\d+)?$/.test(amt) || !(Number(amt) > 0)) throw new RouteOrderError("The amount must be a positive number.", [], true);
  const quotes: Quote[] = [];
  for (const i of idx) {
    const leg = rec.legs[i]!;
    const p = list.find((x) => x.id === leg.provider);
    if (!p) throw new RouteOrderError(`${leg.name} is not available now.`, []);
    let qs: Quote[];
    try {
      qs = await p.quote({ from: asset(leg.from), to: asset(leg.to), amountIn: amt, user: NO_USER, forOrder: true });
    } catch (e) {
      throw new RouteOrderError(`${leg.name}: ${e instanceof Error ? e.message : String(e)}`, []);
    }
    const q = qs.find((x) => x.routeId === leg.quoteRouteId);
    if (!q || !(Number(q.amountOut) > 0)) throw new RouteOrderError(`${leg.name} gives no price for ${amt} ${asset(leg.from).symbol} now.`, []);
    quotes.push(q);
    amt = floorTo(Number(q.amountOut), Math.min(q.to.decimals, 8));
  }
  const made = await runSegment(rec, seg, quotes, list);
  return apply(rec, made, seg);
}

/** Addresses the user can change before a later segment starts. Keys of `refunds` and `holds` are asset ids. */
export interface AddressChange { payout?: string; payoutMemo?: string; refunds?: Record<string, string>; holds?: Record<string, string> }

/** The addresses with the user's changes. */
export function applyChange(a: RouteAddresses, c: AddressChange): RouteAddresses {
  const memo = c.payoutMemo !== undefined ? c.payoutMemo.trim() : a.payoutMemo;
  const { payoutMemo: _m, ...rest } = a;
  return {
    ...rest,
    ...(c.payout !== undefined ? { payout: c.payout.trim() } : {}),
    ...(memo ? { payoutMemo: memo } : {}),
    refunds: { ...a.refunds, ...trimAll(c.refunds) },
    holds: { ...a.holds, ...trimAll(c.holds) },
  };
}
const trimAll = (m: Record<string, string> | undefined): Record<string, string> => Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => [k, v.trim()]));

/** The route's needs, from the order record: the same rules as when the route was quoted. */
export const needsOf = (rec: RouteOrder): AddressNeeds => needsOfLegs(rec.legs);

/** The first address of a segment that fails the field rules, with its key. Null when all pass. */
export function segmentAddressProblem(rec: RouteOrder, seg: number): { field?: string; error: string } | null {
  const legs = (rec.segments[seg] ?? []).map((i) => rec.legs[i]!);
  const needs = needsOf(rec);
  const used = new Set<string>();
  for (const l of legs) {
    if (l.payTo === "user") used.add("payout");
    if (l.payTo === "held") used.add(`hold:${l.to}`);
    if (TAKES_REFUND.includes(l.provider)) used.add(`refund:${l.from}`);
  }
  const bad = firstFieldProblem(needs, rec.addresses, (f) => used.has(fieldKey(f)));
  if (bad) return bad;
  if (used.has("payout") && rec.addresses.payoutMemo) {
    const m = checkMemo(asset(rec.to).chain, rec.addresses.payoutMemo);
    if (!m.ok) return { field: "memo", error: m.reason };
  }
  return null;
}

/** The address now in a field of the record, for the page to show again. */
export function addressAt(a: RouteAddresses, field: string): string {
  if (field === "payout") return a.payout;
  if (field === "memo") return a.payoutMemo ?? "";
  const m = /^(refund|hold):(.+)$/.exec(field);
  return m ? (m[1] === "refund" ? a.refunds : a.holds)[m[2]!] ?? "" : "";
}

/**
 * An exchange order that ended ("expired", for example Exolix "overdue") while the step before it,
 * in the same segment, paid or may still pay into it. The exchange can still process that late
 * deposit, so the order is read again, for LATE_GRACE_MS after it was first seen ended.
 */
export function lateLeg(rec: RouteOrder, l: LegOrder, now = Date.now()): boolean {
  if (l.order?.status !== "expired") return false;
  const prev = rec.legs[l.index - 1];
  if (!prev?.order || prev.payTo !== "next") return false;
  if (["failed", "refunded", "expired"].includes(prev.order.status)) return false;
  return now - (l.endedAt ?? l.checkedAt ?? 0) < LATE_GRACE_MS;
}

/**
 * Read each open order again, at most every `minGapMs`, or the company's own gap when that is longer (Trocador: 2
 * minutes, see READ_GAPS), on a resume too. A failed read keeps the last state. `may`: a last check by the caller,
 * with the gap for that leg (the server keeps the time of each read in memory, as an old token carries an old time).
 */
export async function refreshRoute(rec: RouteOrder, list: Provider[], now = Date.now(), minGapMs = 5_000, may?: (l: LegOrder, gapMs: number) => boolean): Promise<{ rec: RouteOrder; changed: boolean }> {
  let changed = false;
  const legs = await Promise.all(rec.legs.map(async (l) => {
    const gap = readGapOf(l.provider, minGapMs);
    if (!l.order || (isFinal(l.order) && !lateLeg(rec, l, now)) || now - (l.checkedAt ?? 0) < gap) return l;
    if (may && !may(l, gap)) return l;
    const p = list.find((x) => x.id === l.provider);
    if (!p?.order) return l;
    try {
      const order = await p.order(l.order.track, NO_USER);
      changed = true;
      const endedAt = order.status === "expired" ? l.endedAt ?? now : undefined;
      const { endedAt: _e, ...rest } = l;
      return { ...rest, order: { ...order, ...(l.order.minIn && !order.minIn ? { minIn: l.order.minIn } : {}) }, checkedAt: now, ...(endedAt ? { endedAt } : {}) };
    } catch {
      return l;
    }
  }));
  return { rec: changed ? { ...rec, legs } : rec, changed };
}

/** One status for the route, and the step it is at. */
export function routeStatus(rec: RouteOrder): { status: RouteStatus; leg: number | null } {
  const made = rec.legs.filter((l) => l.order);
  const bad = made.find((l) => BAD.includes(l.order!.status));
  if (bad) return { status: bad.order!.status, leg: bad.index };
  const open = made.find((l) => l.order!.status !== "done");
  if (open) return { status: open.order!.status, leg: open.index };
  if (rec.next < rec.segments.length) return { status: "waiting_you", leg: rec.segments[rec.next]![0]! };
  return { status: "done", leg: null };
}

/**
 * Finished, or waiting for a user who may not come back: the store deletes it after retention.
 * Not finished while an ended exchange order may still process a late deposit.
 */
export function routeSettled(rec: RouteOrder, now = Date.now()): boolean {
  if (rec.legs.some((l) => lateLeg(rec, l, now))) return false;
  const s = routeStatus(rec).status;
  return s === "waiting_you" || SETTLED.includes(s as OrderStatus);
}

/**
 * The step the user sends to now: the first step of the segment that runs, while it waits for the
 * deposit. Null when any step of the route went wrong, when a later step of that segment is not
 * waiting any more (its order ended, so the coins would land on a dead order), or when the deposit
 * time is over. The deposit time ends at the step's send-by time when it has one (`depositDeadline`).
 */
export function sendNow(rec: RouteOrder, now = Date.now()): LegOrder | null {
  if (rec.next === 0) return null;
  if (BAD.includes(routeStatus(rec).status as OrderStatus)) return null;
  const seg = rec.segments[rec.next - 1]!;
  const first = rec.legs[seg[0]!];
  if (!first?.order || first.order.status !== "waiting_deposit") return null;
  const by = depositDeadline(first);
  if (by && Date.parse(by) <= now) return null;
  const rest = seg.slice(1).map((i) => rec.legs[i]!);
  if (rest.some((l) => !l.order || l.order.status !== "waiting_deposit" || (l.order.expiresAt && Date.parse(l.order.expiresAt) <= now))) return null;
  return first;
}

/** Cloudflare runs in front of the site. It sees each request, the IP address included. */
export const EDGE_RECEIPT = "Cloudflare, our network provider in front of this site: your IP address and each request, with your addresses and the amounts. We do not save them.";

/** Who saw what: one line per order that exists, from what we sent it. */
export function receipt(rec: RouteOrder): string[] {
  const lines: string[] = [];
  const legs = rec.legs;
  for (const l of legs) {
    const f = asset(l.from);
    const t = asset(l.to);
    if (!l.order) {
      lines.push(`${l.name}: nothing yet. It gets this step's order when you start it.`);
      continue;
    }
    const prev = legs[l.index - 1];
    const from = !prev ? `your ${f.symbol}` : prev.payTo === "held" ? `${f.symbol} from your own wallet` : `${f.symbol} paid by ${prev.name}`;
    const to = l.payTo === "user" ? `your ${t.symbol} address` : l.payTo === "held" ? `your own ${t.symbol} wallet` : `the deposit address of ${legs[l.index + 1]!.name}`;
    const refund = rec.addresses.refunds[l.from] && TAKES_REFUND.includes(l.provider) ? `, and your ${f.symbol} refund address` : "";
    lines.push(`${l.name}: ${l.order.amountIn} ${from}, a payout to ${to}${refund}.`);
  }
  lines.push(rec.splitKnowledge
    ? "No swap company, and no two with one backend, saw both your input and your output."
    : `These saw both your input and your output: ${rec.seesBoth.join(", ")}.`);
  lines.push("Every order call went from our server. No provider got your IP address from us.");
  lines.push("This site: your addresses, the amounts and each order id, only while it made the orders. It keeps none of it. Your browser holds the order link.");
  lines.push(EDGE_RECEIPT);
  return lines;
}
