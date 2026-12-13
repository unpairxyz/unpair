import { describe, expect, it } from "vitest";
import { CAKE_LINE, CAKE_URL, WALLETS, walletsFor } from "./wallets";

const BANNED = /trustless|non.?custodial|\bmix|unlink|anonymous|untraceable|\u2014/i;

describe("wallets per middle coin", () => {
  const all = [...WALLETS.xmr, ...WALLETS.zec];
  it("links only to https sites, and lists no wallet without a checked site", () => {
    for (const w of all) {
      expect(w.url, w.name).toMatch(/^https:\/\//);
      if (w.audit) expect(w.audit.url).toMatch(/^https:\/\//);
    }
    expect(CAKE_URL).toBe("https://cakewallet.com");
    expect(WALLETS.zec.map((w) => [w.name, w.url])).toEqual([
      ["Zodl", "https://zodl.com"], ["Zingo!", "https://zingolabs.org"], ["Zkool", "https://hhanh00.github.io/zkool2/"], ["Keystone", "https://keyst.one"],
    ]);
  });
  it("keeps Cake Wallet out of the rows: it is the main button", () => {
    expect(all.some((w) => /cake/i.test(w.name))).toBe(false);
    expect(WALLETS.xmr.map((w) => w.name)).toEqual(["Feather", "Monero GUI", "Stack Wallet"]);
    expect(CAKE_LINE).toContain("XMR and ZEC");
  });
  it("names what the Keystone audit covers, with its auditor and date", () => {
    expect(all.filter((w) => w.audit).map((w) => w.id)).toEqual(["keystone"]);
    const k = WALLETS.zec.find((w) => w.id === "keystone")!;
    expect(k.name).toBe("Keystone");
    expect(k.line).toContain("Zodl");
    expect(k.audit).toMatchObject({ by: "Least Authority", date: "2025-03-20", tag: "Audited: Keystone Zcash support" });
  });
  it("has no wallet of ours, and no list for other coins", () => {
    expect(all.some((w) => /unpair/i.test(w.name))).toBe(false);
    expect(walletsFor("btc")).toEqual([]);
  });
  it("uses no banned word", () => {
    for (const w of all) expect(`${w.name} ${w.line} ${w.audit?.tag ?? ""} ${w.audit?.scope ?? ""}`, w.name).not.toMatch(BANNED);
    expect(CAKE_LINE).not.toMatch(BANNED);
  });
});
