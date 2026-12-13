import { describe, expect, it } from "vitest";
import { asset, fromAtomic, toAtomic } from "./assets.js";
import { FACTS, FACTS_REVIEWED_AT, FACTS_STALE_DAYS, ageDays, factsStale, recentBadFill, staleSources, tierOf, type RouteFacts } from "./facts.js";
import { FEE_POLICY } from "./fee.js";
import { isSplit, legsOf, seesBothEnds, whoSees } from "./knowledge.js";
import { OWNERSHIP_EDGES, backendOf, ownershipEvidence, reachOf, sameBackend } from "./ownership.js";
import type { Quote } from "./quote.js";
import { accepted, terms } from "./quote.js";
import { buildReference, fixedReference, median, pairNoisePct, pairWeak, ratesOf, type PriceSample } from "./reference.js";
import { DEFAULT_PROFILE, PICK_REASONS, costPct, pickRoute, rank, trustScore } from "./score.js";

const NOW = Date.parse("2026-12-03T10:00:00Z");

const q = (provider: Quote["provider"], amountOut: string, eta: number | null, over: Partial<Quote> = {}): Quote => ({
  routeId: provider, provider, from: asset("btc"), to: asset("xmr"), amountIn: "0.1", amountOut,
  etaMinutes: eta, ref: {}, facts: FACTS[provider], notes: [],
  sourceEndpoint: "GET https://example.test/rate", fetchedAt: "2026-12-03T09:59:59.000Z", rateType: "float",
  ...over,
});

describe("atomic units", () => {
  it("round trips", () => {
    expect(toAtomic("1.5", 8)).toBe("150000000");
    expect(toAtomic("0.000001", 6)).toBe("1");
    expect(toAtomic("10", 12)).toBe("10000000000000");
    expect(fromAtomic("150000000", 8)).toBe("1.5");
    expect(fromAtomic("1", 6)).toBe("0.000001");
    expect(fromAtomic("10000000000000", 12)).toBe("10");
  });
  it("truncates extra decimals instead of rounding up", () => {
    expect(toAtomic("0.123456789", 6)).toBe("123456");
  });
});

describe("cost against the reference", () => {
  it("is the percent below fair output", () => {
    const c = costPct(q("houdini", "13.0", null), { btc: 80000, xmr: 600 });
    expect(c).toBeCloseTo(2.5, 5);
  });
  it("is null without a reference", () => {
    expect(costPct(q("houdini", "13.0", null), { btc: 80000 })).toBeNull();
  });
});

describe("reference price", () => {
  const at = new Date(NOW - 10_000).toISOString();
  const s = (venue: string, price: number, when = at): PriceSample => ({ key: "xmr", venue, market: "XMR/USD", price, at: when, url: `https://${venue}.test` });
  it("is the median of fresh venues with min, max and count", () => {
    const r = buildReference([s("Kraken", 342), s("Bitfinex", 342.2), s("HTX", 351.8), s("WhiteBIT", 342.2), s("Hyperliquid", 343.8)], NOW);
    const x = r.prices.xmr!;
    expect(x.median).toBe(342.2);
    expect(x.min).toBe(342);
    expect(x.max).toBe(351.8);
    expect(x.count).toBe(5);
    expect(x.weak).toBe(false);
    expect(x.sources.map((v) => v.venue)).toContain("HTX");
  });
  it("drops stale sources and KuCoin, and says why", () => {
    const old = new Date(NOW - 6 * 60_000).toISOString();
    const r = buildReference([s("Kraken", 342), s("Bitfinex", 340, old), s("KuCoin", 411.86)], NOW);
    const x = r.prices.xmr!;
    expect(x.count).toBe(1);
    expect(x.weak).toBe(true);
    expect(x.dropped).toEqual([
      { venue: "Bitfinex", market: "XMR/USD", reason: "older than 5 minutes" },
      { venue: "KuCoin", market: "XMR/USD", reason: "never used" },
    ]);
  });
  it("takes one price per venue", () => {
    const r = buildReference([s("Bitfinex", 342), s("Bitfinex", 343), s("Kraken", 344), s("WhiteBIT", 345)], NOW);
    expect(r.prices.xmr!.count).toBe(3);
  });
  it("gives a median for even counts, and the pair noise never under the floor", () => {
    expect(median([1, 3, 2, 4])).toBe(2.5);
    const r = fixedReference({ btc: 80000, xmr: 600 }, NOW);
    expect(ratesOf(r)).toEqual({ btc: 80000, xmr: 600 });
    expect(pairNoisePct(r, "btc", "xmr")).toBe(0.3);
    expect(pairNoisePct(r, "btc", "zec")).toBeNull();
  });
  it("gives no noise, so no quarantine, when a side has fewer than 3 venues", () => {
    const at = new Date(NOW).toISOString();
    const one = buildReference([
      { key: "btc", venue: "Kraken", market: "BTC/USD", price: 80000, at, url: "" },
      { key: "btc", venue: "Bitfinex", market: "BTC/USD", price: 80010, at, url: "" },
      { key: "btc", venue: "HTX", market: "BTC/USDT", price: 79990, at, url: "" },
      { key: "xmr", venue: "Kraken", market: "XMR/USD", price: 600, at, url: "" },
    ], NOW);
    expect(one.prices.xmr?.weak).toBe(true);
    expect(pairWeak(one, "btc", "xmr")).toBe(true);
    expect(pairNoisePct(one, "btc", "xmr")).toBeNull();
    const r = rank([q("exolix", "13.5", 5)], { reference: one, now: NOW });
    expect(r.quotes[0]?.quarantine).toBeUndefined();
  });
});

describe("facts", () => {
  it("every provider has a tier, a read date and dated sources", () => {
    for (const f of Object.values(FACTS)) {
      expect(["T1", "T2", "T3"]).toContain(f.tier);
      expect(f.factsReadAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(f.sources.length).toBeGreaterThan(0);
      for (const s of f.sources) {
        expect(s.url).toMatch(/^https:\/\//);
        expect(s.readAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(s.readAt >= f.factsReadAt).toBe(true);
      }
      expect(f.income.length).toBeGreaterThan(0);
    }
  });
  /**
   * Blocks we could not read again at FACTS_REVIEWED_AT, with the reason. The page keeps the old-terms tag on them.
   * Keep this list short: each entry is work for a person with a browser.
   */
  const NOT_READABLE: Partial<Record<RouteFacts["provider"], string>> = {
    godex: "godex.io answers 403 to every automated read (2026-12-09). Read its terms and AML policy in a browser.",
  };
  it("factsReadAt is the oldest read of its sources, so the old-terms tag always has a source to show", () => {
    for (const f of Object.values(FACTS)) {
      expect(f.factsReadAt, f.provider).toBe(f.sources.map((s) => s.readAt).sort()[0]);
    }
  });
  it(`every block was read within ${FACTS_STALE_DAYS} days of FACTS_REVIEWED_AT (read the sources again before a release)`, () => {
    // Compared with a fixed day, not with the clock, so the test does not fail on a random day.
    // When FACTS_REVIEWED_AT moves to a new release day, any block not read again makes this test fail.
    const reviewed = Date.parse(`${FACTS_REVIEWED_AT}T00:00:00Z`);
    for (const f of Object.values(FACTS)) {
      if (NOT_READABLE[f.provider]) {
        // Its tag stays on until a person reads the pages. Remove the entry once the block is read again.
        expect(ageDays(f.factsReadAt, reviewed), `${f.provider} was read again: remove it from NOT_READABLE`).toBeGreaterThan(FACTS_STALE_DAYS);
        continue;
      }
      expect(ageDays(f.factsReadAt, reviewed), `${f.provider}: facts read ${f.factsReadAt}, read them again`).toBeLessThanOrEqual(FACTS_STALE_DAYS);
      expect(f.factsReadAt <= FACTS_REVIEWED_AT, `${f.provider}: read after FACTS_REVIEWED_AT`).toBe(true);
    }
  });
  it("go stale after 30 days", () => {
    expect(factsStale({ factsReadAt: "2026-11-03" }, NOW)).toBe(false);
    expect(factsStale({ factsReadAt: "2026-11-02" }, NOW)).toBe(true);
    expect(staleSources({ sources: [{ about: "a", url: "https://a", readAt: "2026-10-01" }, { about: "b", url: "https://b", readAt: "2026-12-01" }] }, NOW).map((s) => s.about)).toEqual(["a"]);
  });
  it("tier T1 needs a test swap within 30 days, and an open freeze makes T3", () => {
    const base = { tier: "T1" as const, incidents: [] };
    expect(tierOf({ ...base, testSwapAt: "2026-11-20" }, NOW)).toBe("T1");
    expect(tierOf({ ...base, testSwapAt: "2026-10-01" }, NOW)).toBe("T2");
    expect(tierOf(base, NOW)).toBe("T2");
    expect(tierOf({ ...base, testSwapAt: "2026-11-20", incidents: [{ kind: "freeze", at: "2026-11-01", note: "x", url: "https://x", resolved: false }] }, NOW)).toBe("T3");
  });
  it("a bad fill counts for 30 days", () => {
    const inc = (at: string) => ({ incidents: [{ kind: "bad_fill" as const, at, note: "paid 3% less", url: "https://x", resolved: true }] });
    expect(recentBadFill(inc("2026-11-10"), NOW)).toBeDefined();
    expect(recentBadFill(inc("2026-10-01"), NOW)).toBeUndefined();
  });
  it("names that share a backend map to one id", () => {
    expect(backendOf("Nanswap")).toBe("changenow");
    expect(backendOf("ChangeNOW")).toBe("changenow");
    expect(backendOf("Swapgate")).toBe(backendOf("Quickex"));
    expect(backendOf("StealthEX")).toBe("stealthex");
  });
});

describe("who sees what", () => {
  it("one exchange sees both ends", () => {
    expect(isSplit(q("exolix", "1", 10))).toBe(false);
    expect(whoSees(q("exolix", "1", 10))[0]).toBe("Exolix: both addresses, the amounts and the time.");
  });
  it("an atomic maker does not see the wallet you sweep to", () => {
    const e = q("eigenwallet", "1", 45, { via: "maker.example" });
    expect(isSplit(e)).toBe(true);
    expect(whoSees(e)[0]).toMatch(/^Maker maker\.example: .*Not the wallet you sweep it to\.$/);
  });
  it("an aggregator and its exchange each get a line; a shared backend is one operator", () => {
    expect(legsOf(q("houdini", "1", 10, { via: "StealthEX" })).map((l) => l.operator)).toEqual(["Houdini Swap", "StealthEX"]);
    expect(legsOf(q("nanswap", "1", 10, { via: "ChangeNOW" }))).toHaveLength(1);
    expect(whoSees(q("houdini", "1", 10))[0]).toContain("IP address, browser identity and time zone");
  });
  it("two operators with one backend on both ends are not split", () => {
    const legs = [
      { operator: "ChangeNOW", backend: "changenow", seesInput: true, seesOutput: false, sees: "x" },
      { operator: "Nanswap", backend: "changenow", seesInput: false, seesOutput: true, sees: "y" },
    ];
    expect(seesBothEnds(legs)).toEqual(["changenow"]);
    expect(isSplit(q("exolix", "1", 10, { legs }))).toBe(false);
    expect(isSplit(q("exolix", "1", 10, { legs: [legs[0]!, { ...legs[1]!, backend: "other" }] }))).toBe(true);
  });
});

describe("ownership map", () => {
  it("same-backend groups are transitive, with evidence and a date on every edge", () => {
    expect(backendOf("HiddenSwap")).toBe("changenow");
    expect(sameBackend("Nanswap", "HiddenSwap")).toBe(true);
    expect(sameBackend("Swapgate", "Quickex")).toBe(true);
    expect(sameBackend("Exolix", "Godex")).toBe(false);
    for (const e of OWNERSHIP_EDGES) {
      expect(e.evidence.length).toBeGreaterThan(10);
      expect(e.url).toMatch(/^https:\/\//);
      expect(e.readAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
  it("an aggregator may share a backend with the exchanges it routes to, not across them", () => {
    expect(sameBackend("Houdini Swap", "ChangeNOW")).toBe(true);
    expect(sameBackend("houdini", "Nanswap")).toBe(true);
    expect(sameBackend("Trocador", "Exolix")).toBe(true);
    // Both may hand the trade to ChangeNOW.
    expect(sameBackend("Trocador", "Houdini")).toBe(true);
    // routes_to is not transitive: ChangeNOW does not route to StealthEX.
    expect(sameBackend("ChangeNOW", "StealthEX")).toBe(false);
    expect(reachOf("houdini").has("stealthex")).toBe(true);
    expect(sameBackend("1Click", "oneclick")).toBe(true);
    expect(sameBackend("1Click", "ChangeNOW")).toBe(false);
  });
  it("gives the edges behind a tie", () => {
    expect(ownershipEvidence("Houdini", "Nanswap").some((e) => e.a === "nanswap" && e.kind === "same")).toBe(true);
    expect(ownershipEvidence("Houdini", "Nanswap").some((e) => e.a === "houdini" && e.b === "changenow")).toBe(true);
    expect(ownershipEvidence("Exolix", "Godex")).toEqual([]);
  });
  it("ties Beluga to Hyperliquid only", () => {
    expect(sameBackend("Beluga", "Hyperliquid")).toBe(true);
    expect(sameBackend("beluga.to", "Beluga")).toBe(true);
    expect(sameBackend("Beluga", "ChangeNOW")).toBe(false);
    expect(sameBackend("Beluga", "1Click")).toBe(false);
    expect(ownershipEvidence("Beluga", "Hyperliquid")[0]?.url).toBe("https://beluga.to/docs/exchange");
  });
  it("a two-leg route through an aggregator and its exchange is not split", () => {
    const legs = [
      { operator: "Houdini Swap", backend: "houdini", seesInput: true, seesOutput: false, sees: "x" },
      { operator: "ChangeNOW", backend: "changenow", seesInput: false, seesOutput: true, sees: "y" },
    ];
    expect(isSplit(q("exolix", "1", 10, { legs }))).toBe(false);
    const apart = [legs[0]!, { operator: "1Click", backend: "oneclick", seesInput: false, seesOutput: true, sees: "y" }];
    expect(isSplit(q("exolix", "1", 10, { legs: apart }))).toBe(true);
  });
});

describe("Beluga facts", () => {
  it("is a new, external service of tier T2, not above Exolix on trust, and pays us nothing", () => {
    const f = FACTS.beluga;
    expect(f).toMatchObject({ execution: "external", tier: "T2", sinceYear: 2026, income: "none" });
    expect(f.tierNote).toMatch(/^New service since November 2026\. Operator not named\. Holds your coins for minutes\./);
    // Both pass the trade to another party (Exolix's AML policy, 2026-12-09), so they can tie.
    expect(trustScore(q("beluga", "1", null))).toBeLessThanOrEqual(trustScore(q("exolix", "1", null)));
    expect(isSplit(q("beluga", "1", null))).toBe(false);
    expect(rank([q("beluga", "1", null)], { now: NOW }).quotes[0]?.badges).toContain("New service");
  });
});

describe("facts say only what their sources show", () => {
  it("eigenwallet: no loss by makers, a user's own report of one", () => {
    expect(FACTS.eigenwallet.tierNote).not.toMatch(/cost makers/);
    expect(FACTS.eigenwallet.tierNote).toMatch(/A user in issue 1257 says/);
  });
  it("Houdini: the VPN ban is about country blocks", () => {
    expect(FACTS.houdini.geoNote).toMatch(/VPN, Tor or a proxy used to get around country blocks/);
  });
});

describe("1Click facts", () => {
  it("adds no fee, pays us nothing, and keeps the benchmark term as a source", () => {
    const f = FACTS.oneclick;
    expect(f.income).toBe("none");
    expect("noBenchmark" in f).toBe(false);
    expect(f.sources.some((s) => /s\.4\.1\(b\).*permission/.test(s.about))).toBe(true);
    expect(f.sources.some((s) => /s\.4\.1\(h\)/.test(s.about))).toBe(true);
    expect(tierOf(f, NOW)).toBe("T2");
  });
  it("compares 1Click in a pick reason like any other company", () => {
    const ref = fixedReference({ btc: 80000, zec: 600 }, NOW);
    const z = (provider: Quote["provider"], out: string, over: Partial<Quote> = {}) => q(provider, out, 10, { to: asset("zec"), ...over });
    const r = rank([z("oneclick", "13.09"), z("eigenwallet", "13.05", { routeId: "eigenwallet:a", via: "m" })], { profile: "cheapest", reference: ref, now: NOW });
    expect(r.pick?.routeId).toBe("eigenwallet:a");
    expect(r.pick?.reason).toBe(PICK_REASONS.switch);
  });
});

describe("ranking", () => {
  const ref = fixedReference({ btc: 80000, xmr: 600 }, NOW);
  // fair output for 0.1 BTC is 13.333 XMR
  const quotes = [q("houdini", "13.09", 10), q("exolix", "12.87", 5), q("eigenwallet", "12.99", 45, { routeId: "eigenwallet:a", via: "m" })];
  const ids = (r: { quotes: Quote[] }) => r.quotes.map((x) => x.routeId);
  it("defaults to the split profile", () => {
    expect(DEFAULT_PROFILE).toBe("split");
    const r = rank(quotes, { reference: ref, now: NOW });
    expect(r.pick?.routeId).toBe("eigenwallet:a");
    expect(r.quotes[0]?.pick).toBe(true);
  });
  it("cheapest picks the best price and keeps price order", () => {
    const r = rank(quotes, { profile: "cheapest", reference: ref, now: NOW });
    expect(r.pick?.routeId).toBe("houdini");
    expect(ids(r)).toEqual(["houdini", "eigenwallet:a", "exolix"]);
  });
  it("cheapest switches to a split route within 0.5 points, not beyond", () => {
    const near = [q("houdini", "13.09", 10), q("eigenwallet", "13.05", 45, { routeId: "eigenwallet:a", via: "m" })];
    expect(rank(near, { profile: "cheapest", reference: ref, now: NOW }).pick?.routeId).toBe("eigenwallet:a");
    const far = [q("houdini", "13.09", 10), q("eigenwallet", "12.99", 45, { routeId: "eigenwallet:a", via: "m" })];
    expect(rank(far, { profile: "cheapest", reference: ref, now: NOW }).pick?.routeId).toBe("houdini");
  });
  it("split falls back to the cheapest when no route splits", () => {
    const r = rank([q("houdini", "13.09", 10), q("exolix", "12.87", 5)], { reference: ref, now: NOW });
    expect(r.pick?.routeId).toBe("houdini");
    expect(r.pick?.reason).toMatch(/^No route here splits/);
  });
  it("speed sorts by eta after the pick", () => {
    const r = rank(quotes, { priority: "speed", profile: "cheapest", reference: ref, now: NOW });
    expect(ids(r)).toEqual(["houdini", "exolix", "eigenwallet:a"]);
  });
  it("trust puts the route with no custodian high", () => {
    expect(trustScore(q("eigenwallet", "1", null))).toBeGreaterThan(trustScore(q("houdini", "1", null)));
    expect(trustScore(q("eigenwallet", "1", null))).toBeGreaterThan(trustScore(q("exolix", "1", null)));
  });
  it("never ranks higher because a route pays us", () => {
    const pays: RouteFacts = { ...FACTS.exolix, income: "Exolix pays us 1%." };
    const a = rank([q("houdini", "13.09", 10), q("exolix", "12.87", 5, { facts: pays })], { profile: "cheapest", reference: ref, now: NOW });
    const b = rank([q("houdini", "13.09", 10), q("exolix", "12.87", 5)], { profile: "cheapest", reference: ref, now: NOW });
    expect(ids(a)).toEqual(ids(b));
    expect(a.pick).toEqual(b.pick);
    expect(a.quotes.find((x) => x.provider === "exolix")?.ourIncome).toBe("Exolix pays us 1%.");
  });
  it("fills provenance on every quote: fee 0, income, who sees, tier, badges", () => {
    for (const x of rank(quotes, { reference: ref, now: NOW }).quotes) {
      expect(x.ourFee).toBe(0);
      expect(x.ourIncome).toBe(x.facts.income);
      expect(x.whoSees?.length).toBeGreaterThan(1);
      expect(x.tier).toBe("T2");
      expect(x.badges).toContain("Not reviewed by us yet");
      expect(x.costPct).toBeTypeOf("number");
    }
  });
});

describe("quarantine", () => {
  const ref = fixedReference({ btc: 80000, xmr: 600 }, NOW);
  it("shows a quote far above the market but never picks it", () => {
    const r = rank([q("exolix", "13.5", 5), q("houdini", "13.09", 10)], { profile: "cheapest", reference: ref, now: NOW });
    const ex = r.quotes.find((x) => x.provider === "exolix")!;
    expect(ex.quarantine).toMatch(/more than the market price/);
    expect(ex.badges).toEqual(expect.arrayContaining(["Not picked for you", "May reprice at deposit"]));
    expect(r.pick?.routeId).toBe("houdini");
  });
  it("a quote above the market inside the noise is fine", () => {
    // 13.36 is 0.2% above fair, under the 0.3% floor
    const r = rank([q("exolix", "13.36", 5)], { profile: "cheapest", reference: ref, now: NOW });
    expect(r.quotes[0]?.quarantine).toBeUndefined();
    expect(r.pick?.routeId).toBe("exolix");
  });
  it("a provider with a recent bad fill is never picked", () => {
    const bad: RouteFacts = { ...FACTS.houdini, incidents: [{ kind: "bad_fill", at: "2026-11-25", note: "paid 3% under quote", url: "https://x", resolved: true }] };
    const r = rank([q("houdini", "13.09", 10, { facts: bad }), q("exolix", "12.87", 5)], { profile: "cheapest", reference: ref, now: NOW });
    expect(r.pick?.routeId).toBe("exolix");
    expect(r.quotes.find((x) => x.provider === "houdini")?.quarantine).toMatch(/^Bad fill on 2026-11-25/);
  });
  it("picks nothing when every route is quarantined or T3", () => {
    const t3: RouteFacts = { ...FACTS.exolix, tier: "T3" };
    expect(pickRoute(rank([q("exolix", "12.87", 5, { facts: t3 })], { reference: ref, now: NOW }).quotes, "cheapest")).toBeNull();
  });
});

describe("fee policy", () => {
  it("is 0 now and states the limit after", () => {
    expect(FEE_POLICY.ourFeePct).toBe(0);
    expect(FEE_POLICY.text).toBe("Unpair adds 0% until 2027-06-30. After that, at most 0.3%.");
  });
});

describe("accepted sentences", () => {
  it("names the data Houdini requires and the lack of a company for eigenwallet", () => {
    expect(accepted(q("houdini", "1", null)).join(" ")).toContain("IP address, browser identity, time zone");
    expect(accepted(q("eigenwallet", "1", null))[0]).toMatch(/No company can hold/);
  });
});

describe("short terms", () => {
  it("cover every accepted sentence's subject in fewer, shorter lines", () => {
    for (const p of ["houdini", "changenow", "eigenwallet", "exolix", "godex", "trocador", "nanswap", "wizardswap", "oneclick", "beluga", "relay", "lifi"] as const) {
      const list = terms(q(p, "1", 10));
      expect(list.length).toBeLessThan(accepted(q(p, "1", 10)).length + 1);
      for (const t of list) expect(t.short.length).toBeLessThanOrEqual(50);
      expect(list.map((t) => t.key)).toEqual(expect.arrayContaining(["custody", "id", "data", "rate", "refund"]));
    }
  });
  it("marks custody by risk", () => {
    expect(terms(q("eigenwallet", "1", 10))[0]).toMatchObject({ key: "custody", tone: "good" });
    expect(terms(q("exolix", "1", 10))[0]).toMatchObject({ key: "custody", tone: "warn", short: "Exolix holds it for minutes" });
    expect(terms(q("houdini", "1", 10)).find((t) => t.key === "data")?.short).toBe("Gets your IP address, browser identity, time zone");
  });
});
