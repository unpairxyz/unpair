import { describe, expect, it } from "vitest";
import { RECOVERY_LINE, fromOldApp } from "./oldapp";

describe("links from the old Zcash app", () => {
  it("knows ?swap= and ?q= with a 32 hex id", () => {
    expect(fromOldApp("?swap=0123456789abcdef0123456789abcdef")).toBe(true);
    expect(fromOldApp("?q=0123456789abcdef0123456789abcdef&check=1")).toBe(true);
  });
  it("ignores other links", () => {
    expect(fromOldApp("")).toBe(false);
    expect(fromOldApp("?from=xmr&to=btc")).toBe(false);
    expect(fromOldApp("?q=short")).toBe(false);
    expect(fromOldApp("?swap=0123456789ABCDEF0123456789ABCDEF")).toBe(false);
  });
  it("names the wallets that can restore the file", () => {
    expect(RECOVERY_LINE).toMatch(/24 words/);
    expect(RECOVERY_LINE).toMatch(/Zingo!/);
    expect(RECOVERY_LINE).toMatch(/Zkool/);
  });
});
