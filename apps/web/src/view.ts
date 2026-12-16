import type { Asset } from "@unpair/core";
import { keptTag } from "./kept";
import type { MakerView, OrderView, OrderableResponse, PublicQuote, PublicRoute, PublicRouteLeg, QuotesResponse, RouteOrderView } from "./api";
import { longDate } from "./format";
import { listOf, type Item } from "./list";

/** Short company names for rows and lines. The full name stays in the detail and the terms. */
const SHORT: Record<string, string> = { "Houdini Swap": "Houdini", "1Click (NEAR Intents)": "1Click" };
export const shortName = (n: string): string => SHORT[n] ?? n;

/** The coin part of an asset id: "usdt-tron" is USDT. */
export const symOf = (id: string): string => id.toUpperCase().split("-")[0]!;

/** A route's name and its second line, as a row shows them. */
export function labelOf(r: Pick<PublicRoute, "kind" | "name" | "legs">, makers = 0): { name: string; sub: string } {
  const l = r.legs[0];
  if (r.legs.length > 1) return { name: r.name, sub: r.legs.map((x) => shortName(x.name)).join(" + ") };
  if (!l) return { name: r.name, sub: "" };
  if (r.kind === "R9") return { name: "Atomic swap", sub: `${l.via ?? l.name}${makers > 1 ? ` +${makers - 1}` : ""}` };
  // A company with a fixed and a floating route (Exolix) shows two rows of one name: the sub tells them apart.
  return { name: shortName(l.name), sub: l.via ? `via ${l.via}` : l.rateType === "fixed" ? "Fixed rate" : "" };
}

/** The route's name on home: the company names in order ("1Click, then Nanswap"), not a route kind name. */
export function homeName(r: Pick<PublicRoute, "kind" | "name" | "legs">): string {
  if (r.legs.length < 2) return labelOf(r).name;
  const names = r.legs.map((x) => shortName(x.name));
  return names.every((n) => n === names[0]) ? `${names[0]}, 2 swaps` : names.join(", then ");
}

export type TagKind = "pick" | "alt" | "new" | "old" | "q" | "age";

/** The tooltip of a short tag, when the tag alone can be read two ways. */
export const TAG_HINT: Partial<Record<TagKind, string>> = {
  new: "New service",
  old: "We last read its terms over 30 days ago.",
  age: "Price from your last ask",
};

/** The tag on a route whose facts we read more than STALE_DAYS ago. Same limit as FACTS_STALE_DAYS in core. */
export const OLD_TAG = "Old terms";
const STALE_DAYS = 30;
const DAY = 86_400_000;
const daysSince = (day: string, now: number) => Math.floor((now - Date.parse(`${day}T00:00:00Z`)) / DAY);

/** One company on a route whose facts are old: when we read them, and the sources that are old. */
export interface StaleFacts { name: string; readAt: string; sources: { about: string; url: string; readAt: string }[] }

/** The companies on a route whose facts we read more than 30 days ago. Empty when every read is recent. */
export function staleFacts(r: { legs: Pick<PublicRouteLeg, "provider" | "name" | "factsReadAt" | "factsSources">[] }, now: number): StaleFacts[] {
  const out: StaleFacts[] = [];
  for (const l of r.legs) {
    if (!l.factsReadAt || daysSince(l.factsReadAt, now) <= STALE_DAYS || out.some((x) => x.name === shortName(l.name))) continue;
    const old = (l.factsSources ?? []).filter((s) => daysSince(s.readAt, now) > STALE_DAYS);
    out.push({ name: shortName(l.name), readAt: l.factsReadAt, sources: old });
  }
  return out;
}

/** The line under the tag: "We last read Exolix's terms and rules on 3 November 2026. They may have changed since then." */
export const staleLine = (x: StaleFacts): string => `We last read ${x.name}'s terms and rules on ${longDate(x.readAt)}. They may have changed since then.`;

/**
 * The tags of a route, 1 to 3 words each. First its place: Not picked, Picked or Alternative. Then New and OLD_TAG (facts read over 30 days ago),
 * which never hide. OLD_TAG shows only when the server says so and a company on the route has a read date over 30 days old.
 */
export function tagsOf(r: Pick<PublicRoute, "routeId" | "pick" | "badges" | "factsStale" | "quarantine" | "legs"> & { orderNote?: string | undefined; keptAt?: string | undefined }, altIds: string[], now = Date.now()): [TagKind, string][] {
  const out: [TagKind, string][] = [];
  if (r.orderNote) out.push(["q", NOT_TAKING_TAG]);
  else if (r.quarantine) out.push(["q", "Not picked"]);
  else if (r.pick) out.push(["pick", "Picked"]);
  else if (altIds.includes(r.routeId)) out.push(["alt", "Alternative"]);
  if (r.badges.includes("New service")) out.push(["new", "New"]);
  if (r.factsStale && staleFacts(r, now).length > 0) out.push(["old", OLD_TAG]);
  // A price kept from the person's own last ask (Trocador): never shown as new.
  if (r.keptAt) out.push(["age", keptTag(r.keptAt, now)]);
  return out;
}

export interface Groups {
  picked: Item[];
  split: Item[];
  both: Item[];
  notPicked: Item[];
  noAnswer: string[];
}

/**
 * The route list in groups. The server's order stays inside each group.
 */
export function groupList(res: Pick<QuotesResponse, "routes" | "quotes" | "pick" | "failures">): Groups {
  const items = listOf(res);
  // A route no order can be made for now goes with the routes not picked. It stays in the list, so prices compare.
  const ok = (i: Item) => !i.r.quarantine && !i.r.orderNote;
  const ranked = items.filter(ok);
  const rest = ranked.filter((i) => !i.r.pick);
  return {
    picked: ranked.filter((i) => i.r.pick),
    split: rest.filter((i) => i.r.splitKnowledge),
    both: rest.filter((i) => !i.r.splitKnowledge),
    notPicked: items.filter((i) => !ok(i)),
    noAnswer: [...new Set(res.failures.map((f) => f.provider))],
  };
}

/** The ids a row stands for: the route, and every maker on the eigenwallet row. */
export const idsOf = (i: Item): string[] => [i.r.routeId, ...(i.group ?? []).map((q) => q.routeId)];

/** What a route costs more than the pick, in words that cannot be read as "you get more". */
export const costMore = (pct: number): string => `costs ${pct}% more`;

/** The first sentence of the pick reason. The full text is one tap away. */
export function firstSentence(s: string): string {
  const m = /^.*?[.!?](?=\s|$)/.exec(s.trim());
  return m ? m[0] : s.trim();
}

/** What the Unpair row says, in a few words, from the server's own line. */
export function siteShort(site: string): string {
  if (!site) return "Pair and amount";
  if (/^only the pair/i.test(site)) return "Pair and amount only";
  return /keeps none/i.test(site) ? "Sees your addresses only while it makes the order. Keeps nothing." : "Pair and amount";
}

const B32 = "[02-9ac-hj-np-z]";
const RX: Record<string, RegExp> = {
  xmr: /^[48][1-9A-HJ-NP-Za-km-z]{94}([1-9A-HJ-NP-Za-km-z]{11})?$/,
  btc: new RegExp(`^(bc1${B32}{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$`),
  ltc: new RegExp(`^(ltc1${B32}{11,71}|ltcmweb1${B32}{80,}|[LM3][1-9A-HJ-NP-Za-km-z]{26,33})$`),
  zec: new RegExp(`^(u1${B32}{100,}|tex1${B32}{38,}|t[13][1-9A-HJ-NP-Za-km-z]{33}|zs1${B32}{75})$`),
  evm: /^0x[0-9a-fA-F]{40}$/,
  sol: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  tron: /^T[1-9A-HJ-NP-Za-km-z]{33}$/,
  doge: /^[DA9][1-9A-HJ-NP-Za-km-z]{33}$/,
  xrp: /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/,
  ton: /^[EU]Q[A-Za-z0-9_-]{46}$/,
  ada: new RegExp(`^addr1${B32}{50,}$`),
  bch: new RegExp(`^(bitcoincash:)?[qp]${B32}{41}$`),
};
/** EVM chains: one address format. */
const EVM_CHAINS: readonly string[] = ["ethereum", "base", "arbitrum", "bsc", "optimism", "polygon", "avalanche"];
const SHIELDED = new RegExp(`^u1${B32}{100,}$`);
/** A transparent Zcash address: t1 or t3. */
const TRANSPARENT = /^t[13][1-9A-HJ-NP-Za-km-z]{33}$/;
/** A bech32 address may be all capitals (QR codes use them). It is checked in small letters. */
const BECH32_UP = /^(BC1|LTC1|LTCMWEB1|U1|TEX1|ZS1|ADDR1|BITCOINCASH:[QP]|[QP](?=[02-9AC-HJ-NP-Z]{41}$))[02-9AC-HJ-NP-Z]+$/;

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** How many bytes a base58 text holds. Null when a letter is not base58. */
export function base58Bytes(s: string): number | null {
  const bytes: number[] = [];
  for (const ch of s) {
    let c = B58.indexOf(ch);
    if (c < 0) return null;
    for (let i = 0; i < bytes.length; i++) {
      c += bytes[i]! * 58;
      bytes[i] = c & 255;
      c >>= 8;
    }
    while (c > 0) { bytes.push(c & 255); c >>= 8; }
  }
  let zeros = 0;
  while (s[zeros] === "1") zeros++;
  return bytes.length + zeros;
}

/** A format check only. The server and the company check the address again. */
export function addressOk(id: string, chain: Asset["chain"] | undefined, v: string, need: boolean | "shielded" | "transparent" = false): boolean {
  let s = v.trim();
  if (BECH32_UP.test(s)) s = s.toLowerCase();
  if (need === true || need === "shielded") return SHIELDED.test(s);
  if (need === "transparent") return TRANSPARENT.test(s);
  const rx = RX[id] ?? (chain && EVM_CHAINS.includes(chain) ? RX.evm : chain === "solana" ? RX.sol : chain === "tron" ? RX.tron : /^\S{20,}$/);
  // A Solana address is 32 bytes. Tron and Bitcoin addresses use the same letters, but they are 25 bytes.
  if (rx === RX.sol) return rx!.test(s) && base58Bytes(s) === 32;
  return rx!.test(s);
}

/** "4AnL8D…GiLCjs": the start and the end, for a review row. */
export const cut = (a: string): string => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-6)}` : a);

export type NodeState = "done" | "now" | "wait" | "you" | "bad";
export interface StepNode { state: NodeState; line: string; provider?: string }

const BAD: OrderView["status"][] = ["expired", "failed", "refunded", "action_required"];
export const isBad = (s: string): boolean => (BAD as string[]).includes(s);

/** The status of a one-step order, as a stepper. Only the server's status moves it. */
export function orderNodes(o: Pick<OrderView, "status" | "provider">, from: string, to: string, name: string): StepNode[] {
  const at = ({ waiting_deposit: 0, confirming: 1, exchanging: 2, done: 4 } as Record<string, number>)[o.status];
  const f = symOf(from), t = symOf(to), n = shortName(name);
  const lines: [string, string][] = [[`Waiting for ${f}`, `${f} sent`], [`Confirming ${f}`, `${f} received`], [`${n} swaps to ${t}`, `${n} swapped to ${t}`], [`${t} sent to you`, `${t} sent to you`]];
  return lines.map(([wait, done], i) => ({
    state: at === undefined ? (i === 0 ? "bad" : "wait") : i < at ? "done" : i === at ? "now" : "wait",
    line: at !== undefined && i < at ? done : wait,
    ...(i === 2 ? { provider: o.provider } : {}),
  }));
}

/** The status of a route with more steps: one node for the deposit, one per step, and one where you send on. */
export function routeNodes(r: Pick<RouteOrderView, "from" | "legs" | "status" | "next"> & { kind?: string }): StepNode[] {
  const parts = r.kind === "R2";
  const out: StepNode[] = [];
  const first = r.legs[0]?.order?.status;
  const f = symOf(r.from);
  const arrived = !!first && first !== "waiting_deposit";
  out.push({ state: arrived ? "done" : first && isBad(first) ? "bad" : "now", line: arrived ? `${f} received` : `Waiting for ${f}` });
  r.legs.forEach((l, i) => {
    const s = l.order?.status;
    const n = shortName(l.name), t = symOf(l.to);
    const next = r.legs[i + 1];
    const doneLine = l.payTo === "next" && next ? `${t} sent to ${shortName(next.name)}` : l.payTo === "held" ? `${t} sent to your wallet` : `${t} sent to you`;
    const state: NodeState = !s ? "wait" : s === "done" ? "done" : isBad(s) ? "bad" : s === "waiting_deposit" ? (i === 0 ? "wait" : "now") : "now";
    out.push({ state, line: state === "done" ? doneLine : `${n} swaps to ${t}`, provider: l.provider });
    if (l.payTo === "held" && next) {
      const ns = next.order?.status;
      const sent = !!ns && ns !== "waiting_deposit";
      const turn = !sent && s === "done";
      const waitLine = parts ? `Part ${i + 2}: you start it when you want` : `Later, you send the ${t} on`;
      const turnLine = parts ? `Your turn: start part ${i + 2}` : `Your turn: send ${t}`;
      out.push({ state: sent ? "done" : turn ? "you" : "wait", line: sent ? `${t} sent to ${shortName(next.name)}` : turn ? turnLine : waitLine });
    }
  });
  // A node is "now" only when the one before it is done.
  let seenOpen = false;
  for (const n of out) {
    if (seenOpen && n.state === "now") n.state = "wait";
    if (n.state !== "done") seenOpen = true;
  }
  return out;
}

/** The coins and companies of a route, in order, for the lane. */
/**
 * What the route pays at the end: the last step's paid amount, or what its order expects, once that order exists.
 * Before that, the amount at quote time. A part 2 started with fewer coins expects less than the quote said.
 */
export function routeOut(r: Pick<RouteOrderView, "amountOut" | "legs">): string {
  const o = r.legs[r.legs.length - 1]?.order;
  return o ? o.actualOut ?? o.expectedOut : r.amountOut;
}

export function laneOf(legs: { provider: string; name: string; from: string; to: string }[]): { coins: string[]; cos: { provider: string; name: string }[] } {
  return { coins: legs.length ? [legs[0]!.from, ...legs.map((l) => l.to)] : [], cos: legs.map((l) => ({ provider: l.provider, name: l.name })) };
}

/**
 * The services the server asked for this answer: the ones with a price, the ones on a route, and the ones that gave none.
 * Each company counts once.
 */
export function servicesOf(res: Pick<QuotesResponse, "routes" | "quotes" | "failures">): { checked: string[]; answered: string[]; silent: string[] } {
  const answered: string[] = [...new Set([...res.quotes.map((q) => q.provider), ...res.routes.flatMap((r) => r.legs.map((l) => l.provider))])];
  const silent = [...new Set(res.failures.map((f) => f.provider))].filter((p) => !answered.includes(p));
  return { checked: [...answered, ...silent], answered, silent };
}

/** How many routes of each shape the server built: one company, more steps, and the parts of a split. */
export function shapesOf(res: Pick<QuotesResponse, "routes" | "splitPlan">): { direct: number; multi: number; parts: number } {
  return {
    direct: res.routes.filter((r) => r.legs.length === 1).length,
    multi: res.routes.filter((r) => r.legs.length > 1).length,
    parts: res.splitPlan?.slices.length ?? 0,
  };
}

/**
 * When the prices on the list were read: the top one-step price, or in "Swap in 2 parts" (which sends no one-step
 * prices) the oldest step of any route. Null when there is no price.
 */
export function pricesAt(res: Pick<QuotesResponse, "routes" | "quotes">): string | null {
  const top = res.quotes[0]?.fetchedAt;
  if (top) return top;
  const times = res.routes.flatMap((r) => r.legs.map((l) => l.fetchedAt)).filter((t) => t && Number.isFinite(Date.parse(t)));
  if (times.length === 0) return null;
  return times.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a));
}

/**
 * USD prices seen so far on this visit, by reference coin. New numbers win; a null keeps the old one.
 * The page uses them for the "≈ $" line when an answer has no price, such as XMR to ZEC in 2 parts, which has no route.
 */
export function keepPrices(had: Partial<Record<string, number>>, got: Partial<Record<string, number | null>>): Partial<Record<string, number>> {
  const out = { ...had };
  for (const [k, v] of Object.entries(got)) if (typeof v === "number" && v > 0 && Number.isFinite(v)) out[k] = v;
  return out;
}

export type { Item, PublicQuote };

/** A maker's peer ID, cut to its end: "…k8GwTW". */
export const peerShort = (peer: string): string => `…${peer.slice(-6)}`;

/** How often a maker answered: "98% up", or "new" with no history yet. */
export const upLabel = (u: number | null): string => (u === null ? "new" : `${Math.round(u * 100)}% up`);

/** The kinds of address a maker lists. This is not how we reached it. */
export const reachOf = (n: "clearnet" | "onion" | "both"): string => (n === "onion" ? "Lists a Tor address only" : n === "both" ? "Lists a web and a Tor address" : "Lists a web address only");

/** A reserve amount range, short for a row: "2 to 5 XMR" becomes "2-5 XMR". */
const rangeShort = (s: string): string => s.replace(/^(\S+) to (\S+)/, "$1-$2");

/** The second line of a maker row: what its reserve proof shows and how often it answered. Short, to fit 320 px. */
export function makerSub(m: Pick<MakerView, "reserve" | "uptime24h" | "online">): string {
  if (!m.online) return "Not answering";
  const res = m.reserve.checked ? (m.reserve.amount ? `Has ${rangeShort(m.reserve.amount)}` : "Checked") : "Not checked";
  return `${res} · ${upLabel(m.uptime24h)}`;
}

/** The largest swap a maker row shows: the checked max when there is one. */
export function makerMax(m: Pick<MakerView, "checkedMaxBtc" | "maxBtc" | "reserve">): string | null {
  const v = m.reserve.checked ? m.checkedMaxBtc : m.maxBtc;
  return v && Number(v) > 0 ? v : null;
}

/** The lines inside a maker row. Short, one fact each. */
export function makerLines(m: MakerView): string[] {
  const out: string[] = [];
  if (m.price) out.push(`Price: ${m.price} BTC for 1 XMR.`);
  if (m.maxBtc && Number(m.maxBtc) === 0) out.push("Not selling now.");
  else if (m.maxBtc) {
    if (m.reserve.checked && m.checkedMaxBtc) out.push(m.reserve.coversMax ? `Max: ${m.maxBtc} BTC. The reserve check covers all of it.` : `Max: ${m.maxBtc} BTC. The reserve check covers ${m.checkedMaxBtc} BTC.`);
    else out.push(`Max: ${m.maxBtc} BTC. Not checked.`);
  }
  if (m.minBtc && Number(m.minBtc) > 0) out.push(`Min: ${m.minBtc} BTC.`);
  if (m.refund?.kind === "partial" && m.refund.depositPct) out.push(`If a swap stops, it can keep ${m.refund.depositPct}% of your Bitcoin.`);
  else if (m.refund?.kind === "partial" || m.refund?.kind === "full") out.push("If a swap stops, you get all your Bitcoin back.");
  if (m.reserve.state === "failed") out.push("Its reserve proof failed our check.");
  if (m.sharedWallet) out.push(`It shares one wallet with ${m.sharedWallet.makers - 1} other maker${m.sharedWallet.makers > 2 ? "s" : ""}.`);
  if (m.uptime24h !== null) out.push(`Answered ${Math.round(m.uptime24h * 100)}% of checks in 24 h${m.uptime7d !== null ? `, ${Math.round(m.uptime7d * 100)}% in 7 days` : ""}.`);
  out.push(`${reachOf(m.network)}.${m.latencyMs !== null ? ` Answers in ${(m.latencyMs / 1000).toFixed(1)} s.` : ""}`);
  out.push(m.version ? `Version ${m.version}.${m.old ? " Old: it misses known fixes." : ""}` : "Version unknown.");
  return out;
}

/** A BTC amount with few digits, for a row: "0.162", "18.7". */
export function btcShort(v: string, places = 3): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return n.toFixed(n >= 10 ? 1 : places).replace(/\.?0+$/, "") || "0";
}

/** Makers selling now (cheapest first), online but not selling, and not answering. */
export function makerGroups(list: MakerView[]): { selling: MakerView[]; idle: MakerView[]; away: MakerView[] } {
  const sells = (m: MakerView) => m.online && m.price !== null && makerMax(m) !== null && Number(m.maxBtc ?? 0) > 0;
  return {
    selling: list.filter(sells).sort((a, b) => Number(a.price) - Number(b.price)),
    idle: list.filter((m) => m.online && !sells(m)),
    away: list.filter((m) => !m.online),
  };
}

/** "every 5 minutes" from 300 seconds. */
export function everyText(secs: number): string {
  const s = Math.round(secs);
  if (s === 60) return "every minute";
  if (s === 3600) return "every hour";
  if (s % 60 === 0) return `every ${s / 60} minutes`;
  return `every ${s} seconds`;
}

/** How the board works on this server, in short sentences. */
export function boardLines(d: { intervalSecs: number | null; tor: boolean; proofNodes: number }): string[] {
  const lines = d.intervalSecs ? [`We ask every maker for a price ${everyText(d.intervalSecs)}.`] : [];
  return [
    ...lines,
    d.tor ? "We use Tor only for makers we cannot reach on the web." : "Makers with only a Tor address are not asked.",
    d.proofNodes > 0 ? `We check each reserve proof on ${d.proofNodes} Monero node${d.proofNodes === 1 ? "" : "s"}.` : "Reserve proofs are not checked on this server.",
  ];
}

/**
 * Prices are dimmed and cannot be used when they are for another amount or sort, when they wait for a tap, or when
 * their time is up while new ones are on the way. Old prices are never shown as live.
 */
export function pricesOld(s: { fits: boolean; quiet: boolean; paused: boolean; busy: boolean; gotAt: number; life: number; now: number }): boolean {
  return (s.fits && !s.quiet) || s.paused || (s.busy && s.now - s.gotAt >= s.life);
}

/** The tag on a route with a company that does not take orders from us now. */
export const NOT_TAKING_TAG = "No orders now";

/** The text when no other route takes orders now. */
export const NO_OTHER_ROUTE = "No other route takes orders now. Try again in a few minutes.";

/** Where the route's button leads: the address form, or the detail (an outside app, steps only, or no orders now). */
export function useTarget(f: { r: Pick<PublicRoute, "legs" | "orderable" | "orderNote">; q?: Pick<PublicQuote, "execution" | "orderNote"> | undefined }): "form" | "detail" {
  if (f.r.orderNote || f.q?.orderNote) return "detail";
  const one = !!f.q && f.r.legs.length === 1;
  if (one && f.q!.execution === "external") return "detail";
  if (!one && !f.r.orderable) return "detail";
  return "form";
}

/** The companies on a route, once each, in path order. */
export const providersOf = (r: Pick<PublicRoute, "legs">): string[] => [...new Set(r.legs.map((l) => l.provider))];

/**
 * The answer with every route and quote of a company in `notes` marked: not orderable, with that company's note.
 * For a company that stopped taking orders after the prices came. The pick stays where the server put it.
 */
export function markClosed(res: QuotesResponse, notes: Record<string, string>): QuotesResponse {
  const noteOf = (providers: string[]): string | undefined => providers.map((p) => notes[p]).find((n) => !!n);
  if (Object.keys(notes).length === 0) return res;
  const routes = res.routes.map((r) => {
    const n = r.orderNote ? undefined : noteOf(providersOf(r));
    return n ? { ...r, orderable: false, orderNote: n } : r;
  });
  const quotes = res.quotes.map((q) => {
    const n = q.orderNote ? undefined : noteOf([q.provider]);
    return n ? { ...q, orderable: false as const, orderNote: n } : q;
  });
  return { ...res, routes, quotes };
}

/**
 * The best route other than `id` that takes orders now: in the server's order (the pick first), not quarantined,
 * with no company that is closed, and whose button opens the address form. Null when there is none.
 */
export function nextOrderable(res: Pick<QuotesResponse, "routes" | "quotes">, id: string): PublicRoute | null {
  for (const r of res.routes) {
    if (r.routeId === id || r.quarantine || r.orderNote || r.part) continue;
    const q = r.legs.length === 1 ? res.quotes.find((x) => x.routeId === r.routeId) : undefined;
    if (r.legs.length === 1 && !q) continue;
    if (useTarget({ r, ...(q ? { q } : {}) }) === "form") return r;
  }
  return null;
}

/**
 * The check just before the address form: the note of each company on the route that does not take orders now. Empty
 * when all do, and when the check itself fails: then the form opens as before, and the order call says what is wrong.
 */
export async function closedNotes(providers: string[], ask: (providers: string[]) => Promise<OrderableResponse>): Promise<Record<string, string>> {
  let st: OrderableResponse;
  try {
    st = await ask(providers);
  } catch {
    return {};
  }
  const out: Record<string, string> = {};
  for (const p of providers) {
    const s = (st.providers as Record<string, { taking: boolean; note?: string } | undefined>)[p];
    if (s && !s.taking) out[p] = s.note ?? `${p} is not taking orders from us right now. Pick another route.`;
  }
  return out;
}
