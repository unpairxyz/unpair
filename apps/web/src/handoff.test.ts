import { describe, expect, it } from "vitest";
import { handoffUrl } from "./handoff";
import type { SavedLink } from "./links";
import { movedLinks } from "./links";

const old = (pathname = "/", search = "", hash = "") => ({ hostname: "xmr.unpair.xyz", pathname, search, hash });
const tok = (n: number) => `T${String(n).padStart(3, "0")}${"x".repeat(44)}`;
const saved = (n: number): SavedLink => ({ kind: "route", id: `id${n}`, token: tok(n), stage: 2, label: "BTC to XMR", at: 1 });

describe("the handoff page on the old host", () => {
  it("keeps the path and the query on the main host", () => {
    expect(handoffUrl(old("/", "?from=btc&to=xmr&amount=0.1"), [])).toBe("https://unpair.xyz/?from=btc&to=xmr&amount=0.1");
    expect(handoffUrl(old("/some/path", ""), [])).toBe("https://unpair.xyz/some/path");
    expect(handoffUrl(old("", ""), [])).toBe("https://unpair.xyz/");
  });
  it("adds the saved orders in #import= when the address has no # of its own", () => {
    const url = handoffUrl(old("/", "?from=btc"), [saved(1), saved(2)])!;
    expect(url.startsWith("https://unpair.xyz/?from=btc#import=")).toBe(true);
    // The main page reads them back the same way.
    expect(movedLinks(new URL(url).hash).map((l) => l.id)).toEqual(["id1", "id2"]);
  });
  it("keeps an order link's # as it is, and adds nothing to it", () => {
    expect(handoffUrl(old("/", "", "#route=SEALED_TOKEN"), [saved(1)])).toBe("https://unpair.xyz/#route=SEALED_TOKEN");
    expect(handoffUrl(old("/", "?x=1", "#order=abc"), [])).toBe("https://unpair.xyz/?x=1#order=abc");
  });
  it("treats a bare # as no # at all", () => {
    expect(handoffUrl(old("/", "", "#"), [])).toBe("https://unpair.xyz/");
    expect(handoffUrl(old("/", "", "#"), [saved(1)])).toMatch(/^https:\/\/unpair\.xyz\/#import=/);
  });
  it("does nothing on the main host, so it never loops", () => {
    expect(handoffUrl({ hostname: "unpair.xyz", pathname: "/", search: "", hash: "" }, [saved(1)])).toBeNull();
  });
});
