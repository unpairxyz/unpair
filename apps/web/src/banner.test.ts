import { describe, expect, it } from "vitest";
import { BANNER_END, CLOSED_KEY, KUCOIN_END, bannerClose, bannerShows, bannerText, exitPair } from "./banner";

const at = (iso: string) => Date.parse(iso);

describe("the date cutoff", () => {
  it("shows the line up to and on 2027-01-31, and never after", () => {
    expect(bannerShows(at("2026-12-05T12:00:00Z"), false)).toBe(true);
    expect(bannerShows(at("2027-01-31T23:59:59Z"), false)).toBe(true);
    expect(bannerShows(at("2027-02-01T00:00:00Z"), false)).toBe(false);
    expect(bannerShows(at("2030-01-01T00:00:00Z"), false)).toBe(false);
    expect(BANNER_END).toBe(at("2027-02-01T00:00:00Z"));
  });
  it("says KuCoin's date in the past once it has gone", () => {
    expect(KUCOIN_END).toBe(at("2026-12-31T08:00:00Z"));
    expect(bannerText(at("2026-12-31T07:59:59Z"))).toBe("KuCoin XMR withdrawals end 2026-12-31. Kraken limits them.");
    expect(bannerText(at("2026-12-31T08:00:00Z"))).toBe("KuCoin XMR withdrawals ended 2026-12-31. Kraken limits them.");
  });
});

describe("the close memory", () => {
  const fake = () => {
    const m = new Map<string, string>();
    return { m, s: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } } };
  };
  it("keeps the close, and only a flag", () => {
    const { m, s } = fake();
    expect(bannerClose.closed(s)).toBe(false);
    bannerClose.close(s);
    expect(bannerClose.closed(s)).toBe(true);
    expect([...m]).toEqual([[CLOSED_KEY, "1"]]);
    expect(bannerShows(at("2026-12-05T12:00:00Z"), bannerClose.closed(s))).toBe(false);
  });
  it("lives without storage", () => {
    const bad = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(bannerClose.closed(bad)).toBe(false);
    expect(() => bannerClose.close(bad)).not.toThrow();
    expect(bannerClose.closed(null)).toBe(false);
    expect(() => bannerClose.close(null)).not.toThrow();
  });
});

describe("Move XMR out", () => {
  it("sends XMR to BTC, and keeps a pair that already sends XMR", () => {
    expect(exitPair("btc", "xmr")).toEqual({ from: "xmr", to: "btc" });
    expect(exitPair("usdt-tron", "xmr")).toEqual({ from: "xmr", to: "btc" });
    expect(exitPair("xmr", "zec")).toEqual({ from: "xmr", to: "zec" });
  });
});
