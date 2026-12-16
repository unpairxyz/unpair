import { describe, expect, it } from "vitest";
import { checkTip, checkUrl } from "./checkon";

describe("checkUrl", () => {
  it("builds the page from the order id, with the id made safe", () => {
    expect(checkUrl("exolix", "ex-1")).toBe("https://exolix.com/transaction/ex-1");
    expect(checkUrl("changenow", "3a2360771439a3")).toBe("https://changenow.io/exchange/txs/3a2360771439a3");
    expect(checkUrl("wizardswap", "w 1")).toBe("https://www.wizardswap.io/id=w%201");
    expect(checkUrl("beluga", "N-fKOUCIhMkd")).toBe("https://beluga.to/#o=N-fKOUCIhMkd");
    expect(checkUrl("exolix", undefined)).toBeUndefined();
  });
  it("uses the link the company sent only on its own site", () => {
    expect(checkUrl("nanswap", "n1", "https://nanswap.com/transaction/n1")).toBe("https://nanswap.com/transaction/n1");
    expect(checkUrl("nanswap", "n1", "https://nanswap.com.evil.test/n1")).toBeUndefined();
    expect(checkUrl("nanswap", "n1", "javascript:alert(1)")).toBeUndefined();
    expect(checkUrl("nanswap", "n1")).toBeUndefined();
    expect(checkUrl("lifi", "x", "https://scan.li.fi/tx/0xabc")).toBe("https://scan.li.fi/tx/0xabc");
  });
  it("gives no link without a checked pattern", () => {
    for (const p of ["trocador", "godex", "houdini", "oneclick", "relay", "eigenwallet"]) expect(checkUrl(p, "id-1", "https://example.test/id-1")).toBeUndefined();
  });
  it("says that the company sees the IP, in one line", () => {
    expect(checkTip("Exolix")).toBe("Opens Exolix's site. It sees your IP.");
  });
});
