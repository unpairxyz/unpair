import { FACTS, asset, fixedReference, type Asset, type ProviderId, type Quote } from "@unpair/core";
import { describe, expect, it } from "vitest";
import { NO_USER, SPLIT_FIRST_STEPS, composeRoutes, joinedTemplates, partsTemplate, templates } from "./compose.js";
import { LegCache } from "./legs.js";
import { nanswap } from "./nanswap.js";
import type { Provider, QuoteRequest } from "./types.js";

const PRICE: Record<string, number> = { btc: 80000, xmr: 600, zec: 400, eth: 3000, usd: 1 };
const REF = fixedReference(PRICE);
const user = { ip: "203.0.113.9", userAgent: "test", timezone: "UTC" };

/** A provider with no network: it prices from PRICE less its fee, and records every request. */
function fake(id: ProviderId, opts: { fee?: number; supports?: (a: Asset, b: Asset) => boolean; fails?: boolean; empty?: boolean; facts?: Quote["facts"]; curve?: (amount: number) => number; fixed?: boolean; via?: string; minIn?: (req: QuoteRequest) => string | undefined; maxIn?: (req: QuoteRequest) => string | undefined } = {}) {
  const seen: QuoteRequest[] = [];
  const facts = opts.facts ?? FACTS[id];
  const p: Provider = {
    id,
    facts,
    supports: opts.supports ?? ((a, b) => (id === "oneclick" ? a.id !== "xmr" && b.id !== "xmr" : a.id === "xmr" || b.id === "xmr")),
    async quote(req) {
      seen.push(req);
      if (opts.fails) throw new Error("down");
      if (opts.empty) return [];
      const amount = Number(req.amountIn);
      const fee = opts.curve ? opts.curve(amount) : (opts.fee ?? 0.01);
      const out = ((amount * PRICE[req.from.reference]!) / PRICE[req.to.reference]!) * (1 - fee);
      const minIn = opts.minIn?.(req);
      const maxIn = opts.maxIn?.(req);
      return [{
        ...(opts.via ? { via: opts.via } : {}), ...(minIn ? { minIn } : {}), ...(maxIn ? { maxIn } : {}),
        routeId: id, provider: id, from: req.from, to: req.to, amountIn: req.amountIn, amountOut: out.toFixed(8).replace(/\.?0+$/, ""),
        etaMinutes: 15, sourceEndpoint: `GET https://${id}.test/rate`, fetchedAt: "2026-12-03T10:00:00.000Z", rateType: opts.fixed ? "fixed" : "float", ref: {}, facts, notes: [],
      }];
    },
  };
  return { p, seen };
}

const req = (from: string, to: string, amountIn: string): QuoteRequest => ({ from: asset(from), to: asset(to), amountIn, user });

describe("route templates", () => {
  it("fit the pair", () => {
    expect(templates(asset("usdt-tron"), asset("xmr")).map((t) => t.kind)).toEqual(["R5", "R4"]);
    expect(templates(asset("btc"), asset("xmr")).map((t) => t.kind)).toEqual(["R4"]);
    expect(templates(asset("zec"), asset("xmr")).map((t) => t.kind)).toEqual(["R6"]);
    expect(templates(asset("xmr"), asset("zec")).map((t) => t.kind)).toEqual(["R3"]);
    expect(templates(asset("usdc-arb"), asset("btc")).map((t) => t.kind)).toEqual(["R10"]);
    expect(templates(asset("xmr"), asset("btc"))).toEqual([]);
  });
});

describe("swap in 2 parts", () => {
  it("puts XMR or ZEC in the middle, and is never a plain template", () => {
    expect(partsTemplate(asset("btc"), asset("usdt-tron"))?.path).toEqual(["btc", "xmr", "usdt-tron"]);
    expect(partsTemplate(asset("btc"), asset("usdt-tron"), "zec")?.path).toEqual(["btc", "zec", "usdt-tron"]);
    expect(partsTemplate(asset("btc"), asset("usdt-tron"), "zec")?.notes[0]).toBe("Part 1 pays your own Zcash wallet.");
    expect(partsTemplate(asset("btc"), asset("xmr"))?.path).toEqual(["btc", "zec", "xmr"]);
    expect(partsTemplate(asset("xmr"), asset("btc"))?.path).toEqual(["xmr", "zec", "btc"]);
    expect(partsTemplate(asset("zec"), asset("eth"))?.path).toEqual(["zec", "xmr", "eth"]);
    expect(partsTemplate(asset("xmr"), asset("zec"))).toBeNull();
    expect(templates(asset("btc"), asset("usdt-tron")).map((t) => t.kind)).not.toContain("R2");
  });
  it("builds only 2 parts routes: part 1 pays your Monero wallet, part 2 is priced later", async () => {
    const exo = fake("exolix");
    const wiz = fake("wizardswap", { fee: 0.02 });
    const one = fake("oneclick");
    const direct: Quote = { routeId: "exolix", provider: "exolix", from: asset("btc"), to: asset("usdt-tron"), amountIn: "0.1", amountOut: "7900", etaMinutes: 20, sourceEndpoint: "GET https://x.test", fetchedAt: "2026-12-03T10:00:00.000Z", rateType: "float", ref: {}, facts: FACTS.exolix, notes: [] };
    const r = await composeRoutes([exo.p, wiz.p, one.p], req("btc", "usdt-tron", "0.1"), [direct], { reference: REF, mode: "parts" });
    expect(r.routes.length).toBeGreaterThan(0);
    expect(new Set(r.routes.map((x) => x.kind))).toEqual(new Set(["R2"]));
    const r2 = r.routes[0]!;
    expect(r2.legs.map((l) => l.quote.to.id)).toEqual(["xmr", "usdt-tron"]);
    expect(r2.legs[0]?.userHeld).toBe(true);
    expect(r2.legs[1]?.deferred).toBe(true);
    expect(r2.orderable).toBe(true);
    expect(r2.needs?.holds).toEqual(["xmr"]);
    expect(r.splitPlan).toBeNull();
    // 1Click is asked too: each part pays the user's own wallet or is started later, so it can take either part.
    expect(one.seen.length).toBeGreaterThan(0);
    expect(r.routes.every((x) => x.legs.filter((l) => l.quote.provider === "oneclick").length <= 1)).toBe(true);
    for (const s of [...exo.seen, ...wiz.seen]) expect(s.user).toEqual(NO_USER);
  });
  it("moves BTC to a new BTC address through XMR or ZEC, always at 2 different companies", async () => {
    expect(partsTemplate(asset("btc"), asset("btc"))?.path).toEqual(["btc", "xmr", "btc"]);
    expect(partsTemplate(asset("btc"), asset("btc"), "zec")?.path).toEqual(["btc", "zec", "btc"]);
    expect(partsTemplate(asset("btc"), asset("btc"))?.split).toBe(true);
    expect(partsTemplate(asset("btc"), asset("eth"))?.split).toBeUndefined();
    expect(partsTemplate(asset("xmr"), asset("xmr"))).toBeNull();
    expect(partsTemplate(asset("zec"), asset("zec"))).toBeNull();
    const any = { supports: () => true };
    const exo = fake("exolix", { ...any, fee: 0.005 });
    const wiz = fake("wizardswap", { ...any, fee: 0.02 });
    const r = await composeRoutes([exo.p, wiz.p], req("btc", "btc", "0.1"), [], { mode: "parts" });
    expect(r.middle).toBe("xmr");
    expect(r.middles).toEqual(["xmr", "zec"]);
    expect(r.routes.length).toBeGreaterThan(0);
    for (const x of r.routes) {
      expect(x.kind).toBe("R2");
      expect(x.legs.map((l) => [l.quote.from.id, l.quote.to.id])).toEqual([["btc", "xmr"], ["xmr", "btc"]]);
      // Exolix is the cheapest for both parts, but one company never runs both.
      expect(x.legs[0]!.quote.provider).not.toBe(x.legs[1]!.quote.provider);
      expect(x.splitKnowledge).toBe(true);
    }
    // Only one company: no route at all.
    const one = await composeRoutes([fake("exolix", any).p], req("btc", "btc", "0.1"), [], { mode: "parts" });
    expect(one.routes).toEqual([]);
    expect(one.middles).toEqual([]);
    // Never XMR to XMR, and never the same coin twice in one go.
    expect((await composeRoutes([exo.p, wiz.p], req("xmr", "xmr", "1"), [], { mode: "parts" })).routes).toEqual([]);
  });
  it("has no route for XMR to ZEC", async () => {
    const r = await composeRoutes([fake("exolix", { supports: () => true }).p], req("xmr", "zec", "1"), [], { mode: "parts" });
    expect(r.routes).toEqual([]);
  });
  it("builds a ZEC middle when asked, and for XMR to BTC", async () => {
    const any = { supports: () => true };
    const zec = await composeRoutes([fake("exolix", any).p, fake("trocador", any).p], req("btc", "usdt-tron", "0.1"), [], { mode: "parts", middle: "zec" });
    expect(zec.routes.length).toBeGreaterThan(0);
    for (const r of zec.routes) expect(r.legs.map((l) => l.quote.to.id)).toEqual(["zec", "usdt-tron"]);
    expect(zec.routes[0]?.needs?.holds).toEqual(["zec"]);
    const x = await composeRoutes([fake("exolix", any).p], req("xmr", "btc", "10"), [], { mode: "parts" });
    expect(x.routes[0]?.legs.map((l) => [l.quote.from.id, l.quote.to.id])).toEqual([["xmr", "zec"], ["zec", "btc"]]);
  });
  it("uses Nanswap with no key in no route: its orders do not run here", async () => {
    // With no NANSWAP_API_KEY. The real provider, with its quote stubbed so no network call is made.
    const real = nanswap(undefined);
    const asked: QuoteRequest[] = [];
    const nan: Provider = { ...real, supports: () => true, async quote(r) { asked.push(r); return []; } };
    expect(nan.facts.execution).not.toBe("here");
    const any = { supports: () => true };
    const r = await composeRoutes([fake("exolix", any).p, nan], req("btc", "eth", "0.1"), [], { mode: "parts", middle: "zec" });
    // Only Exolix can serve the ZEC middle, so no ZEC route has 2 companies.
    expect(r.middles).not.toContain("zec");
    for (const x of r.routes) expect(x.legs.every((l) => l.quote.provider !== "nanswap")).toBe(true);
    const joined = await composeRoutes([fake("exolix", any).p, nan], req("btc", "eth", "0.1"), [], { joined: true });
    expect(joined.routes.some((x) => x.legs.some((l) => l.quote.provider === "nanswap"))).toBe(false);
    expect(asked).toEqual([]);
  });
  it("offers ZEC in the middle with Exolix and Nanswap when Nanswap has its key, as in production", async () => {
    // Nanswap's real pairs and facts with a key; prices from the fake, so no network call is made.
    const real = nanswap("key");
    expect(real.facts.execution).toBe("here");
    const nan = fake("nanswap", { supports: real.supports, facts: real.facts, fee: 0.012 });
    const exo = fake("exolix", { supports: (a, b) => a.id === "xmr" || b.id === "xmr" || a.id === "zec" || b.id === "zec" });
    const parts = await composeRoutes([exo.p, nan.p], req("btc", "eth", "0.05"), [], { mode: "parts", middle: "zec" });
    expect(parts.middles).toEqual(["xmr", "zec"]);
    expect(parts.middle).toBe("zec");
    const two = parts.routes.filter((x) => x.splitKnowledge);
    expect(two.length).toBeGreaterThan(0);
    for (const x of two) expect(new Set(x.legs.map((l) => l.quote.provider))).toEqual(new Set(["exolix", "nanswap"]));
    const joined = await composeRoutes([exo.p, nan.p], req("btc", "eth", "0.05"), [], { joined: true });
    const zec = joined.routes.filter((x) => x.kind === "R7" && x.legs[0]!.quote.to.id === "zec");
    expect(zec.length).toBe(2);
    // Both orders: Nanswap then Exolix, and Exolix then Nanswap.
    const nanPays = zec.find((x) => x.legs[0]!.quote.provider === "nanswap")!;
    expect(nanPays.legs[1]!.quote.provider).toBe("exolix");
  });
});

describe("composeRoutes", () => {
  it("chains 1Click and an exchange on the previous output, with no user context", async () => {
    const one = fake("oneclick", { fee: 0.005 });
    const exo = fake("exolix");
    const r = await composeRoutes([one.p, exo.p], req("usdt-tron", "xmr", "5000"), [], { reference: REF });
    const r5 = r.routes.find((x) => x.kind === "R5")!;
    const r4 = r.routes.find((x) => x.kind === "R4")!;
    expect(r5.legs.map((l) => l.quote.provider)).toEqual(["oneclick", "exolix"]);
    expect(r5.legs[1]?.quote.amountIn).toBe(r5.legs[0]?.quote.amountOut);
    expect(r5.splitKnowledge).toBe(true);
    // R4: the user holds the ZEC and pays the send fee from it.
    expect(Number(r4.legs[1]?.quote.amountIn)).toBeCloseTo(Number(r4.legs[0]?.quote.amountOut) - 0.00015, 8);
    expect(r4.legs[1]?.deferred).toBe(true);
    expect(r4.waitLadder?.asset).toBe("zec");
    for (const s of [...one.seen, ...exo.seen]) expect(s.user).toEqual(NO_USER);
    expect(r.failures).toEqual([]);
    expect(r.splitPlan).toBeNull();
  });
  it("keeps the one-step quotes as routes", async () => {
    const direct: Quote = { routeId: "exolix", provider: "exolix", from: asset("btc"), to: asset("xmr"), amountIn: "0.1", amountOut: "13", etaMinutes: 20, sourceEndpoint: "GET https://x.test", fetchedAt: "2026-12-03T10:00:00.000Z", rateType: "float", ref: {}, facts: FACTS.exolix, notes: [] };
    const r = await composeRoutes([], req("btc", "xmr", "0.1"), [direct]);
    expect(r.routes.map((x) => [x.kind, x.routeId])).toEqual([["R1", "exolix"]]);
  });
  it("R6 says 1Click sees a spend from the shielded pool and the refund address", async () => {
    const r = await composeRoutes([fake("oneclick").p, fake("exolix").p], req("zec", "xmr", "2"), []);
    const r6 = r.routes.find((x) => x.kind === "R6")!;
    expect(r6.whoSees[0]).toBe("1Click (NEAR Intents): a spend from the shielded pool, the amount, the deposit address of Exolix, and your shielded ZEC refund address.");
    expect(r6.whoSees.join(" ")).not.toMatch(/not your wallet/);
    expect(r6.needs?.shieldedRefunds).toEqual(["zec"]);
    expect(r6.steps[0]?.text).toBe("Send 2 ZEC from your shielded wallet to the 1Click deposit address.");
    expect(r6.splitKnowledge).toBe(true);
  });
  it("R3: the exchange pays the ETH straight to 1Click, so no gas comes off", async () => {
    const r = await composeRoutes([fake("exolix").p, fake("oneclick").p], req("xmr", "zec", "10"), []);
    const r3 = r.routes.find((x) => x.kind === "R3")!;
    expect(r3.legs.map((l) => l.quote.to.id)).toEqual(["eth", "zec"]);
    expect(r3.legs[1]?.quote.amountIn).toBe(r3.legs[0]?.quote.amountOut);
    expect(r3.legs[0]?.userHeld).toBe(false);
    expect(r3.orderable).toBe(true);
    expect(r3.needs).toEqual({ payout: "zec", refunds: ["xmr", "eth"], holds: [], shieldedPayout: true });
  });
  it("R10 uses 1Click twice and is not split", async () => {
    const r = await composeRoutes([fake("oneclick").p], req("usdc-arb", "btc", "1000"), []);
    expect(r.routes.find((x) => x.kind === "R10")?.splitKnowledge).toBe(false);
  });
  it("uses only exchanges whose orders run here", async () => {
    const godexLinkOut = fake("godex");
    const r = await composeRoutes([fake("oneclick").p, godexLinkOut.p], req("usdt-tron", "xmr", "5000"), []);
    expect(godexLinkOut.seen).toEqual([]);
    expect(r.routes).toEqual([]);
  });
  it("no 1Click quote means no route and no failure; an error is a failure", async () => {
    const empty = await composeRoutes([fake("oneclick", { empty: true }).p, fake("exolix").p], req("usdt-tron", "xmr", "5000"), []);
    expect(empty.routes).toEqual([]);
    expect(empty.failures).toEqual([]);
    const down = await composeRoutes([fake("oneclick", { fails: true }).p, fake("exolix").p], req("usdt-tron", "xmr", "5000"), []);
    expect(down.failures.map((f) => f.message)).toEqual(["R5 USDT to BTC: down", "R4 USDT to ZEC: down"]);
  });
  it("lets 1Click pay only a float rate at an exchange with no short deposit window", async () => {
    const wiz = fake("wizardswap");
    const godexFixed = fake("godex", { fixed: true, facts: { ...FACTS.godex, execution: "here" } });
    const r = await composeRoutes([fake("oneclick").p, wiz.p, godexFixed.p, fake("exolix").p], req("usdt-tron", "xmr", "5000"), []);
    const r5 = r.routes.filter((x) => x.kind === "R5");
    expect(r5.map((x) => x.legs[1]?.quote.provider)).toEqual(["exolix"]);
    // WizardSwap is not asked for R5. In R4 the user sends step 2, so it is used there.
    expect(wiz.seen.map((x) => x.from.id)).toEqual(["zec"]);
    expect(r.routes.filter((x) => x.kind === "R4").map((x) => x.legs[1]?.quote.provider)).toContain("wizardswap");
  });
  it("keeps at most three routes per kind", async () => {
    // Trocador gives no step of a route with more steps (see demand.ts), so Godex, with a float rate, takes its place.
    const ex = (["exolix", "wizardswap", "nanswap", "godex"] as const).map((id) => fake(id, { facts: { ...FACTS[id], execution: "here", rate: "floating" } }).p);
    const r = await composeRoutes([fake("oneclick").p, ...ex], req("usdt-tron", "xmr", "5000"), []);
    expect(r.routes.filter((x) => x.kind === "R5")).toHaveLength(3);
  });
});

describe("split router", () => {
  // Exolix pays worse at size: 1% under 1 BTC, 5% from 1 BTC up.
  const exolix = () => fake("exolix", { curve: (a) => (a >= 1 ? 0.05 : 0.01) });
  const changenow = () => fake("changenow", { fee: 0.008 });
  it("splits a large order into round slices at unrelated venues", async () => {
    const ex = exolix();
    const cn = changenow();
    const hou = fake("houdini", { supports: () => true });
    const list = [ex.p, cn.p, hou.p];
    const direct = await Promise.all([ex.p.quote(req("btc", "xmr", "1")), cn.p.quote(req("btc", "xmr", "1"))]);
    const r = await composeRoutes(list, req("btc", "xmr", "1"), direct.flat().filter((q) => q.provider === "exolix"), { reference: REF, now: Date.parse("2026-12-03T10:00:00Z") });
    expect(r.splitPlan?.slices.map((s) => s.routeId)).toEqual(["sp1:changenow", "sp2:exolix"]);
    expect(r.splitPlan?.amountIn).toBe("1");
    expect(r.splitPlan?.bendPoints).toBeGreaterThan(0.3);
    // Houdini is never asked for slices.
    expect(hou.seen).toEqual([]);
    for (const s of [...ex.seen, ...cn.seen].filter((x) => x.amountIn === "0.5")) expect(s.user).toEqual(NO_USER);
  });
  it("gives no split plan when the slices are not priced in the time limit, and does not wait for them", async () => {
    const ex = exolix();
    const cn = changenow();
    const q = cn.p.quote.bind(cn.p);
    // ChangeNOW takes 3 s for a slice.
    cn.p.quote = async (x) => { if (x.amountIn !== "1") await new Promise((r) => setTimeout(r, 3_000)); return q(x); };
    const direct = await ex.p.quote(req("btc", "xmr", "1"));
    const t = Date.now();
    const r = await composeRoutes([ex.p, cn.p], req("btc", "xmr", "1"), direct, { reference: REF, budgetMs: 300 });
    expect(Date.now() - t).toBeLessThan(2_000);
    expect(r.splitPlan).toBeNull();
    expect(r.routes.some((x) => x.kind === "R1" && x.legs[0]!.quote.provider === "exolix")).toBe(true);
  }, 10_000);
  it("asks 1Click for slices like any other company", async () => {
    const ex = exolix();
    const oc = fake("oneclick", { fee: 0.008, supports: () => true });
    await composeRoutes([ex.p, oc.p], req("btc", "xmr", "1"), [], { reference: REF, now: Date.parse("2026-12-03T10:00:00Z") });
    expect(oc.seen.some((x) => x.amountIn === "0.5")).toBe(true);
  });
  it("does not split a small order", async () => {
    const ex = exolix();
    const r = await composeRoutes([ex.p, changenow().p], req("btc", "xmr", "0.1"), [], { reference: REF });
    expect(r.splitPlan).toBeNull();
    expect(ex.seen).toEqual([]);
  });
});

describe("split over 2 exchanges (R7)", () => {
  const any = { supports: () => true };
  const here = (id: ProviderId) => ({ ...FACTS[id], execution: "here" as const });
  it("fits a template per middle coin, none for XMR to ZEC", () => {
    expect(joinedTemplates(asset("btc"), asset("usdt-tron")).map((t) => t.path)).toEqual([["btc", "xmr", "usdt-tron"], ["btc", "zec", "usdt-tron"]]);
    expect(joinedTemplates(asset("xmr"), asset("btc")).map((t) => t.path[1])).toEqual(["zec"]);
    expect(joinedTemplates(asset("xmr"), asset("zec"))).toEqual([]);
  });
  it("is built only when asked, with both middles, two companies and no user wallet between", async () => {
    // Trocador can route to either, so only WizardSwap then Exolix is 2 unrelated companies. WizardSwap is never paid by the step before.
    const list = () => [fake("exolix", any).p, fake("trocador", { ...any, fee: 0.005 }).p, fake("wizardswap", { ...any, fee: 0.012 }).p];
    const off = await composeRoutes(list(), req("btc", "usdt-tron", "0.1"), [], { reference: REF });
    expect(off.routes.filter((r) => r.kind === "R7")).toEqual([]);
    const on = await composeRoutes(list(), req("btc", "usdt-tron", "0.1"), [], { reference: REF, joined: true });
    const r7 = on.routes.filter((r) => r.kind === "R7");
    expect(new Set(r7.map((r) => r.legs[0]!.quote.to.id))).toEqual(new Set(["xmr", "zec"]));
    for (const r of r7) {
      expect(r.legs.map((l) => l.quote.provider)).toEqual(["wizardswap", "exolix"]);
      expect(r.name).toBe("Split, 2 companies");
      expect(r.legs[0]!.quote.provider).not.toBe(r.legs[1]!.quote.provider);
      expect(r.legs.some((l) => l.userHeld)).toBe(false);
      expect(r.splitKnowledge).toBe(true);
      expect(r.orderable).toBe(true);
      expect(r.legs[1]!.quote.amountIn).toBe(r.legs[0]!.quote.amountOut);
      expect(r.notes).toContain("Each company sees one side. Anyone who reads both chains can still try to match the two ends by amount and time.");
    }
    expect(r7.map((r) => r.routeId).sort()).toEqual(["r7-xmr:wizardswap+exolix", "r7-zec:wizardswap+exolix"]);
    const zec = r7.find((r) => r.legs[0]!.quote.to.id === "zec")!;
    expect(zec.notes[0]).toBe("Your coins pass through Zcash between the two companies. That step is public on the Zcash chain.");
    expect(zec.needs?.refunds).toEqual(["btc"]);
    expect(zec.needs?.optionalRefunds).toEqual(["zec"]);
  });
  it("has no R7 for XMR to ZEC", async () => {
    const r = await composeRoutes([fake("exolix", any).p, fake("wizardswap", any).p], req("xmr", "zec", "10"), [], { joined: true });
    expect(r.routes.filter((x) => x.kind === "R7")).toEqual([]);
  });
  it("drops one provider on both legs", async () => {
    const r = await composeRoutes([fake("exolix", any).p], req("btc", "usdt-tron", "0.1"), [], { joined: true });
    expect(r.routes.filter((x) => x.kind === "R7")).toEqual([]);
  });
  it("drops a shared backend: Nanswap then ChangeNOW", async () => {
    const nan = fake("nanswap", { ...any, facts: here("nanswap") });
    const troc = fake("trocador", { ...any, via: "ChangeNOW" });
    const r = await composeRoutes([nan.p, troc.p], req("btc", "usdt-tron", "0.1"), [], { joined: true });
    const r7 = r.routes.filter((x) => x.kind === "R7");
    expect(r7.some((x) => x.legs[0]!.quote.provider === "nanswap" && x.legs[1]!.quote.provider === "trocador")).toBe(false);
  });
  it("drops a leg 2 whose minimum is not 5% under leg 1's payout", async () => {
    // Exolix's minimum is just under what WizardSwap pays: a float payout could fall below it.
    const exo = fake("exolix", { ...any, minIn: (q) => (q.from.id === "xmr" || q.from.id === "zec" ? String(Number(q.amountIn) * 0.98) : undefined) });
    const r = await composeRoutes([exo.p, fake("wizardswap", any).p], req("btc", "usdt-tron", "0.1"), [], { joined: true });
    expect(r.routes.filter((x) => x.kind === "R7")).toEqual([]);
    const ok = await composeRoutes([fake("exolix", { ...any, minIn: () => "0.0001" }).p, fake("wizardswap", any).p], req("btc", "usdt-tron", "0.1"), [], { joined: true });
    expect(ok.routes.filter((x) => x.kind === "R7").length).toBe(2);
  });
  it("drops a leg 2 whose maximum is not 5% over leg 1's payout", async () => {
    const exo = fake("exolix", { ...any, maxIn: (q) => (q.from.id === "xmr" || q.from.id === "zec" ? String(Number(q.amountIn) * 1.02) : undefined) });
    const r = await composeRoutes([exo.p, fake("wizardswap", any).p], req("btc", "usdt-tron", "0.1"), [], { joined: true });
    expect(r.routes.filter((x) => x.kind === "R7")).toEqual([]);
  });
  it("adds no margin after 1Click: it pays an exact amount (R5)", async () => {
    // Exolix's minimum is just under what 1Click pays. R5 stays, as it did before routes at 2 exchanges.
    const exo = fake("exolix", { minIn: (q) => (q.from.id === "btc" ? String(Number(q.amountIn) * 0.98) : undefined) });
    const r = await composeRoutes([fake("oneclick", { fee: 0.005 }).p, exo.p], req("usdt-tron", "xmr", "5000"), [], { reference: REF });
    expect(r.routes.some((x) => x.kind === "R5")).toBe(true);
  });
  it("never lets a fixed rate or WizardSwap be paid by the step before", async () => {
    const exoFixed = fake("exolix", { ...any, fixed: true });
    const r = await composeRoutes([exoFixed.p, fake("wizardswap", any).p], req("btc", "usdt-tron", "0.1"), [], { joined: true });
    const r7 = r.routes.filter((x) => x.kind === "R7");
    expect(r7.length).toBe(0);
  });
});

describe("fan-out and time limit of routes at 2 exchanges", () => {
  const any = { supports: () => true };
  const here = (id: ProviderId) => ({ ...FACTS[id], execution: "here" as const });
  /** Five exchanges that run orders here, each a little apart in price. */
  const five = () => [
    fake("exolix", { ...any, fee: 0.010 }), fake("wizardswap", { ...any, fee: 0.011 }), fake("nanswap", { ...any, fee: 0.012, facts: here("nanswap") }),
    fake("godex", { ...any, fee: 0.013, facts: here("godex") }), fake("trocador", { ...any, fee: 0.014, via: "FixedFloat" }),
  ];
  const calls = (xs: { seen: QuoteRequest[] }[]) => xs.reduce((n, x) => n + x.seen.length, 0);

  it("asks each company once per step and pair when the first steps pay near amounts", async () => {
    const xs = five();
    const r = await composeRoutes(xs.map((x) => x.p), req("btc", "eth", "0.05"), [], { joined: true, reference: REF });
    expect(r.routes.filter((x) => x.kind === "R7").length).toBeGreaterThan(0);
    // Before: every second-step exchange was asked once per first step, so up to 5 + 5 * 10 asks per middle coin.
    // A price is reused only for an equal or larger amount, so a smaller amount is asked again, but never the same one.
    // The reference is ready, as on the server, so step 2 is asked early at a low amount that most first steps beat.
    for (const x of xs) {
      const asks = x.seen.map((q) => `${q.from.id}>${q.to.id}@${q.amountIn}`);
      expect(asks.length).toBe(new Set(asks).size);
    }
    expect(calls(xs)).toBeLessThanOrEqual(4 * 2 * 2 + 2 * (1 + SPLIT_FIRST_STEPS));
  });
  it("keeps the best first step of each company, at most SPLIT_FIRST_STEPS", async () => {
    const xs = five();
    const r = await composeRoutes(xs.map((x) => x.p), req("btc", "eth", "0.05"), [], { joined: true });
    const firsts = new Set(r.routes.filter((x) => x.kind === "R7").map((x) => x.legs[0]!.quote.provider));
    expect(firsts.size).toBeLessThanOrEqual(SPLIT_FIRST_STEPS);
  });
  it("never asks a fixed-rate company to be paid by the step before, nor the first company again", async () => {
    const xs = five();
    await composeRoutes(xs.map((x) => x.p), req("btc", "eth", "0.05"), [], { joined: true });
    const godex = xs[3]!;
    expect(godex.seen.every((q) => q.from.id === "btc")).toBe(true);
  });
  it("never asks Houdini for a leg, even when it is listed as an exchange", async () => {
    const hou = fake("houdini", { ...any, facts: here("houdini") });
    await composeRoutes([hou.p, ...five().map((x) => x.p)], req("btc", "eth", "0.05"), [], { joined: true });
    await composeRoutes([hou.p, ...five().map((x) => x.p)], req("btc", "eth", "0.05"), [], { mode: "parts" });
    expect(hou.seen).toEqual([]);
  });
  it("shares leg prices between requests: 6 at once give the same R7 routes with one ask per leg", async () => {
    const xs = five();
    const legs = new LegCache();
    const rs = await Promise.all(Array.from({ length: 6 }, () => composeRoutes(xs.map((x) => x.p), req("btc", "eth", "0.05"), [], { joined: true, legs })));
    const ids = rs.map((r) => r.routes.filter((x) => x.kind === "R7").map((x) => x.routeId).sort().join(","));
    expect(ids[0]).not.toBe("");
    expect(new Set(ids).size).toBe(1);
    const alone = five();
    await composeRoutes(alone.map((x) => x.p), req("btc", "eth", "0.05"), [], { joined: true });
    expect(calls(xs)).toBe(calls(alone));
  });
  it("sends the answer at the time limit with the routes found so far, and the one-step routes", async () => {
    const slow = fake("nanswap", { ...any, facts: here("nanswap") });
    const quote = slow.p.quote.bind(slow.p);
    // Nanswap takes 5 s for a second step: the R7 that ends there is late.
    slow.p.quote = async (q) => { if (q.from.id === "xmr" || q.from.id === "zec") await new Promise((r) => setTimeout(r, 5_000)); return quote(q); };
    const direct: Quote = { routeId: "changenow", provider: "changenow", from: asset("btc"), to: asset("eth"), amountIn: "0.05", amountOut: "1.3", etaMinutes: 20, sourceEndpoint: "GET https://x.test", fetchedAt: "2026-12-03T10:00:00.000Z", rateType: "float", ref: {}, facts: FACTS.changenow, notes: [] };
    const t = Date.now();
    const r = await composeRoutes([fake("exolix", any).p, slow.p], req("btc", "eth", "0.05"), Promise.resolve([direct]), { joined: true, budgetMs: 300 });
    expect(Date.now() - t).toBeLessThan(2_000);
    expect(r.routes.some((x) => x.kind === "R1" && x.legs[0]!.quote.provider === "changenow")).toBe(true);
    const r7 = r.routes.filter((x) => x.kind === "R7");
    // Nanswap then Exolix is found; Exolix then Nanswap is late.
    expect(r7.length).toBeGreaterThan(0);
    for (const x of r7) expect(x.legs.map((l) => l.quote.provider)).toEqual(["nanswap", "exolix"]);
    expect(r.failures.some((f) => f.provider === "nanswap" && /time limit/.test(f.message))).toBe(true);
  }, 10_000);
  it("asks step 2 early at the reference amount, so a route takes one round of calls", async () => {
    const exo = fake("exolix", any);
    const nan = fake("nanswap", { ...any, facts: here("nanswap") });
    // Step 1 takes 200 ms. Step 2 is asked before it answers.
    const q1 = exo.p.quote.bind(exo.p);
    let firstDone = 0;
    exo.p.quote = async (q) => { if (q.from.id === "btc") { await new Promise((r) => setTimeout(r, 200)); firstDone = Date.now(); } return q1(q); };
    const q2 = nan.p.quote.bind(nan.p);
    const asked: number[] = [];
    nan.p.quote = async (q) => { if (q.from.id === "xmr") asked.push(Date.now()); return q2(q); };
    const r = await composeRoutes([exo.p, nan.p], req("btc", "eth", "0.05"), [], { joined: true, reference: REF });
    expect(r.routes.some((x) => x.kind === "R7" && x.legs[0]!.quote.provider === "exolix")).toBe(true);
    expect(asked.length).toBe(1);
    expect(asked[0]!).toBeLessThan(firstDone);
  });
  it("starts the multi-step routes before the one-step quotes arrive", async () => {
    const exo = fake("exolix", any);
    let started = 0;
    const direct = new Promise<Quote[]>((r) => setTimeout(() => { started = exo.seen.length; r([]); }, 50));
    await composeRoutes([exo.p, fake("wizardswap", any).p], req("btc", "eth", "0.05"), direct, { joined: true });
    expect(started).toBeGreaterThan(0);
  });
});
