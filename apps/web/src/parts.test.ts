import { describe, expect, it } from "vitest";
import type { RouteOrderView } from "./api";
import { amountOk, overSent, dayTime, isParts, moveNote, partRows, priceLine, reminderText, siteOf } from "./parts";

const held = (over: Partial<NonNullable<RouteOrderView["held"]>> = {}): RouteOrderView["held"] => ({
  asset: "xmr", amount: "0.37", at: "2026-12-03T14:05:00.000Z", sure: true, thenUsd: 400, nowUsd: 380, ...over,
});

describe("priceLine", () => {
  it("says what the coins were worth when they arrived, and now", () => {
    expect(priceLine(held())).toBe("Your 0.37 XMR was $148 when it arrived. It is $141 now.");
    expect(priceLine(held({ amount: "2.5", thenUsd: 400, nowUsd: 410 }))).toBe("Your 2.5 XMR was $1,000 when it arrived. It is $1,025 now.");
  });
  it("gives the time instead of 'when it arrived' when that is not known", () => {
    expect(priceLine(held({ sure: false }))).toBe(`Your 0.37 XMR was $148 on ${dayTime("2026-12-03T14:05:00.000Z")}. It is $141 now.`);
  });
  it("gives only the price now when the price then is not known", () => {
    expect(priceLine(held({ sure: false, thenUsd: null }))).toBe("Your 0.37 XMR is $141 now.");
  });
  it("says nothing without a price now or an amount", () => {
    expect(priceLine(held({ nowUsd: null }))).toBeNull();
    expect(priceLine(held({ amount: "" }))).toBeNull();
    expect(priceLine(null)).toBeNull();
  });
  it("never gives advice", () => {
    expect(priceLine(held())).not.toMatch(/wait|should|better|hours|round|link/i);
  });
});

describe("moveNote", () => {
  it("is only for people who sent a stablecoin", () => {
    expect(moveNote("usdt-tron", "xmr")).toBe("The XMR price moves while you wait.");
    expect(moveNote("usdc-eth", "xmr")).not.toBeNull();
    expect(moveNote("btc", "xmr")).toBeNull();
  });
});

describe("the companies of a route", () => {
  const legs = [
    { provider: "exolix", name: "Exolix", order: { providerOrderId: "ex-1", trackUrl: "https://exolix.com/t/ex-1" } },
    { provider: "wizardswap", name: "WizardSwap", order: null },
  ] as unknown as RouteOrderView["legs"];
  it("gives each part its name, order id and a place to ask", () => {
    expect(partRows({ legs }, { wizardswap: "https://www.wizardswap.io" })).toEqual([
      { n: 1, name: "Exolix", orderId: "ex-1", site: "https://exolix.com/transaction/ex-1" },
      { n: 2, name: "WizardSwap", site: "https://www.wizardswap.io" },
    ]);
  });
  it("takes a company's site from its terms link, https only", () => {
    expect(siteOf("https://exolix.com/terms")).toBe("https://exolix.com");
    expect(siteOf("http://x.test/terms")).toBeUndefined();
    expect(siteOf("not a link")).toBeUndefined();
    expect(siteOf(undefined)).toBeUndefined();
  });
  it("writes a reminder file with the link, each part, and a privacy line", () => {
    const text = reminderText({ link: "https://unpair.xyz/#route=TOKEN", from: "btc", to: "usdt-tron", rows: partRows({ legs }, {}), waiting: true, now: new Date("2026-12-05T10:00:00Z") });
    expect(text).toContain("Unpair: swap in 2 parts, BTC to USDT");
    expect(text).toContain("https://unpair.xyz/#route=TOKEN");
    expect(text).toContain("Part 1: Exolix. Order id: ex-1. https://exolix.com/transaction/ex-1");
    expect(text).toContain("Part 2: WizardSwap. Not started yet.");
    expect(text).toContain("Keep this file private.");
    expect(text).toContain("Saved 2026-12-05.");
    expect(text).not.toMatch(/\u2014|@/);
  });  it("names the middle coin's wallet in the reminder", () => {
    const base = { link: "https://unpair.xyz/#route=TOKEN", from: "btc", to: "usdt-tron", rows: partRows({ legs }, {}), waiting: false, now: new Date("2026-12-05T10:00:00Z") };
    expect(reminderText({ ...base, middle: "zec" })).toContain("Part 1 pays your own Zcash wallet.");
    expect(reminderText({ ...base, middle: "xmr" })).toContain("Part 1 pays your own Monero wallet.");
    // The link host does not change in this run.
    expect(reminderText({ ...base, middle: "zec" })).toContain("https://unpair.xyz/#route=TOKEN");
  });
  it("names the new address in the reminder when BTC goes to BTC", () => {
    const base = { link: "https://unpair.xyz/#route=TOKEN", rows: partRows({ legs }, {}), waiting: false, now: new Date("2026-12-05T10:00:00Z"), middle: "xmr" };
    const text = reminderText({ ...base, from: "btc", to: "btc" });
    expect(text).toContain("Unpair: swap in 2 parts, BTC to BTC");
    expect(text).toContain("Part 2 pays the new BTC address you gave. Do not use that address for other payments.");
    expect(reminderText({ ...base, from: "btc", to: "eth" })).not.toContain("address you gave");
  });
  it("puts the picked time in the reminder only when there is one", () => {
    const base = { link: "https://unpair.xyz/#route=TOKEN", from: "btc", to: "usdt-tron", rows: partRows({ legs }, {}), waiting: false, now: new Date("2026-12-05T10:00:00Z") };
    const at = new Date("2026-12-09T14:05:00Z");
    expect(reminderText({ ...base, at })).toContain(`The time you picked for part 2: ${dayTime(at.toISOString())}.`);
    expect(reminderText(base)).not.toContain("The time you picked");
  });
});

describe("the part 2 amount", () => {
  it("is the user's own number", () => {
    expect(amountOk("0.3")).toBe(true);
    expect(amountOk(".5")).toBe(true);
    expect(amountOk("")).toBe(false);
    expect(amountOk("0")).toBe(false);
    expect(amountOk("1.2.3")).toBe(false);
  });
  it("sees an amount over what part 1 sent", () => {
    expect(overSent("3.7", "0.3712")).toBe(true);
    expect(overSent("0.3712", "0.3712")).toBe(false);
    expect(overSent("0.2", "0.3712")).toBe(false);
    expect(overSent("3.7", undefined)).toBe(false);
  });
  it("knows the 2 parts route", () => {
    expect(isParts({ kind: "R2" })).toBe(true);
    expect(isParts({ kind: "R4" })).toBe(false);
  });
});
