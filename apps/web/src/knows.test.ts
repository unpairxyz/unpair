import { describe, expect, it } from "vitest";
import { knowsOf, makerName, seenBy, splitWord } from "./knows";

type R = Parameters<typeof knowsOf>[0];
const leg = (name: string, from: string, to: string, extra: object = {}) => ({ name, from, to, custody: "transit", ...extra });
const route = (legs: object[], whoSees: string[], splitKnowledge: boolean) => ({ legs, whoSees: [...whoSees, "This site: the pair."], splitKnowledge }) as unknown as R;
const ends = (r: R) => knowsOf(r)?.map((k) => [k.leg, k.operator, k.seesInput, k.seesOutput]);

describe("knowsOf", () => {
  it("one step: the company sees both ends", () => {
    expect(ends(route([leg("Godex", "btc", "xmr")], ["Godex: both addresses."], false))).toEqual([[0, "Godex", true, true]]);
  });
  it("an atomic maker sees the sending side only", () => {
    expect(ends(route([leg("eigenwallet", "btc", "xmr", { custody: "none", via: "a.b" })], ["Maker a.b: your BTC side."], true))).toEqual([[0, "Maker a.b", true, false]]);
  });
  it("two steps are split", () => {
    expect(ends(route([leg("1Click", "btc", "zec"), leg("Nanswap", "zec", "xmr", { via: "ChangeNOW" })], ["1Click: where your BTC comes from.", "Nanswap: your XMR address."], true)))
      .toEqual([[0, "1Click", true, false], [1, "Nanswap", false, true]]);
  });
  it("two steps at one company: each step has half, and the route says so in words", () => {
    const r = route([leg("1Click", "btc", "zec"), leg("1Click", "zec", "xmr")], ["1Click: a.", "1Click: b."], false);
    expect(ends(r)).toEqual([[0, "1Click", true, false], [1, "1Click", false, true]]);
    expect(splitWord(r)).toBe("Same company, both ends");
    expect(seenBy(r, "payout")).not.toMatch(/never/);
  });
  it("a step with a company behind it has two lines", () => {
    expect(ends(route([leg("Houdini Swap", "btc", "xmr", { via: "StealthEx" })], ["Houdini Swap: both.", "StealthEx: both."], false)))
      .toEqual([[0, "Houdini Swap", true, true], [0, "StealthEx", true, true]]);
    expect(ends(route([leg("Trocador", "btc", "ltc", { via: "Godex" }), leg("1Click", "ltc", "xmr")], ["Trocador: a.", "Godex: b.", "1Click: c."], true)))
      .toEqual([[0, "Trocador", true, false], [0, "Godex", true, false], [1, "1Click", false, true]]);
  });
  it("gives nothing when the lines do not fit the steps", () => {
    expect(knowsOf(route([leg("A", "btc", "zec"), leg("B", "zec", "xmr")], ["A: x."], true))).toBeNull();
    expect(knowsOf(route([leg("A", "btc", "zec"), leg("B", "zec", "xmr")], ["A: x.", "C: y."], true))).toBeNull();
    expect(knowsOf(route([leg("A", "btc", "xmr")], ["A: x."], true))).toBeNull();
  });
});

describe("seenBy", () => {
  const r = route([leg("1Click", "btc", "zec"), leg("Nanswap", "zec", "xmr", { via: "ChangeNOW" })], ["1Click: a.", "Nanswap: b."], true);
  it("says who gets an address, and who never gets it", () => {
    expect(seenBy(r, "payout")).toBe("Nanswap via ChangeNOW gets it. This site passes it on and keeps no copy. 1Click never gets it.");
    expect(seenBy(r, "refund", "btc")).toBe("1Click gets it. This site passes it on and keeps no copy. Nanswap via ChangeNOW never gets it.");
  });
  it("makes no promise for the wallet between steps", () => {
    expect(seenBy(r, "hold", "zec")).toBe("1Click gets it. This site passes it on and keeps no copy.");
  });
});

describe("makerName", () => {
  it("adds the last 6 characters when two makers share a name", () => {
    const a = { via: "x.y", routeId: "1", peer: "abcdefghij" };
    expect(makerName(a, [a, { via: "x.y" }])).toBe("x.y …efghij");
    expect(makerName(a, [a])).toBe("x.y");
  });
});
