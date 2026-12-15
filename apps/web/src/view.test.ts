import { describe, expect, it } from "vitest";
import type { PublicQuote, PublicRoute, QuotesResponse } from "./api";
import { aligned, sig6 } from "./format";
import { addressOk, boardLines, btcShort, everyText, firstSentence, groupList, homeName, labelOf, makerGroups, makerLines, makerMax, makerSub, orderNodes, keepPrices, peerShort, pricesAt, reachOf, routeNodes, routeOut, servicesOf, shapesOf, siteShort, staleFacts, staleLine, tagsOf } from "./view";
import { groupsOf4 } from "./track";

const leg = (provider: string, name: string, extra: object = {}) => ({ provider, name, from: "btc", to: "xmr", ...extra });
const route = (routeId: string, extra: Partial<PublicRoute> & { legs?: object[] } = {}) =>
  ({ routeId, kind: "R1", name: "Direct", legs: [leg("exolix", "Exolix")], badges: [], factsStale: false, splitKnowledge: false, amountOut: "1", ...extra }) as unknown as PublicRoute;
const res = (routes: PublicRoute[], pick: QuotesResponse["pick"] = null, failures: QuotesResponse["failures"] = []) =>
  ({ routes, quotes: [] as PublicQuote[], pick, failures }) as Pick<QuotesResponse, "routes" | "quotes" | "pick" | "failures">;

describe("labelOf", () => {
  it("names one company, an atomic swap maker, and a route with steps", () => {
    expect(labelOf(route("h", { legs: [leg("houdini", "Houdini Swap", { via: "Changelly" })] } as never))).toEqual({ name: "Houdini", sub: "via Changelly" });
    expect(labelOf(route("e", { kind: "R9", legs: [leg("eigenwallet", "eigenwallet", { via: "a.club" })] } as never), 3)).toEqual({ name: "Atomic swap", sub: "a.club +2" });
    expect(labelOf(route("t", { kind: "R5", name: "Two Doors", legs: [leg("oneclick", "1Click (NEAR Intents)"), leg("exolix", "Exolix")] } as never))).toEqual({ name: "Two Doors", sub: "1Click + Exolix" });
  });
  it("tells a fixed-rate route from the floating one of the same company", () => {
    expect(labelOf(route("exolix:fixed", { legs: [leg("exolix", "Exolix", { rateType: "fixed" })] } as never))).toEqual({ name: "Exolix", sub: "Fixed rate" });
    expect(labelOf(route("exolix", { legs: [leg("exolix", "Exolix", { rateType: "float" })] } as never))).toEqual({ name: "Exolix", sub: "" });
  });
});

describe("tagsOf", () => {
  const NOW = Date.parse("2026-12-09T12:00:00Z");
  const OLD = { factsReadAt: "2026-11-03", factsSources: [{ about: "terms", url: "https://x/terms", readAt: "2026-11-03" }, { about: "fees", url: "https://x/fees", readAt: "2026-12-01" }] };
  const FRESH = { factsReadAt: "2026-12-01", factsSources: [{ about: "terms", url: "https://x/terms", readAt: "2026-12-01" }] };
  const oldLegs = { legs: [leg("exolix", "Exolix", OLD)] } as never;
  const names = (r: PublicRoute, alt: string[] = []) => tagsOf(r, alt, NOW).map((t) => t[1]);
  it("puts the place first and never hides New service or the old-terms tag", () => {
    expect(names(route("a", { pick: true, badges: ["New service"], factsStale: true, ...(oldLegs as object) }))).toEqual(["Picked", "New service", "Terms not checked lately"]);
    expect(names(route("a", { badges: ["New service"] }), ["a"])).toEqual(["Alternative", "New service"]);
    expect(names(route("a", { factsStale: true, ...(oldLegs as object) }))).toEqual(["Terms not checked lately"]);
    expect(names(route("a", { pick: true, quarantine: "x", badges: ["New service"] }))).toEqual(["Not picked", "New service"]);
    expect(names(route("a"))).toEqual([]);
  });
  it("calls a 1Click pick Picked, like any other", () => {
    expect(names(route("a", { pick: true, factsStale: true, legs: [leg("oneclick", "1Click", OLD)] } as never))).toEqual(["Picked", "Terms not checked lately"]);
  });
  it("never shows the old-terms tag when every read is recent", () => {
    expect(names(route("a", { factsStale: true, legs: [leg("exolix", "Exolix", FRESH)] } as never))).toEqual([]);
    expect(names(route("a", { factsStale: false, ...(oldLegs as object) }))).toEqual([]);
    expect(names(route("a", { factsStale: true, legs: [leg("exolix", "Exolix", { ...OLD, factsReadAt: "2026-11-09" })] } as never))).toEqual([]);
  });
  it("names each company with old terms once, with the date and only the old sources", () => {
    const r = route("a", { legs: [leg("exolix", "Exolix", OLD), leg("houdini", "Houdini Swap", FRESH), leg("exolix", "Exolix", OLD)] } as never);
    const s = staleFacts(r, NOW);
    expect(s).toEqual([{ name: "Exolix", readAt: "2026-11-03", sources: [{ about: "terms", url: "https://x/terms", readAt: "2026-11-03" }] }]);
    expect(staleLine(s[0]!)).toBe("We last read Exolix's terms and rules on 3 November 2026. They may have changed since then.");
  });
});

describe("groupList", () => {
  it("keeps the server order, ranks 1Click routes with the rest, and lists who gave no answer", () => {
    const nb = (id: string, name: string) => route(id, { kind: "R5", name, splitKnowledge: true, legs: [leg("oneclick", "1Click"), leg("godex", "Godex")] } as never);
    const g = groupList(res([route("p", { pick: true }), route("s2", { splitKnowledge: true }), route("b"), nb("z", "Zeta"), nb("a", "Alpha"), route("q", { quarantine: "x" })], null, [{ provider: "godex", message: "m" }, { provider: "godex", message: "n" }]));
    expect(g.picked.map((i) => i.key)).toEqual(["p"]);
    expect(g.split.map((i) => i.key)).toEqual(["s2", "z", "a"]);
    expect(g.both.map((i) => i.key)).toEqual(["b"]);
    expect(g.notPicked.map((i) => i.key)).toEqual(["q"]);
    expect(g.noAnswer).toEqual(["godex"]);
  });
  it("puts a 1Click pick under Picked", () => {
    const g = groupList(res([route("p", { pick: true, legs: [leg("oneclick", "1Click")] } as never), route("b")]));
    expect(g.picked.map((i) => i.key)).toEqual(["p"]);
    expect(g.both.map((i) => i.key)).toEqual(["b"]);
  });
});

describe("words", () => {
  it("takes the first sentence and shortens the site line", () => {
    expect(firstSentence("The cheapest route. The other costs more.")).toBe("The cheapest route.");
    expect(siteShort("the pair and the amount. For an order here, also both addresses, only while it makes the order. It keeps none of it.")).toBe("Sees your addresses only while it makes the order. Keeps nothing.");
    expect(siteShort("only the pair and the amount.")).toBe("Pair and amount only");
  });
});

describe("addressOk", () => {
  it("checks the format of each coin", () => {
    expect(addressOk("xmr", "monero", "4" + "A".repeat(94))).toBe(true);
    expect(addressOk("xmr", "monero", "bc1qxyz")).toBe(false);
    expect(addressOk("btc", "bitcoin", "bc1qlwmj0yeugqykk4m869pzq366y0pg0zt8fey9qn")).toBe(true);
    expect(addressOk("usdt-tron", "tron", "T" + "A".repeat(33))).toBe(true);
    expect(addressOk("zec", "zcash", "t1" + "A".repeat(33), true)).toBe(false);
  });
  it("checks the format on the new chains", () => {
    const EVM = "0x52908400098527886E0F7030069857D2E4169EE7";
    for (const [id, chain] of [["eth-op", "optimism"], ["usdc-pol", "polygon"], ["pol", "polygon"], ["avax", "avalanche"], ["usdt-bsc", "bsc"]] as const) expect(addressOk(id, chain, EVM), id).toBe(true);
    expect(addressOk("trx", "tron", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t")).toBe(true);
    expect(addressOk("doge", "dogecoin", "DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L")).toBe(true);
    expect(addressOk("doge", "dogecoin", "1BoatSLRHtKNngkdXEeobR76b53LETtpyT")).toBe(false);
    expect(addressOk("xrp", "xrp", "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh")).toBe(true);
    expect(addressOk("xrp", "xrp", EVM)).toBe(false);
    expect(addressOk("ton", "ton", "EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N")).toBe(true);
    expect(addressOk("ton", "ton", "0:83dfd552e63729b472fcbcc8c45ebcc6691702558b68ec7527e1ba403a0f31a8")).toBe(false);
    expect(addressOk("ada", "cardano", "addr1vx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzers66hrl8")).toBe(true);
    expect(addressOk("ada", "cardano", "stake1uyehkck0lajq8gr28t9uxnuvgcqrc6070x3k9r8048z8y5gh6ffgw")).toBe(false);
    expect(addressOk("bch", "bitcoincash", "bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a")).toBe(true);
    expect(addressOk("bch", "bitcoincash", "qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a")).toBe(true);
    expect(addressOk("bch", "bitcoincash", "BITCOINCASH:QPM2QSZNHKS23Z7629MMS6S4CWEF74VCWVY22GDX6A")).toBe(true);
    expect(addressOk("bch", "bitcoincash", "1BpEi6DfDAUFd7GtittLSdBeYJvcoaVggu")).toBe(false);
  });
  it("takes what the old form took: TEX, MWEB and capital bech32", () => {
    expect(addressOk("zec", "zcash", "tex1s2rt77ggv6q989lr49rkgzmh5slsksa9khdgte")).toBe(true);
    expect(addressOk("ltc", "litecoin", "ltcmweb1" + "q".repeat(110))).toBe(true);
    expect(addressOk("btc", "bitcoin", "BC1QLWMJ0YEUGQYKK4M869PZQ366Y0PG0ZT8FEY9QN")).toBe(true);
    expect(addressOk("btc", "bitcoin", "BC1Qlwmj0yeugqykk4m869pzq366y0pg0zt8fey9qn")).toBe(false);
    expect(addressOk("zec", "zcash", "TEX1S2RT77GGV6Q989LR49RKGZMH5SLSKSA9KHDGTE", true)).toBe(false);
  });
});

describe("status steps", () => {
  it("move only with the server's status", () => {
    expect(orderNodes({ status: "waiting_deposit", provider: "exolix" }, "btc", "xmr", "Exolix").map((n) => n.state)).toEqual(["now", "wait", "wait", "wait"]);
    expect(orderNodes({ status: "exchanging", provider: "exolix" }, "btc", "xmr", "Exolix").map((n) => n.state)).toEqual(["done", "done", "now", "wait"]);
    expect(orderNodes({ status: "done", provider: "exolix" }, "btc", "xmr", "Exolix").every((n) => n.state === "done")).toBe(true);
    expect(orderNodes({ status: "failed", provider: "exolix" }, "btc", "xmr", "Exolix")[0]?.state).toBe("bad");
  });
  it("stop at your turn on a route where you hold the coins", () => {
    const l = (i: number, payTo: string, status: string | null, to: string) => ({ index: i, name: i ? "Nanswap" : "1Click (NEAR Intents)", provider: "x", from: "btc", to, payTo, order: status ? { status } : null });
    const n = routeNodes({ from: "btc", status: "waiting_you", next: { step: 2, ready: true }, legs: [l(0, "held", "done", "zec"), l(1, "user", null, "xmr")] } as never);
    expect(n.map((x) => [x.state, x.line])).toEqual([["done", "BTC received"], ["done", "ZEC sent to your wallet"], ["you", "Your turn: send ZEC"], ["wait", "Nanswap swaps to XMR"]]);
  });
  it("name the parts in Swap in 2 parts, with no line that reads as cut off", () => {
    const l = (i: number, payTo: string, status: string | null, to: string) => ({ index: i, name: i ? "WizardSwap" : "Exolix", provider: "x", from: "btc", to, payTo, order: status ? { status } : null });
    const run = routeNodes({ kind: "R2", from: "btc", status: "exchanging", next: { step: 2, ready: false }, legs: [l(0, "held", "exchanging", "xmr"), l(1, "user", null, "usdt-tron")] } as never);
    expect(run[2]?.line).toBe("Part 2: you start it when you want");
    const turn = routeNodes({ kind: "R2", from: "btc", status: "waiting_you", next: { step: 2, ready: true }, legs: [l(0, "held", "done", "xmr"), l(1, "user", null, "usdt-tron")] } as never);
    expect(turn[2]?.line).toBe("Your turn: start part 2");
  });
  it("say Later for the step you send on, in other routes", () => {
    const l = (i: number, payTo: string, status: string | null, to: string) => ({ index: i, name: "X", provider: "x", from: "btc", to, payTo, order: status ? { status } : null });
    const n = routeNodes({ from: "btc", status: "exchanging", next: { step: 2, ready: false }, legs: [l(0, "held", "exchanging", "zec"), l(1, "user", null, "xmr")] } as never);
    expect(n[2]?.line).toBe("Later, you send the ZEC on");
  });
});

describe("Solana addresses", () => {
  it("must hold 32 bytes, so Tron and Bitcoin addresses do not pass", () => {
    expect(addressOk("usdt-sol", "solana", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")).toBe(true);
    expect(addressOk("usdc-sol", "solana", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")).toBe(true);
    expect(addressOk("usdt-sol", "solana", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t")).toBe(false);
    expect(addressOk("usdt-sol", "solana", "1BoatSLRHtKNngkdXEeobR76b53LETtpyT")).toBe(false);
    expect(addressOk("usdt-sol", "solana", "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy")).toBe(false);
  });
});

describe("homeName", () => {
  const leg = (name: string) => ({ name }) as never;
  it("names the companies in order on home", () => {
    expect(homeName({ kind: "R5", name: "Two Doors", legs: [leg("1Click (NEAR Intents)"), leg("Nanswap")] })).toBe("1Click, then Nanswap");
    expect(homeName({ kind: "R2", name: "2 parts", legs: [leg("Exolix"), leg("Exolix")] })).toBe("Exolix, 2 swaps");
  });
});

describe("amounts", () => {
  it("shows 6 digits and lines up a list", () => {
    expect(sig6("1.52430988")).toBe("1.52431");
    expect(sig6("5123.4567")).toBe("5,123.46");
    expect(aligned("1.5", "1.52431")).toBe("1.50000");
  });
});

describe("deposit address", () => {
  it("is cut in groups of 4, with 0x on its own", () => {
    expect(groupsOf4("0x97dcbedfb8a34aab52414cfd6bf6d5585f6e4b10")).toEqual(["0x", "97dc", "bedf", "b8a3", "4aab", "5241", "4cfd", "6bf6", "d558", "5f6e", "4b10"]);
    expect(groupsOf4("bc1qlwmj0y")).toEqual(["bc1q", "lwmj", "0y"]);
  });
});

describe("servicesOf and shapesOf", () => {
  it("counts each company once, with a price or not", () => {
    const r = {
      quotes: [{ provider: "exolix" }, { provider: "exolix" }, { provider: "godex" }] as PublicQuote[],
      routes: [route("a"), route("b", { legs: [leg("oneclick", "1Click (NEAR Intents)"), leg("nanswap", "Nanswap")] } as never)],
      failures: [{ provider: "beluga", message: "x" }, { provider: "beluga", message: "y" }, { provider: "godex", message: "z" }],
    };
    expect(servicesOf(r)).toEqual({ checked: ["exolix", "godex", "oneclick", "nanswap", "beluga"], answered: ["exolix", "godex", "oneclick", "nanswap"], silent: ["beluga"] });
    expect(shapesOf({ routes: r.routes, splitPlan: null })).toEqual({ direct: 1, multi: 1, parts: 0 });
  });
});

describe("makers", () => {
  const m = {
    peer: "12D3KooWabcdefk8GwTW", version: "5.1.0", old: false, online: true, network: "both" as const, price: "0.00756", vsMarketPct: 0.8,
    minBtc: "0.001", maxBtc: "0.5", checkedMaxBtc: "0.1512", reserve: { checked: true, state: "verified", amount: "20 to 50 XMR", coversMax: false },
    sharedWallet: { id: "a", makers: 2 }, uptime24h: 0.98, uptime7d: null, latencyMs: 400, refund: { kind: "partial", depositPct: 1 }, change24hPct: null, lastQuoteAt: null,
  };
  it("rows say the check and the uptime", () => {
    expect(peerShort(m.peer)).toBe("…k8GwTW");
    expect(makerSub(m)).toBe("Has 20-50 XMR · 98% up");
    expect(makerSub({ ...m, reserve: { ...m.reserve, amount: "over 100 XMR" } })).toBe("Has over 100 XMR · 98% up");
    expect(makerSub({ ...m, reserve: { ...m.reserve, amount: null } })).toBe("Checked · 98% up");
    expect(makerSub({ ...m, reserve: { ...m.reserve, checked: false }, uptime24h: null })).toBe("Not checked · new");
    expect(makerSub({ ...m, online: false })).toBe("Not answering");
    expect(makerMax(m)).toBe("0.1512");
    expect(makerMax({ ...m, reserve: { ...m.reserve, checked: false } })).toBe("0.5");
    expect(makerMax({ ...m, maxBtc: "0", reserve: { ...m.reserve, checked: false } })).toBeNull();
    expect(reachOf("onion")).toBe("Lists a Tor address only");
  });
  it("lines are short facts", () => {
    expect(makerLines(m)).toEqual([
      "Price: 0.00756 BTC for 1 XMR.",
      "Max: 0.5 BTC. The reserve check covers 0.1512 BTC.",
      "Min: 0.001 BTC.",
      "If a swap stops, it can keep 1% of your Bitcoin.",
      "It shares one wallet with 1 other maker.",
      "Answered 98% of checks in 24 h.",
      "Lists a web and a Tor address. Answers in 0.4 s.",
      "Version 5.1.0.",
    ]);
    expect(makerLines({ ...m, maxBtc: "0", old: true, version: "4.13.2", sharedWallet: null, refund: null, latencyMs: null, network: "clearnet" })).toContain("Version 4.13.2. Old: it misses known fixes.");
    expect(makerLines({ ...m, reserve: { ...m.reserve, coversMax: true } })).toContain("Max: 0.5 BTC. The reserve check covers all of it.");
  });
});

describe("board lines", () => {
  it("say the real time between rounds", () => {
    expect(everyText(300)).toBe("every 5 minutes");
    expect(everyText(60)).toBe("every minute");
    expect(everyText(90)).toBe("every 90 seconds");
    expect(everyText(3600)).toBe("every hour");
    expect(boardLines({ intervalSecs: 300, tor: true, proofNodes: 2 })).toEqual([
      "We ask every maker for a price every 5 minutes.",
      "We use Tor only for makers we cannot reach on the web.",
      "We check each reserve proof on 2 Monero nodes.",
    ]);
    expect(boardLines({ intervalSecs: null, tor: false, proofNodes: 0 })).toEqual([
      "Makers with only a Tor address are not asked.",
      "Reserve proofs are not checked on this server.",
    ]);
  });
});

describe("maker groups", () => {
  const base = { peer: "p", version: "5.1.0", old: false, online: true, network: "clearnet" as const, price: "0.0066", vsMarketPct: 1, minBtc: "0", maxBtc: "1", checkedMaxBtc: "0.5",
    reserve: { checked: true, state: "verified", amount: "x", coversMax: false }, sharedWallet: null, uptime24h: 1, uptime7d: 1, latencyMs: 1, refund: null, change24hPct: null, lastQuoteAt: null };
  it("sorts sellers by price and sets the others apart", () => {
    const g = makerGroups([
      { ...base, peer: "dear", price: "0.0070" },
      { ...base, peer: "cheap", price: "0.0065" },
      { ...base, peer: "idle", maxBtc: "0" },
      { ...base, peer: "noprice", price: null },
      { ...base, peer: "away", online: false },
    ]);
    expect(g.selling.map((m) => m.peer)).toEqual(["cheap", "dear"]);
    expect(g.idle.map((m) => m.peer)).toEqual(["idle", "noprice"]);
    expect(g.away.map((m) => m.peer)).toEqual(["away"]);
  });
  it("short BTC amounts", () => {
    expect(btcShort("0.16222772")).toBe("0.162");
    expect(btcShort("18.74240929", 1)).toBe("18.7");
    expect(btcShort("0.05")).toBe("0.05");
    expect(btcShort("0")).toBe("0");
  });
});

describe("pricesAt", () => {
  it("uses the top one-step price, else the oldest step of any route (Swap in 2 parts sends no one-step prices)", () => {
    const r = (times: string[]) => route("r", { legs: times.map((t) => leg("exolix", "Exolix", { fetchedAt: t })) } as never);
    expect(pricesAt({ quotes: [{ fetchedAt: "2026-12-05T10:00:00Z" } as PublicQuote], routes: [r(["2026-12-05T09:00:00Z"])] })).toBe("2026-12-05T10:00:00Z");
    expect(pricesAt({ quotes: [], routes: [r(["2026-12-05T10:02:00Z", "2026-12-05T10:01:00Z"]), r(["2026-12-05T10:03:00Z"])] })).toBe("2026-12-05T10:01:00Z");
    expect(pricesAt({ quotes: [], routes: [] })).toBeNull();
  });
});

describe("keepPrices", () => {
  it("keeps the last good USD price of each coin, so the ≈ $ line shows when an answer has none", () => {
    const a = keepPrices({}, { xmr: 250, btc: null });
    expect(a).toEqual({ xmr: 250 });
    expect(keepPrices(a, { xmr: null, zec: 800 })).toEqual({ xmr: 250, zec: 800 });
    expect(keepPrices(a, { xmr: 260 })).toEqual({ xmr: 260 });
    expect(keepPrices(a, { xmr: 0 })).toEqual({ xmr: 250 });
  });
});

describe("routeOut", () => {
  const o = (extra: object) => ({ expectedOut: "0.4", ...extra }) as never;
  it("shows the last order's amount once it exists, else the quote", () => {
    expect(routeOut({ amountOut: "1", legs: [{ order: o({}) }, { order: null }] as never })).toBe("1");
    expect(routeOut({ amountOut: "1", legs: [{ order: o({}) }, { order: o({ expectedOut: "0.5" }) }] as never })).toBe("0.5");
    expect(routeOut({ amountOut: "1", legs: [{ order: o({}) }, { order: o({ expectedOut: "0.5", actualOut: "0.49" }) }] as never })).toBe("0.49");
  });
});
