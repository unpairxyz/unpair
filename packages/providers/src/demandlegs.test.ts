import { FACTS, asset, fixedReference, type ProviderId, type Quote } from "@unpair/core";
import { describe, expect, it } from "vitest";
import { DEMAND_CALLS_PER_ASK, composeRoutes, takeDemand, type ComposeOptions } from "./compose.js";
import { LegCache } from "./legs.js";
import { ProviderError, type Provider, type QuoteRequest } from "./types.js";

/*
 * Trocador as one step of a route with more steps (TROCADOR_LEGS). Off: as before, no Trocador step. On: only for a
 * person's ask, at most DEMAND_CALLS_PER_ASK Trocador price calls per ask in total, the one-step price included.
 * No network and no orders: every company here is a fake.
 */

const PRICE: Record<string, number> = { btc: 80000, xmr: 600, zec: 400, eth: 3000, ltc: 100, sol: 200, bnb: 600, usd: 1 };
const REF = fixedReference(PRICE);
const user = { ip: "203.0.113.9", userAgent: "test", timezone: "UTC" };
const req = (from: string, to: string, amountIn: string): QuoteRequest => ({ from: asset(from), to: asset(to), amountIn, user });

/** A company with no network. It prices from PRICE less `fee`, and records each price call. */
function fake(id: ProviderId, opts: { fee?: number; supports?: (a: string, b: string) => boolean; fixed?: boolean; refuse?: boolean } = {}) {
  const seen: string[] = [];
  const p: Provider = {
    id,
    facts: FACTS[id],
    supports: (a, b) => opts.supports?.(a.id, b.id) ?? (id === "oneclick" ? a.id !== "xmr" && b.id !== "xmr" : a.id === "xmr" || b.id === "xmr"),
    async quote(r) {
      seen.push(`${r.from.id}>${r.to.id}@${r.amountIn}`);
      // Trocador's own gate: past the limit, or after a 429, a price fails at once.
      if (opts.refuse) throw new ProviderError(id, "too many price requests from our server now, next in 30 s");
      const out = ((Number(r.amountIn) * PRICE[r.from.reference]!) / PRICE[r.to.reference]!) * (1 - (opts.fee ?? 0.01));
      return [{
        ...(id === "trocador" ? { via: "SomeExchange" } : {}),
        routeId: id === "trocador" ? "trocador:SomeExchange" : id, provider: id, from: r.from, to: r.to, amountIn: r.amountIn, amountOut: out.toFixed(6),
        etaMinutes: 15, sourceEndpoint: `GET https://${id}.test/rate`, fetchedAt: "2026-12-03T10:00:00.000Z", rateType: opts.fixed ? "fixed" : "float", ref: {}, facts: FACTS[id], notes: [],
      } satisfies Quote];
    },
  };
  return { p, seen };
}

const onlyTroc = (rs: { legs: { quote: Quote }[] }[]) => rs.filter((r) => r.legs.length > 1 && r.legs.some((l) => l.quote.provider === "trocador"));

/** XMR to USDC on Solana, every multi-step search on. */
const wideOpts = (legs: LegCache, demandLegs?: boolean): ComposeOptions => ({ reference: REF, wide: true, joined: true, legs, ...(demandLegs !== undefined ? { demandLegs } : {}) });

describe("TROCADOR_LEGS off", () => {
  it("asks Trocador for no step, and every other company gets the same calls as with no Trocador at all", async () => {
    for (const [from, to, mode] of [["xmr", "usdc-sol", "now"], ["usdt-tron", "xmr", "now"], ["zec", "xmr", "now"]] as const) {
      const r = req(from, to, from === "xmr" ? "10" : "500");
      const run = async (withTroc: boolean, demandLegs?: boolean) => {
        const one = fake("oneclick");
        const exo = fake("exolix", { fee: 0.02 });
        const troc = fake("trocador", { fee: 0.001 });
        const out = await composeRoutes([one.p, exo.p, ...(withTroc ? [troc.p] : [])], r, [], { ...wideOpts(new LegCache(), demandLegs), mode });
        return { out, calls: [...one.seen, ...exo.seen].sort(), troc: troc.seen };
      };
      const none = await run(false);
      const off = await run(true);
      const offFalse = await run(true, false);
      expect(off.troc, `${from}>${to}`).toEqual([]);
      expect(offFalse.troc).toEqual([]);
      expect(off.calls).toEqual(none.calls);
      expect(offFalse.calls).toEqual(none.calls);
      expect(onlyTroc(off.out.routes)).toEqual([]);
    }
  });
});

describe("TROCADOR_LEGS on", () => {
  it("puts Trocador in a 2-step route with 1Click: XMR to BTC at Trocador, then BTC to USDC on Solana at 1Click", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix", { fee: 0.03 });
    const troc = fake("trocador", { fee: 0.002 });
    const out = await composeRoutes([one.p, exo.p, troc.p], req("xmr", "usdc-sol", "10"), [], wideOpts(new LegCache(), true));
    const r = out.routes.find((x) => x.legs.length === 2 && x.legs[0]!.quote.provider === "trocador" && x.legs[1]!.quote.provider === "oneclick");
    expect(r).toBeDefined();
    expect(r!.legs.map((l) => `${l.quote.from.id}>${l.quote.to.id}`)).toEqual(["xmr>btc", "btc>usdc-sol"]);
    expect(r!.orderable).toBe(true);
    // One leg call: step 1 at the amount the person typed, through the most liquid middle coin. With the one-step
    // price that the API asks, that makes 2.
    expect(troc.seen).toEqual(["xmr>btc@10"]);
  });

  it("is a later step paid by 1Click, at a float rate only", async () => {
    const run = async (fixed: boolean) => {
      const one = fake("oneclick");
      const troc = fake("trocador", { fee: 0.002, fixed });
      const out = await composeRoutes([one.p, troc.p], req("usdt-tron", "xmr", "500"), [], { reference: REF, legs: new LegCache(), demandLegs: true });
      return { out, troc };
    };
    const float = await run(false);
    const r5 = float.out.routes.find((x) => x.kind === "R5");
    expect(r5?.legs.map((l) => l.quote.provider)).toEqual(["oneclick", "trocador"]);
    expect(float.troc.seen.length).toBe(1);
    // A fixed rate can not take what 1Click pays in: no Trocador step after 1Click.
    const fixed = await run(true);
    expect(onlyTroc(fixed.out.routes.filter((x) => x.kind === "R5"))).toEqual([]);
  });

  it("never makes more than one leg call per ask, so at most 2 Trocador price calls with the one-step price", async () => {
    const cases: [string, string, string][] = [["xmr", "usdc-sol", "10"], ["usdt-tron", "xmr", "500"], ["zec", "xmr", "20"], ["xmr", "zec", "10"], ["btc", "usdt-tron", "0.1"], ["eth", "xmr", "3"]];
    for (const [from, to, amount] of cases) {
      const troc = fake("trocador", { fee: 0.002 });
      const list = [fake("oneclick").p, fake("exolix", { fee: 0.03 }).p, fake("godex", { fee: 0.025 }).p, troc.p];
      await composeRoutes(list, req(from, to, amount), [], wideOpts(new LegCache(), true));
      expect(troc.seen.length, `${from}>${to}`).toBeLessThanOrEqual(DEMAND_CALLS_PER_ASK - 1);
    }
  });

  it("asks at most 2 in Swap in 2 parts, where no one-step price is asked, part 1 first", async () => {
    const troc = fake("trocador", { fee: 0.002, supports: () => true });
    const out = await composeRoutes([fake("exolix", { supports: () => true }).p, troc.p], req("btc", "usdt-tron", "0.1"), [], { mode: "parts", legs: new LegCache(), demandLegs: true });
    expect(out.routes.length).toBeGreaterThan(0);
    expect(troc.seen.length).toBeLessThanOrEqual(DEMAND_CALLS_PER_ASK);
    expect(troc.seen[0]).toMatch(/^btc>(xmr|zec)@0\.1$/);
  });

  it("never asks the same pair and amount twice in the leg cache time", async () => {
    const legs = new LegCache();
    const troc = fake("trocador", { fee: 0.002 });
    const list = [fake("oneclick").p, fake("exolix", { fee: 0.03 }).p, troc.p];
    await composeRoutes(list, req("xmr", "usdc-sol", "10"), [], wideOpts(legs, true));
    await composeRoutes(list, req("xmr", "usdc-sol", "10"), [], wideOpts(legs, true));
    expect(troc.seen.filter((s) => s === "xmr>btc@10")).toHaveLength(1);
    expect(new Set(troc.seen).size).toBe(troc.seen.length);
  });

  it("is never asked for a guess at step 2 or a split slice", async () => {
    const troc = fake("trocador", { fee: 0.002 });
    // 50 BTC to XMR: the split router asks slices, and step 2 of R4 could be asked early. Neither asks Trocador.
    await composeRoutes([fake("oneclick").p, fake("exolix", { fee: 0.03 }).p, troc.p], req("btc", "xmr", "50"), [], { reference: REF, legs: new LegCache(), demandLegs: true });
    expect(troc.seen.every((s) => !s.startsWith("btc>xmr"))).toBe(true);
    expect(troc.seen.length).toBeLessThanOrEqual(1);
  });

  it("drops Trocador from the route when its gate refuses the call, with no other change", async () => {
    const one = fake("oneclick");
    const troc = fake("trocador", { refuse: true });
    const out = await composeRoutes([one.p, troc.p], req("usdt-tron", "xmr", "500"), [], { reference: REF, legs: new LegCache(), demandLegs: true });
    expect(troc.seen.length).toBe(1);
    expect(onlyTroc(out.routes)).toEqual([]);
    expect(out.failures.some((f) => f.provider === "trocador" && /too many/.test(f.message))).toBe(true);
  });
});

describe("takeDemand", () => {
  it("keeps the last call for step 1 at the typed amount until it is asked", () => {
    const d = { left: 1, first: "xmr>btc", amount: "10" };
    expect(takeDemand(d, 1, "btc", "xmr", "0.07")).toBe(false);
    expect(takeDemand(d, 0, "xmr", "btc", "9")).toBe(false);
    expect(takeDemand(d, 0, "xmr", "btc", "10")).toBe(true);
    expect(takeDemand(d, 0, "xmr", "btc", "10")).toBe(false);
    const free = { left: 2, first: "xmr>btc", amount: "10" };
    expect(takeDemand(free, 1, "btc", "usdc-sol", "0.07")).toBe(true);
    expect(takeDemand(free, 1, "eth", "xmr", "1")).toBe(false);
    expect(takeDemand(free, 0, "xmr", "btc", "10")).toBe(true);
    const open = { left: 1, amount: "10" };
    expect(takeDemand(open, 1, "btc", "xmr", "0.07")).toBe(true);
    expect(takeDemand(open, 1, "zec", "xmr", "3")).toBe(false);
  });
});
