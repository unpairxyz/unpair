import { describe, expect, it } from "vitest";
import { countdown, feeTotal, middle, nameParts, orderLink, savedAt, termLine } from "./format";

describe("long texts", () => {
  it("keeps the start and the end of a maker address", () => {
    const m = "/dns4/maker.example/tcp/443/wss/p2p/12D3KooWNTqfRudnVnTrScS5urcoq5gGbjKfJWXTWzymW4FpfPkL";
    expect(middle(m, 22, 8)).toBe("/dns4/maker.example/tc…W4FpfPkL");
    expect(middle("short")).toBe("short");
  });
  it("splits the short company name from the rest", () => {
    expect(nameParts("1Click (NEAR Intents)")).toEqual(["1Click", " (NEAR Intents)"]);
    expect(nameParts("Nanswap")).toEqual(["Nanswap", ""]);
  });
  it("makes an order link with only the order in it, after the #", () => {
    expect(orderLink("https://xmr.example/?from=btc&amount=1&route=a#x", "route", "AQ_b-c")).toBe("https://xmr.example/#route=AQ_b-c");
    // Under a sub path, the link keeps the path.
    expect(orderLink("https://unpair.example/swap/?from=btc#x", "order", "AQ_b-c")).toBe("https://unpair.example/swap/#order=AQ_b-c");
  });
  it("never cuts a note", () => {
    const detail = "The price does not include the Bitcoin network fees to lock and redeem.";
    expect(termLine({ key: "note", short: "The price does not include the Bitcoin…", detail })).toBe(detail);
    expect(termLine({ key: "rate", short: "Rate can move", detail: "Long." })).toBe("Rate can move");
  });
  it("says which network fees are in the price", () => {
    expect(feeTotal({ inTotal: "0.00003", outTotal: "0.0004" }, "BTC", "XMR")).toBe("Includes about 0.00003 BTC and 0.0004 XMR network fee");
    expect(feeTotal({ inTotal: "0", outTotal: "0.0004" }, "BTC", "XMR")).toBe("Includes about 0.0004 XMR network fee");
  });
});

describe("countdown", () => {
  const at = Date.parse("2026-12-07T12:00:00Z");
  const end = (ms: number) => new Date(at + ms).toISOString();
  it("shows hours and minutes, then minutes, then minutes and seconds in the last 10 minutes", () => {
    expect(countdown(end(3 * 3600_000), at)).toBe("3 h left");
    expect(countdown(end(65 * 60_000), at)).toBe("1 h 5 min left");
    expect(countdown(end(40 * 60_000), at)).toBe("40 min left");
    expect(countdown(end(39 * 60_000 + 59_000), at)).toBe("39 min left");
    expect(countdown(end(10 * 60_000), at)).toBe("10 min left");
    expect(countdown(end(9 * 60_000 + 59_000), at)).toBe("9:59 left");
    expect(countdown(end(5_000), at)).toBe("0:05 left");
    expect(countdown(end(0), at)).toBe("deadline passed");
  });
});

describe("savedAt", () => {
  const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m, d, h, min).getTime();
  it("shows the time today, the day this year, and the year before", () => {
    expect(savedAt(at(2026, 11, 8, 9, 5), at(2026, 11, 8, 18))).toBe("09:05");
    expect(savedAt(at(2026, 11, 3, 9), at(2026, 11, 8))).toBe("3 Dec");
    expect(savedAt(at(2025, 11, 3, 9), at(2026, 0, 2))).toBe("3 Dec 2025");
    expect(savedAt(Number.NaN, 0)).toBe("");
  });
});
