import { describe, expect, it } from "vitest";
import { PAYOUT_CHANGED, changePaysYou, orderPaysYou, routePaysYou } from "./payout";

const XMR = `4${"A".repeat(94)}`;
const XMR2 = `4${"B".repeat(94)}`;
const BTC = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";
const EVM = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
const leg = (payTo: "user" | "held" | "next", to: string, payoutAddress: string | null) =>
  ({ payTo, to, order: payoutAddress === null ? null : { payoutAddress } });

describe("PAYOUT_CHANGED", () => {
  it("tells the user to send nothing and get a new price", () => {
    expect(PAYOUT_CHANGED).toBe("The company sent back a different payout address. Do not send anything. Get a new price.");
    expect(PAYOUT_CHANGED).not.toMatch(/—/);
  });
});

describe("orderPaysYou", () => {
  it("passes the address the user typed", () => {
    expect(orderPaysYou({ payoutAddress: XMR }, XMR)).toBe(true);
    expect(orderPaysYou({ payoutAddress: ` ${XMR} ` }, XMR)).toBe(true);
  });
  it("lets an EVM address come back in another letter case", () => {
    expect(orderPaysYou({ payoutAddress: EVM.toLowerCase() }, EVM)).toBe(true);
  });
  it("stops a different address, a missing one, or no order", () => {
    expect(orderPaysYou({ payoutAddress: XMR2 }, XMR)).toBe(false);
    expect(orderPaysYou({ payoutAddress: BTC.toUpperCase() }, BTC)).toBe(false);
    expect(orderPaysYou({ payoutAddress: "" }, XMR)).toBe(false);
    expect(orderPaysYou({ payoutAddress: undefined as unknown as string }, XMR)).toBe(false);
    expect(orderPaysYou(null, XMR)).toBe(false);
    expect(orderPaysYou({ payoutAddress: "" }, "")).toBe(false);
  });
});

describe("routePaysYou", () => {
  it("passes a route that pays the typed addresses", () => {
    expect(routePaysYou([leg("next", "eth", "deposit-of-step-2"), leg("user", "xmr", XMR)], XMR, {})).toBe(true);
    expect(routePaysYou([leg("held", "xmr", XMR2), leg("user", "btc", null)], BTC, { xmr: XMR2 })).toBe(true);
  });
  it("stops a last step that pays another address", () => {
    expect(routePaysYou([leg("next", "eth", "x"), leg("user", "xmr", XMR2)], XMR, {})).toBe(false);
  });
  it("stops a step that pays another wallet than the user's own", () => {
    expect(routePaysYou([leg("held", "xmr", XMR), leg("user", "btc", null)], BTC, { xmr: XMR2 })).toBe(false);
    expect(routePaysYou([leg("held", "xmr", XMR), leg("user", "btc", null)], BTC, {})).toBe(false);
  });
});

describe("changePaysYou", () => {
  it("checks the steps that pay the changed address", () => {
    const legs = [leg("held", "xmr", XMR), leg("user", "btc", BTC)];
    expect(changePaysYou(legs, "payout", BTC)).toBe(true);
    expect(changePaysYou(legs, "payout", "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh")).toBe(false);
    expect(changePaysYou(legs, "hold:xmr", XMR)).toBe(true);
    expect(changePaysYou(legs, "hold:xmr", XMR2)).toBe(false);
  });
  it("does not check a refund or a memo, or a step with no order yet", () => {
    const legs = [leg("held", "xmr", XMR), leg("user", "btc", null)];
    expect(changePaysYou(legs, "refund:btc", "anything")).toBe(true);
    expect(changePaysYou(legs, "memo", "123")).toBe(true);
    expect(changePaysYou(legs, "payout", BTC)).toBe(true);
  });
});
