import { FACTS, asset, fixedReference, type ProviderId } from "@unpair/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { composeRoutes } from "./compose.js";
import { CallGate, ON_DEMAND_ONLY, READ_GAPS, TROCADOR_NEW_ORDER_RESERVE, TROCADOR_ORDER_RESERVE, TROCADOR_PER_MINUTE, TROCADOR_QUOTE_MS, readGapOf, retryAfterS } from "./demand.js";
import { refreshRoute, resumeRoute, type LegOrder, type RouteOrder } from "./execute.js";
import { LegCache } from "./legs.js";
import { FINAL, status, trocador } from "./trocador.js";
import { ProviderError, isFinal, type Order, type Provider, type QuoteRequest } from "./types.js";

const user = { ip: "203.0.113.9", userAgent: "test", timezone: "UTC" };
const XMR = "44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A";
const PRICE: Record<string, number> = { btc: 80000, xmr: 600, zec: 400, eth: 3000, ltc: 100, sol: 200, bnb: 600, usd: 1 };
const REF = fixedReference(PRICE);
const req = (from: string, to: string, amountIn: string): QuoteRequest => ({ from: asset(from), to: asset(to), amountIn, user });

/** A clock the test moves. */
function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, add: (ms: number) => { t += ms; } };
}

describe("the Trocador call gate", () => {
  it("allows 10 calls a minute, with 4 kept for orders and status reads", () => {
    expect(TROCADOR_PER_MINUTE).toBe(10);
    const c = clock();
    const g = new CallGate(TROCADOR_PER_MINUTE, TROCADOR_ORDER_RESERVE, 60_000, c.now);
    for (let i = 0; i < 6; i++) expect(g.take("quote"), `quote ${i}`).toBe(0);
    // The 7th price call fails at once: the rest of the minute is for orders.
    expect(g.take("quote")).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) expect(g.take("order"), `order ${i}`).toBe(0);
    expect(g.used()).toBe(10);
    // The hard limit: no 11th call of any kind.
    expect(g.take("order")).toBeGreaterThan(0);
    expect(g.take("quote")).toBeGreaterThan(0);
    expect(g.used()).toBe(10);
  });

  it("keeps 1 call of the minute for a new order: status reads cannot take it", () => {
    expect(TROCADOR_NEW_ORDER_RESERVE).toBe(1);
    const c = clock();
    const g = new CallGate(TROCADOR_PER_MINUTE, TROCADOR_ORDER_RESERVE, 60_000, c.now, TROCADOR_NEW_ORDER_RESERVE);
    for (let i = 0; i < 6; i++) expect(g.take("quote"), `quote ${i}`).toBe(0);
    for (let i = 0; i < 3; i++) expect(g.take("read"), `read ${i}`).toBe(0);
    // Many open order pages: the 4th read of the minute waits, and a new order still goes out.
    expect(g.take("read")).toBeGreaterThan(0);
    expect(g.take("order")).toBe(0);
    expect(g.used()).toBe(10);
    // Reads alone can use 9 of the 10.
    const g2 = new CallGate(TROCADOR_PER_MINUTE, TROCADOR_ORDER_RESERVE, 60_000, c.now, TROCADOR_NEW_ORDER_RESERVE);
    for (let i = 0; i < 9; i++) expect(g2.take("read"), `read ${i}`).toBe(0);
    expect(g2.take("read")).toBeGreaterThan(0);
    expect(g2.take("order")).toBe(0);
  });

  it("is a sliding window: a call leaves it 60 s after it went out", () => {
    const c = clock();
    const g = new CallGate(10, 4, 60_000, c.now);
    for (let i = 0; i < 6; i++) { g.take("quote"); c.add(5_000); }
    // 30 s after the first call: 30 s to wait for it to leave.
    expect(g.take("quote")).toBe(30);
    c.add(30_000);
    expect(g.take("quote")).toBe(0);
  });

  it("orders still get a turn when prices used their whole share", () => {
    const c = clock();
    const g = new CallGate(10, 4, 60_000, c.now);
    while (g.take("quote") === 0) { /* use up the price share */ }
    expect(g.take("order")).toBe(0);
  });

  it("after a 429 lets no call out until the wait ends, orders included", () => {
    const c = clock();
    const g = new CallGate(10, 4, 60_000, c.now);
    g.block(30);
    expect(g.take("quote")).toBe(30);
    expect(g.take("order")).toBe(30);
    c.add(30_000);
    expect(g.take("order")).toBe(0);
  });

  it("reads Retry-After as seconds or a date", () => {
    expect(retryAfterS("12")).toBe(12);
    expect(retryAfterS(new Date(5_000 + 20_000).toUTCString(), 5_000)).toBe(20);
    expect(retryAfterS(null)).toBeUndefined();
    expect(retryAfterS("soon")).toBeUndefined();
  });
});

/** A fake of Trocador's API. Counts each call by endpoint. */
function fakeApi(opts: { rateStatus?: number; retryAfter?: string; tradeStatus?: string; hold?: Promise<void> } = {}) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    const url = new URL(u);
    calls.push(url.pathname);
    if (opts.hold && url.pathname === "/new_rate") await opts.hold;
    if (url.pathname === "/coins") return new Response(JSON.stringify([{ name: "Bitcoin", ticker: "btc", network: "Mainnet" }, { name: "Monero", ticker: "xmr", network: "Mainnet" }]));
    if (url.pathname === "/new_rate") {
      if (opts.rateStatus === 429) return new Response(JSON.stringify({ error: "slow down" }), { status: 429, headers: opts.retryAfter ? { "retry-after": opts.retryAfter } : {} });
      return new Response(JSON.stringify({ trade_id: "t1", quotes: { quotes: [{ provider: "ex", amount_to: "13", kycrating: "A", fixed: "False" }] } }));
    }
    if (url.pathname === "/trade") {
      return new Response(JSON.stringify([{ trade_id: "t1", provider: "ex", status: opts.tradeStatus ?? "waiting", amount_from: 0.1, amount_to: 13, address_provider: "dep", address_user: "pay" }]));
    }
    return new Response("{}", { status: 404 });
  }));
  return { calls, count: (p: string) => calls.filter((x) => x === p).length };
}

describe("the Trocador adapter and the gate", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("counts every endpoint, and fails a price past the limit at once with no call and no status", async () => {
    const api = fakeApi();
    const c = clock();
    const gate = new CallGate(10, 4, 60_000, c.now);
    const t = trocador("k", "C", { gate });
    // The coin list is 1 call, then 5 prices.
    for (let i = 0; i < 5; i++) expect(await t.quote(req("btc", "xmr", "0.1"))).toHaveLength(1);
    expect(api.count("/coins")).toBe(1);
    expect(api.count("/new_rate")).toBe(5);
    const err = await t.quote(req("btc", "xmr", "0.1")).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    // No status code: a busy limit is not an outage, so the company is not closed for it.
    expect((err as ProviderError).status).toBeUndefined();
    expect(api.count("/new_rate")).toBe(5);
    // A status read still goes out: 4 calls are kept for orders.
    await t.order!({ id: "t1" }, user);
    expect(api.count("/trade")).toBe(1);
  });

  it("gives the next step of a swap in progress a turn that home page prices cannot use", async () => {
    const api = fakeApi();
    const c = clock();
    const gate = new CallGate(10, 4, 60_000, c.now, 1);
    const t = trocador("k", "C", { gate });
    // Home page prices use their whole share: the coin list and 5 prices.
    for (let i = 0; i < 5; i++) await t.quote(req("btc", "xmr", "0.1"));
    await expect(t.quote(req("btc", "xmr", "0.1"))).rejects.toThrow(/too many price requests/);
    // The price for a resume still goes out.
    expect(await t.quote({ ...req("xmr", "btc", "1"), forOrder: true })).toHaveLength(1);
    expect(api.count("/new_rate")).toBe(6);
  });

  it("a resume of a route with a Trocador step is not stopped by home page prices", async () => {
    const api = fakeApi();
    const c = clock();
    const gate = new CallGate(10, 4, 60_000, c.now, 1);
    const t = trocador("k", "C", { gate });
    for (let i = 0; i < 5; i++) await t.quote(req("btc", "xmr", "0.1"));
    await expect(t.quote(req("btc", "xmr", "0.1"))).rejects.toThrow(/too many price requests/);
    const seen: QuoteRequest[] = [];
    // Watch the price ask of the resume; the order call itself is not made in this test.
    const watched: Provider = { ...t, quote: (r) => { seen.push(r); return t.quote(r); }, createOrder: async () => { throw new ProviderError("trocador", "no orders in this test"); } };
    const rec: RouteOrder = {
      routeId: "r", kind: "R2", name: "r", from: "btc", to: "btc", amountIn: "0.1", amountOut: "0.09", splitKnowledge: true, seesBoth: [], planned: [], notes: [],
      legs: [
        { index: 0, segment: 0, provider: "exolix", name: "Exolix", quoteRouteId: "exolix", from: "btc", to: "xmr", amountIn: "0.1", amountOut: "13", payTo: "user", userHeld: true,
          order: { provider: "exolix", providerOrderId: "e1", status: "done", providerStatus: "success", depositAddress: "d", amountIn: "0.1", expectedOut: "13", payoutAddress: "x", track: { id: "e1" } } },
        { index: 1, segment: 1, provider: "trocador", name: "Trocador", quoteRouteId: "trocador:ex", from: "xmr", to: "btc", amountIn: "13", amountOut: "0.09", payTo: "user" },
      ],
      segments: [[0], [1]], next: 1, addresses: { payout: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", refunds: { xmr: XMR }, holds: { xmr: XMR } },
    } as unknown as RouteOrder;
    const err = await resumeRoute(rec, [watched], "13").catch((e: unknown) => e);
    expect(String(err)).toMatch(/no orders in this test/);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.forOrder).toBe(true);
    // Its price call went out, past the full price share.
    expect(api.count("/new_rate")).toBe(6);
  });

  it("gives each price an end time, so an old price is never used for an order", async () => {
    fakeApi();
    const before = Date.now();
    const [q] = await trocador("k", "C", { gate: new CallGate(10, 4) }).quote(req("btc", "xmr", "0.1"));
    expect(TROCADOR_QUOTE_MS).toBe(600_000);
    const end = Date.parse(q!.validUntil!) - Date.parse(q!.fetchedAt);
    expect(end).toBe(TROCADOR_QUOTE_MS);
    expect(Date.parse(q!.fetchedAt)).toBeGreaterThanOrEqual(before - 1000);
  });

  it("counts a call when it goes out: no price waits in the queue for a turn at the host", async () => {
    let free!: () => void;
    const hold = new Promise<void>((r) => { free = r; });
    const api = fakeApi({ hold });
    const t = trocador("k", "C", { gate: new CallGate(10, 4, 60_000, clock().now, 1) });
    // 5 prices at the same time: more than the 4 calls a host may have open, yet all 5 are sent at once.
    const jobs = Array.from({ length: 5 }, () => t.quote(req("btc", "xmr", "0.1")));
    await new Promise((r) => setTimeout(r, 20));
    expect(api.count("/new_rate")).toBe(5);
    free();
    await Promise.all(jobs);
  });

  it("backs off every call after a 429, for the time in Retry-After", async () => {
    const api = fakeApi({ rateStatus: 429, retryAfter: "45" });
    const c = clock();
    const gate = new CallGate(10, 4, 60_000, c.now);
    const t = trocador("k", "C", { gate });
    await expect(t.quote(req("btc", "xmr", "0.1"))).rejects.toBeInstanceOf(ProviderError);
    const before = api.calls.length;
    await expect(t.order!({ id: "t1" }, user)).rejects.toThrow(/Wait 45 s/);
    await expect(t.quote(req("btc", "xmr", "0.1"))).rejects.toThrow(/45 s/);
    expect(api.calls.length).toBe(before);
    c.add(45_000);
    await t.order!({ id: "t1" }, user);
    expect(api.count("/trade")).toBe(1);
  });

  it("backs off 60 s after a 429 with no Retry-After", async () => {
    fakeApi({ rateStatus: 429 });
    const c = clock();
    const gate = new CallGate(10, 4, 60_000, c.now);
    await trocador("k", "C", { gate }).quote(req("btc", "xmr", "0.1")).catch(() => {});
    expect(gate.wait("order")).toBe(60);
  });

  it("has no probe: the breaker never calls Trocador", () => {
    fakeApi();
    expect(trocador("k").probeOrder).toBeUndefined();
  });
});

describe("Trocador final statuses", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("marks finished, failed, expired, halted and refunded as final", async () => {
    expect(FINAL).toEqual(["finished", "failed", "expired", "halted", "refunded"]);
    for (const word of FINAL) {
      fakeApi({ tradeStatus: word });
      const o = await trocador("k", "C", { gate: new CallGate(10, 4) }).order!({ id: "t1" }, user);
      expect(isFinal(o), word).toBe(true);
    }
    // Halted needs support, so its status stays action_required; it is final all the same.
    expect(status("halted")).toBe("action_required");
    for (const word of ["waiting", "confirming", "sending", "paid partially"]) {
      fakeApi({ tradeStatus: word });
      const o = await trocador("k", "C", { gate: new CallGate(10, 4) }).order!({ id: "t1" }, user);
      expect(isFinal(o), word).toBe(false);
    }
  });
});

describe("status reads of Trocador orders in a route", () => {
  it("reads a Trocador step at most every 2 minutes, a resume too, and other steps as before", async () => {
    expect(READ_GAPS.trocador).toBe(120_000);
    expect(readGapOf("trocador", 5_000)).toBe(120_000);
    expect(readGapOf("trocador", 0)).toBe(120_000);
    expect(readGapOf("exolix", 5_000)).toBe(5_000);
    const reads: ProviderId[] = [];
    const order = (p: ProviderId, s: Order["status"] = "waiting_deposit", providerStatus: string = s): Order => ({
      provider: p, providerOrderId: `${p}-1`, status: s, providerStatus, depositAddress: "d", amountIn: "1", expectedOut: "1", payoutAddress: "a", track: { id: "1" },
    });
    let trocStatus: [Order["status"], string] = ["waiting_deposit", "waiting"];
    const fake = (id: ProviderId): Provider => ({
      id, facts: FACTS[id], supports: () => true, quote: async () => [],
      order: async () => { reads.push(id); return id === "trocador" ? { ...order(id, trocStatus[0], trocStatus[1]), ...(trocStatus[1] === "halted" ? { final: true as const } : {}) } : order(id); },
    });
    const leg = (index: number, p: ProviderId, checkedAt: number): LegOrder => ({
      index, segment: 0, provider: p, name: p, quoteRouteId: p, from: "btc", to: "xmr", amountIn: "1", amountOut: "1", payTo: index === 0 ? "next" : "user", order: order(p), checkedAt,
    });
    const t0 = 10_000_000;
    let rec: RouteOrder = {
      routeId: "r", kind: "R5", name: "r", from: "btc", to: "xmr", amountIn: "1", amountOut: "1", legs: [leg(0, "oneclick", t0), leg(1, "trocador", t0)],
      segments: [[0, 1]], next: 1, addresses: { payout: "a", refunds: {}, holds: {} }, splitKnowledge: false, seesBoth: [], planned: [], notes: [],
    };
    const list = [fake("oneclick"), fake("trocador")];
    rec = (await refreshRoute(rec, list, t0 + 10_000, 5_000)).rec;
    expect(reads).toEqual(["oneclick"]);
    // A resume asks with no gap: Trocador keeps its 2 minutes.
    rec = (await refreshRoute(rec, list, t0 + 60_000, 0)).rec;
    expect(reads).toEqual(["oneclick", "oneclick"]);
    rec = (await refreshRoute(rec, list, t0 + 120_000, 5_000)).rec;
    expect(reads).toEqual(["oneclick", "oneclick", "oneclick", "trocador"]);
    // The caller's own check (the server's memory) can say no too.
    reads.length = 0;
    rec = (await refreshRoute(rec, list, t0 + 300_000, 5_000, (l) => l.provider !== "trocador")).rec;
    expect(reads).toEqual(["oneclick"]);
    // Halted is final: never read again.
    trocStatus = ["action_required", "halted"];
    rec = (await refreshRoute(rec, list, t0 + 600_000, 5_000)).rec;
    reads.length = 0;
    await refreshRoute(rec, list, t0 + 3_600_000, 5_000);
    expect(reads).toEqual(["oneclick"]);
  });
});

describe("Trocador is asked only for the person's own ask", () => {
  /** A provider with no network that counts its price calls. */
  function fake(id: ProviderId) {
    const seen: string[] = [];
    const p: Provider = {
      id, facts: FACTS[id], supports: () => true,
      async quote(r) {
        seen.push(`${r.from.id}>${r.to.id}@${r.amountIn}`);
        const out = ((Number(r.amountIn) * PRICE[r.from.reference]!) / PRICE[r.to.reference]!) * 0.97;
        return [{ routeId: id, provider: id, from: r.from, to: r.to, amountIn: r.amountIn, amountOut: out.toFixed(6), etaMinutes: 15, sourceEndpoint: `GET https://${id}.test/rate`, fetchedAt: "2026-12-03T10:00:00.000Z", rateType: "float", ref: {}, facts: FACTS[id], notes: [] }];
      },
    };
    return { p, seen };
  }

  it("lists Trocador as asked only on demand", () => {
    expect(ON_DEMAND_ONLY).toContain("trocador");
  });

  it("the wide search never asks Trocador", async () => {
    const exo = fake("exolix");
    const troc = fake("trocador");
    const r = req("btc", "usdt-tron", "0.1");
    await composeRoutes([exo.p, troc.p], r, [], { reference: REF, wide: true, legs: new LegCache() });
    expect(exo.seen.length).toBeGreaterThan(0);
    expect(troc.seen).toEqual([]);
  });

  it("the split router never asks Trocador for a slice", async () => {
    const exo = fake("exolix");
    const troc = fake("trocador");
    // 2 BTC is 160,000 USD: large enough for the split router.
    const r = req("btc", "xmr", "2");
    await composeRoutes([exo.p, troc.p], r, [], { reference: REF, legs: new LegCache() });
    expect(exo.seen.some((s) => s.startsWith("btc>xmr@") && s !== "btc>xmr@2")).toBe(true);
    expect(troc.seen.filter((s) => s.startsWith("btc>xmr@"))).toEqual([]);
  });

  it("the early ask of step 2 never asks Trocador at a guessed amount", async () => {
    const exo = fake("exolix");
    const troc = fake("trocador");
    const one = fake("oneclick");
    one.p.supports = (a, b) => a.id !== "xmr" && b.id !== "xmr";
    // 1Click is slow, so step 2 can only be asked early, at a guess from the reference.
    const slow = one.p.quote.bind(one.p);
    one.p.quote = async (r) => { await new Promise((ok) => setTimeout(ok, 30)); return slow(r); };
    await composeRoutes([one.p, exo.p, troc.p], req("eth", "xmr", "3"), [], { reference: REF, legs: new LegCache() });
    // The early ask ran: Exolix was asked for a later step of the pair Trocador also takes.
    expect(exo.seen.some((s) => s.endsWith(">xmr@" + s.split("@")[1]) && !s.startsWith("eth>"))).toBe(true);
    expect(troc.seen).toEqual([]);
  });

  it("asks Trocador for no step of a route with more steps when the person asks for a swap now", async () => {
    for (const [f, t, amt] of [["btc", "xmr", "0.5"], ["xmr", "zec", "10"], ["eth", "xmr", "3"]] as const) {
      const exo = fake("exolix");
      const troc = fake("trocador");
      troc.p.supports = (a, b) => a.id === "xmr" || b.id === "xmr";
      const one = fake("oneclick");
      one.p.supports = (a, b) => a.id !== "xmr" && b.id !== "xmr";
      await composeRoutes([one.p, exo.p, troc.p], req(f, t, amt), [], { reference: REF, joined: true, legs: new LegCache() });
      expect(exo.seen.length, `${f}>${t}`).toBeGreaterThan(0);
      // Its one price for this ask is the one-step price, asked outside composeRoutes.
      expect(troc.seen, `${f}>${t}`).toEqual([]);
    }
  });

  it("asks Trocador once for Swap in 2 parts: part 1, at the amount the person typed", async () => {
    for (const [f, t, amt] of [["btc", "btc", "0.5"], ["btc", "eth", "0.5"], ["xmr", "btc", "10"]] as const) {
      const exo = fake("exolix");
      const exo2 = fake("godex");
      const troc = fake("trocador");
      troc.p.supports = (a, b) => a.id === "xmr" || b.id === "xmr";
      await composeRoutes([exo.p, exo2.p, troc.p], req(f, t, amt), [], { mode: "parts", reference: REF, legs: new LegCache() });
      expect(troc.seen.length, `${f}>${t}`).toBe(1);
      expect(troc.seen[0], `${f}>${t}`).toMatch(new RegExp(`^${f}>(xmr|zec)@${amt}$`));
    }
  });
});
