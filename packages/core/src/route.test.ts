import { describe, expect, it } from "vitest";
import { asset } from "./assets.js";
import { FACTS, type ProviderId } from "./facts.js";
import type { Quote } from "./quote.js";
import { fixedReference } from "./reference.js";
import { PICK_REASONS, pickSwitch } from "./score.js";
import {
  NETWORK_FEES, chainable, composeRoute, directRoute, floorTo, ladderFloor, ladderParts, nextAmountIn, planSplit, rankRoutes, splitSizes, type Route,
} from "./route.js";

const NOW = Date.parse("2026-12-03T10:00:00Z");
const REF = fixedReference({ btc: 80000, xmr: 600, zec: 400, eth: 3000, usd: 1 }, NOW);

const q = (provider: ProviderId, from: string, to: string, amountIn: string, amountOut: string, eta: number | null = 20, over: Partial<Quote> = {}): Quote => ({
  routeId: provider, provider, from: asset(from), to: asset(to), amountIn, amountOut, etaMinutes: eta, ref: {}, facts: FACTS[provider], notes: [],
  sourceEndpoint: `GET https://${provider}.test/rate`, fetchedAt: "2026-12-03T09:59:59.000Z", rateType: "float", ...over,
});

/** R4: 1Click BTC to ZEC into your wallet, then Exolix ZEC to XMR. */
const r4 = (xmrOut: string): Route => composeRoute({
  kind: "R4",
  legs: [
    { quote: q("oneclick", "btc", "zec", "0.1", "19.9", 15), userHeld: true },
    { quote: q("exolix", "zec", "xmr", "19.89985", xmrOut, 20), deferred: true },
  ],
});

/** R4 with another exchange on step 2. */
const r4b = (xmrOut: string): Route => composeRoute({
  kind: "R4",
  legs: [
    { quote: q("oneclick", "btc", "zec", "0.1", "19.9", 15), userHeld: true },
    { quote: q("nanswap", "zec", "xmr", "19.89985", xmrOut, 20), deferred: true },
  ],
});

describe("composition math", () => {
  it("quotes the next leg on the output less the user's send fee, floored", () => {
    expect(NETWORK_FEES["zec"]?.amount).toBe("0.00015");
    expect(nextAmountIn(q("oneclick", "btc", "zec", "0.1", "2.5"), "0.00015")).toBe("2.49985");
    expect(nextAmountIn(q("oneclick", "usdt-tron", "btc", "5000", "0.0612345678912"), undefined)).toBe("0.06123456");
    expect(nextAmountIn(q("oneclick", "btc", "zec", "0.1", "0.0001"), "0.00015")).toBeNull();
    expect(floorTo(0.24252307, 8)).toBe("0.24252307");
  });
  it("sums times, lists operators and keeps the ends", () => {
    const r = r4("13.05");
    expect(r).toMatchObject({ kind: "R4", name: "Shielded Entry", amountIn: "0.1", amountOut: "13.05", etaMinutes: 35, legal: "L1", orderable: true });
    expect(r.needs).toEqual({ payout: "xmr", refunds: ["btc", "zec"], holds: ["zec"], transparentRefunds: ["zec"] });
    expect(r.from.id).toBe("btc");
    expect(r.to.id).toBe("xmr");
    expect(r.operators).toEqual(["1Click (NEAR Intents)", "Exolix"]);
    expect(r.legs[0]).toMatchObject({ userHeld: true, networkFee: "0.00015", custody: "transit" });
    expect(r.legs[1]?.deferred).toBe(true);
    expect(r.routeId).toBe("r4:oneclick+exolix");
  });
  it("gives an unknown time when a leg has none", () => {
    const r = composeRoute({ kind: "R5", legs: [{ quote: q("oneclick", "usdt-tron", "btc", "5000", "0.06") }, { quote: q("exolix", "btc", "xmr", "0.06", "7.9", null) }] });
    expect(r.etaMinutes).toBeNull();
  });
  it("refuses legs that do not connect, ask for too much, or are too many", () => {
    expect(() => composeRoute({ kind: "R5", legs: [{ quote: q("oneclick", "usdt-tron", "btc", "5000", "0.06") }, { quote: q("exolix", "zec", "xmr", "0.06", "8") }] })).toThrow(/starts with zec/);
    expect(() => composeRoute({ kind: "R4", legs: [{ quote: q("oneclick", "btc", "zec", "0.1", "2.5"), userHeld: true }, { quote: q("exolix", "zec", "xmr", "2.5", "13") }] })).toThrow(/more than leg 1 pays/);
    const leg = { quote: q("oneclick", "btc", "zec", "0.1", "2.5") };
    expect(() => composeRoute({ kind: "R10", legs: [leg, leg, leg, leg] })).toThrow(/1 to 3 legs/);
  });
  it("asks for a shielded-only ZEC payout on a shielded exit, and a shielded ZEC refund where 1Click takes ZEC", () => {
    const r3 = composeRoute({ kind: "R3", legs: [{ quote: q("exolix", "xmr", "eth", "10", "2") }, { quote: q("oneclick", "eth", "zec", "2", "15") }] });
    expect(r3.needs).toMatchObject({ payout: "zec", shieldedPayout: true });
    expect(r3.needs?.shieldedRefunds).toBeUndefined();
    const r6 = composeRoute({ kind: "R6", legs: [{ quote: q("oneclick", "zec", "btc", "10", "0.05") }, { quote: q("exolix", "btc", "xmr", "0.05", "7") }] });
    expect(r6.needs).toMatchObject({ refunds: ["zec", "btc"], shieldedRefunds: ["zec"] });
    expect(r6.needs?.shieldedPayout).toBeUndefined();
    expect(r6.needs?.transparentPayout).toBeUndefined();
  });
  it("asks for a t-address payout when an exchange pays the ZEC at the end", () => {
    // R7: BTC to XMR at one exchange, then XMR to ZEC at another. Exolix is not known to pay a shielded address.
    const r7 = composeRoute({ kind: "R7", legs: [{ quote: q("wizardswap", "btc", "xmr", "0.1", "13") }, { quote: q("exolix", "xmr", "zec", "13", "20") }] });
    expect(r7.needs).toMatchObject({ payout: "zec", transparentPayout: true });
    expect(r7.needs?.shieldedPayout).toBeUndefined();
    // 2 parts to ZEC with XMR held: part 2 is an exchange, so the same rule.
    const r2 = composeRoute({ kind: "R2", legs: [{ quote: q("exolix", "btc", "xmr", "0.1", "13"), userHeld: true }, { quote: q("wizardswap", "xmr", "zec", "13", "20"), deferred: true }] });
    expect(r2.needs).toMatchObject({ payout: "zec", transparentPayout: true, holds: ["xmr"] });
    expect(r2.needs?.shieldedPayout).toBeUndefined();
  });
  it("never suggests a wait time or an amount for the coins you hold", () => {
    const r = r4("13.05");
    expect(r.waitLadder?.note).toBe("You hold these coins in your own wallet. You choose when to send them on, and how much. We hold nothing.");
    expect(Object.keys(r.waitLadder ?? {}).sort()).toEqual(["afterLeg", "asset", "note"]);
    const text = [r.waitLadder?.note, ...r.steps.map((s) => s.text)].join(" ");
    expect(text).not.toMatch(/\bhours?\b|\bround\b|harder/i);
  });
  it("gives a hold note only where the user holds the coins", () => {
    const r = r4("13.05");
    expect(r.waitLadder).toMatchObject({ afterLeg: 0, asset: "zec" });
    const r5 = composeRoute({ kind: "R5", legs: [{ quote: q("oneclick", "usdt-tron", "btc", "5000", "0.06") }, { quote: q("exolix", "btc", "xmr", "0.06", "7.9") }] });
    expect(r5.waitLadder).toBeUndefined();
  });
  it("draws the steps in order", () => {
    const r = r4("13.05");
    expect(r.steps.map((s) => s.kind)).toEqual(["send", "swap", "hold", "send", "swap", "receive"]);
    expect(r.steps[3]?.text).toMatch(/Send 19\.89985 ZEC to Exolix\. The network fee is about 0\.00015 ZEC\. This step is priced when you come back\./);
    const atomic = directRoute(q("eigenwallet", "btc", "xmr", "0.1", "13", 45, { via: "m.example", routeId: "eigenwallet:m" }));
    expect(atomic.kind).toBe("R9");
    expect(atomic.steps[0]?.kind).toBe("app");
  });
  it("ladders round sizes and keeps the rest", () => {
    expect(ladderFloor(0.2418)).toBe(0.2);
    expect(ladderFloor(7)).toBe(5);
    expect(ladderFloor(1)).toBe(1);
    expect(ladderParts(0.2418, 4)).toEqual({ parts: [0.2, 0.02, 0.02, 0.001], kept: 0.0008 });
  });
});

describe("split knowledge on routes", () => {
  it("is true when 1Click and an unrelated exchange each see one end", () => {
    const r = composeRoute({ kind: "R5", legs: [{ quote: q("oneclick", "usdt-tron", "btc", "5000", "0.06") }, { quote: q("exolix", "btc", "xmr", "0.06", "7.9") }] });
    expect(r.splitKnowledge).toBe(true);
    expect(r.seesBoth).toEqual([]);
    // Each step whose order takes a refund address says so.
    expect(r.whoSees[0]).toBe("1Click (NEAR Intents): where your USDT comes from, the amount, the deposit address of Exolix, and your USDT refund address.");
    expect(r.whoSees[1]).toBe("Exolix: a deposit from 1Click (NEAR Intents)'s payout, the amount, your XMR address, and your BTC refund address.");
    expect(r.whoSees.at(-1)).toBe("This site: the pair and the amount. For an order here, also your addresses and each step's order, only while it makes them. It keeps none of it.");
  });
  it("is false when one operator is on both sides", () => {
    const r = composeRoute({ kind: "R10", legs: [{ quote: q("oneclick", "usdc-arb", "zec", "1000", "2.5"), userHeld: true }, { quote: q("oneclick", "zec", "btc", "2.49985", "0.0124") }] });
    expect(r.splitKnowledge).toBe(false);
    expect(r.seesBoth).toEqual(["oneclick"]);
  });
  it("is false when the two operators share a backend", () => {
    const r = composeRoute({ kind: "R5", legs: [{ quote: q("nanswap", "xmr", "btc", "10", "0.07") }, { quote: q("changenow", "btc", "xmr", "0.07", "9.5") }] });
    expect(r.splitKnowledge).toBe(false);
  });
  it("a direct exchange route is not split, an atomic maker is", () => {
    expect(directRoute(q("exolix", "btc", "xmr", "0.1", "13")).splitKnowledge).toBe(false);
    expect(directRoute(q("eigenwallet", "btc", "xmr", "0.1", "13", 45, { via: "m" })).splitKnowledge).toBe(true);
  });
});

describe("route ranking per profile", () => {
  const direct = directRoute(q("exolix", "btc", "xmr", "0.1", "13.1"));
  it("split picks the cheapest split route; cheapest switches when it is at most 0.5 points dearer", () => {
    // fair is 13.333 XMR: exolix costs 1.75%, the R4 route 2.13%, 0.38 points more.
    const routes = [direct, r4("13.05")];
    const split = rankRoutes(routes, { reference: REF, now: NOW });
    expect(split.pick?.routeId).toBe("r4:oneclick+exolix");
    expect(split.routes[0]?.pick).toBe(true);
    const cheap = rankRoutes(routes, { profile: "cheapest", reference: REF, now: NOW });
    expect(cheap.pick?.routeId).toBe("r4:oneclick+exolix");
    // A route with 1Click is compared like any other.
    expect(cheap.pick?.reason).toBe("A route where no single company sees both sides costs at most 0.5% more, so it is picked.");
  });
  it("split gives a 1Click route the same reason as any other", () => {
    const split = rankRoutes([direct, r4("13.05")], { reference: REF, now: NOW });
    expect(split.pick?.reason).toBe("The cheapest route where no single company sees both sides.");
  });
  it("split looks for a split route in T2 before it falls back to a T1 route that does not split", () => {
    const t1 = directRoute(q("exolix", "btc", "xmr", "0.1", "13.1", 20, { facts: { ...FACTS.exolix, tier: "T1", testSwapAt: "2026-12-01" } }));
    const ranked = rankRoutes([t1, r4("13.05")], { reference: REF, now: NOW });
    expect(ranked.routes.find((r) => r.routeId === "exolix")?.tier).toBe("T1");
    expect(ranked.pick?.routeId).toBe("r4:oneclick+exolix");
    // The cheapest profile still prefers T1.
    expect(rankRoutes([t1, r4("13.05")], { profile: "cheapest", reference: REF, now: NOW }).pick?.routeId).toBe("exolix");
  });
  it("sorts routes with 1Click by price with the others", () => {
    const other = directRoute(q("wizardswap", "btc", "xmr", "0.1", "12.0"));
    const ranked = rankRoutes([other, r4("13.05"), direct, r4b("13.2")], { profile: "cheapest", reference: REF, now: NOW });
    expect(ranked.routes.map((r) => r.routeId)).toEqual(["r4:oneclick+nanswap", "exolix", "r4:oneclick+exolix", "wizardswap"]);
    expect(ranked.pick?.reason).toBe("The cheapest route.");
    const split = rankRoutes([other, r4("13.05"), direct, r4b("13.2")], { reference: REF, now: NOW, priority: "price" });
    expect(split.routes.map((r) => r.routeId)).toEqual(["r4:oneclick+nanswap", "exolix", "r4:oneclick+exolix", "wizardswap"]);
  });
  it("cheapest keeps the cheapest route when the split one costs more than 0.5 points more", () => {
    const cheap = rankRoutes([direct, r4("12.9")], { profile: "cheapest", reference: REF, now: NOW });
    expect(cheap.pick?.routeId).toBe("exolix");
  });
  it("split is picked up to 1 point over the cheapest, and beyond that shown right after it", () => {
    // fair is 13.333 XMR, so one point is 0.1333 XMR: 12.97 is inside the cap, 12.96 is outside.
    const pick = (out: string) => rankRoutes([direct, r4(out)], { reference: REF, now: NOW }).pick;
    expect(pick("12.97")?.routeId).toBe("r4:oneclick+exolix");
    expect(pick("12.96")?.routeId).toBe("exolix");
    const other = directRoute(q("wizardswap", "btc", "xmr", "0.1", "13.0"));
    const ranked = rankRoutes([direct, other, r4("12.4")], { reference: REF, now: NOW });
    expect(ranked.routes.map((r) => r.routeId)).toEqual(["exolix", "r4:oneclick+exolix", "wizardswap"]);
    // A route with 1Click gets its number like any other.
    expect(ranked.pick?.alternative).toEqual({ routeId: "r4:oneclick+exolix", extraPct: 5.25 });
    expect(ranked.pick?.reason).toBe(PICK_REASONS.capped);
  });
  it("the cap holds with no market price, measured in coins", () => {
    expect(rankRoutes([direct, r4("12")], { now: NOW }).pick?.routeId).toBe("exolix");
    expect(rankRoutes([direct, r4("13.0")], { now: NOW }).pick?.routeId).toBe("r4:oneclick+exolix");
  });
  it("the alternative says how much more it costs when no provider forbids it", () => {
    const maker = directRoute(q("eigenwallet", "btc", "xmr", "0.1", "12.7", 45, { routeId: "eigenwallet:m", via: "m" }));
    const p = rankRoutes([direct, maker], { reference: REF, now: NOW }).pick;
    expect(p).toMatchObject({ routeId: "exolix", alternative: { routeId: "eigenwallet:m", extraPct: 3 } });
    expect(p?.reason).toMatch(/costs more than 1% more/);
  });
  it("fills route fields: cost, tier, fee, income, badges", () => {
    const [r] = rankRoutes([r4("13.05")], { reference: REF, now: NOW }).routes;
    expect(r).toMatchObject({ costPct: 2.12, tier: "T2", ourFee: 0, ourIncome: "none" });
    expect(r?.badges).toEqual(expect.arrayContaining(["Split knowledge", "2 steps", "You hold the coins between steps", "Step 2 later"]));
    expect(r?.badges).not.toContain("Steps only, no order here yet");
    expect(r?.legs[0]?.quote.costPct).toBeDefined();
  });
  it("shows the quote's warnings about the company on the route too", () => {
    const badges = (p: ProviderId) => rankRoutes([directRoute(q(p, "xmr", "btc", "10", "0.07"))], { reference: REF, now: NOW }).routes[0]?.badges;
    expect(badges("beluga")).toEqual(expect.arrayContaining(["New service", "You open its site"]));
    expect(badges("exolix")).not.toContain("New service");
    expect(badges("exolix")).not.toContain("You open its site");
    expect(badges("eigenwallet")).toContain("You use its app");
    const two = rankRoutes([r4b("13.05")], { reference: REF, now: NOW }).routes[0]?.badges;
    expect(two).toContain("You open a company's site");
  });
  it("never picks a route that pays more than the market by more than the noise", () => {
    const ranked = rankRoutes([direct, r4("13.6")], { reference: REF, now: NOW });
    expect(ranked.routes.find((r) => r.kind === "R4")?.quarantine).toMatch(/more than the market price/);
    expect(ranked.pick?.routeId).toBe("exolix");
  });
  it("never picks a route with a T3 leg", () => {
    const bad = composeRoute({
      kind: "R4",
      legs: [
        { quote: q("oneclick", "btc", "zec", "0.1", "19.9", 15, { facts: { ...FACTS.oneclick, tier: "T3" } }), userHeld: true },
        { quote: q("exolix", "zec", "xmr", "19.89985", "13.05") },
      ],
    });
    const ranked = rankRoutes([direct, bad], { reference: REF, now: NOW });
    expect(ranked.routes.find((r) => r.kind === "R4")?.tier).toBe("T3");
    expect(ranked.pick?.routeId).toBe("exolix");
  });
  it("sorts by privacy with split routes first", () => {
    const ranked = rankRoutes([direct, r4("12")], { priority: "privacy", profile: "cheapest", reference: REF, now: NOW });
    expect(ranked.routes.map((r) => r.routeId)).toEqual(["exolix", "r4:oneclick+exolix"]);
    const noPick = rankRoutes([r4("12"), direct], { priority: "privacy", profile: "cheapest", now: NOW });
    expect(noPick.routes[1]?.routeId).toBe("r4:oneclick+exolix");
  });
  it("names the split part for price, and the 2 parts route plainly", () => {
    const r2 = composeRoute({ kind: "R2", legs: [{ quote: q("exolix", "btc", "xmr", "0.1", "13"), userHeld: true }, { quote: q("wizardswap", "xmr", "usdt-tron", "13", "7700"), deferred: true }] });
    expect(r2).toMatchObject({ name: "2 parts", orderable: true, splitKnowledge: true });
    expect(r2.needs).toMatchObject({ payout: "usdt-tron", holds: ["xmr"], refunds: ["btc", "xmr"] });
    expect(r2.routeId).toBe("r2:exolix+wizardswap");
  });
  it("income does not change the pick", () => {
    const paid = directRoute(q("trocador", "btc", "xmr", "0.1", "13.0", 20, { routeId: "trocador:x", via: "x" }));
    const a = rankRoutes([direct, paid], { profile: "cheapest", reference: REF, now: NOW });
    const unpaid = directRoute(q("trocador", "btc", "xmr", "0.1", "13.0", 20, { routeId: "trocador:x", via: "x", facts: { ...FACTS.trocador, income: "none" } }));
    const b = rankRoutes([direct, unpaid], { profile: "cheapest", reference: REF, now: NOW });
    expect(a.pick?.routeId).toBe(b.pick?.routeId);
  });
});

describe("the Use 2 unrelated companies switch", () => {
  const direct = directRoute(q("exolix", "usdt-tron", "xmr", "5000", "8.2"));
  /** 1Click to BTC, then an exchange to XMR: 2 unrelated companies, no wait. */
  const r5 = (out: string, p: ProviderId = "godex"): Route => composeRoute({ kind: "R5", legs: [{ quote: q("oneclick", "usdt-tron", "btc", "5000", "0.0612") }, { quote: q(p, "btc", "xmr", "0.0612", out) }] });
  const picks = (routes: Route[], ref = true) => rankRoutes(routes, { profile: "cheapest", ...(ref ? { reference: REF } : {}), now: NOW }).picks;
  /** The same shape at Exolix: no company on it forbids a price comparison. */
  const ex = (p: ProviderId, out: string) => composeRoute({ kind: "R5", legs: [{ quote: q("exolix", "usdt-tron", "btc", "5000", "0.0612") }, { quote: q(p, "btc", "xmr", "0.0612", out) }] });
  it("starts on when the split route costs at most 0.5% more", () => {
    // fair is 8.333 XMR: 8.2 costs 1.6%, 8.17 costs 1.96% (0.36 points more), 8.1 costs 2.8%.
    const near = picks([direct, ex("godex", "8.17")]);
    expect(near.splitOn).toBe(true);
    expect(near.split?.routeId).toBe("r5:exolix+godex");
    expect(near.cheapest?.routeId).toBe("exolix");
    expect(near.split?.reason).toBe("The best route where no swap company sees both sides.");
    expect(picks([direct, ex("godex", "8.1")]).splitOn).toBe(false);
  });
  it("compares a route with 1Click like any other: the same rule, the same percentage", () => {
    // fair is 8.333 XMR: 8.2 costs 1.6%. 8.17 is 0.36 points more (on), 8.1 is 1.2 points more (off).
    for (const [out, on, extra] of [["8.17", true, 0.36], ["8.1", false, 1.2], ["6", false, 26.4]] as const) {
      const p = picks([direct, r5(out)]);
      expect(p.splitOn, out).toBe(on);
      expect(p.cheapest?.alternative).toEqual({ routeId: "r5:oneclick+godex", extraPct: extra });
      expect(p.split?.reason).toBe("The best route where no swap company sees both sides.");
    }
  });
  it("measures a route with 1Click in coins when there is no market price", () => {
    expect(picks([direct, r5("8.3")], false).splitOn).toBe(true);
    expect(picks([direct, r5("8.1")], false).splitOn).toBe(false);
  });
  it("is measured in coins with no market price", () => {
    expect(picks([direct, ex("godex", "8.17")], false).splitOn).toBe(true);
    expect(picks([direct, ex("godex", "8.1")], false).splitOn).toBe(false);
  });
  it("has nothing to turn on for an atomic swap, a route that waits in your wallet, or one company on both sides", () => {
    const maker = directRoute(q("eigenwallet", "btc", "xmr", "0.1", "13.2", 45, { routeId: "eigenwallet:m", via: "m" }));
    const p = picks([directRoute(q("exolix", "btc", "xmr", "0.1", "13.1")), maker, r4("13.3")]);
    expect(p.split).toBeNull();
    expect(p.splitOn).toBe(false);
    // Off is never a route that waits in your wallet.
    expect(p.cheapest?.routeId).not.toBe("r4:oneclick+exolix");
    const same = composeRoute({ kind: "R5", legs: [{ quote: q("nanswap", "usdt-tron", "btc", "5000", "0.0612") }, { quote: q("changenow", "btc", "xmr", "0.0612", "8.3") }] });
    expect(picks([direct, same]).split).toBeNull();
  });
  it("gives the cost of the alternative", () => {
    const p = picks([direct, ex("godex", "8.0")]);
    expect(p.cheapest?.alternative).toEqual({ routeId: "r5:exolix+godex", extraPct: 2.4 });
    expect(p.splitOn).toBe(false);
  });
  it("gives the same route for on and off when the pair has only split routes", () => {
    const p = picks([r5("8.1")]);
    expect(p.splitOn).toBe(true);
    expect(p.cheapest?.routeId).toBe(p.split?.routeId);
  });
  /** BTC to USDT at 2 exchanges, with XMR or ZEC in the middle. Fair is 8000 USDT for 0.1 BTC. */
  const r7 = (mid: "xmr" | "zec", out: string): Route => composeRoute({
    kind: "R7", routeId: `r7-${mid}`, legs: [{ quote: q("wizardswap", "btc", mid, "0.1", mid === "xmr" ? "13.3" : "19.95") }, { quote: q("exolix", mid, "usdt-tron", mid === "xmr" ? "13.3" : "19.95", out) }],
  });
  const one = directRoute(q("exolix", "btc", "usdt-tron", "0.1", "7900"));
  it("picks XMR in the middle over ZEC within 0.5 points, and ZEC when it pays more than that", () => {
    // 7800 costs 2.5%, 7780 costs 2.75%: XMR is 0.25 points dearer, so it is picked.
    expect(picks([one, r7("xmr", "7780"), r7("zec", "7800")]).split?.routeId).toBe("r7-xmr");
    // 7750 costs 3.125%: XMR is 0.625 points dearer, so ZEC is picked.
    expect(picks([one, r7("xmr", "7750"), r7("zec", "7800")]).split?.routeId).toBe("r7-zec");
  });
  it("starts off for a small swap or stablecoin to stablecoin, and says why", () => {
    const small = rankRoutes([one, r7("xmr", "7880")], { reference: REF, now: NOW, usdIn: 150 }).picks;
    expect(small.splitOn).toBe(false);
    expect(small.why).toBe("small");
    const big = rankRoutes([one, r7("xmr", "7880")], { reference: REF, now: NOW, usdIn: 8000 }).picks;
    expect(big.splitOn).toBe(true);
    expect(big.why).toBeUndefined();
    const usd = directRoute(q("exolix", "usdc-eth", "usdt-tron", "5000", "4990"));
    const usdSplit = composeRoute({ kind: "R7", legs: [{ quote: q("wizardswap", "usdc-eth", "xmr", "5000", "8.3") }, { quote: q("exolix", "xmr", "usdt-tron", "8.3", "4975") }] });
    const st = rankRoutes([usd, usdSplit], { reference: REF, now: NOW, usdIn: 5000 }).picks;
    expect(st).toMatchObject({ splitOn: false, why: "stable" });
  });
  it("never gives no route for off while a split route exists", () => {
    const p = pickSwitch([
      { routeId: "a", amountOut: "9", two: false, held: false, quarantine: "test" },
      { routeId: "b", amountOut: "8", two: true, held: false },
    ]);
    expect(p.split?.routeId).toBe("b");
    expect(p.cheapest?.routeId).toBe("b");
  });
});

describe("split router", () => {
  it("cuts round slices, 2 to 4, each at most half", () => {
    expect(splitSizes(10)).toEqual({ sizes: ["5", "5"], kept: "0" });
    expect(splitSizes(7.3)).toEqual({ sizes: ["2", "2", "2", "1"], kept: "0.3" });
    expect(splitSizes(1.5)).toEqual({ sizes: ["0.5", "0.5", "0.5"], kept: "0" });
  });
  const at = (p: ProviderId, amountIn: string, out: string): Route => directRoute(q(p, "btc", "xmr", amountIn, out));
  const full = [at("exolix", "10", "1300")];
  it("puts each slice at an unrelated venue", () => {
    // Nanswap and ChangeNOW share a backend: only one of them gets a slice.
    const bySize = new Map([["5", [at("changenow", "5", "670"), at("nanswap", "5", "672"), at("exolix", "5", "660")]]]);
    const plan = planSplit(["5", "5"], "0", bySize, full, NOW);
    expect(plan?.slices.map((s) => s.routeId)).toEqual(["sp1:nanswap", "sp2:exolix"]);
    expect(plan?.slices.every((s) => s.kind === "SP")).toBe(true);
    expect(plan?.slices[1]?.part).toEqual({ index: 2, of: 2 });
    expect(plan).toMatchObject({ amountIn: "10", amountOut: "1332", againstRouteId: "exolix", bendPoints: 2.46 });
  });
  it("does not split when the curve bends by 0.3 points or less", () => {
    const bySize = new Map([["5", [at("nanswap", "5", "666"), at("exolix", "5", "666")]]]);
    expect(planSplit(["5", "5"], "0", bySize, [at("exolix", "10", "1330")], NOW)).toBeNull();
  });
  it("does not split when only related venues are left", () => {
    const bySize = new Map([["5", [at("changenow", "5", "670"), at("nanswap", "5", "672")]]]);
    expect(planSplit(["5", "5"], "0", bySize, full, NOW)).toBeNull();
  });
  it("uses 1Click as a venue like any other", () => {
    const bySize = new Map([["5", [directRoute(q("oneclick", "btc", "xmr", "5", "700")), at("exolix", "5", "660"), at("changenow", "5", "670")]]]);
    expect(planSplit(["5", "5"], "0", bySize, full, NOW)?.slices.map((s) => s.legs[0]?.quote.provider)).toEqual(["oneclick", "changenow"]);
  });
});

describe("orders for chained routes", () => {
  it("runs here when 1Click sits on one side of every direct link", () => {
    const r5 = composeRoute({ kind: "R5", legs: [{ quote: q("oneclick", "usdt-tron", "btc", "5000", "0.06") }, { quote: q("exolix", "btc", "xmr", "0.06", "7.9") }] });
    expect(r5).toMatchObject({ orderable: true, legal: "L1", needs: { payout: "xmr", refunds: ["usdt-tron", "btc"], holds: [] } });
    const r3 = composeRoute({ kind: "R3", legs: [{ quote: q("exolix", "xmr", "eth", "10", "2") }, { quote: q("oneclick", "eth", "zec", "2", "15") }] });
    expect(r3.orderable).toBe(true);
    expect(r3.whoSees.at(-1)).toMatch(/each step's order, only while it makes them\. It keeps none of it\./);
  });
  it("chains an exchange into a second one only when the second takes any amount", () => {
    const leg1 = { quote: q("wizardswap", "btc", "xmr", "0.1", "13") };
    expect(chainable([{ ...leg1, userHeld: false }, { quote: q("exolix", "xmr", "usdt-tron", "13", "7800"), userHeld: false }])).toBe(true);
    expect(chainable([{ ...leg1, userHeld: false }, { quote: q("exolix", "xmr", "usdt-tron", "13", "7800", 20, { rateType: "fixed" }), userHeld: false }])).toBe(false);
    expect(chainable([{ quote: q("exolix", "btc", "xmr", "0.1", "13"), userHeld: false }, { quote: q("wizardswap", "xmr", "usdt-tron", "13", "7800"), userHeld: false }])).toBe(false);
  });
  it("puts the R7 middle coin in the optional refunds", () => {
    const r7 = composeRoute({ kind: "R7", legs: [{ quote: q("wizardswap", "btc", "zec", "0.1", "19") }, { quote: q("exolix", "zec", "usdt-tron", "19", "7800") }] });
    expect(r7.name).toBe("Split, 2 companies");
    expect(r7.needs).toEqual({ payout: "usdt-tron", refunds: ["btc"], holds: [], optionalRefunds: ["zec"], transparentRefunds: ["zec"] });
  });
  it("does not chain two exchanges at a fixed rate, nor a link-out leg", () => {
    const two = composeRoute({ kind: "R5", legs: [{ quote: q("exolix", "usdt-tron", "btc", "5000", "0.06") }, { quote: q("exolix", "btc", "xmr", "0.06", "7.9", 20, { rateType: "fixed" }) }] });
    expect(two).toMatchObject({ orderable: false, legal: "L0" });
    expect(two.needs).toBeUndefined();
    const ext = composeRoute({ kind: "R5", legs: [{ quote: q("oneclick", "usdt-tron", "btc", "5000", "0.06") }, { quote: q("changenow", "btc", "xmr", "0.06", "7.9") }] });
    expect(ext.orderable).toBe(false);
  });
  it("asks for no refund address where the provider takes none", () => {
    const r = composeRoute({ kind: "R5", legs: [{ quote: q("oneclick", "usdt-tron", "btc", "5000", "0.06") }, { quote: q("nanswap", "btc", "xmr", "0.06", "7.9", 20, { facts: { ...FACTS.nanswap, execution: "here" } }) }] });
    expect(r.needs?.refunds).toEqual(["usdt-tron"]);
  });
});

describe("the switch for every sort (audit M8)", () => {
  /** USDT to XMR. One company: fast and cheap. Two unrelated companies: slower or faster, by `eta`. */
  const one = (out: string, eta: number, p: ProviderId = "exolix") => directRoute(q(p, "usdt-tron", "xmr", "5000", out, eta, { routeId: p }));
  const two = (out: string, eta: number, p: ProviderId = "godex") => composeRoute({
    kind: "R5", legs: [{ quote: q("oneclick", "usdt-tron", "btc", "5000", "0.0612", eta / 2) }, { quote: q(p, "btc", "xmr", "0.0612", out, eta / 2) }],
  });
  const routes = () => [one("8.2", 30), one("8.0", 10, "wizardswap"), two("8.17", 40), two("8.1", 20, "nanswap")];
  for (const priority of ["speed", "trust", "privacy"] as const) {
    it(`gives both switch picks for the ${priority} sort, and starts the switch where the price sort does`, () => {
      const price = rankRoutes(routes(), { reference: REF, now: NOW, priority: "price", mode: "now" }).picks;
      const ranked = rankRoutes(routes(), { reference: REF, now: NOW, priority, mode: "now" });
      const { picks } = ranked;
      // The switch starts on only when the price sort starts it on and this sort's split pick costs at most 0.5% more.
      const extra = picks.cheapest?.alternative?.extraPct ?? 0;
      expect(picks.splitOn).toBe(price.splitOn && extra <= 0.5);
      expect(picks.split).not.toBeNull();
      expect(picks.cheapest).not.toBeNull();
      // On: a route at 2 unrelated companies. Off: a route at 1 company.
      const byId = new Map(ranked.routes.map((r) => [r.routeId, r]));
      expect(byId.get(picks.split!.routeId)?.legs.length).toBe(2);
      expect(byId.get(picks.split!.routeId)?.splitKnowledge).toBe(true);
      expect(byId.get(picks.cheapest!.routeId)?.legs.length).toBe(1);
      expect(picks.cheapest?.alternative?.routeId).toBe(picks.split!.routeId);
      // The pick is the one the switch starts on, and it comes first.
      expect(ranked.pick?.routeId).toBe((picks.splitOn ? picks.split : picks.cheapest)!.routeId);
      expect(ranked.routes[0]?.routeId).toBe(ranked.pick?.routeId);
    });
  }
  it("for the speed sort, picks the fastest route on each side of the switch", () => {
    const { picks } = rankRoutes(routes(), { reference: REF, now: NOW, priority: "speed", mode: "now" });
    expect(picks.split?.routeId).toBe("r5:oneclick+nanswap");
    expect(picks.split?.reason).toBe("The fastest route where no swap company sees both sides.");
    expect(picks.cheapest?.routeId).toBe("wizardswap");
    expect(picks.cheapest?.reason).toBe("The fastest route.");
  });
  it("starts the switch off when the fastest route at 2 companies costs much more", () => {
    // Price: the split route at 8.18 costs under 0.5% more than 8.2, so the switch starts on.
    // Speed: the fastest split route pays 7.8, about 2.5% under the fastest route at 1 company.
    const rs = () => [one("8.2", 30), one("8.0", 10, "wizardswap"), two("8.18", 40), two("7.8", 5, "nanswap")];
    expect(rankRoutes(rs(), { reference: REF, now: NOW, priority: "price", mode: "now" }).picks.splitOn).toBe(true);
    const ranked = rankRoutes(rs(), { reference: REF, now: NOW, priority: "speed", mode: "now" });
    expect(ranked.picks.split?.routeId).toBe("r5:oneclick+nanswap");
    expect(ranked.picks.cheapest?.routeId).toBe("wizardswap");
    expect(ranked.picks.cheapest?.alternative?.extraPct).toBeGreaterThan(0.5);
    expect(ranked.picks.splitOn).toBe(false);
    expect(ranked.pick?.routeId).toBe("wizardswap");
  });
  it("keeps the pick at 2 different companies in Swap in 2 parts, for every sort", () => {
    // Both parts routes wait in your wallet. Only godex after exolix puts the 2 parts at different companies.
    const r2 = (p: ProviderId, out: string, eta: number) => composeRoute({
      kind: "R2", legs: [{ quote: q("exolix", "btc", "xmr", "0.1", "13", eta / 2), userHeld: true }, { quote: q(p, "xmr", "usdt-tron", "13", out, eta / 2), deferred: true }],
    });
    for (const priority of ["price", "speed", "trust", "privacy"] as const) {
      const ranked = rankRoutes([r2("exolix", "7800", 10), r2("godex", "7790", 60)], { reference: REF, now: NOW, priority, profile: "split", mode: "parts" });
      expect(ranked.pick?.routeId, priority).toBe("r2:exolix+godex");
      expect(ranked.routes[0]?.routeId, priority).toBe("r2:exolix+godex");
    }
  });
  it("never picks a route that waits in your wallet in Swap now, for any sort", () => {
    const direct = directRoute(q("exolix", "btc", "xmr", "0.1", "13.0", 60));
    for (const priority of ["price", "speed", "trust", "privacy"] as const) {
      const ranked = rankRoutes([direct, r4("13.3")], { reference: REF, now: NOW, priority, mode: "now" });
      expect(ranked.pick?.routeId, priority).toBe("exolix");
    }
    // Only a route that waits: it is still picked, so the pair is never shown with no route.
    expect(rankRoutes([r4("13.3")], { reference: REF, now: NOW, mode: "now" }).pick?.routeId).toBe("r4:oneclick+exolix");
  });
  it("prefers XMR in the middle over a wide route within 0.5 points", () => {
    const xmrMid = composeRoute({ kind: "R7", routeId: "r7-xmr", legs: [{ quote: q("wizardswap", "btc", "xmr", "0.1", "13.3") }, { quote: q("exolix", "xmr", "usdt-tron", "13.3", "7780") }] });
    const wide = composeRoute({ kind: "R8", routeId: "r8-ltc", legs: [{ quote: q("wizardswap", "btc", "ltc", "0.1", "79") }, { quote: q("exolix", "ltc", "usdt-tron", "79", "7800") }] });
    expect(wide.name).toBe("Via another coin");
    const p = rankRoutes([xmrMid, wide], { reference: REF, now: NOW }).picks;
    expect(p.split?.routeId).toBe("r7-xmr");
  });
});

describe("companies that do not take orders now", () => {
  const direct = directRoute(q("exolix", "btc", "xmr", "0.1", "13.1"));
  const other = directRoute(q("wizardswap", "btc", "xmr", "0.1", "12.0"));
  it("marks every route with that company, keeps it in the list, and picks another", () => {
    const open = rankRoutes([direct, r4("13.05"), other], { profile: "cheapest", reference: REF, now: NOW });
    expect(open.pick?.routeId).toBe("r4:oneclick+exolix");
    const shut = rankRoutes([direct, r4("13.05"), other], { profile: "cheapest", reference: REF, now: NOW, closed: new Set(["exolix"]) });
    expect(shut.routes).toHaveLength(3);
    expect(shut.pick?.routeId).toBe("wizardswap");
    const ex = shut.routes.find((r) => r.routeId === "exolix")!;
    expect(ex).toMatchObject({ orderable: false, orderNote: "Exolix is not taking orders from us right now. Pick another route." });
    expect(ex.badges).toContain("Not taking orders now");
    const two = shut.routes.find((r) => r.routeId === "r4:oneclick+exolix")!;
    expect(two.orderable).toBe(false);
    expect(two.orderNote).toMatch(/^Exolix is not taking orders/);
    expect(two.badges).not.toContain("Steps only, no order here yet");
    // Prices still compare: the amounts do not change.
    expect(ex.amountOut).toBe("13.1");
    expect(shut.routes.find((r) => r.routeId === "wizardswap")?.orderNote).toBeUndefined();
  });
  it("names the first closed company on the path", () => {
    const shut = rankRoutes([r4("13.05")], { reference: REF, now: NOW, closed: new Set(["oneclick", "exolix"]) });
    expect(shut.routes[0]?.orderNote).toBe("1Click (NEAR Intents) is not taking orders from us right now. Pick another route.");
  });
  it("picks no route when no route can take an order, and keeps them all", () => {
    const shut = rankRoutes([direct, r4("13.05")], { reference: REF, now: NOW, closed: new Set(["exolix"]) });
    expect(shut.pick).toBeNull();
    expect(shut.routes.every((r) => !r.pick)).toBe(true);
    expect(shut.routes).toHaveLength(2);
  });
  it("leaves the switch picks off a closed route", () => {
    const shut = rankRoutes([direct, r4("13.05"), other], { reference: REF, now: NOW, closed: new Set(["exolix"]), mode: "now" });
    expect(shut.picks.split?.routeId).not.toBe("r4:oneclick+exolix");
    expect(shut.picks.cheapest?.routeId).toBe("wizardswap");
  });
  it("marks nothing with no closed company", () => {
    const r = rankRoutes([direct], { reference: REF, now: NOW, closed: new Set() });
    expect(r.routes[0]?.orderNote).toBeUndefined();
    expect(r.routes[0]?.orderable).toBe(true);
  });
});
