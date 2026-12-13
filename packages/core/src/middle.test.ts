import { describe, expect, it } from "vitest";
import { asset } from "./assets.js";
import { JOIN_MIN_USD, middlesFor, partsMiddle, partsMiddlesFor, sameCoinParts, switchStart } from "./middle.js";

describe("middle coin per pair", () => {
  it("is XMR or ZEC, never a side of the pair", () => {
    expect(middlesFor("btc", "usdt-tron")).toEqual(["xmr", "zec"]);
    expect(middlesFor("xmr", "btc")).toEqual(["zec"]);
    expect(middlesFor("zec", "eth")).toEqual(["xmr"]);
    expect(middlesFor("xmr", "zec")).toEqual([]);
    expect(middlesFor("zec", "xmr")).toEqual([]);
    expect(middlesFor("btc", "btc")).toEqual([]);
  });
  it("starts the switch off for a small swap and for stablecoin to stablecoin", () => {
    expect(JOIN_MIN_USD).toBe(200);
    expect(switchStart(asset("btc"), asset("eth"), 150)).toBe("small");
    expect(switchStart(asset("usdc-eth"), asset("usdt-tron"), 5000)).toBe("stable");
    expect(switchStart(asset("btc"), asset("eth"), 1000)).toBe("cost");
    expect(switchStart(asset("btc"), asset("eth"), null)).toBe("cost");
    expect(switchStart(asset("usdc-eth"), asset("btc"), 1000)).toBe("cost");
  });
  it("picks the middle for 2 parts: the asked one when it fits, else XMR, else ZEC", () => {
    expect(partsMiddle("btc", "usdt-tron")).toBe("xmr");
    expect(partsMiddle("btc", "usdt-tron", "zec")).toBe("zec");
    expect(partsMiddle("btc", "usdt-tron", "eth")).toBe("xmr");
    expect(partsMiddle("xmr", "btc")).toBe("zec");
    expect(partsMiddle("xmr", "btc", "xmr")).toBe("zec");
    expect(partsMiddle("zec", "eth")).toBe("xmr");
    expect(partsMiddle("xmr", "zec")).toBeNull();
  });
  it("lets the same coin twice through only in 2 parts, never with XMR or ZEC as a side", () => {
    expect(sameCoinParts("btc", "btc")).toBe(true);
    expect(sameCoinParts("usdt-tron", "usdt-tron")).toBe(true);
    expect(sameCoinParts("xmr", "xmr")).toBe(false);
    expect(sameCoinParts("zec", "zec")).toBe(false);
    expect(sameCoinParts("btc", "eth")).toBe(false);
    expect(partsMiddlesFor("btc", "btc")).toEqual(["xmr", "zec"]);
    expect(partsMiddlesFor("xmr", "xmr")).toEqual([]);
    expect(partsMiddlesFor("zec", "zec")).toEqual([]);
    expect(partsMiddlesFor("btc", "eth")).toEqual(["xmr", "zec"]);
    expect(partsMiddle("btc", "btc")).toBe("xmr");
    expect(partsMiddle("btc", "btc", "zec")).toBe("zec");
    expect(partsMiddle("xmr", "xmr")).toBeNull();
    expect(partsMiddle("zec", "zec", "xmr")).toBeNull();
    // A route in one go never takes the same coin twice.
    expect(middlesFor("btc", "btc")).toEqual([]);
  });
});
