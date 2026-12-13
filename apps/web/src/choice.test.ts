import { describe, expect, it } from "vitest";
import type { PublicQuote, PublicRoute, QuotesResponse } from "./api";
import { EDGE_LINE, SAME_NO_ROUTE, bothLine, canSplit, middleLine, middleOf, middlesOf, modeFor, modesFor, onlyLine, pairFor, pickSide, pickable, sameLine, sameOk, settle, switchLine, unpairLine, whoLines, withPick, type SwitchState } from "./choice";

const leg = (provider: string, name: string, extra: object = {}) => ({ provider, name, from: "usdt-tron", to: "xmr", custody: "transit", ...extra });
const route = (routeId: string, extra: object = {}) =>
  ({ routeId, kind: "R1", name: "Direct", legs: [leg("exolix", "Exolix")], splitKnowledge: false, amountOut: "1", whoSees: [], ...extra }) as unknown as PublicRoute;
const picks = (splitOn: boolean, extraPct = 0.4): NonNullable<QuotesResponse["picks"]> => ({
  split: { routeId: "s", profile: "split", reason: "No swap company on it sees both sides." },
  cheapest: { routeId: "c", profile: "cheapest", reason: "The cheapest route.", alternative: { routeId: "s", extraPct } },
  splitOn,
});
const answer = (over: Partial<QuotesResponse> = {}): QuotesResponse => ({
  from: "usdt-tron", to: "xmr", amount: "2000", priority: "price", profile: "split", mode: "now",
  pick: { routeId: "s", profile: "split", reason: "server" }, picks: picks(true),
  routes: [route("s", { pick: true, kind: "R5", splitKnowledge: true }), route("c"), route("x")],
  quotes: [{ routeId: "c" } as PublicQuote, { routeId: "x" } as PublicQuote],
  ...over,
}) as QuotesResponse;

describe("settle: where the Use 2 unrelated companies switch stands", () => {
  it("takes the server's default once for each pair and amount", () => {
    const s = settle(null, answer({ picks: picks(true) }));
    expect(s).toMatchObject({ on: true, byUser: false });
    // A refresh for the same pair and amount says off now: the switch does not move.
    expect(settle(s, answer({ picks: picks(false) }))).toBe(s);
    // The same amount written another way is the same amount.
    expect(settle(s, answer({ amount: "2000.0", picks: picks(false) }))).toBe(s);
    // A new amount gets its own default.
    expect(settle(s, answer({ amount: "50", picks: picks(false) }))?.on).toBe(false);
  });
  it("keeps the user's choice until the pair changes", () => {
    const mine: SwitchState = { ...settle(null, answer())!, on: false, byUser: true };
    const next = settle(mine, answer({ amount: "3000", picks: picks(true) }));
    expect(next).toMatchObject({ on: false, byUser: true, key: "usdt-tron>xmr>3000" });
    expect(settle(mine, answer({ from: "eth", picks: picks(true) }))).toMatchObject({ on: true, byUser: false });
  });
  it("is off when there is no route at 2 companies, and untouched by Swap in 2 parts", () => {
    expect(settle(null, answer({ picks: { split: null, cheapest: picks(false).cheapest, splitOn: true } }))?.on).toBe(false);
    const s = settle(null, answer());
    expect(settle(s, answer({ mode: "parts", picks: null }))).toBe(s);
  });
});

describe("withPick", () => {
  it("marks and moves the pick the switch asks for, and keeps the rest in order", () => {
    const off = withPick(answer(), false);
    expect(off.pick?.routeId).toBe("c");
    expect(off.routes.map((r) => [r.routeId, !!r.pick])).toEqual([["c", true], ["s", false], ["x", false]]);
    expect(off.quotes.filter((q) => q.pick).map((q) => q.routeId)).toEqual(["c"]);
    expect(off.pick?.alternative?.routeId).toBe("s");
    const on = withPick(answer(), true);
    expect(on.routes[0]).toMatchObject({ routeId: "s", pick: true });
    expect(on.quotes.some((q) => q.pick)).toBe(false);
  });
  it("falls back to the server's pick when off has none", () => {
    expect(withPick(answer({ picks: { split: picks(true).split, cheapest: null, splitOn: true } }), false).pick?.routeId).toBe("s");
  });
  it("falls back to the off pick when the pair has no split route, and leaves Swap in 2 parts alone", () => {
    expect(withPick(answer({ picks: { split: null, cheapest: picks(false).cheapest, splitOn: false } }), true).pick?.routeId).toBe("c");
    const parts = answer({ mode: "parts", picks: null });
    expect(withPick(parts, true)).toBe(parts);
  });
});

describe("the switch line", () => {
  it("always says what the split route costs, the same way for every company", () => {
    expect(canSplit(answer())).toBe(true);
    expect(switchLine(answer({ picks: picks(true, 0.4) }))).toBe("Costs 0.4% more");
    expect(switchLine(answer({ picks: picks(false, 0.8) }))).toBe("Costs 0.8% more");
    expect(switchLine(answer({ picks: picks(false, 0) }))).toBe("Costs no more");
    expect(switchLine(answer({ picks: picks(false, -0.2) }))).toBe("Costs no more");
    // A route with 1Click on it gets the same line: there is no "may not compare" case any more.
    const one = answer({ picks: picks(true, 0.3), routes: [route("s", { kind: "R5", splitKnowledge: true, costPct: 1, legs: [leg("oneclick", "1Click")] }), route("c")] });
    expect(switchLine(one)).toBe("Costs 0.3% more");
    expect(switchLine(answer({ picks: null }))).toBeNull();
  });
  it("hides the switch when on and off pick the same route", () => {
    const same = { split: picks(true).split, cheapest: picks(true).split, splitOn: true };
    expect(canSplit(answer({ picks: same }))).toBe(false);
    expect(switchLine(answer({ picks: same }))).toBeNull();
  });
  it("counts in plain words", () => {
    expect(bothLine(0)).toBe("No swap company sees both what you send and where it goes.");
    expect(bothLine(1)).toBe("1 company sees both what you send and where it goes.");
  });
});

describe("whoLines", () => {
  it("counts swap companies that see both sides, and never counts Unpair", () => {
    expect(whoLines(route("c"))).toEqual({ lines: [{ name: "Exolix", provider: "exolix", sees: "Sees what you send and where it goes" }], both: 1 });
    expect(whoLines(route("t", { legs: [leg("houdini", "Houdini Swap", { via: "Changelly" })] })).both).toBe(2);
    const atomic = whoLines(route("a", { kind: "R9", splitKnowledge: true, legs: [leg("eigenwallet", "eigenwallet", { via: "m.club", custody: "none", from: "btc" })] }));
    expect(atomic).toEqual({ lines: [{ name: "m.club", provider: "eigenwallet", sees: "Sees your BTC side only" }], both: 0 });
  });
  it("says which end each company of a split route sees", () => {
    const r = route("s", { kind: "R5", splitKnowledge: true, legs: [leg("oneclick", "1Click (NEAR Intents)", { to: "btc" }), leg("exolix", "Exolix", { from: "btc", to: "xmr" })] });
    expect(whoLines(r)).toEqual({ both: 0, lines: [{ name: "1Click", provider: "oneclick", sees: "Sees your USDT" }, { name: "Exolix", provider: "exolix", sees: "Sees your XMR address" }] });
    // Two related companies: one of them can see both sides.
    expect(whoLines({ ...r, splitKnowledge: false }).both).toBe(1);
  });
  it("names the company behind a company on every route", () => {
    const r = route("s", { kind: "R2", splitKnowledge: true, legs: [leg("nanswap", "Nanswap", { via: "ChangeNOW", to: "xmr" }), leg("wizardswap", "WizardSwap", { from: "xmr", to: "btc" })] });
    expect(whoLines(r).lines[0]).toEqual({ name: "Nanswap via ChangeNOW", provider: "nanswap", sees: "Sees your USDT" });
  });
  it("gives one line when one company runs both parts", () => {
    const r = route("e", { kind: "R2", splitKnowledge: false, legs: [leg("exolix", "Exolix", { to: "xmr" }), leg("exolix", "Exolix", { from: "xmr", to: "btc" })] });
    expect(whoLines(r)).toEqual({ both: 1, lines: [{ name: "Exolix", provider: "exolix", sees: "Runs both parts. Sees what you send and where it goes." }] });
  });
  it("says Unpair sees addresses only while it makes the order", () => {
    expect(unpairLine(route("c", { whoSees: ["Exolix: both.", "This site: the pair and the amount. For an order here, also both addresses, only while it makes the order. It keeps none of it."] })))
      .toBe("Sees your addresses only while it makes the order. Keeps nothing.");
    expect(unpairLine(route("c", { whoSees: ["This site: only the pair and the amount."] }))).toBe("Pair and amount only");
  });
});

describe("pairFor and pickable", () => {
  const ids = ["xmr", "btc", "ltc", "eth", "usdt-tron"];
  it("keeps any pair as it is, in both choices", () => {
    expect(pairFor("now", "btc", "xmr", ids)).toEqual({ from: "btc", to: "xmr" });
    expect(pairFor("now", "btc", "usdt-tron", ids)).toEqual({ from: "btc", to: "usdt-tron" });
    expect(pairFor("parts", "xmr", "btc", ids)).toEqual({ from: "xmr", to: "btc" });
    expect(pairFor("parts", "eth", "ltc", ids)).toEqual({ from: "eth", to: "ltc" });
  });
  it("keeps the same coin twice, and changes only XMR or ZEC twice", () => {
    expect(pairFor("now", "btc", "btc", ids)).toEqual({ from: "btc", to: "btc" });
    expect(pairFor("parts", "eth", "eth", ids)).toEqual({ from: "eth", to: "eth" });
    expect(pairFor("parts", "xmr", "xmr", ids)).toEqual({ from: "xmr", to: "btc" });
    expect(pairFor("now", "zec", "zec", ids)).toEqual({ from: "zec", to: "btc" });
  });
  it("lets a coin that is not XMR or ZEC be on both sides, and swaps XMR or ZEC", () => {
    expect(pickSide("to", "btc", "btc", "xmr")).toEqual({ from: "btc", to: "btc" });
    expect(pickSide("from", "eth", "btc", "eth")).toEqual({ from: "eth", to: "eth" });
    expect(pickSide("to", "xmr", "xmr", "btc")).toEqual({ from: "btc", to: "xmr" });
    expect(pickSide("from", "zec", "btc", "zec")).toEqual({ from: "zec", to: "btc" });
    expect(pickSide("to", "ltc", "btc", "xmr")).toEqual({ from: "btc", to: "ltc" });
  });
  it("lists every coin in both pickers", () => {
    expect(pickable("parts", ids.map((id) => ({ id })))).toHaveLength(5);
    expect(pickable("now", ids.map((id) => ({ id })))).toHaveLength(5);
  });
});

describe("the middle coin in 2 parts", () => {
  it("is XMR or ZEC, never a side", () => {
    expect(middlesOf("btc", "usdt-tron")).toEqual(["xmr", "zec"]);
    expect(middlesOf("xmr", "btc")).toEqual(["zec"]);
    expect(middlesOf("zec", "eth")).toEqual(["xmr"]);
    expect(middlesOf("xmr", "zec")).toEqual([]);
  });
  it("uses the asked one when it fits, else XMR, else ZEC", () => {
    expect(middleOf("btc", "eth", "zec")).toBe("zec");
    expect(middleOf("btc", "eth", null)).toBe("xmr");
    expect(middleOf("xmr", "btc", "xmr")).toBe("zec");
    expect(middleOf("xmr", "zec", "xmr")).toBeNull();
  });
  it("says which coin is the middle when only one fits, and when none does", () => {
    expect(middleLine("xmr", "btc")).toBe("You hold ZEC in your own wallet between the parts.");
    expect(middleLine("btc", "eth", "zec")).toBe("You hold ZEC in your own wallet between the parts.");
    expect(middleLine("zec", "xmr")).toBe("ZEC to XMR needs no middle coin.");
    // Both fit, only XMR has a route at 2 different companies: the page shows no choice and says why.
    expect(middleLine("btc", "bnb", "xmr", ["xmr"])).toBe("You hold XMR in your own wallet between the parts. ZEC is not offered for this pair.");
    expect(middleLine("btc", "eth", "zec", ["xmr", "zec"])).toBe("You hold ZEC in your own wallet between the parts.");
    // No answer yet, or no route at 2 companies at all: nothing is said about a missing coin.
    expect(middleLine("btc", "eth", "xmr", [])).toBe("You hold XMR in your own wallet between the parts.");
  });
  it("takes the same coin twice with XMR or ZEC between, never XMR or ZEC twice", () => {
    expect(sameOk("btc", "btc")).toBe(true);
    expect(sameOk("xmr", "xmr")).toBe(false);
    expect(sameOk("zec", "zec")).toBe(false);
    expect(sameOk("btc", "eth")).toBe(false);
    expect(middlesOf("btc", "btc")).toEqual(["xmr", "zec"]);
    expect(middlesOf("xmr", "xmr")).toEqual([]);
    expect(middleOf("btc", "btc", null)).toBe("xmr");
    expect(middleOf("btc", "btc", "zec")).toBe("zec");
    expect(middleOf("zec", "zec", "xmr")).toBeNull();
    expect(sameLine("btc", "btc")).toBe("Move BTC to a new BTC wallet. It goes through your own Monero wallet.");
    expect(sameLine("btc", "btc", "zec")).toBe("Move BTC to a new BTC wallet. It goes through your own Zcash wallet.");
    expect(sameLine("xmr", "xmr")).toBe("XMR to XMR is not offered. Pick a different coin.");
    expect(sameLine("btc", "eth")).toBeNull();
    expect(middleLine("btc", "btc", "xmr", ["xmr"])).toBe("Move BTC to a new BTC wallet. It goes through your own Monero wallet. ZEC is not offered for this pair.");
    expect(middleLine("zec", "zec")).toBe("ZEC to ZEC is not offered. Pick a different coin.");
    expect(SAME_NO_ROUTE).toBe("No route with 2 different companies for this pair right now.");
  });
});

describe("the edge line", () => {
  it("names Cloudflare as the network provider that sees the IP address and each request", () => {
    expect(EDGE_LINE).toMatch(/^Cloudflare, our network provider/);
    expect(EDGE_LINE).toMatch(/IP address and each request/);
    expect(EDGE_LINE).not.toMatch(/\u2014/);
  });
});

describe("the ways a pair allows", () => {
  it("forces Swap in 2 parts for the same coin twice, and Swap now when no middle coin fits", () => {
    expect(modesFor("btc", "btc")).toEqual(["parts"]);
    expect(modesFor("xmr", "zec")).toEqual(["now"]);
    expect(modesFor("btc", "xmr")).toEqual(["now", "parts"]);
    expect(modesFor("xmr", "xmr")).toEqual([]);
    expect(modeFor("now", "btc", "btc")).toBe("parts");
    expect(modeFor("parts", "zec", "xmr")).toBe("now");
    expect(modeFor("now", "btc", "eth")).toBe("now");
    expect(modeFor("parts", "btc", "eth")).toBe("parts");
  });
  it("says why only one way is offered", () => {
    expect(onlyLine("btc", "eth")).toBeNull();
    expect(onlyLine("xmr", "zec")).toContain("only as Swap now");
    expect(onlyLine("btc", "btc")).toContain("only in 2 parts");
  });
});
