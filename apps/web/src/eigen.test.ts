import { describe, expect, it } from "vitest";
import type { QuotesResponse } from "./api";
import { EIGEN_DOWNLOAD, NOT_LISTED, appLimits, appMakerOf, appMakerOfBoard, appRate, peerFromAddr, guideSteps, makerRouteId, peerHead, routeOfMaker } from "./eigen";

const PEER = "12D3KooWMZrmvHL42KwLUxaLEuHd5pundNgxKCbA62fnFeZSXRVj";
const REFUND = "Bitcoin comes back after 30 blocks, about 5 hours, minus network fees.";
const BANNED = /trustless|non[- ]custodial|\bmix|unlink|anonymous|untraceable|audited|—/i;

describe("the eigenwallet app guide", () => {
  it("names a maker the way our provider does, and finds its route in the prices", () => {
    expect(makerRouteId(PEER)).toBe("eigenwallet:FeZSXRVj");
    const res = { routes: [{ routeId: makerRouteId(PEER) }, { routeId: "exolix" }] } as unknown as QuotesResponse;
    expect(routeOfMaker(res, PEER)).toBe(`eigenwallet:${PEER.slice(-8)}`);
    expect(routeOfMaker(res, "12D3KooWOTHER")).toBeNull();
    expect(routeOfMaker(null, PEER)).toBeNull();
  });

  it("shows the start of the peer ID, the part the app's list does not cut", () => {
    expect(peerHead(PEER)).toBe("12D3KooWMZrmvH…");
    expect(peerHead("12D3KooWShort")).toBe("12D3KooWShort");
  });

  it("writes the price and limits like the app: 8 and 6 decimals", () => {
    expect(appRate("0.0065")).toBe("0.00650000 XMR/BTC");
    expect(appRate(null)).toBeNull();
    expect(appRate("0")).toBeNull();
    expect(appLimits("0.001", "0.5")).toBe("0.001000 BTC – 0.500000 BTC");
    expect(appLimits("0.001", null)).toBeNull();
    expect(appLimits("0.001", "0")).toBeNull();
  });

  it("takes the maker from a quote or a board row", () => {
    expect(appMakerOf(undefined)).toBeNull();
    expect(appMakerOf({ maker: { peerId: PEER, rate: "0.0065" } })).toEqual({ peerId: PEER, rate: "0.0065" });
    expect(peerFromAddr(`/ip4/192.0.2.1/tcp/9939/p2p/${PEER}`)).toEqual({ peerId: PEER });
    expect(peerFromAddr("/dns4/maker.example/tcp/443/wss")).toBeNull();
    expect(peerFromAddr(undefined)).toBeNull();
    expect(appMakerOfBoard({ peer: PEER, price: "0.0065", minBtc: "0.001", maxBtc: null })).toEqual({ peerId: PEER, rate: "0.0065", minBtc: "0.001" });
  });

  it("gives the steps in the app's order, with the amount when there is one", () => {
    const s = guideSteps({ send: "0.01", get: "1.52" }, REFUND);
    expect(s.map((x) => x.key)).toEqual(["get", "where", "open", "send", "select", "confirm", "wait"]);
    expect(s[0]!.text).toContain("5.1.0 or newer");
    expect(s.find((x) => x.key === "open")!.text).toContain("\"Click to view offers\"");
    expect(s.find((x) => x.key === "send")!.text).toContain("Send 0.01 BTC to it.");
    expect(s.find((x) => x.key === "confirm")!.text).toContain("about 1.52 XMR");
    // The refund words are the facts' own.
    expect(s.at(-1)!.text).toContain(REFUND);
    // Our page never asks for the XMR address.
    expect(s.find((x) => x.key === "where")!.text).toContain("This page never sees it.");
    // The names the app itself uses, so the user can find them there.
    expect(s.find((x) => x.key === "where")!.text).toContain("\"External Monero redeem address\"");
    expect(s.find((x) => x.key === "send")!.text).toContain("\"Available to swap\"");
    expect(s.find((x) => x.key === "select")!.text).toContain("3 offers on each page");
    expect(NOT_LISTED).toMatch(/^Look at all the pages/);
    expect(EIGEN_DOWNLOAD).toBe("https://github.com/eigenwallet/core/releases/latest");
  });

  it("works with no amount, from the list of makers", () => {
    const s = guideSteps(null, REFUND);
    expect(s.find((x) => x.key === "send")!.text).toContain("Send the BTC you want to swap to it.");
    expect(s.find((x) => x.key === "confirm")!.text).not.toContain("You get about");
    expect(guideSteps(null, "").at(-1)!.text).toBe("Keep the app open until the swap is done.");
  });

  it("uses only plain words", () => {
    for (const x of [...guideSteps({ send: "1", get: "2" }, REFUND), { title: "", text: NOT_LISTED }]) {
      expect(x.title + x.text).not.toMatch(BANNED);
    }
  });
});
