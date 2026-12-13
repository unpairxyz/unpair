import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { api, type PublicQuote, type PublicRoute, type QuotesResponse } from "./api";
import { Detail } from "./detail";
import { NOT_TAKING_TAG, NO_OTHER_ROUTE, closedNotes, groupList, markClosed, nextOrderable, providersOf, tagsOf, useTarget } from "./view";

const NOTE = "Exolix is not taking orders from us right now. Pick another route.";
const asset = (id: string, symbol: string) => ({ id, symbol, reference: id, chain: id, decimals: 8 });
const leg = (provider: string, name: string) => ({
  routeId: provider, provider, name, from: "btc", to: "xmr", amountIn: "0.1", amountOut: "13", etaMinutes: 20, sourceEndpoint: "GET https://x.test", fetchedAt: "2026-12-10T10:00:00Z",
  rateType: "float", custody: "transit", holder: name, userHeld: false, ourIncome: "none", factsReadAt: "2026-12-01", factsSources: [], termsUrl: "https://x.test/terms", notes: [], accepted: [], terms: [],
});
const route = (routeId: string, legs: ReturnType<typeof leg>[], extra: Partial<PublicRoute> = {}) => ({
  routeId, kind: legs.length > 1 ? "R5" : "R1", name: legs.length > 1 ? "Two Doors" : "Direct", from: asset("btc", "BTC"), to: asset("xmr", "XMR"), amountIn: "0.1", amountOut: "13",
  legs, etaMinutes: 20, operators: [], splitKnowledge: legs.length > 1, seesBoth: [], whoSees: [], legal: "L0", steps: [], orderable: true, notes: [], ourFee: 0, ourIncome: "none",
  tier: "T2", factsStale: false, badges: [], ...extra,
}) as unknown as PublicRoute;
const quote = (routeId: string, provider: string, extra: Partial<PublicQuote> = {}) => ({
  ...leg(provider, provider), routeId, provider, execution: "here", badges: [], factsStale: false, tier: "T2", ourFee: 0, whoSees: [], split: false, ...extra,
}) as unknown as PublicQuote;
const answer = (routes: PublicRoute[], quotes: PublicQuote[]): QuotesResponse => ({
  from: "btc", to: "xmr", amount: "0.1", priority: "price", profile: "cheapest", mode: "now", pick: null, picks: null, routes, quotes, failures: [], reference: {}, quoteSet: "s",
  feePolicy: { ourFeePct: 0, text: "" }, referenceDetail: { method: "", at: null, prices: {} }, splitPlan: null,
}) as unknown as QuotesResponse;

const ex = route("exolix", [leg("exolix", "Exolix")], { orderable: false, orderNote: NOTE, badges: ["Not taking orders now"] });
const wiz = route("wizardswap", [leg("wizardswap", "WizardSwap")], { pick: true });
const two = route("r5:oneclick+exolix", [leg("oneclick", "1Click (NEAR Intents)"), leg("exolix", "Exolix")]);

describe("a route whose company takes no orders now", () => {
  it("leads to the detail, never to the address form", () => {
    expect(useTarget({ r: ex, q: quote("exolix", "exolix", { orderable: false, orderNote: NOTE }) })).toBe("detail");
    expect(useTarget({ r: route("m", [leg("oneclick", "1Click"), leg("exolix", "Exolix")], { orderable: false, orderNote: NOTE }) })).toBe("detail");
    expect(useTarget({ r: wiz, q: quote("wizardswap", "wizardswap") })).toBe("form");
    expect(useTarget({ r: wiz, q: quote("wizardswap", "wizardswap", { execution: "external" }) })).toBe("detail");
    expect(useTarget({ r: route("s", [leg("oneclick", "1Click"), leg("exolix", "Exolix")], { orderable: false }) })).toBe("detail");
  });
  it("stays in the list, with the routes not picked, tagged", () => {
    const g = groupList(answer([wiz, ex], [quote("wizardswap", "wizardswap"), quote("exolix", "exolix", { orderable: false, orderNote: NOTE })]));
    expect(g.picked.map((i) => i.r.routeId)).toEqual(["wizardswap"]);
    expect(g.notPicked.map((i) => i.r.routeId)).toEqual(["exolix"]);
    expect(tagsOf(ex, [])[0]).toEqual(["q", NOT_TAKING_TAG]);
  });
  it("is marked on the page when the check finds a company closed after the prices came", () => {
    const res = markClosed(answer([wiz, two, route("exolix", [leg("exolix", "Exolix")])], [quote("wizardswap", "wizardswap"), quote("exolix", "exolix")]), { exolix: NOTE });
    expect(res.routes.map((r) => r.orderNote ?? null)).toEqual([null, NOTE, NOTE]);
    expect(res.routes[1]?.orderable).toBe(false);
    expect(res.quotes.find((q) => q.routeId === "exolix")).toMatchObject({ orderable: false, orderNote: NOTE });
    expect(res.quotes.find((q) => q.routeId === "wizardswap")?.orderNote).toBeUndefined();
    expect(providersOf(two)).toEqual(["oneclick", "exolix"]);
  });
  it("offers the next best route that takes orders, or none", () => {
    const res = answer([wiz, ex, two], [quote("wizardswap", "wizardswap"), quote("exolix", "exolix", { orderable: false, orderNote: NOTE })]);
    expect(nextOrderable(res, "exolix")?.routeId).toBe("wizardswap");
    expect(nextOrderable(res, "wizardswap")?.routeId).toBe("r5:oneclick+exolix");
    expect(nextOrderable(answer([ex], [quote("exolix", "exolix")]), "exolix")).toBeNull();
    // An outside app is not offered: its button does not open the form.
    expect(nextOrderable(answer([ex, wiz], [quote("wizardswap", "wizardswap", { execution: "external" })]), "exolix")).toBeNull();
  });
});

describe("the detail of a route that takes no orders now", () => {
  const render = (res: QuotesResponse, id: string) => renderToStaticMarkup(createElement(Detail, {
    res, routeId: id, assets: [], cfg: null, backLabel: "Back", onBack: () => {}, onUse: () => {}, onInfo: () => {}, onOpen: () => {}, onPart: () => {},
  }));
  it("shows the note and offers the next route, with no button to the address form", () => {
    const html = render(answer([wiz, ex], [quote("wizardswap", "wizardswap"), quote("exolix", "exolix", { orderable: false, orderNote: NOTE })]), "exolix");
    expect(html).toContain(NOTE);
    expect(html).toContain("role=\"alert\"");
    expect(html).toContain("Use WizardSwap instead");
    expect(html).not.toContain("Use this route");
  });
  it("says so when no other route takes orders", () => {
    const html = render(answer([ex], [quote("exolix", "exolix", { orderable: false, orderNote: NOTE })]), "exolix");
    expect(html).toContain(NOTE);
    expect(html).toContain(NO_OTHER_ROUTE);
    expect(html).not.toContain("Use this route");
  });
  it("keeps the usual button on a route that takes orders", () => {
    const html = render(answer([wiz], [quote("wizardswap", "wizardswap")]), "wizardswap");
    expect(html).toContain("Use this route");
    expect(html).not.toContain("not taking orders");
  });
});

describe("the check before the address form", () => {
  const real = globalThis.fetch;
  afterEach(() => { globalThis.fetch = real; });
  it("asks the server for the route's companies and gives the notes of those closed", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (u: string) => {
      urls.push(String(u));
      return new Response(JSON.stringify({ at: "2026-12-10T10:00:00Z", providers: { oneclick: { taking: true }, exolix: { taking: false, note: NOTE } } }), { status: 200 });
    }) as typeof fetch;
    expect(await closedNotes(["oneclick", "exolix"], api.orderable)).toEqual({ exolix: NOTE });
    expect(urls[0]).toContain("/v1/orderable?providers=oneclick%2Cexolix");
  });
  it("is empty when every company takes orders", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ at: "x", providers: { exolix: { taking: true } } }), { status: 200 })) as typeof fetch;
    expect(await closedNotes(["exolix"], api.orderable)).toEqual({});
  });
  it("lets the form open when the check itself fails", async () => {
    globalThis.fetch = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
    expect(await closedNotes(["exolix"], api.orderable)).toEqual({});
    globalThis.fetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;
    expect(await closedNotes(["exolix"], api.orderable)).toEqual({});
  });
});
