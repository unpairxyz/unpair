import type { Middle, PublicRoute, QuotesResponse } from "./api";
import { siteSees } from "./knows";
import { shortName, siteShort, symOf } from "./view";

/** The two choices on home: swap now, or swap in 2 parts with XMR or ZEC in your own wallet between them. */
export type Mode = "now" | "parts";

/**
 * Where the "Use 2 unrelated companies" switch stands.
 * `key` is the pair and amount the default was set for. `byUser`: the user moved the switch for this pair.
 */
export interface SwitchState { key: string; pair: string; on: boolean; byUser: boolean }

/**
 * The switch for a new answer. The default is set once for each pair and amount, from the server's `splitOn`.
 * A price refresh (same pair and amount) never moves it. A switch the user moved stays where the user put it
 * until the pair changes.
 */
export function settle(prev: SwitchState | null, res: Pick<QuotesResponse, "from" | "to" | "amount" | "picks" | "mode">): SwitchState | null {
  if (res.mode === "parts" || !res.picks) return prev;
  const pair = `${res.from}>${res.to}`;
  const key = `${pair}>${Number(res.amount)}`;
  if (prev && prev.key === key) return prev;
  if (prev && prev.byUser && prev.pair === pair) return { ...prev, key };
  return { key, pair, on: !!res.picks.split && res.picks.splitOn, byUser: false };
}

/**
 * The switch shows only when on and off pick different routes. A pair with only split routes (and routes that wait
 * in the wallet) gives the same route for both: turning it off would change nothing.
 */
export const canSplit = (res: Pick<QuotesResponse, "picks">): boolean => !!res.picks?.split && res.picks.cheapest?.routeId !== res.picks.split.routeId;

/**
 * The answer with the pick the switch asks for: its route is marked and first, and `pick` is its reason.
 * The rest keeps the server's order. With no switch picks (Swap in 2 parts), the answer is as it came.
 * Off with no off pick falls back to the server's pick, so a pair with routes never shows "No route".
 */
export function withPick(res: QuotesResponse, on: boolean): QuotesResponse {
  if (!res.picks) return res;
  const p = (on && res.picks.split ? res.picks.split : res.picks.cheapest) ?? res.pick;
  const mark = <T extends { routeId: string; pick?: boolean }>(x: T): T => {
    const { pick: _p, ...rest } = x;
    return (p && x.routeId === p.routeId ? { ...rest, pick: true } : rest) as T;
  };
  const routes = res.routes.map(mark);
  const at = routes.findIndex((r) => r.pick);
  if (at > 0) routes.unshift(...routes.splice(at, 1));
  return { ...res, pick: p, routes, quotes: res.quotes.map(mark) };
}

/** What a company that sees both sides sees, in plain words. */
export const BOTH = "Sees what you send and where it goes";

/** The summary line of Who sees what: how many swap companies see both what you send and where it goes. */
export function bothLine(n: number): string {
  return n === 0 ? "No swap company sees both what you send and where it goes." : `${n} ${n === 1 ? "company sees" : "companies see"} both what you send and where it goes.`;
}

/**
 * The line under the switch: what the route at 2 companies costs more than the route at 1 company.
 * Off or on, the same line shows, for every company. Null with no switch.
 */
export function switchLine(res: Pick<QuotesResponse, "picks">): string | null {
  if (!canSplit(res)) return null;
  const extra = res.picks?.cheapest?.alternative?.extraPct ?? 0;
  return extra > 0 ? `Costs ${extra}% more` : "Costs no more";
}

export interface WhoLine { name: string; provider: string; sees: string }

/** A company's name with the company behind it: "Nanswap via ChangeNOW". */
const withVia = (l: { name: string; via?: string | undefined }): string => `${shortName(l.name)}${l.via && l.via !== l.name ? ` via ${l.via}` : ""}`;

/**
 * Who sees what, short: one line per company, and how many swap companies see both sides.
 * Unpair is not counted: it has its own line (`unpairLine`).
 */
export function whoLines(r: Pick<PublicRoute, "legs" | "splitKnowledge">): { lines: WhoLine[]; both: number } {
  const legs = r.legs;
  if (legs.length === 1) {
    const l = legs[0]!;
    if (l.custody === "none") return { lines: [{ name: l.via ?? l.name, provider: l.provider, sees: `Sees your ${symOf(l.from)} side only` }], both: 0 };
    const names = [shortName(l.name), ...(l.via && l.via !== l.name ? [l.via] : [])];
    return { lines: names.map((name) => ({ name, provider: name === shortName(l.name) ? l.provider : "", sees: BOTH })), both: names.length };
  }
  // One company runs every part: one line, not one per part.
  if (legs.every((l) => l.provider === legs[0]!.provider && l.via === legs[0]!.via)) {
    return { lines: [{ name: withVia(legs[0]!), provider: legs[0]!.provider, sees: `Runs both parts. ${BOTH}.` }], both: 1 };
  }
  const last = legs.length - 1;
  const lines = legs.map((l, i) => ({
    name: withVia(l),
    provider: l.provider,
    sees: i === 0 ? `Sees your ${symOf(l.from)}` : i === last ? `Sees your ${symOf(l.to)} address` : "Sees neither end",
  }));
  return { lines, both: r.splitKnowledge ? 0 : 1 };
}

/** What Unpair sees, short, from the server's own line for this route. */
export const unpairLine = (r: Pick<PublicRoute, "whoSees">): string => siteShort(siteSees(r));

/** The coin to use for the other side when both sides are the same coin. The first that fits, from a fixed list. */
function swapIn(avoid: string, ids: readonly string[]): string {
  return ["btc", "xmr", "usdt-tron", "eth", ...ids].find((id) => id !== avoid && ids.includes(id)) ?? (avoid === "btc" ? "xmr" : "btc");
}

/** XMR and ZEC are the middle coins of 2 parts, so XMR to XMR and ZEC to ZEC are never offered. */
const isMid = (id: string): boolean => id === "xmr" || id === "zec";

/**
 * The same coin on both sides, such as BTC to a new BTC address. Only Swap in 2 parts has it: through your own
 * Monero or Zcash wallet, at 2 different companies. Never XMR to XMR or ZEC to ZEC.
 */
export const sameOk = (from: string, to: string): boolean => from === to && !isMid(from);

/**
 * The pair for a mode. Any two different coins work in both modes, so a pair stays as it is. The same coin twice
 * stays too (Swap in 2 parts takes it, and Swap now offers that). Only XMR or ZEC twice changes.
 */
export function pairFor(_mode: Mode, from: string, to: string, ids: readonly string[]): { from: string; to: string } {
  return from === to && !sameOk(from, to) ? { from, to: swapIn(from, ids) } : { from, to };
}

/**
 * Pick a coin for one side. A coin that is not XMR or ZEC can be on both sides. XMR or ZEC picked for the other
 * side swaps the two, as before.
 */
export function pickSide(side: "from" | "to", id: string, from: string, to: string): { from: string; to: string } {
  const other = side === "from" ? to : from;
  if (id === other && isMid(id)) return side === "from" ? { from: id, to: from } : { from: to, to: id };
  return side === "from" ? { from: id, to } : { from, to: id };
}

const WALLET: Record<Middle, string> = { xmr: "Monero", zec: "Zcash" };

/**
 * The line for the same coin on both sides. With BTC and XMR between: "Move BTC to a new BTC wallet. It goes through
 * your own Monero wallet." XMR or ZEC twice: a plain "not offered". Null for two different coins.
 */
export function sameLine(from: string, to: string, held?: string | null): string | null {
  if (from !== to) return null;
  const sym = symOf(from);
  if (!sameOk(from, to)) return `${sym} to ${sym} is not offered. Pick a different coin.`;
  const m: Middle = held === "zec" ? "zec" : "xmr";
  return `Move ${sym} to a new ${sym} wallet. It goes through your own ${WALLET[m]} wallet.`;
}

/**
 * The ways to swap a pair. The same coin twice has only Swap in 2 parts. Two coins with no middle coin between
 * them (XMR and ZEC) have only Swap now. XMR or ZEC twice has neither.
 */
export function modesFor(from: string, to: string): Mode[] {
  if (from === to) return sameOk(from, to) ? ["parts"] : [];
  return middlesOf(from, to).length ? ["now", "parts"] : ["now"];
}

/** The way used: the one asked for when the pair allows it, else the only one it allows. */
export function modeFor(asked: Mode, from: string, to: string): Mode {
  const ok = modesFor(from, to);
  return ok.includes(asked) || ok.length === 0 ? asked : ok[0]!;
}

/** Why a way is not offered for a pair. Null when both are. */
export function onlyLine(from: string, to: string): string | null {
  const ok = modesFor(from, to);
  if (ok.length !== 1) return null;
  if (ok[0] === "parts") return `${symOf(from)} to ${symOf(to)} goes only in 2 parts, through your own wallet.`;
  return `${symOf(from)} to ${symOf(to)} goes only as Swap now. Swap in 2 parts holds XMR or ZEC between the parts.`;
}

/** No route for the same coin twice: no 2 different companies can run the 2 parts now. */
export const SAME_NO_ROUTE = "No route with 2 different companies for this pair right now.";

/** The coins a picker shows: every coin, in both modes. */
export const pickable = <T extends { id: string }>(_mode: Mode, list: T[]): T[] => list;

/** The middle coins that fit a pair in 2 parts: XMR and ZEC, less a coin that is one of the sides. */
export function middlesOf(from: string, to: string): Middle[] {
  if (from === to) return sameOk(from, to) ? ["xmr", "zec"] : [];
  return (["xmr", "zec"] as const).filter((m) => m !== from && m !== to);
}

/** The middle coin for 2 parts: the one asked for when it fits, else XMR when it fits, else ZEC, else null. */
export function middleOf(from: string, to: string, asked?: string | null): Middle | null {
  const fit = middlesOf(from, to);
  return fit.find((m) => m === asked) ?? fit[0] ?? null;
}

/**
 * The line under the 2 parts choice when the page offers no choice of coin. Null when it does (both fit, and both have
 * a route at 2 companies). `held` is the coin these prices use, when it is known.
 */
export function middleLine(from: string, to: string, held?: string | null, offered?: readonly string[]): string | null {
  const fit = middlesOf(from, to);
  if (from === to && fit.length === 0) return sameLine(from, to);
  if (fit.length === 0) return `${symOf(from)} to ${symOf(to)} needs no middle coin.`;
  const m = held && (fit as string[]).includes(held) ? held : fit[0]!;
  const line = from === to ? sameLine(from, to, m)! : `You hold ${symOf(m)} in your own wallet between the parts.`;
  // `offered`: the middle coins with a route at 2 different companies, from the server's answer.
  // One coin fits the pair but has no such route: say so plainly, since the page shows no choice.
  const missing = offered && offered.length > 0 ? fit.filter((c) => !offered.includes(c)) : [];
  return missing.length ? `${line} ${missing.map(symOf).join(" and ")} is not offered for this pair.` : line;
}


/** Who else sees a request: the network provider in front of the site, and our server while it makes the order. */
export const EDGE_LINE = "Cloudflare, our network provider, runs in front of this site. It sees your IP address and each request. Our server and Cloudflare see your addresses while the order is made. We do not save them.";
