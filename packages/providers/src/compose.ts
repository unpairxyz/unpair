import {
  CHAIN_NAMES, SHORT_WINDOW_IDS, SPLIT_MIN_USD, annotateRoute, asset, composeRoute, directRoute, floorTo, heldFee, middlesFor, nextAmountIn, operatorName, partsMiddle, partsMiddlesFor, planSplit, ratesOf, splitSizes, takesAnyAmount,
  type Asset, type LegInput, type Middle, type ProviderId, type Quote, type Reference, type Route, type RouteKind, type SplitPlan,
} from "@unpair/core";

export { SHORT_WINDOW_IDS, takesAnyAmount };
import { onDemandOnly } from "./demand.js";
import { LegCache } from "./legs.js";
import type { QuoteFailure } from "./registry.js";
import type { Provider, QuoteRequest, UserContext } from "./types.js";

/**
 * The route composer. One-provider quotes become R1 and R9 routes; the
 * templates below chain 1Click with an exchange that runs orders here.
 *
 * Every call to a company is made by our server with no user context: no IP,
 * no browser, no time zone, no address. The API passes this value everywhere.
 * Houdini's adapter sends its own fixed server values, because its API needs
 * the headers.
 */
export const NO_USER: UserContext = { ip: "", userAgent: "unpair", timezone: "UTC" };

/** Exchanges that can take the XMR side of a two-step route, when their orders run here. */
export const EXCHANGE_IDS: readonly ProviderId[] = ["exolix", "wizardswap", "godex", "nanswap", "trocador"];

/** The old name of `takesAnyAmount`: an exchange quote that the step before may pay into. */
export const payableByOneclick = takesAnyAmount;

/** A float payout from an exchange can move: leg 2's minimum must sit this far under leg 1's payout, and its maximum this far over. */
export const MIN_IN_MARGIN = 1.05;

/** Most routes kept for each multi-step kind, best first. */
export const PER_KIND = 3;

/** Swap in 2 parts: most part 1 quotes carried to part 2, and most routes shown. */
export const PARTS_FIRST_STEPS = 6;
export const PARTS_ROUTES = 8;

/** Most first steps kept for a route at 2 companies: the best one of each company, up to this many. */
export const SPLIT_FIRST_STEPS = 4;

/**
 * Never a leg of a multi-step route, and never a slice of a split: Houdini needs a fresh quote for each order, and
 * allows about 20 quotes an hour. LI.FI is signed in the user's own wallet, not run here, and allows 75 quotes in
 * two hours with no key.
 */
export const NEVER_A_LEG: readonly ProviderId[] = ["houdini", "lifi"];

interface Template {
  kind: RouteKind;
  /** Assets in path order, first and last are the request's. */
  path: string[];
  /** Who quotes each leg: 1Click, each exchange, or both ("any", for the wide search). */
  by: ("oneclick" | "exchange" | "any")[];
  /** Legs whose output goes to a wallet the user holds. */
  held: number[];
  /** Legs priced now, ordered later. */
  deferred: number[];
  notes: string[];
  sendText?: (q: Quote) => string;
  sees?: (legs: Quote[]) => (string | undefined)[];
  /** Two different companies with no shared backend, or the path is dropped (R7). */
  split?: boolean;
  /** Partial paths kept after each step but the last. 2 after step 1 and PER_KIND later, when absent. */
  keep?: number;
  /** Most finished routes kept for this template. PER_KIND when absent. */
  max?: number;
}

const COIN_NAME: Record<Middle, string> = { xmr: "Monero", zec: "Zcash" };

/**
 * Swap in 2 parts: A to the middle coin (XMR or ZEC), paid to the user's own wallet, then the middle coin to B
 * later. Each part is a swap the app runs today. The user picks when part 2 starts and types its amount.
 * `middle` is the one asked for; it falls back to the one that fits (see `partsMiddle`).
 */
export function partsTemplate(from: Asset, to: Asset, middle?: string): Template | null {
  const m = partsMiddle(from.id, to.id, middle);
  if (!m) return null;
  // The same coin twice (BTC to a new BTC address): part 1 and part 2 must be at 2 different companies.
  const same = from.id === to.id;
  return {
    // Each part pays the user's own wallet, or is started later by the user: 1Click and every exchange that runs
    // orders here can take either part. More first steps and more finished routes are kept, so the user can choose.
    kind: "R2", path: [from.id, m, to.id], by: ["any", "any"], held: [0], deferred: [1], keep: PARTS_FIRST_STEPS, max: PARTS_ROUTES,
    notes: [
      `Part 1 pays your own ${COIN_NAME[m]} wallet.`,
      "Part 2 gets a new price when you start it. You choose when, and how much.",
      ...(same ? [`Part 1 and part 2 are at 2 different companies. Use a new ${to.symbol} address that you never used before.`] : []),
    ],
    ...(same ? { split: true } : {}),
  };
}

/** Notes on a route at 2 exchanges, per middle coin. */
export const JOINED_NOTES: Record<Middle, string[]> = {
  xmr: ["Your coins pass through Monero between the two companies."],
  zec: ["Your coins pass through Zcash between the two companies. That step is public on the Zcash chain."],
};
export const JOINED_NOTE_BOTH = "Each company sees one side. Anyone who reads both chains can still try to match the two ends by amount and time.";

/**
 * Split over 2 exchanges (R7): A to the middle coin at one exchange, paid straight to the deposit of a second,
 * unrelated exchange, then the middle coin to B. One template per middle coin that fits the pair.
 */
export function joinedTemplates(from: Asset, to: Asset): Template[] {
  return middlesFor(from.id, to.id).map((m) => ({
    kind: "R7" as const, path: [from.id, m, to.id], by: ["exchange", "exchange"] as ("oneclick" | "exchange")[], held: [], deferred: [],
    notes: [...JOINED_NOTES[m], JOINED_NOTE_BOTH], split: true,
  }));
}

/** The multi-step templates that fit a pair. Swap in 2 parts is never one of them: it is asked for on its own. */
export function templates(from: Asset, to: Asset): Template[] {
  const a = from.id;
  const b = to.id;
  const out: Template[] = [];
  if (b === "xmr" && a === "zec") {
    out.push({
      kind: "R6", path: ["zec", "btc", "xmr"], by: ["oneclick", "exchange"], held: [], deferred: [],
      notes: [
        "Send from your shielded wallet to the 1Click deposit. 1Click sees a spend from the shielded pool, and the ZEC refund address you give it.",
        "Give 1Click a shielded-only unified address (u1) for the ZEC refund, so a refund stays shielded.",
        "Send a round amount and keep the change shielded.",
        "1Click pays the BTC straight to the exchange. Give the exchange a fresh BTC refund address of your own.",
      ],
      sendText: (q) => `Send ${q.amountIn} ZEC from your shielded wallet to the 1Click deposit address.`,
      sees: (legs) => [`a spend from the shielded pool, the amount, the deposit address of ${operatorName(legs[1]!)}, and your shielded ZEC refund address`, undefined],
    });
  }
  if (b === "xmr" && a !== "btc" && a !== "zec" && a !== "xmr") {
    out.push({
      kind: "R5", path: [a, "btc", "xmr"], by: ["oneclick", "exchange"], held: [], deferred: [],
      notes: [
        "1Click pays the BTC straight to the exchange. The BTC in the middle is public.",
        "Give the exchange a fresh BTC refund address of your own, never an account at a big exchange.",
      ],
    });
  }
  if (b === "xmr" && a !== "zec" && a !== "xmr") {
    out.push({
      kind: "R4", path: [a, "zec", "xmr"], by: ["oneclick", "exchange"], held: [0], deferred: [1],
      notes: [
        "Give 1Click a shielded-only unified address (u1) of your own for step 1.",
        "Step 2 starts from your shielded wallet when you choose.",
      ],
    });
  }
  if (a === "xmr" && b === "zec") {
    out.push({
      kind: "R3", path: ["xmr", "eth", "zec"], by: ["exchange", "oneclick"], held: [], deferred: [],
      notes: [
        "The exchange pays the ETH straight to a 1Click deposit address. 1Click swaps any amount that arrives at the market price.",
        "Give 1Click a refund address on Ethereum that you control, never an account at a big exchange.",
        "Give 1Click a shielded-only unified address (u1) of your own.",
      ],
    });
  }
  if (a !== "xmr" && b !== "xmr" && a !== "zec" && b !== "zec") {
    out.push({
      kind: "R10", path: [a, "zec", b], by: ["oneclick", "oneclick"], held: [0], deferred: [],
      notes: ["1Click is on both sides, so it can see both ends. Shown only as a fallback."],
    });
  }
  return out;
}

export interface ComposeOptions {
  /** For the split router. It may still be on its way: only the split router waits for it. */
  reference?: Reference | Promise<Reference | undefined>;
  now?: number;
  /** "parts": only the Swap in 2 parts routes. No one-step routes, no other template and no split plan. */
  mode?: "now" | "parts";
  /** For "parts": the middle coin asked for. */
  middle?: string;
  /** Build routes at 2 exchanges (R7). Off unless the API flag JOINED_SPLIT is on. */
  joined?: boolean;
  /** Leg prices shared between requests. A new one for each call when absent. */
  legs?: LegCache;
  /** The wide search (R8): more middle coins, and 3 steps when that pays clearly more. See `wideSearch`. */
  wide?: boolean;
  /** The call count of the wide search. WIDE_MAX_CALLS when absent. */
  wideMaxCalls?: number;
  /**
   * Time limit for the multi-step routes, in ms. When it is up, the answer goes out with the routes found so far.
   * The one-step routes never wait for it. No limit when absent.
   */
  budgetMs?: number;
  /**
   * A company that wants only real demand (Trocador) may be a step of a multi-step route. Only for a person's own
   * ask, never for an automatic one (auto=1). Off unless the API flag TROCADOR_LEGS is on. With it off, such a
   * company is only a one-step price and part 1 of Swap in 2 parts, as before. See `DemandBudget`.
   */
  demandLegs?: boolean;
}

/** Price calls to a company that wants only real demand (Trocador) for one ask of a person: the one-step price and one step. */
export const DEMAND_CALLS_PER_ASK = 2;
/** The failure text when no price call to that company is left for this ask. Never listed: the company is just left out. */
export const DEMAND_CAP_MESSAGE = "no price call left for this ask";

/**
 * The price calls that the steps of one ask may still make to a company that wants only real demand. One object per
 * request. Swap in 2 parts asks no one-step price, so its steps get both calls. `first` is the step 1 pair at the
 * amount the person typed: a real amount, and the step most likely to win. While it has not been asked, the last
 * call is kept for it. An answer from the leg cache is free and counts nothing.
 */
export interface DemandBudget {
  left: number;
  /** "from>to" of the step 1 pair the last call is kept for, if any. */
  first?: string;
  /** The amount the person typed. */
  amount: string;
  firstAsked?: boolean;
}

/** Take one price call for a step from `from` to `to` at `amount`. False when none is left for it. */
export function takeDemand(d: DemandBudget, step: number, from: string, to: string, amount: string): boolean {
  if (d.left <= 0) return false;
  const isFirst = step === 0 && amount === d.amount && `${from}>${to}` === d.first;
  if (!isFirst && d.first && !d.firstAsked && d.left <= 1) return false;
  if (isFirst) d.firstAsked = true;
  d.left--;
  return true;
}

/** The step 1 pair of the first template, in order, that a company in `demand` can price. Undefined when none can. */
function firstDemandStep(ts: Template[], demand: Provider[]): string | undefined {
  for (const t of ts) {
    if (t.by[0] === "oneclick") continue;
    const a = asset(t.path[0]!);
    const b = asset(t.path[1]!);
    if (demand.some((p) => p.supports(a, b))) return `${a.id}>${b.id}`;
  }
  return undefined;
}

export interface Composed {
  /** Every route: the one-step ones from `direct`, then the multi-step ones. Not ranked. */
  routes: Route[];
  failures: QuoteFailure[];
  /** Set when splitting a large order over unrelated venues pays better by more than the bend. */
  splitPlan: SplitPlan | null;
  /** Swap in 2 parts: the middle coin of `routes`. */
  middle?: Middle;
  /** Swap in 2 parts: the middle coins that have a route at 2 different companies. */
  middles?: Middle[];
  /** What the wide search did, when it ran. */
  wide?: WideStats;
}

/**
 * Build all routes for a request. `direct` are the one-provider quotes for it: already fetched, or on their way.
 * The multi-step routes are asked for at once, so they do not wait for the one-step quotes.
 */
export async function composeRoutes(list: Provider[], req: QuoteRequest, direct: Quote[] | Promise<Quote[]>, opts: ComposeOptions = {}): Promise<Composed> {
  const failures: QuoteFailure[] = [];
  const oneclick = list.find((p) => p.id === "oneclick");
  const exchanges = list.filter((p) => EXCHANGE_IDS.includes(p.id) && !NEVER_A_LEG.includes(p.id) && p.facts.execution === "here");
  const ctx: Ctx = { oneclick, exchanges, failures, legs: opts.legs ?? new LegCache(), ...(opts.budgetMs ? { deadline: Date.now() + opts.budgetMs } : {}) };
  const demand = exchanges.filter((p) => onDemandOnly(p.id));
  // The step most likely to win gets the kept call: step 1 at the typed amount, first the templates of the pair, then
  // the wide search (most liquid middle coin first), then routes at 2 exchanges. Swap in 2 parts: part 1.
  if (opts.demandLegs && demand.length > 0) {
    const ts = opts.mode === "parts"
      ? partsMiddlesFor(req.from.id, req.to.id).map((m) => partsTemplate(req.from, req.to, m)).filter((t): t is Template => t !== null)
      : [
        ...templates(req.from, req.to),
        ...(opts.wide ? wideMiddles(req.from, req.to, [...(oneclick ? [oneclick] : []), ...exchanges]).map((m) => wideTemplate(req.from, req.to, [m])) : []),
        ...(opts.joined ? joinedTemplates(req.from, req.to) : []),
      ];
    const first = firstDemandStep(ts, demand);
    ctx.demand = { left: opts.mode === "parts" ? DEMAND_CALLS_PER_ASK : DEMAND_CALLS_PER_ASK - 1, amount: req.amountIn, ...(first ? { first } : {}) };
  }
  // The reference is usually cached. Wait for it at most 50 ms: it only lets step 2 be asked early.
  const ref = await Promise.race([Promise.resolve(opts.reference).catch(() => undefined), new Promise<undefined>((r) => setTimeout(() => r(undefined), 50))]);
  if (ref) ctx.rates = ratesOf(ref);
  if (opts.mode === "parts") {
    // Every middle coin that fits is priced, so the page offers only a middle with a route at 2 different companies.
    const fit = partsMiddlesFor(req.from.id, req.to.id);
    const built = await Promise.all(fit.map(async (m) => {
      const t = partsTemplate(req.from, req.to, m);
      return { m, routes: t ? await runTemplate(t, req.amountIn, ctx) : [] };
    }));
    ctx.done = true;
    const middles = built.filter((b) => b.routes.some((r) => r.splitKnowledge)).map((b) => b.m);
    // The asked middle, unless only the other one has a route at 2 different companies.
    const asked = partsMiddle(req.from.id, req.to.id, opts.middle);
    const middle = asked && (middles.includes(asked) || middles.length === 0) ? asked : middles[0] ?? asked;
    return { routes: built.find((b) => b.m === middle)?.routes ?? [], failures, splitPlan: null, ...(middle ? { middle } : {}), middles };
  }
  const all = [...templates(req.from, req.to), ...(opts.joined ? joinedTemplates(req.from, req.to) : [])];
  const jobs = Promise.all(all.map((t) => runTemplate(t, req.amountIn, ctx)));
  const directP = Promise.resolve(direct);
  // The split router asks for its slices now, under the same time limit, and waits for the one-step routes only to compare.
  const splitP = split(list, req, directP.then((qs) => qs.map(directRoute), () => []), opts, failures, ctx.deadline);
  // The wide search runs beside the rest, with its own call count. It never makes the answer later than the rest by
  // more than WIDE_GRACE_MS: what it has not found by then only fills the leg cache, for the next ask.
  const wide = opts.wide ? wideSearch(req, ctx, directP.then((qs) => qs.map(directRoute), () => []), opts.reference, opts.wideMaxCalls ?? WIDE_MAX_CALLS) : null;
  const routes: Route[] = (await directP).map(directRoute);
  const [built, splitPlan] = await Promise.all([jobs, splitP]);
  ctx.done = true;
  for (const kind of built) routes.push(...kind);
  if (!wide) return { routes, failures, splitPlan };
  const graceEnd = Date.now() + WIDE_GRACE_MS;
  const cutoff = ctx.deadline === undefined ? graceEnd : Math.min(ctx.deadline, graceEnd);
  wide.restDone(cutoff);
  await until([wide.finished], cutoff);
  wide.stop();
  routes.push(...keepWide(wide.found, routes));
  return { routes, failures, splitPlan, wide: wide.stats };
}

interface Ctx {
  oneclick: Provider | undefined;
  /** Outside calls this search may still make. No count when absent. */
  calls?: { used: number; max: number };
  exchanges: Provider[];
  failures: QuoteFailure[];
  legs: LegCache;
  /** Time (ms) when the multi-step routes stop waiting. */
  deadline?: number;
  /** The answer went out: late answers only fill the leg cache. */
  done?: boolean;
  /** USD prices from the reference, when it was ready at the start. For the early ask of step 2. */
  rates?: ReturnType<typeof ratesOf>;
  /** Set when TROCADOR_LEGS is on for a person's ask: the calls left to companies that want only real demand. */
  demand?: DemandBudget;
}

/** Every job, or what is done when `deadline` comes. Jobs not done by then keep running and are ignored. */
async function until(jobs: Promise<unknown>[], deadline: number | undefined): Promise<boolean> {
  const all = Promise.all(jobs).then(() => true);
  if (deadline === undefined) return all;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((r) => { timer = setTimeout(() => r(false), Math.max(0, deadline - Date.now())); });
  try {
    return await Promise.race([all, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Step 1 pays about this much less than the reference rate. Only for the early ask of step 2. */
export const EARLY_DISCOUNT = 0.985;

/**
 * Ask step 2 of a 2-step exchange route early, at the amount step 1 should pay by the reference rate, while step 1
 * is still being asked. The answers only fill the leg cache: when step 1 pays that amount, or up to LEG_NEAR more,
 * step 2 needs no new ask, so the route takes one round of calls, not two. Never asks Houdini, as the rest.
 */
function early(t: Template, amountIn: string, ctx: Ctx): void {
  if (!ctx.rates || t.path.length !== 3 || t.by[1] !== "exchange") return;
  const [a, m, b] = t.path.map((id) => asset(id!)) as [Asset, Asset, Asset];
  const pa = ctx.rates[a.reference];
  const pm = ctx.rates[m.reference];
  if (!pa || !pm) return;
  // No company for step 1: no route, so step 2 is not asked.
  const first = t.by[0] === "oneclick" ? (ctx.oneclick ? [ctx.oneclick] : []) : ctx.exchanges;
  if (!first.some((p) => !NEVER_A_LEG.includes(p.id) && p.supports(a, m))) return;
  const fee = t.held.includes(0) ? Number(heldFee(m) ?? 0) : 0;
  const est = (Number(amountIn) * pa) / pm * EARLY_DISCOUNT - fee;
  if (!(est > 0)) return;
  const amount = floorTo(est, Math.min(m.decimals, 8));
  const paidByBefore = !t.held.includes(0);
  // A guess at a later step is not a person's ask: a company that wants only real demand (Trocador) is not asked.
  for (const p of ctx.exchanges) {
    if (onDemandOnly(p.id) || NEVER_A_LEG.includes(p.id) || !p.supports(m, b) || (paidByBefore && (SHORT_WINDOW_IDS.includes(p.id) || p.facts.rate === "fixed"))) continue;
    ctx.legs.get(p.id, m.id, b.id, amount, () => p.quote({ from: m, to: b, amountIn: amount, user: NO_USER })).catch(() => {});
  }
}

/** Keep the best `n` paths, at most one for each company (and each exchange behind an aggregator) of the last leg. */
function bestPerCompany(paths: Quote[][], n: number): Quote[][] {
  const seen = new Set<string>();
  const out: Quote[][] = [];
  for (const legs of paths) {
    const q = legs[legs.length - 1]!;
    const k = `${q.provider}:${q.via ?? ""}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(legs);
    if (out.length >= n) break;
  }
  return out;
}

async function runTemplate(t: Template, amountIn: string, ctx: Ctx): Promise<Route[]> {
  const { oneclick, exchanges, failures, legs: cache } = ctx;
  const who = (i: number): Provider[] => (t.by[i] === "oneclick" ? (oneclick ? [oneclick] : []) : t.by[i] === "any" ? [...(oneclick ? [oneclick] : []), ...exchanges] : exchanges);
  const lastStep = t.path.length - 2;
  // Partial paths: each one a list of leg quotes.
  let paths: Quote[][] = [[]];
  early(t, amountIn, ctx);
  for (let i = 0; i < t.path.length - 1; i++) {
    const from = asset(t.path[i]!);
    const to = asset(t.path[i + 1]!);
    // The step before pays this exchange's deposit straight: only a float rate with a long enough window.
    const paidByBefore = (p: Provider): boolean => i > 0 && p.id !== "oneclick" && !t.held.includes(i - 1);
    // A deposit paid by the step before needs a float rate: a company that quotes only a fixed rate is not asked.
    // A company that wants only real demand (Trocador) gets one price call for each ask of the person: the one-step
    // price, or in Swap in 2 parts part 1, at the amount the person typed. Never a step at an amount we work out.
    // With TROCADOR_LEGS on, it can be any step, inside the calls left for this ask (`ctx.demand`).
    const askable = (p: Provider): boolean => !onDemandOnly(p.id) || !!ctx.demand || (t.kind === "R2" && i === 0);
    const able = who(i).filter((p) => askable(p) && !NEVER_A_LEG.includes(p.id) && p.supports(from, to) && !(paidByBefore(p) && (SHORT_WINDOW_IDS.includes(p.id) || p.facts.rate === "fixed")));
    const next: Quote[][] = [];
    /** Asks still on their way, per provider. */
    const late = new Map<ProviderId, number>();
    const settle = (id: ProviderId) => late.set(id, (late.get(id) ?? 1) - 1);
    let closed = false;
    const step = i;
    const jobs = paths.flatMap((legs) => {
      const prev = legs[legs.length - 1];
      const amount = prev ? nextAmountIn(prev, t.held.includes(step - 1) ? heldFee(prev.to) : undefined) : amountIn;
      if (!amount) return [];
      // Two companies: the company of step 1 is not asked for step 2 of the same path.
      // For "any": 1Click only on the first or the last step, and never on two steps of one path. In the middle an
      // exchange would pay it an amount that moves, and 1Click pays the next deposit an exact amount.
      const ok = (p: Provider): boolean => !(t.split && prev?.provider === p.id)
        && !(t.by[step] === "any" && p.id === "oneclick" && ((step > 0 && step < lastStep) || legs.some((x) => x.provider === "oneclick")));
      return able.filter(ok).map(async (p) => {
        const paidByExchange = paidByBefore(p) && !!prev && prev.provider !== "oneclick";
        late.set(p.id, (late.get(p.id) ?? 0) + 1);
        try {
          // One call per company, pair and near amount: the leg cache scales a float price to a near amount.
          // A search with a call count makes no new call when the count is used up. An answer in the cache is free.
          const qs = await cache.get(p.id, from.id, to.id, amount, () => {
            if (ctx.calls && ctx.calls.used >= ctx.calls.max) return Promise.reject(new Error(CALL_CAP_MESSAGE));
            if (ctx.demand && onDemandOnly(p.id) && !takeDemand(ctx.demand, step, from.id, to.id, amount)) return Promise.reject(new Error(DEMAND_CAP_MESSAGE));
            if (ctx.calls) ctx.calls.used++;
            return p.quote({ from, to, amountIn: amount, user: NO_USER });
          });
          settle(p.id);
          if (ctx.done || closed) return;
          for (const q of qs) {
            if (!(Number(q.amountOut) > 0) || (paidByBefore(p) && !takesAnyAmount(q))) continue;
            // Two companies: never one provider twice. A float payout can move, so leg 1 must pay well over leg 2's minimum.
            if (t.split && prev && (prev.provider === q.provider || !splitPath([...legs, q]))) continue;
            // Only when an exchange pays: 1Click pays an exact amount (R5, R6), so its payout does not move.
            if (paidByExchange && prev && q.minIn && Number(prev.amountOut) < Number(q.minIn) * MIN_IN_MARGIN) continue;
            if (paidByExchange && prev && q.maxIn && Number(prev.amountOut) > Number(q.maxIn) / MIN_IN_MARGIN) continue;
            next.push([...legs, q]);
          }
        } catch (e) {
          settle(p.id);
          if (ctx.done || closed || (e instanceof Error && e.message === DEMAND_CAP_MESSAGE)) return;
          failures.push({ provider: p.id, message: `${t.kind} ${from.symbol} to ${to.symbol}: ${e instanceof Error ? e.message : String(e)}` });
        }
      });
    });
    const complete = await until(jobs, ctx.deadline);
    closed = true;
    // Past the time limit: the paths found so far. The ones on their way still fill the leg cache.
    if (!complete && !ctx.done) for (const [id, n] of late) if (n > 0) failures.push({ provider: id, message: `${t.kind} ${from.symbol} to ${to.symbol}: no answer in the time limit` });
    // Keep the best few partial paths, so the fan-out stays small.
    // A route at 2 companies keeps the best first step of each company: the best one may share a backend with every second step.
    const ranked = next.sort((x, y) => Number(y[y.length - 1]!.amountOut) - Number(x[x.length - 1]!.amountOut));
    paths = i === 0 && t.split ? bestPerCompany(ranked, Math.max(SPLIT_FIRST_STEPS, t.keep ?? 0)) : ranked.slice(0, i < lastStep && t.keep ? t.keep : i === lastStep ? t.max ?? PER_KIND : i === 0 ? 2 : PER_KIND);
    if (paths.length === 0) return [];
  }
  const out: Route[] = [];
  for (const legs of paths) {
    try {
      const inputs: LegInput[] = legs.map((q, i) => {
        const sees = t.sees?.(legs)[i];
        return { quote: q, ...(t.held.includes(i) ? { userHeld: true } : {}), ...(t.deferred.includes(i) ? { deferred: true } : {}), ...(sees ? { sees } : {}) };
      });
      // Routes at 2 exchanges, and wide routes, name their middle coins: the same companies can run more than one middle.
      const routeId = t.split || t.kind === "R8" ? `${t.kind.toLowerCase()}-${t.path.slice(1, -1).join("-")}:${legs.map((q) => q.routeId).join("+")}` : undefined;
      const r = composeRoute({ kind: t.kind, legs: inputs, notes: t.notes, ...(routeId ? { routeId } : {}), ...(t.sendText ? { sendText: t.sendText(legs[0]!) } : {}) });
      // A route at 2 exchanges with a shared backend is one company: it is not built.
      if (t.split && !r.splitKnowledge) continue;
      out.push(r);
    } catch (e) {
      failures.push({ provider: legs[0]!.provider, message: `${t.kind}: ${e instanceof Error ? e.message : String(e)}` });
    }
  }
  return out;
}

/** No company, and no two with one backend, sees both ends of these legs. */
function splitPath(legs: Quote[]): boolean {
  try {
    return composeRoute({ kind: "R7", legs: legs.map((quote) => ({ quote })) }).splitKnowledge;
  } catch {
    return false;
  }
}

/** The split router waits this long at most for the reference prices, which are usually cached. */
export const SPLIT_REFERENCE_WAIT_MS = 3_000;

/**
 * The split router, for large orders only. Each slice is quoted at its own size by every one-step provider except Houdini.
 * No split plan when the slices are not all priced by `deadline`: the answer never waits past it for them.
 */
async function split(list: Provider[], req: QuoteRequest, fullP: Promise<Route[]>, opts: ComposeOptions, failures: QuoteFailure[], deadline?: number): Promise<SplitPlan | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reference = await Promise.race([
    Promise.resolve(opts.reference).catch(() => undefined),
    new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), SPLIT_REFERENCE_WAIT_MS); }),
  ]);
  clearTimeout(timer);
  const price = ratesOf(reference)[req.from.reference];
  if (!price || Number(req.amountIn) * price < SPLIT_MIN_USD) return null;
  const { sizes, kept } = splitSizes(Number(req.amountIn));
  if (sizes.length < 2) return null;
  const now = opts.now ?? Date.now();
  // Slices at sizes the person did not ask for: not for a company that wants only real demand (Trocador).
  const able = list.filter((p) => !NEVER_A_LEG.includes(p.id) && !onDemandOnly(p.id) && p.supports(req.from, req.to));
  const bySize = new Map<string, Route[]>();
  let done = false;
  const asks = [...new Set(sizes)].map(async (size) => {
    const got: Route[] = [];
    await Promise.all(able.map(async (p) => {
      try {
        for (const q of await p.quote({ from: req.from, to: req.to, amountIn: size, user: NO_USER })) got.push(annotateRoute(directRoute(q), reference, now));
      } catch (e) {
        if (!done) failures.push({ provider: p.id, message: `SP ${size} ${req.from.symbol}: ${e instanceof Error ? e.message : String(e)}` });
      }
    }));
    bySize.set(size, got);
  });
  const complete = await until(asks, deadline);
  done = true;
  if (!complete) return null;
  const full = await fullP;
  return planSplit(sizes, kept, bySize, full.map((r) => annotateRoute(r, reference, now)), now);
}

/*
 * The wide search (R8). Fixed rules, so each route it shows can be explained:
 * 1. Middle coins come from WIDE_MIDDLES, in that order. A coin is tried only when some company can do step 1 and
 *    some company can do step 2. At most WIDE_MAX_MIDDLES coins. XMR and ZEC are left to R7.
 * 2. Each step is asked of 1Click and every exchange whose orders run here. 1Click is never in the middle of 3 steps.
 *    Only the best step 1 of each middle goes on to step 2.
 * 3. Every new outside call counts. At WIDE_MAX_CALLS the search asks no more. An answer from the leg cache is free.
 * 4. 3 steps are tried only after the 2-step search, and only when at least THREE_LEG_MIN_MS is left. When the rest
 *    of the search is done, the answer goes out WIDE_GRACE_MS later: 3 steps are tried only when one step of the
 *    2-step search took less time than is left before then. On a first request with live companies, the steps take
 *    longer than WIDE_GRACE_MS, so 3-step routes are not tried and not shown. A path
 *    A, M1, M2, B is tried only when the best first step to M1 and the best last step from M2 already pay
 *    THREE_LEG_MARGIN more than the best shorter route, by the market prices. At most THREE_LEG_TRIES paths.
 * 5. Shown (keepWide): a 2-step route that pays more than every 1-step route, or that no company sees both sides of.
 *    Never a route with the same coins, and 1Click at the same steps, as a route of another kind (R5, R6, R3).
 *    A 3-step route that pays at least THREE_LEG_MARGIN more than every shorter route that does not wait.
 */

/** Middle coins for the wide search, most liquid first. */
export const WIDE_MIDDLES: readonly string[] = ["btc", "eth", "usdt-tron", "ltc", "sol", "usdc-eth", "usdt-eth", "usdc-sol", "usdc-base", "usdc-arb", "usdt-sol", "bnb"];
/** Most middle coins tried for one request. */
export const WIDE_MAX_MIDDLES = 4;
/** Most new outside calls the wide search makes for one request. */
export const WIDE_MAX_CALLS = 60;
/** The answer waits at most this long for the wide search after the rest is done. */
export const WIDE_GRACE_MS = 500;
/** A 3-step route must pay at least this much more than the best shorter route: 0.5%. */
export const THREE_LEG_MARGIN = 0.005;
/** 3-step paths are tried only with at least this much time left. */
export const THREE_LEG_MIN_MS = 3_000;
/** Most 3-step paths tried for one request. */
export const THREE_LEG_TRIES = 2;
/** Most wide routes shown, for 2 steps and for 3. */
export const WIDE_SHOWN = 3;
/** The failure text when the call count is used up. Never shown: wide search failures are not listed. */
export const CALL_CAP_MESSAGE = "wide search: no calls left";

export interface WideStats {
  /** New outside calls made. */
  calls: number;
  /** Middle coins tried for 2 steps. */
  middles: string[];
  /** 3-step paths tried, as "m1>m2". */
  three: string[];
}

/** The notes on a wide route. */
export function wideNotes(middles: string[]): string[] {
  const coins = middles.map((id) => asset(id));
  const names = coins.map((a) => `${a.symbol} on ${CHAIN_NAMES[a.chain]}`).join(", then ");
  const chains = [...new Set(coins.map((a) => CHAIN_NAMES[a.chain]))].join(" and ");
  const notes = [
    `Your coins pass through ${names} between the companies. ${coins.length > 1 ? "These steps are" : "That step is"} public on the ${chains} chain.`,
    "Each company pays the next one straight. You hold nothing between the steps.",
  ];
  if (coins.length > 1) notes.push(`This route has 3 steps. Each step adds time and risk. It shows only because it pays at least ${THREE_LEG_MARGIN * 100}% more than the best shorter route.`);
  return notes;
}

function wideTemplate(from: Asset, to: Asset, middles: string[]): Template {
  const path = [from.id, ...middles, to.id];
  return { kind: "R8", path, by: path.slice(1).map(() => "any" as const), held: [], deferred: [], keep: 1, notes: wideNotes(middles) };
}

/** The middle coins the wide search tries for a pair, in order. */
export function wideMiddles(from: Asset, to: Asset, providers: Provider[]): string[] {
  const able = providers.filter((p) => !NEVER_A_LEG.includes(p.id));
  return WIDE_MIDDLES.filter((id) => {
    if (id === from.id || id === to.id) return false;
    const m = asset(id);
    return able.some((p) => p.supports(from, m)) && able.some((p) => p.supports(m, to));
  }).slice(0, WIDE_MAX_MIDDLES);
}

/** The amount out of `legs[i]` over its amount in, in USD. Null with no price. */
function stepValue(q: Quote, rates: ReturnType<typeof ratesOf>): number | null {
  const pin = rates[q.from.reference];
  const pout = rates[q.to.reference];
  if (!pin || !pout || !(Number(q.amountIn) > 0)) return null;
  return (Number(q.amountOut) * pout) / (Number(q.amountIn) * pin);
}

/**
 * The 3-step paths worth a try, best first. `two` are the 2-step wide routes found. `best` is the most any shorter
 * route pays, in the `to` coin. A path is kept only when its first and last steps alone pay THREE_LEG_MARGIN more.
 */
export function threeLegPlans(two: Route[], best: number, amountIn: string, rates: ReturnType<typeof ratesOf>): [string, string][] {
  const first = new Map<string, number>();
  const last = new Map<string, number>();
  for (const r of two) {
    if (r.legs.length !== 2) continue;
    const a = r.legs[0]!.quote;
    const b = r.legs[1]!.quote;
    const va = stepValue(a, rates);
    const vb = stepValue(b, rates);
    if (va !== null) first.set(a.to.id, Math.max(first.get(a.to.id) ?? 0, va));
    if (vb !== null) last.set(b.from.id, Math.max(last.get(b.from.id) ?? 0, vb));
  }
  const r0 = two[0];
  if (!r0) return [];
  const pin = rates[r0.from.reference];
  const pout = rates[r0.to.reference];
  if (!pin || !pout || !(best > 0)) return [];
  // What the best shorter route pays per USD in.
  const bar = ((best * pout) / (Number(amountIn) * pin)) * (1 + THREE_LEG_MARGIN);
  const top = (m: Map<string, number>): [string, number][] => [...m].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 2);
  const plans: [string, string, number][] = [];
  for (const [m1, v1] of top(first)) for (const [m2, v2] of top(last)) if (m1 !== m2 && v1 * v2 >= bar) plans.push([m1, m2, v1 * v2]);
  return plans.sort((x, y) => y[2] - x[2]).slice(0, THREE_LEG_TRIES).map(([m1, m2]) => [m1, m2]);
}

interface WideRun {
  /** Routes found so far. */
  found: Route[];
  /** Settles when the search is done. */
  finished: Promise<void>;
  /** The rest of the search is done: the answer goes out at `cutoff`. */
  restDone(cutoff: number): void;
  /** The answer goes out: late finds are not kept. */
  stop(): void;
  stats: WideStats;
}

/** Start the wide search. It shares the leg cache and the time limit of `base`, with its own call count. */
function wideSearch(req: QuoteRequest, base: Ctx, shorter: Promise<Route[]>, reference: ComposeOptions["reference"], maxCalls: number): WideRun {
  // Many calls for one ask, and late answers only fill the leg cache: not for a company that wants only real demand,
  // unless TROCADOR_LEGS is on. Then it shares the calls left for this ask with the rest (`base.demand`).
  const ctx: Ctx = {
    oneclick: base.oneclick, exchanges: base.demand ? base.exchanges : base.exchanges.filter((p) => !onDemandOnly(p.id)), failures: [], legs: base.legs, calls: { used: 0, max: maxCalls },
    ...(base.deadline !== undefined ? { deadline: base.deadline } : {}),
    ...(base.demand ? { demand: base.demand } : {}),
  };
  const providers = [...(base.oneclick ? [base.oneclick] : []), ...ctx.exchanges];
  const middles = wideMiddles(req.from, req.to, providers);
  const stats: WideStats = { calls: 0, middles, three: [] };
  const found: Route[] = [];
  let stopped = false;
  /** When the answer goes out. Unknown until the rest of the search is done. */
  let cutoff: number | undefined;
  const keep = (rs: Route[]) => { if (!stopped) found.push(...rs); };
  // The 1-step routes, when they are in. They only raise the bar for 3 steps.
  let direct: Route[] = [];
  shorter.then((rs) => { direct = rs; }, () => {});
  const run = async (): Promise<void> => {
    const t0 = Date.now();
    const two = (await Promise.all(middles.map((m) => runTemplate(wideTemplate(req.from, req.to, [m]), req.amountIn, ctx)))).flat();
    keep(two);
    if (stopped || ctx.calls!.used >= ctx.calls!.max) return;
    if (ctx.deadline !== undefined && ctx.deadline - Date.now() < THREE_LEG_MIN_MS) return;
    // The answer goes out before one more step can come back: the 3 steps would only use up calls.
    const stepMs = (Date.now() - t0) / 2;
    if (cutoff !== undefined && cutoff - Date.now() < stepMs) return;
    const ref = await Promise.race([Promise.resolve(reference).catch(() => undefined), new Promise<undefined>((r) => setTimeout(() => r(undefined), 50))]);
    const rates = ratesOf(ref);
    const best = Math.max(0, ...[...two, ...direct].map((r) => Number(r.amountOut)));
    const plans = threeLegPlans(two, best, req.amountIn, rates);
    stats.three = plans.map(([a, b]) => `${a}>${b}`);
    keep((await Promise.all(plans.map((p) => runTemplate(wideTemplate(req.from, req.to, p), req.amountIn, ctx)))).flat());
  };
  const finished = run().catch(() => {}).finally(() => { stats.calls = ctx.calls!.used; });
  return {
    found, finished, stats,
    restDone(at) { cutoff = at; },
    stop() {
      stopped = true;
      ctx.done = true;
      stats.calls = ctx.calls!.used;
    },
  };
}

/** The same companies, pairs and quotes in the same order. */
const legsKey = (r: Route): string => r.legs.map((l) => `${l.quote.routeId}:${l.quote.from.id}>${l.quote.to.id}`).join("|");

/** The coins of each step, and where 1Click is. Each template of another kind has one shape per pair. */
const shapeKey = (r: Route): string => r.legs.map((l) => `${l.quote.from.id}>${l.quote.to.id}:${l.quote.provider === "oneclick" ? "oneclick" : "exchange"}`).join("|");

/** The wide routes worth showing next to `others`. See rule 5 above. */
export function keepWide(wide: Route[], others: Route[]): Route[] {
  const seen = new Set(others.map(legsKey));
  // A route of another kind already shows this shape, with its own notes: for A to XMR, 1Click then an exchange via BTC is R5.
  const shapes = new Set(others.filter((r) => r.legs.length > 1).map(shapeKey));
  const fresh = wide.filter((r) => {
    const k = legsKey(r);
    if (seen.has(k) || shapes.has(shapeKey(r))) return false;
    seen.add(k);
    return true;
  });
  const out = (r: Route) => Number(r.amountOut);
  const bestOne = Math.max(0, ...others.filter((r) => r.legs.length === 1).map(out));
  const two = fresh.filter((r) => r.legs.length === 2 && (r.splitKnowledge || out(r) > bestOne)).sort((a, b) => out(b) - out(a)).slice(0, WIDE_SHOWN);
  // The bar for 3 steps: every shorter route that does not wait in the user's wallet, wide or not.
  const shorter = [...others, ...fresh].filter((r) => r.legs.length < 3 && !r.legs.some((l) => l.userHeld));
  const bestShort = Math.max(0, ...shorter.map(out));
  const three = fresh.filter((r) => r.legs.length === 3 && out(r) >= bestShort * (1 + THREE_LEG_MARGIN)).sort((a, b) => out(b) - out(a)).slice(0, WIDE_SHOWN);
  return [...two, ...three];
}
