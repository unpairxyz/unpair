import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MakerView, PublicQuote, PublicRoute, QuotesResponse } from "./api";
import { Detail } from "./detail";
import { EIGEN_DOWNLOAD, makerRouteId } from "./eigen";
import { MakerUse, type Use } from "./makers";

const PEER = "12D3KooWMZrmvHL42KwLUxaLEuHd5pundNgxKCbA62fnFeZSXRVj";
const ID = makerRouteId(PEER);
const REFUND = "Bitcoin comes back after 30 blocks, about 5 hours, minus network fees.";
const asset = (id: string, symbol: string) => ({ id, symbol, reference: id, chain: id, decimals: 8 });
const leg = {
  routeId: ID, provider: "eigenwallet", name: "eigenwallet", from: "btc", to: "xmr", amountIn: "0.01", amountOut: "1.52", etaMinutes: 40, sourceEndpoint: "maker", fetchedAt: "2026-12-10T10:00:00Z",
  rateType: "fixed", custody: "none", holder: "", userHeld: true, ourIncome: "none", factsReadAt: "2026-12-01", factsSources: [], termsUrl: "https://github.com/eigenwallet/core", notes: [], accepted: [],
  terms: [{ key: "refund", detail: REFUND }],
};
const route = {
  routeId: ID, kind: "R1", name: "Direct", from: asset("btc", "BTC"), to: asset("xmr", "XMR"), amountIn: "0.01", amountOut: "1.52", legs: [leg], etaMinutes: 40, operators: [],
  splitKnowledge: false, seesBoth: [], whoSees: [], legal: "L0", steps: [], orderable: true, notes: [], ourFee: 0, ourIncome: "none", tier: "T2", factsStale: false, badges: [],
} as unknown as PublicRoute;
const quote = (extra: Partial<PublicQuote>) => ({
  ...leg, execution: "external", url: "https://github.com/eigenwallet/core", badges: [], factsStale: false, tier: "T2", ourFee: 0, whoSees: [], split: false, ...extra,
}) as unknown as PublicQuote;
const answer = (q: PublicQuote): QuotesResponse => ({
  from: "btc", to: "xmr", amount: "0.01", priority: "price", profile: "cheapest", mode: "now", pick: null, picks: null, routes: [route], quotes: [q], failures: [], reference: {}, quoteSet: "s",
  feePolicy: { ourFeePct: 0, text: "" }, referenceDetail: { method: "", at: null, prices: {} }, splitPlan: null,
}) as unknown as QuotesResponse;
const detail = (q: PublicQuote, stale = false) => renderToStaticMarkup(createElement(Detail, {
  res: answer(q), routeId: ID, assets: [], cfg: null, backLabel: "Back", stale, onBack: () => {}, onUse: () => {}, onInfo: () => {}, onOpen: () => {}, onPart: () => {},
}));

describe("the detail of an eigenwallet maker", () => {
  const withMaker = quote({ peer: "/dns4/maker.example/tcp/9939", maker: { peerId: PEER, rate: "0.0065", minBtc: "0.001", maxBtc: "0.5" } });
  it("shows the steps in the app and the maker to select there", () => {
    const html = detail(withMaker);
    expect(html).toContain("Swap in the eigenwallet app");
    expect(html).toContain(PEER);
    expect(html).toContain("Copy peer ID");
    expect(html).toContain("0.00650000 XMR/BTC");
    expect(html).toContain("0.001000 BTC – 0.500000 BTC");
    expect(html).toContain("Send 0.01 BTC to it.");
    expect(html).toContain(REFUND);
    expect(html).not.toContain("Maker address for the");
    // The main button goes to the app's download page, not to the code.
    expect(html).toContain(`href="${EIGEN_DOWNLOAD}"`);
    expect(html).toContain("Get the eigenwallet app");
    expect(html).not.toContain("Open eigenwallet");
    // Our page asks for no address.
    expect(html).not.toMatch(/<input|<textarea/);
  });
  it("takes the peer ID from the address when the maker block is missing", () => {
    const html = detail(quote({ peer: `/ip4/192.0.2.1/tcp/9939/p2p/${PEER}` }));
    expect(html).toContain("Swap in the eigenwallet app");
    expect(html).toContain(PEER);
    expect(html).not.toContain("XMR/BTC");
  });
  it("gives no amount from old prices", () => {
    const html = detail(withMaker, true);
    expect(html).toContain("Send the BTC you want to swap to it.");
    expect(html).not.toContain("Send 0.01 BTC");
    expect(html).not.toContain("You get about");
  });
});

describe("Use this maker, in the list of makers", () => {
  const m = {
    peer: PEER, version: "5.1.0", old: false, online: true, network: "clearnet", price: "0.0065", vsMarketPct: 0.5, minBtc: "0.001", maxBtc: "0.5", checkedMaxBtc: null, factsSources: [], badges: [],
  } as unknown as MakerView;
  const res = answer(quote({}));
  const use = (u: Partial<Use>): Use => ({ res, refund: REFUND, onRoute: () => {}, ...u });
  const render = (u: Use, open = false) => renderToStaticMarkup(createElement(MakerUse, { m, use: u, open }));
  it("opens the maker's route when the prices have one", () => {
    const html = render(use({}), true);
    expect(html).toContain("This maker has a price for your amount.");
    expect(html).not.toContain("aria-expanded");
    expect(html).not.toContain("Swap in the eigenwallet app");
  });
  it("shows the steps without amounts when the prices have no route for it", () => {
    const html = render(use({ res: null }), true);
    expect(html).toContain("aria-expanded=\"true\"");
    expect(html).toContain("Swap in the eigenwallet app");
    expect(html).toContain("Send the BTC you want to swap to it.");
    expect(html).not.toContain("has a price for your amount");
  });
  it("shows the steps when the page cannot open a route", () => {
    const html = render(use({ onRoute: undefined }), true);
    expect(html).toContain("Swap in the eigenwallet app");
    expect(html).not.toContain("has a price for your amount");
  });
});
