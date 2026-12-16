import type { PublicQuote, PublicRoute, QuotesResponse } from "./api";
import { ago } from "./format";

/**
 * Companies the page asks for a price only when the person asks (Trocador). An ask the page makes on its own (a
 * timer, a retry after a 429, back on the tab) sends auto=1, and the server skips them. The page then keeps their
 * routes from the person's own last ask, marked with their age, until those end.
 */
export const ON_DEMAND_ONLY: readonly string[] = ["trocador"];

/**
 * New prices wait for this pause in typing, so the server asks the companies only when the person stops typing. A
 * new pair, sort or a tap on Refresh asks at once.
 */
export const TYPING_PAUSE_MS = 600;

/**
 * A kept route ends this long after its price was read. The server keeps the prices of an answer for 10 minutes,
 * so an order from it can still be made.
 */
export const KEPT_MAX_MS = 9 * 60_000;

/**
 * The page's own ask, not the person's (it goes with auto=1). The person asks with a tap on Refresh or Try again
 * (`tap`), or by a change to the pair, the amount or a choice: `key` is not `last`, the key of the last ask. The first
 * ask when the page opens (`last` is empty) is the page's own, as is one after the page changed the pair itself
 * (`pageChange`), and one with the same key (a timer, a retry, back on the tab, back from an order page).
 */
export function pageAsk(o: { tap: boolean; last: string; key: string; pageChange: boolean }): boolean {
  if (o.tap) return false;
  return o.last === "" || o.key === o.last || o.pageChange;
}

/** The routes kept from the person's own last ask, and what that ask was. */
export interface Kept {
  key: string;
  /** When the prices were read. */
  at: number;
  quoteSet: string;
  /** Each route with its place in that answer, so it stays where it was. */
  routes: { r: PublicRoute; at: number }[];
  quotes: PublicQuote[];
}

/** The same pair, amount and choice. */
const keyOf = (res: Pick<QuotesResponse, "from" | "to" | "amount" | "mode" | "middle">): string =>
  `${res.from}>${res.to}>${Number(res.amount)}>${res.mode}>${res.middle ?? ""}`;

/** A route with a step at a company that is asked only when the person asks. */
export const onDemand = (r: Pick<PublicRoute, "legs">): boolean => r.legs.some((l) => ON_DEMAND_ONLY.includes(l.provider));

/** What to keep from an answer to the person's own ask. Null when it has no such route. */
export function keepOf(res: QuotesResponse, now: number): Kept | null {
  const routes = res.routes.map((r, at) => ({ r, at })).filter((x) => onDemand(x.r));
  if (routes.length === 0) return null;
  const ids = new Set(routes.map((x) => x.r.routeId));
  return { key: keyOf(res), at: now, quoteSet: res.quoteSet, routes, quotes: res.quotes.filter((q) => ids.has(q.routeId)) };
}

/** A kept route ended: too old, or a step's price has an end time that passed. */
export function keptEnded(k: Kept, now: number): boolean {
  if (now - k.at >= KEPT_MAX_MS) return true;
  return k.routes.some((x) => x.r.legs.some((l) => l.validUntil !== undefined && Date.parse(l.validUntil) <= now));
}

/**
 * An answer to an ask the page made on its own, with the kept routes put back where they were. Each carries the
 * answer it came from (`quoteSet`), for its order, and its age (`keptAt`). They are never the pick. Nothing is put
 * back for another pair, amount or choice, or when the kept routes ended: then `kept` is null.
 */
export function mergeKept(res: QuotesResponse, kept: Kept | null, now: number): { res: QuotesResponse; kept: Kept | null } {
  if (!kept || kept.key !== keyOf(res) || keptEnded(kept, now)) return { res, kept: null };
  const have = new Set(res.routes.map((r) => r.routeId));
  const keptAt = new Date(kept.at).toISOString();
  const add = kept.routes.filter((x) => !have.has(x.r.routeId));
  if (add.length === 0) return { res, kept };
  const routes = [...res.routes];
  for (const { r, at } of add) {
    const { pick: _p, ...rest } = r;
    routes.splice(Math.min(at, routes.length), 0, { ...rest, quoteSet: kept.quoteSet, keptAt });
  }
  const ids = new Set(add.map((x) => x.r.routeId));
  const quotes = [...res.quotes, ...kept.quotes.filter((q) => ids.has(q.routeId)).map((q) => { const { pick: _p, ...rest } = q; return rest; })];
  // No failure line for a company whose route is kept: it was not asked.
  const failures = res.failures.filter((f) => !ON_DEMAND_ONLY.includes(f.provider));
  return { res: { ...res, routes, quotes, failures }, kept };
}

/** The tag on a kept route: how old its price is, "3 min ago". */
export const keptTag = (keptAt: string, now: number): string => ago(keptAt, now);

/**
 * When the price of a route ends, for the order review: the first end time of its quote, or of its first step, and
 * for a kept route KEPT_MAX_MS after it was read, whichever is sooner. Undefined when none is known.
 */
export function untilOf(r: Pick<PublicRoute, "legs" | "keptAt">, q?: Pick<PublicQuote, "validUntil">): string | undefined {
  const own = q?.validUntil ?? r.legs[0]?.validUntil;
  if (!r.keptAt) return own;
  const k = Date.parse(r.keptAt) + KEPT_MAX_MS;
  if (!Number.isFinite(k)) return own;
  return own && Date.parse(own) < k ? own : new Date(k).toISOString();
}
