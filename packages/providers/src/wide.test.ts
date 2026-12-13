import { FACTS, asset, composeRoute, fixedReference, type ProviderId, type Quote, type Route } from "@unpair/core";
import { describe, expect, it } from "vitest";
import { THREE_LEG_MARGIN, WIDE_GRACE_MS, WIDE_MAX_CALLS, WIDE_MAX_MIDDLES, composeRoutes, keepWide, threeLegPlans, wideMiddles, wideNotes } from "./compose.js";
import { LegCache } from "./legs.js";
import type { Provider, QuoteRequest } from "./types.js";

const PRICE: Record<string, number> = { btc: 80000, xmr: 600, zec: 400, eth: 3000, ltc: 100, sol: 200, bnb: 600, usd: 1 };
const REF = fixedReference(PRICE);
const user = { ip: "203.0.113.9", userAgent: "test", timezone: "UTC" };
const req = (from: string, to: string, amountIn: string): QuoteRequest => ({ from: asset(from), to: asset(to), amountIn, user });

/** The fee of one step, by pair. 5% for any pair not named. */
type Fees = Record<string, number>;

/** A provider with no network. It prices from PRICE less the fee of the pair, after `delayMs`, and counts its calls. */
function fake(id: ProviderId, fees: Fees, opts: { delayMs?: number; supports?: (a: string, b: string) => boolean } = {}) {
  const seen: QuoteRequest[] = [];
  const p: Provider = {
    id,
    facts: FACTS[id],
    supports: (a, b) => opts.supports?.(a.id, b.id) ?? true,
    async quote(r) {
      seen.push(r);
      if (opts.delayMs) await new Promise((ok) => setTimeout(ok, opts.delayMs));
      const fee = fees[`${r.from.id}>${r.to.id}`] ?? 0.05;
      const out = ((Number(r.amountIn) * PRICE[r.from.reference]!) / PRICE[r.to.reference]!) * (1 - fee);
      return [{
        routeId: id, provider: id, from: r.from, to: r.to, amountIn: r.amountIn, amountOut: out.toFixed(6),
        etaMinutes: 15, sourceEndpoint: `GET https://${id}.test/rate`, fetchedAt: "2026-12-03T10:00:00.000Z", rateType: "float", ref: {}, facts: FACTS[id], notes: [],
      }];
    },
  };
  return { p, seen };
}

/** A one-step quote for the request, at `out`. */
const direct = (r: QuoteRequest, out: string): Quote => ({
  routeId: "godex", provider: "godex", from: r.from, to: r.to, amountIn: r.amountIn, amountOut: out, etaMinutes: 20,
  sourceEndpoint: "GET https://godex.test", fetchedAt: "2026-12-03T10:00:00.000Z", rateType: "float", ref: {}, facts: FACTS.godex, notes: [],
});

/**
 * BTC to USDT on Tron, 0.1 BTC: fair is 8000. One step costs 5%: 7600.
 * BTC to ETH is cheap, and so is LTC to USDT. ETH to LTC sets the price of the 3-step path.
 */
const fees = (ethToLtc: number): Fees => ({ "btc>eth": 0.005, "eth>usdt-tron": 0.04, "btc>ltc": 0.04, "ltc>usdt-tron": 0.005, "eth>ltc": ethToLtc });

describe("wide search: middle coins", () => {
  it("tries the most liquid coins first, never a side of the pair, at most WIDE_MAX_MIDDLES", () => {
    const { p } = fake("exolix", {});
    expect(wideMiddles(asset("btc"), asset("usdt-tron"), [p])).toEqual(["eth", "ltc", "sol", "usdc-eth"]);
    expect(wideMiddles(asset("eth"), asset("xmr"), [p])).toEqual(["btc", "usdt-tron", "ltc", "sol"]);
    expect(wideMiddles(asset("eth"), asset("xmr"), [p]).length).toBeLessThanOrEqual(WIDE_MAX_MIDDLES);
  });
  it("skips a coin when no company can do one of its steps", () => {
    const { p } = fake("exolix", {}, { supports: (a, b) => a !== "eth" && b !== "eth" });
    expect(wideMiddles(asset("btc"), asset("usdt-tron"), [p])).not.toContain("eth");
  });
  it("says in plain words which chain is public", () => {
    expect(wideNotes(["ltc"])[0]).toBe("Your coins pass through LTC on Litecoin between the companies. That step is public on the Litecoin chain.");
    expect(wideNotes(["eth", "ltc"])[2]).toMatch(/^This route has 3 steps\. Each step adds time and risk\./);
  });
});

describe("wide search: routes", () => {
  const r = req("btc", "usdt-tron", "0.1");
  it("is off unless asked", async () => {
    const exo = fake("exolix", fees(0.005));
    const out = await composeRoutes([exo.p], r, [direct(r, "7600")], { reference: REF });
    expect(out.routes.filter((x) => x.kind === "R8")).toEqual([]);
    expect(out.wide).toBeUndefined();
    expect(exo.seen).toEqual([]);
  });
  it("finds a 2-step route that beats one step, each company paying the next", async () => {
    const exo = fake("exolix", fees(0.04));
    const out = await composeRoutes([exo.p], r, [direct(r, "7600")], { reference: REF, wide: true, legs: new LegCache() });
    const two = out.routes.filter((x) => x.kind === "R8" && x.legs.length === 2);
    expect(two.length).toBeGreaterThan(0);
    const best = two.sort((a, b) => Number(b.amountOut) - Number(a.amountOut))[0]!;
    expect(Number(best.amountOut)).toBeGreaterThan(7600);
    expect(best.orderable).toBe(true);
    expect(best.legs.some((l) => l.userHeld)).toBe(false);
    expect(best.routeId).toMatch(/^r8-(eth|ltc):exolix\+exolix$/);
    for (const s of exo.seen) expect(s.user.ip).toBe("");
  });
  it("shows a 3-step route only when it pays at least 0.5% more than the best shorter route", async () => {
    // ETH to LTC at 0.5%: about 7880 by 3 steps against about 7642 by 2. Shown.
    const good = await composeRoutes([fake("exolix", fees(0.005)).p], r, [direct(r, "7600")], { reference: REF, wide: true, legs: new LegCache() });
    const three = good.routes.filter((x) => x.kind === "R8" && x.legs.length === 3);
    expect(three.map((x) => x.legs.map((l) => l.quote.to.id))).toContainEqual(["eth", "ltc", "usdt-tron"]);
    expect(good.wide?.three).toContain("eth>ltc");
    const shorter = Math.max(...good.routes.filter((x) => x.legs.length < 3).map((x) => Number(x.amountOut)));
    for (const x of three) expect(Number(x.amountOut)).toBeGreaterThanOrEqual(shorter * (1 + THREE_LEG_MARGIN));
    // ETH to LTC at 3.4%: the 3 steps are tried, and pay only about 0.1% more than 2 steps. Not shown.
    const thin = await composeRoutes([fake("exolix", fees(0.034)).p], r, [direct(r, "7600")], { reference: REF, wide: true, legs: new LegCache() });
    expect(thin.wide?.three).toContain("eth>ltc");
    expect(thin.routes.filter((x) => x.legs.length === 3)).toEqual([]);
  });
  it("never asks a call over the count, and an answer in the leg cache is free", async () => {
    const list = (["exolix", "godex", "wizardswap", "nanswap", "trocador"] as const).map((id) => fake(id, fees(0.005)));
    const legs = new LegCache();
    const calls = () => list.reduce((n, f) => n + f.seen.length, 0);
    const first = await composeRoutes(list.map((f) => f.p), r, [direct(r, "7600")], { reference: REF, wide: true, legs, wideMaxCalls: 7 });
    expect(first.wide?.calls).toBe(7);
    expect(calls()).toBe(7);
    // The default count holds with 5 companies and 4 middle coins.
    const many = (["exolix", "godex", "wizardswap", "nanswap", "trocador"] as const).map((id) => fake(id, fees(0.005)));
    const count = () => many.reduce((n, f) => n + f.seen.length, 0);
    const warm = new LegCache();
    const full = await composeRoutes(many.map((f) => f.p), r, [direct(r, "7600")], { reference: REF, wide: true, legs: warm });
    expect(full.wide!.calls).toBeGreaterThan(0);
    expect(full.wide!.calls).toBeLessThanOrEqual(WIDE_MAX_CALLS);
    expect(count()).toBe(full.wide!.calls);
    // The same request again, with the leg cache warm: no new call, the same routes.
    const cached = await composeRoutes(many.map((f) => f.p), r, [direct(r, "7600")], { reference: REF, wide: true, legs: warm });
    expect(cached.wide!.calls).toBe(0);
    expect(count()).toBe(full.wide!.calls);
    expect(cached.routes.map((x) => x.routeId).sort()).toEqual(full.routes.map((x) => x.routeId).sort());
  });
  it("does not make the answer later than the rest by more than WIDE_GRACE_MS", async () => {
    const slow = fake("exolix", fees(0.005), { delayMs: 1_500 });
    const t0 = Date.now();
    const out = await composeRoutes([slow.p], r, [direct(r, "7600")], { reference: REF, wide: true, legs: new LegCache(), budgetMs: 8_000 });
    const took = Date.now() - t0;
    expect(took).toBeLessThan(WIDE_GRACE_MS + 400);
    expect(out.routes.filter((x) => x.kind === "R8")).toEqual([]);
    expect(out.routes.map((x) => x.kind)).toEqual(["R1"]);
    // No failure is listed for the wide search.
    expect(out.failures).toEqual([]);
  });
  it("never puts 1Click on two steps of one path, also not on step 1 and step 3", async () => {
    // 1Click is cheap for BTC to ETH and for LTC to USDT, so without the rule it would take step 1 and step 3.
    const oc = fake("oneclick", { "btc>eth": 0.001, "ltc>usdt-tron": 0.001 }, { supports: (a, b) => (a === "btc" && b === "eth") || (a === "ltc" && b === "usdt-tron") });
    const exo = fake("exolix", fees(0.005));
    const out = await composeRoutes([oc.p, exo.p], r, [direct(r, "7600")], { reference: REF, wide: true, legs: new LegCache() });
    expect(out.wide?.three).toContain("eth>ltc");
    const three = out.routes.filter((x) => x.legs.length === 3);
    expect(three.some((x) => x.legs[0]!.quote.provider === "oneclick")).toBe(true);
    for (const x of out.routes) expect(x.legs.filter((l) => l.quote.provider === "oneclick").length, x.routeId).toBeLessThanOrEqual(1);
  });
  it("tries no 3-step path when the answer goes out before one more step can come back", async () => {
    // Each step takes 0.6 s. The rest is done at about 1 s, so the answer goes out at about 1.5 s.
    // The 2-step search ends at about 1.25 s: 0.25 s is left, less than one step.
    const f = fake("exolix", fees(0.005), { delayMs: 600 });
    const out = await composeRoutes([f.p], r, new Promise<Quote[]>((ok) => setTimeout(() => ok([direct(r, "7600")]), 1_000)), { reference: REF, wide: true, legs: new LegCache() });
    expect(out.routes.some((x) => x.kind === "R8" && x.legs.length === 2)).toBe(true);
    expect(out.wide?.three).toEqual([]);
    expect(out.routes.some((x) => x.legs.length === 3)).toBe(false);
  });
  it("tries no 3-step path when less than THREE_LEG_MIN_MS is left", async () => {
    // Each step takes 0.2 s, so the 2-step search ends with under 3 s of a 2 s limit left.
    const f = fake("exolix", fees(0.005), { delayMs: 200 });
    const out = await composeRoutes([f.p], r, new Promise<Quote[]>((ok) => setTimeout(() => ok([direct(r, "7600")]), 600)), { reference: REF, wide: true, legs: new LegCache(), budgetMs: 2_000 });
    expect(out.routes.some((x) => x.kind === "R8" && x.legs.length === 2)).toBe(true);
    expect(out.wide?.three).toEqual([]);
    expect(out.routes.some((x) => x.legs.length === 3)).toBe(false);
  });
});

describe("wide search: keepWide and threeLegPlans", () => {
  const q = (provider: ProviderId, from: string, to: string, amountIn: string, amountOut: string): Quote => ({
    routeId: provider, provider, from: asset(from), to: asset(to), amountIn, amountOut, etaMinutes: 15, ref: {}, facts: FACTS[provider], notes: [],
    sourceEndpoint: "GET https://x.test", fetchedAt: "2026-12-03T10:00:00.000Z", rateType: "float",
  });
  const one = (out: string): Route => composeRoute({ kind: "R1", legs: [{ quote: q("godex", "btc", "usdt-tron", "0.1", out) }] });
  const two = (out: string, p: ProviderId = "exolix"): Route => composeRoute({ kind: "R8", routeId: `r8-eth:${p}`, legs: [{ quote: q(p, "btc", "eth", "0.1", "2.65") }, { quote: q(p, "eth", "usdt-tron", "2.65", out) }] });
  const three = (out: string): Route => composeRoute({
    kind: "R8", routeId: "r8-eth-ltc:exolix",
    legs: [{ quote: q("exolix", "btc", "eth", "0.1", "2.65") }, { quote: q("exolix", "eth", "ltc", "2.65", "79") }, { quote: q("exolix", "ltc", "usdt-tron", "79", out) }],
  });
  it("keeps a 3-step route at 0.5% over the best shorter route, and drops one at 0.4%", () => {
    expect(keepWide([three("7638")], [one("7600")]).length).toBe(1);
    expect(keepWide([three("7630")], [one("7600")])).toEqual([]);
    // A 2-step wide route raises the bar too.
    expect(keepWide([two("7700"), three("7738")], [one("7600")]).map((x) => x.legs.length)).toEqual([2]);
    expect(keepWide([two("7700"), three("7739")], [one("7600")]).map((x) => x.legs.length)).toEqual([2, 3]);
  });
  it("keeps a 2-step route only when it beats every one-step route, or no company sees both sides", () => {
    expect(keepWide([two("7590")], [one("7600")])).toEqual([]);
    expect(keepWide([two("7610")], [one("7600")]).length).toBe(1);
    // Exolix, then Godex: 2 unrelated companies. Kept for the switch, even at a lower price.
    const split = composeRoute({ kind: "R8", routeId: "r8-eth:exolix+godex", legs: [{ quote: q("exolix", "btc", "eth", "0.1", "2.65") }, { quote: q("godex", "eth", "usdt-tron", "2.65", "7500") }] });
    expect(split.splitKnowledge).toBe(true);
    expect(keepWide([split], [one("7600")]).length).toBe(1);
  });
  it("drops a wide route with the same steps as a route already found", () => {
    const r5like = composeRoute({ kind: "R5", legs: two("7700").legs.map((l) => ({ quote: l.quote })) });
    expect(keepWide([two("7700")], [one("7600"), r5like])).toEqual([]);
  });
  it("drops a wide route with the same coins and 1Click at the same step as a route of another kind", () => {
    // USDT to XMR: 1Click to BTC, then an exchange, is R5. Via BTC at 2 exchanges is new.
    const leg1 = (p: ProviderId) => ({ quote: q(p, "usdt-tron", "btc", "5000", "0.06") });
    const leg2 = (p: ProviderId, out: string) => ({ quote: q(p, "btc", "xmr", "0.06", out) });
    const r5 = composeRoute({ kind: "R5", legs: [leg1("oneclick"), leg2("exolix", "7.9")] });
    const sameShape = composeRoute({ kind: "R8", routeId: "r8-btc:oneclick+godex", legs: [leg1("oneclick"), leg2("godex", "8.0")] });
    const twoExchanges = composeRoute({ kind: "R8", routeId: "r8-btc:exolix+godex", legs: [leg1("exolix"), leg2("godex", "8.0")] });
    const single = composeRoute({ kind: "R1", legs: [{ quote: q("godex", "usdt-tron", "xmr", "5000", "7.8") }] });
    expect(keepWide([sameShape, twoExchanges], [single, r5]).map((x) => x.routeId)).toEqual(["r8-btc:exolix+godex"]);
  });
  it("plans a 3-step path only when its first and last steps alone beat the bar", () => {
    const rates = { btc: 80000, eth: 3000, ltc: 100, usd: 1 };
    // Step 1 to ETH keeps 99.4%. Step 2 from LTC keeps 99.5%: 98.9% for both.
    const viaEth = composeRoute({ kind: "R8", legs: [{ quote: q("exolix", "btc", "eth", "0.1", "2.65") }, { quote: q("exolix", "eth", "usdt-tron", "2.65", "7600") }] });
    const viaLtc = composeRoute({ kind: "R8", legs: [{ quote: q("exolix", "btc", "ltc", "0.1", "76") }, { quote: q("exolix", "ltc", "usdt-tron", "76", "7562") }] });
    expect(threeLegPlans([viaEth, viaLtc], 7600, "0.1", rates)).toEqual([["eth", "ltc"]]);
    // A shorter route at 7880 (98.5%): 98.9% is less than 0.5% over it. No plan.
    expect(threeLegPlans([viaEth, viaLtc], 7880, "0.1", rates)).toEqual([]);
    // No market price: no plan.
    expect(threeLegPlans([viaEth, viaLtc], 7600, "0.1", {})).toEqual([]);
  });
});
