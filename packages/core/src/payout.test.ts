import { describe, expect, it } from "vitest";
import { samePayout } from "./payout.js";

describe("samePayout", () => {
  const XMR = `4${"A".repeat(94)}`;
  it("passes the same address, with spaces at the ends", () => {
    expect(samePayout(XMR, XMR)).toBe(true);
    expect(samePayout(` ${XMR}\n`, XMR)).toBe(true);
  });
  it("lets only an EVM address change its letter case", () => {
    expect(samePayout("0xABC", "0xabc")).toBe(true);
    expect(samePayout(XMR.toLowerCase(), XMR)).toBe(false);
  });
  it("stops another address, a missing one and an empty one", () => {
    expect(samePayout(`4${"B".repeat(94)}`, XMR)).toBe(false);
    expect(samePayout(undefined, XMR)).toBe(false);
    expect(samePayout(42, XMR)).toBe(false);
    expect(samePayout("", "")).toBe(false);
  });
});
