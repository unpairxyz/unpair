import type { Asset } from "./assets.js";
import type { ProviderId, RouteFacts, Tier } from "./facts.js";

/** Network fees the user pays on top of the provider's price. Always an estimate. */
export interface NetworkFees {
  /** live: read in the last minute. last: the last good read, at most 30 minutes old. fallback: no feed answered, a fixed high rate is used. */
  state: "live" | "last" | "fallback";
  items: { key: "lock" | "backup" | "sweep"; label: string; amount: string; /** Asset id. */ asset: string }[];
  /** Sum of the fees paid in the `from` asset. */
  inTotal: string;
  /** Sum of the fees paid in the `to` asset. */
  outTotal: string;
  /** Percent of the trade that goes to these fees. */
  pct: number;
  /** More fees when the swap does not complete, in the `from` asset. Not in the totals. */
  ifFails: string;
  rate: { fast: number; backup: number; unit: "sat/vB" };
  /** The public fee feed. Empty when the fallback is used. */
  source: string;
  /** ISO time the rate was read. Absent for the fallback. */
  readAt?: string;
  note: string;
}

/** One priced way to make the trade. */
export interface Quote {
  /** Unique within one quote request, for example `houdini:changenow`. */
  routeId: string;
  provider: ProviderId;
  /** The party that fills the trade when the provider is an aggregator or a market. */
  via?: string;
  from: Asset;
  to: Asset;
  /** Decimal strings in the asset's unit, for example "0.1" BTC. */
  amountIn: string;
  /** What the user gets. With `networkFees`, those are already taken out. */
  amountOut: string;
  /** The provider's price with no network fees. Set only with `networkFees`. */
  quotedOut?: string;
  networkFees?: NetworkFees;
  /** Minutes the provider expects, or null when it does not say. */
  etaMinutes: number | null;
  minIn?: string;
  /** The most the provider says it takes. See `capacity` for whether that is proven. */
  maxIn?: string;
  /** Proven most it can fill: from a reserve proof or our own measured fills. Absent when not proven. */
  provenMaxIn?: string;
  /** How far `maxIn` is backed, in one short sentence, for example "Stated by the maker, not proven." */
  capacity?: string;
  /** Method and URL of the provider call that priced this quote. Never holds a key. */
  sourceEndpoint: string;
  /** ISO time with milliseconds, when the provider answered. */
  fetchedAt: string;
  /** When the provider's own quote stops being usable for an order. Absent when the provider gives no time. */
  validUntil?: string;
  /** fixed: the amount out is set when the order is made. float: it is set when the deposit arrives. */
  rateType: "fixed" | "float";
  /** Each operator in the path and which ends it sees. Absent for one-provider routes: derived from the facts. */
  legs?: Leg[];
  /** Opaque data the adapter needs to create the order from this quote. */
  ref: Record<string, string | number>;
  facts: RouteFacts;
  /** Things specific to this quote, for example "pays to a wallet you must run". */
  notes: string[];
  /** Filled by the ranker: how far below the reference rate this output is, in percent. */
  costPct?: number;
  trust?: number;
  privacy?: number;
  /** Filled by the ranker. What this site adds: always 0. */
  ourFee?: number;
  /** Filled by the ranker. What the provider pays us from its own margin, or "none". */
  ourIncome?: string;
  /** Filled by the ranker. One line per operator: what it learns. */
  whoSees?: string[];
  /** Filled by the ranker. No single operator, and no two with one backend, sees both ends. */
  split?: boolean;
  tier?: Tier;
  /** Filled by the ranker. The provider's facts are older than 30 days. */
  factsStale?: boolean;
  badges?: string[];
  /** Filled by the ranker. Why this route is shown but never picked for the user. */
  quarantine?: string;
  /** Filled by the ranker. The route the profile picks. At most one per list. */
  pick?: boolean;
  /** Set when the company does not take orders from us now. The quote still shows, so prices compare. */
  orderable?: false;
  /** Why no order can be made now, in plain words. */
  orderNote?: string;
}

/** One operator on the path of a route. */
export interface Leg {
  operator: string;
  /** Same backend id means the same operator for split knowledge. */
  backend: string;
  /** It sees where the coins come from. */
  seesInput: boolean;
  /** It sees where the coins go. */
  seesOutput: boolean;
  /** What it learns, as a short sentence end. */
  sees: string;
}

/** Sentences the user accepts by taking this route. Drawn from the facts, nothing invented. */
export function accepted(q: Quote): string[] {
  const f = q.facts;
  const out: string[] = [];
  out.push(custodyDetail(f));
  out.push(f.kycNote);
  if (f.canHold) out.push(HOLD);
  const data = f.dataToProvider.filter((d) => d !== "addresses" && d !== "amounts");
  if (data.length > 0) out.push(`Our server sends the provider your ${data.map(label).join(", ")} with each request, because its API requires them.`);
  out.push(f.directConnection ? DIRECT : RELAYED);
  out.push(f.rate === "floating" ? FLOAT : FIXED);
  out.push(f.refundNote);
  if (f.geoNote) out.push(f.geoNote);
  if (f.execution === "external") out.push(finishDetail(f));
  if (f.execution === "sign") out.push(SIGN);
  out.push(...q.notes);
  return out;
}

const SIGN = "You sign the transaction in your own phone wallet. This page never sees your keys.";
const HOLD = "It can hold a deposit after it arrives.";
const DIRECT = "You open the provider's site, so it sees your IP address.";
const RELAYED = "Our server talks to the provider. It gets only the addresses and amounts.";
const FLOAT = "The amount you get is set when your deposit arrives, not now.";
const FIXED = "The amount you get is set when the order is created.";

function custodyDetail(f: RouteFacts): string {
  if (f.custody === "none") return "The protocol locks both sides. No company can hold your coins.";
  const [first, ...rest] = f.holders;
  const also = rest.length > 0 ? ` Also in the path: ${rest.join("; ")}.` : "";
  if (f.custody === "full") return `${first ?? f.name} keeps the funds in its own accounts and settles later.${also}`;
  return `${first ?? f.name} holds your deposit until it sends the payout, usually minutes.${also}`;
}

function finishDetail(f: RouteFacts): string {
  return f.kind === "atomic_swap" ? `You finish the trade in the ${f.name} app.` : `You finish the trade on ${f.name}'s website.`;
}

function label(d: string): string {
  return d === "ip" ? "IP address" : d === "user_agent" ? "browser identity" : d === "timezone" ? "time zone" : d;
}

/** One thing the user accepts, short enough to scan, with the full sentence behind it. */
export interface Term {
  key: "custody" | "id" | "data" | "rate" | "refund" | "region" | "finish" | "note";
  /** good: protects the user; warn: a cost or a risk to know; bad: a serious risk. */
  tone: "good" | "warn" | "bad" | "plain";
  short: string;
  detail: string;
}

/** The same facts as `accepted`, grouped and shortened for the page. */
export function terms(q: Quote): Term[] {
  const f = q.facts;
  const out: Term[] = [];
  const who = f.holders[0]?.replace(/\s*\(.*\)$/, "") ?? f.name;
  if (f.custody === "none") out.push({ key: "custody", tone: "good", short: "No one holds your coins", detail: custodyDetail(f) });
  if (f.custody === "transit") out.push({ key: "custody", tone: "warn", short: `${who} holds it for minutes`, detail: custodyDetail(f) });
  if (f.custody === "full") out.push({ key: "custody", tone: "bad", short: `${who} keeps it in its accounts`, detail: custodyDetail(f) });
  const idShort = f.kyc === 0 ? "Never asks for ID" : f.kyc <= 2 ? "Rarely asks for ID" : f.kyc === 3 ? (f.canHold ? "Can freeze and ask for ID" : "May ask for ID") : "ID required";
  const idDetail = [f.kycNote, f.canHold ? HOLD : ""].filter(Boolean).join(" ");
  out.push({ key: "id", tone: f.kyc === 0 ? "good" : f.kyc >= 4 ? "bad" : f.kyc === 3 ? "warn" : "plain", short: idShort, detail: idDetail });
  const extra = f.dataToProvider.filter((d) => d !== "addresses" && d !== "amounts").map(label);
  if (f.directConnection) out.push({ key: "data", tone: "warn", short: "Sees your IP address", detail: DIRECT });
  else if (extra.length > 0) out.push({ key: "data", tone: "warn", short: `Gets your ${extra.join(", ")}`, detail: `Its API requires your ${extra.join(", ")}, so our server sends them with each request.` });
  else out.push({ key: "data", tone: "good", short: "Sees only addresses and amounts", detail: RELAYED });
  out.push(f.rate === "floating"
    ? { key: "rate", tone: "plain", short: "Rate can move", detail: FLOAT }
    : { key: "rate", tone: "good", short: "Rate is fixed", detail: FIXED });
  out.push({ key: "refund", tone: "plain", short: "Refund on failure", detail: f.refundNote });
  if (f.geoNote) out.push({ key: "region", tone: "plain", short: /^No restriction/.test(f.geoNote) ? "No country limits" : /^No published/.test(f.geoNote) ? "No country list" : "Some countries blocked", detail: f.geoNote });
  if (f.execution === "sign") out.push({ key: "finish", tone: "good", short: "You sign on your phone", detail: SIGN });
  if (f.execution === "external") out.push({ key: "finish", tone: "plain", short: f.kind === "atomic_swap" ? `Finish in the ${f.name} app` : `Finish on ${f.name}'s site`, detail: finishDetail(f) });
  for (const n of q.notes) out.push({ key: "note", tone: "plain", short: n.length > 48 ? `${n.slice(0, Math.max(20, n.lastIndexOf(" ", 45)))}…` : n, detail: n });
  return out;
}
