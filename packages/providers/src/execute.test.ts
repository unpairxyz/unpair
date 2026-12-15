import { FACTS, asset, composeRoute, type ProviderId, type Quote, type Route } from "@unpair/core";
import { describe, expect, it } from "vitest";
import { NO_USER } from "./compose.js";
import {
  LATE_GRACE_MS, PAY_ETA_MS, RouteOrderError, depositDeadline, checkRouteAddresses, heldAmount, lateLeg, receipt, refreshRoute, resumeRoute, routeSettled, routeStatus, segmentsOf, sendNow, startRoute, type RouteAddresses,
} from "./execute.js";
import { ProviderError, type Order, type OrderRequest, type OrderStatus, type Provider, type QuoteRequest } from "./types.js";

const XMR = "44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A";
const BTC = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const ETH = "0x52908400098527886e0f7030069857d2e4169ee7";
const TRON = "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb";
const U1 = "u1gsqvqxx6lmmqg05uvx57gjdg5j3a54nxw09z4vq4z0yp7dfdcjrqk5wq64quwzrufmujd5e8xu5jn7cyewjaptxc8lsqwa2lk559u4cd";
const T1 = "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs";

const q = (provider: ProviderId, from: string, to: string, amountIn: string, amountOut: string): Quote => ({
  routeId: provider, provider, from: asset(from), to: asset(to), amountIn, amountOut, etaMinutes: 20, ref: {}, facts: FACTS[provider], notes: [],
  sourceEndpoint: `GET https://${provider}.test/rate`, fetchedAt: "2026-12-03T10:00:00.000Z", rateType: "float",
});

/** A provider with no network. Orders get a deposit address named after the provider; `state` sets what a read returns. */
/** A real-format deposit address for the coin an order takes in, so the checks on it pass. */
const DEPOSIT: Record<string, string> = { btc: BTC, eth: ETH, "usdt-tron": TRON, xmr: XMR, zec: T1 };

function fake(id: ProviderId, opts: { fail?: string; failField?: "payout" | "refund"; depositMemo?: string; rate?: number; echoPayout?: string; expiresAt?: string; deposit?: string } = {}) {
  const orders: OrderRequest[] = [];
  const quotes: QuoteRequest[] = [];
  const state: { status: OrderStatus; actualOut?: string } = { status: "waiting_deposit" };
  const log: string[] = [];
  const p: Provider = {
    id,
    facts: FACTS[id],
    supports: () => true,
    async quote(req) {
      quotes.push(req);
      return [q(id, req.from.id, req.to.id, req.amountIn, String(Number(req.amountIn) * (opts.rate ?? 1)))];
    },
    async createOrder(req) {
      orders.push(req);
      log.push(id);
      if (opts.fail) throw new ProviderError(id, opts.fail, undefined, opts.failField);
      const amountIn = req.exactOut ? String(Number(req.exactOut) / Number(req.quote.amountOut) * Number(req.quote.amountIn)) : req.quote.amountIn;
      return {
        provider: id, providerOrderId: `${id}-1`, status: "waiting_deposit", providerStatus: "new",
        depositAddress: opts.deposit ?? DEPOSIT[req.quote.from.id] ?? `${id}-deposit`, ...(opts.depositMemo ? { depositMemo: opts.depositMemo } : {}),
        amountIn, expectedOut: req.exactOut ?? req.quote.amountOut, payoutAddress: opts.echoPayout ?? req.payoutAddress,
        ...(opts.expiresAt ? { expiresAt: opts.expiresAt } : {}),
        track: { id: `${id}-1` }, trackUrl: `https://${id}.test/t/1`,
      } satisfies Order;
    },
    async order(track) {
      const o = orders[orders.length - 1]!;
      return {
        provider: id, providerOrderId: track["id"] ?? "", status: state.status, providerStatus: state.status,
        depositAddress: opts.deposit ?? DEPOSIT[o.quote.from.id] ?? `${id}-deposit`, amountIn: o.quote.amountIn, expectedOut: o.exactOut ?? o.quote.amountOut, ...(state.actualOut ? { actualOut: state.actualOut } : {}),
        payoutAddress: o.payoutAddress, track,
      };
    },
  };
  return { p, orders, quotes, state, log };
}

const r5 = (): Route => composeRoute({ kind: "R5", legs: [{ quote: q("oneclick", "usdt-tron", "btc", "5000", "0.06") }, { quote: q("exolix", "btc", "xmr", "0.06", "7.9") }] });
const r3 = (): Route => composeRoute({ kind: "R3", legs: [{ quote: q("exolix", "xmr", "eth", "10", "2") }, { quote: q("oneclick", "eth", "zec", "2", "15") }] });
const r4 = (): Route => composeRoute({
  kind: "R4",
  legs: [{ quote: q("oneclick", "btc", "zec", "0.1", "20"), userHeld: true }, { quote: q("exolix", "zec", "xmr", "19.99985", "13"), deferred: true }],
});

const r5Addr: RouteAddresses = { payout: XMR, refunds: { "usdt-tron": TRON, btc: BTC }, holds: {} };

describe("segments", () => {
  it("end where the user holds the coins", () => {
    expect(segmentsOf(r5())).toEqual([[0, 1]]);
    expect(segmentsOf(r4())).toEqual([[0], [1]]);
  });
});

describe("addresses", () => {
  it("needs a refund address for every step that refunds to one, checked by chain", () => {
    expect(checkRouteAddresses(r5(), r5Addr)).toBeNull();
    expect(checkRouteAddresses(r5(), { ...r5Addr, refunds: { "usdt-tron": TRON } })).toMatch(/refund address for BTC is needed/);
    expect(checkRouteAddresses(r5(), { ...r5Addr, refunds: { "usdt-tron": TRON, btc: XMR } })).toMatch(/BTC refund address/);
    expect(checkRouteAddresses(r5(), { ...r5Addr, payout: BTC })).toMatch(/XMR address/);
  });
  it("needs a shielded-only address for the ZEC the user holds", () => {
    const a: RouteAddresses = { payout: XMR, refunds: { btc: BTC, zec: T1 }, holds: { zec: T1 } };
    expect(checkRouteAddresses(r4(), a)).toMatch(/shielded-only/);
    expect(checkRouteAddresses(r4(), { ...a, holds: { zec: U1 } })).toBeNull();
    expect(checkRouteAddresses(r4(), { ...a, holds: {} })).toMatch(/own ZEC wallet/);
  });
});

describe("R5: 1Click pays an exact amount into the exchange", () => {
  it("makes the exchange order first, then 1Click to its deposit, with no user context", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix");
    const rec = await startRoute(r5(), r5Addr, [one.p, exo.p]);
    expect(exo.orders[0]).toMatchObject({ payoutAddress: XMR, refundAddress: BTC, user: NO_USER });
    expect(one.orders[0]).toMatchObject({ payoutAddress: BTC, refundAddress: TRON, exactOut: "0.06", user: NO_USER, depositWindowMs: 3600_000 });
    expect(one.orders[0]?.flexIn).toBeUndefined();
    expect(rec.legs.map((l) => l.mode)).toEqual(["exact_out", undefined]);
    expect(rec.next).toBe(1);
    expect(routeStatus(rec)).toEqual({ status: "waiting_deposit", leg: 0 });
    expect(rec.addresses).toEqual(r5Addr);
  });
  it("reports the orders that exist when a later one fails", async () => {
    const exo = fake("exolix");
    const err = await startRoute(r5(), r5Addr, [fake("oneclick", { fail: "the price moved" }).p, exo.p]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RouteOrderError);
    expect((err as RouteOrderError).message).toBe("1Click (NEAR Intents): the price moved");
    expect((err as RouteOrderError).created.map((l) => [l.name, l.order?.providerOrderId])).toEqual([["Exolix", "exolix-1"]]);
  });
  it("makes nothing when the first order fails, or an address is wrong", async () => {
    const one = fake("oneclick");
    const err = await startRoute(r5(), r5Addr, [one.p, fake("exolix", { fail: "down" }).p]).then(() => { throw new Error("no error"); }, (e: unknown) => e as RouteOrderError);
    expect(err.created).toEqual([]);
    expect(one.orders).toEqual([]);
    // The failing company and its error go with it, so the API can tell an outage from a refusal.
    expect(err.failed?.provider).toBe("exolix");
    expect(err.failed?.error).toBeInstanceOf(Error);
    const bad = await startRoute(r5(), { ...r5Addr, payout: "nope" }, [one.p]).then(() => { throw new Error("no error"); }, (e: unknown) => e as RouteOrderError);
    expect(bad.message).toMatch(/XMR address/);
    expect(one.orders).toEqual([]);
  });
  it("refuses when the exchange asks for a memo 1Click cannot send", async () => {
    const err = await startRoute(r5(), r5Addr, [fake("oneclick").p, fake("exolix", { depositMemo: "123" }).p]).then(() => { throw new Error("no error"); }, (e: unknown) => e as RouteOrderError);
    expect(err.message).toMatch(/memo/);
    expect(err.created).toHaveLength(1);
  });
  it("refuses an order that came back with another payout address", async () => {
    const err = await startRoute(r5(), r5Addr, [fake("oneclick").p, fake("exolix", { echoPayout: "other" }).p]).then(() => { throw new Error("no error"); }, (e: unknown) => e as RouteOrderError);
    expect(err.message).toMatch(/different payout address/);
    expect(err.created).toHaveLength(1);
  });
  it("adds up the steps' states and says who saw what", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix");
    let rec = await startRoute(r5(), r5Addr, [one.p, exo.p]);
    one.state.status = "done";
    rec = (await refreshRoute(rec, [one.p, exo.p], Date.now() + 10_000)).rec;
    expect(routeStatus(rec)).toEqual({ status: "waiting_deposit", leg: 1 });
    exo.state.status = "exchanging";
    rec = (await refreshRoute(rec, [one.p, exo.p], Date.now() + 20_000)).rec;
    expect(routeStatus(rec)).toEqual({ status: "exchanging", leg: 1 });
    exo.state.status = "done";
    rec = (await refreshRoute(rec, [one.p, exo.p], Date.now() + 30_000)).rec;
    expect(routeStatus(rec)).toEqual({ status: "done", leg: null });
    expect(routeSettled(rec)).toBe(true);
    const lines = receipt(rec);
    expect(lines[0]).toBe("1Click (NEAR Intents): 5000 your USDT, a payout to the deposit address of Exolix, and your USDT refund address.");
    expect(lines[1]).toBe("Exolix: 0.06 BTC paid by 1Click (NEAR Intents), a payout to your XMR address, and your BTC refund address.");
    expect(lines).toContain("No swap company, and no two with one backend, saw both your input and your output.");
    expect(lines.at(-1)).toMatch(/^Cloudflare, our network provider in front of this site: your IP address and each request/);
    expect(lines).toContain("Every order call went from our server. No provider got your IP address from us.");
  });
  it("a refund on any step is the route's state", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix");
    let rec = await startRoute(r5(), r5Addr, [one.p, exo.p]);
    exo.state.status = "refunded";
    rec = (await refreshRoute(rec, [one.p, exo.p], Date.now() + 10_000)).rec;
    expect(routeStatus(rec)).toEqual({ status: "refunded", leg: 1 });
  });
  it("a step that needs the person (an unknown word, for example) is not the end: it is read again and can correct itself", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix");
    let rec = await startRoute(r5(), r5Addr, [one.p, exo.p]);
    one.state.status = "done";
    exo.state.status = "action_required";
    rec = (await refreshRoute(rec, [one.p, exo.p], Date.now() + 10_000)).rec;
    expect(routeStatus(rec)).toEqual({ status: "action_required", leg: 1 });
    expect(routeSettled(rec)).toBe(false);
    expect(sendNow(rec, Date.now() + 10_000)).toBeNull();
    exo.state.status = "exchanging";
    rec = (await refreshRoute(rec, [one.p, exo.p], Date.now() + 20_000)).rec;
    expect(routeStatus(rec)).toEqual({ status: "exchanging", leg: 1 });
  });
  it("does not read an order again within the gap", async () => {
    const one = fake("oneclick");
    const rec = await startRoute(r5(), r5Addr, [one.p, fake("exolix").p]);
    one.state.status = "done";
    expect((await refreshRoute(rec, [one.p], Date.now())).changed).toBe(false);
  });
});

describe("R3: the exchange pays 1Click, which takes what arrives", () => {
  it("makes the 1Click order first with a flexible input, then the exchange pays its deposit", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix");
    const a: RouteAddresses = { payout: U1, refunds: { xmr: XMR, eth: ETH }, holds: {} };
    const rec = await startRoute(r3(), a, [one.p, exo.p]);
    expect(one.log).toEqual(["oneclick"]);
    expect(one.orders[0]).toMatchObject({ payoutAddress: U1, refundAddress: ETH, flexIn: true, depositWindowMs: 3 * 3600_000 });
    expect(exo.orders[0]).toMatchObject({ payoutAddress: DEPOSIT["eth"], refundAddress: XMR });
    expect(rec.legs.map((l) => l.mode)).toEqual([undefined, "flex_in"]);
  });
  it("gives the exchange step a send-by time inside 1Click's window, and hides the deposit after it", async () => {
    const ends = Date.now() + 3 * 3600_000;
    const one = fake("oneclick", { expiresAt: new Date(ends).toISOString() });
    const exo = fake("exolix");
    const a: RouteAddresses = { payout: U1, refunds: { xmr: XMR, eth: ETH }, holds: {} };
    const rec = await startRoute(r3(), a, [one.p, exo.p]);
    // Exolix gives no end time. The user must send early enough for Exolix to pay 1Click before it ends. Its quote
    // says 20 minutes, but the Monero confirmations alone take about that long: at least PAY_ETA_MS is counted.
    expect(rec.legs[0]!.order!.expiresAt).toBeUndefined();
    expect(Date.parse(rec.legs[0]!.sendBy!)).toBe(ends - PAY_ETA_MS);
    expect(depositDeadline(rec.legs[0]!)).toBe(rec.legs[0]!.sendBy);
    expect(rec.legs[1]!.sendBy).toBeUndefined();
    expect(sendNow(rec)?.provider).toBe("exolix");
    expect(sendNow(rec, ends - PAY_ETA_MS - 1)?.provider).toBe("exolix");
    expect(sendNow(rec, ends - PAY_ETA_MS + 1)).toBeNull();
  });
  it("counts a longer pay time when the quote says so", async () => {
    const ends = Date.now() + 3 * 3600_000;
    const route = composeRoute({ kind: "R3", legs: [{ quote: { ...q("exolix", "xmr", "eth", "10", "2"), etaMinutes: 90 } }, { quote: q("oneclick", "eth", "zec", "2", "15") }] });
    const rec = await startRoute(route, { payout: U1, refunds: { xmr: XMR, eth: ETH }, holds: {} }, [fake("oneclick", { expiresAt: new Date(ends).toISOString() }).p, fake("exolix").p]);
    expect(Date.parse(rec.legs[0]!.sendBy!)).toBe(ends - 90 * 60_000);
  });
  it("uses a default pay time when the quote gives none", async () => {
    const ends = Date.now() + 3 * 3600_000;
    const route = composeRoute({ kind: "R3", legs: [{ quote: { ...q("exolix", "xmr", "eth", "10", "2"), etaMinutes: 0 } }, { quote: q("oneclick", "eth", "zec", "2", "15") }] });
    const rec = await startRoute(route, { payout: U1, refunds: { xmr: XMR, eth: ETH }, holds: {} }, [fake("oneclick", { expiresAt: new Date(ends).toISOString() }).p, fake("exolix").p]);
    expect(Date.parse(rec.legs[0]!.sendBy!)).toBe(ends - PAY_ETA_MS);
  });
  it("sets no send-by time when no order has an end time", async () => {
    const rec = await startRoute(r3(), { payout: U1, refunds: { xmr: XMR, eth: ETH }, holds: {} }, [fake("oneclick").p, fake("exolix").p]);
    expect(rec.legs[0]!.sendBy).toBeUndefined();
    expect(depositDeadline(rec.legs[0]!)).toBeUndefined();
  });
});

describe("R4: step 2 waits for the user", () => {
  const a: RouteAddresses = { payout: XMR, refunds: { btc: BTC, zec: T1 }, holds: { zec: U1 } };
  it("makes only step 1, then step 2 on resume, priced again", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix", { rate: 0.65 });
    let rec = await startRoute(r4(), a, [one.p, exo.p]);
    expect(one.orders[0]).toMatchObject({ payoutAddress: U1, refundAddress: BTC });
    expect(exo.orders).toEqual([]);
    expect(rec.legs[1]?.order).toBeUndefined();
    expect(receipt(rec)[1]).toBe("Exolix: nothing yet. It gets this step's order when you start it.");
    await expect(resumeRoute(rec, [one.p, exo.p])).rejects.toThrow(/not finished/);
    one.state.status = "done";
    one.state.actualOut = "19.5";
    rec = (await refreshRoute(rec, [one.p, exo.p], Date.now() + 10_000)).rec;
    expect(routeStatus(rec)).toEqual({ status: "waiting_you", leg: 1 });
    expect(routeSettled(rec)).toBe(true);
    // The ZEC that arrived, less the send fee.
    expect(heldAmount(rec)).toBe("19.49985");
    rec = await resumeRoute(rec, [one.p, exo.p]);
    expect(exo.quotes[0]).toMatchObject({ amountIn: "19.49985", user: NO_USER });
    expect(exo.orders[0]).toMatchObject({ payoutAddress: XMR, refundAddress: T1 });
    expect(rec.legs[1]?.amountIn).toBe("19.49985");
    expect(rec.next).toBe(2);
    expect(routeStatus(rec)).toEqual({ status: "waiting_deposit", leg: 1 });
  });
  it("takes the amount the user chooses", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix");
    let rec = await startRoute(r4(), a, [one.p, exo.p]);
    one.state.status = "done";
    rec = (await refreshRoute(rec, [one.p, exo.p], Date.now() + 10_000)).rec;
    rec = await resumeRoute(rec, [one.p, exo.p], "10");
    expect(exo.orders[0]?.quote.amountIn).toBe("10");
  });
});

describe("where the user sends", () => {
  it("shows the deposit only while every order of the segment still waits", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix");
    let rec = await startRoute(r5(), r5Addr, [one.p, exo.p]);
    expect(sendNow(rec)?.provider).toBe("oneclick");
    // The exchange order ended before the user sent: 1Click would pay into a dead order.
    exo.state.status = "expired";
    rec = (await refreshRoute(rec, [one.p, exo.p], Date.now() + 10_000)).rec;
    expect(routeStatus(rec).status).toBe("expired");
    expect(sendNow(rec)).toBeNull();
  });
  it("shows no deposit after its time is over", async () => {
    const rec = await startRoute(r5(), r5Addr, [fake("oneclick").p, fake("exolix").p]);
    const o = rec.legs[0]!.order!;
    const late = { ...rec, legs: [{ ...rec.legs[0]!, order: { ...o, expiresAt: new Date(Date.now() - 1000).toISOString() } }, rec.legs[1]!] };
    expect(sendNow(late)).toBeNull();
  });
});

describe("an exchange paid by 1Click", () => {
  it("refuses a fixed-rate quote or a short-window exchange", async () => {
    const fixed = composeRoute({ kind: "R5", legs: [{ quote: q("oneclick", "usdt-tron", "btc", "5000", "0.06") }, { quote: { ...q("exolix", "btc", "xmr", "0.06", "7.9"), rateType: "fixed" } }] });
    const err = await startRoute(fixed, r5Addr, [fake("oneclick").p, fake("exolix").p]).then(() => { throw new Error("no error"); }, (e: unknown) => e as RouteOrderError);
    expect(err.message).toMatch(/can end before 1Click pays it/);
    expect(err.created).toHaveLength(1);
    const wiz = composeRoute({ kind: "R5", legs: [{ quote: q("oneclick", "usdt-tron", "btc", "5000", "0.06") }, { quote: q("wizardswap", "btc", "xmr", "0.06", "7.9") }] });
    await expect(startRoute(wiz, r5Addr, [fake("oneclick").p, fake("wizardswap").p])).rejects.toThrow(/can end before 1Click pays it/);
  });
  it("cuts 1Click's window to end before the exchange order, and fails when too little is left", async () => {
    const one = fake("oneclick");
    // 40 minutes left, less 1Click's 20 minutes: 20 minutes for the user.
    await startRoute(r5(), r5Addr, [one.p, fake("exolix", { expiresAt: new Date(Date.now() + 40 * 60_000 + 5_000).toISOString() }).p]);
    const w = one.orders[0]!.depositWindowMs!;
    expect(w).toBeGreaterThan(19 * 60_000);
    expect(w).toBeLessThanOrEqual(20 * 60_000 + 5_000);
    const err = await startRoute(r5(), r5Addr, [fake("oneclick").p, fake("exolix", { expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() }).p]).then(() => { throw new Error("no error"); }, (e: unknown) => e as RouteOrderError);
    expect(err.message).toMatch(/ends too soon/);
    expect(err.created).toHaveLength(1);
  });
  it("reads an ended exchange order again after 1Click paid into it, for a while", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix");
    let rec = await startRoute(r5(), r5Addr, [one.p, exo.p]);
    const t0 = Date.now() + 10_000;
    one.state.status = "done";
    exo.state.status = "expired";
    rec = (await refreshRoute(rec, [one.p, exo.p], t0)).rec;
    expect(lateLeg(rec, rec.legs[1]!, t0)).toBe(true);
    expect(routeSettled(rec, t0)).toBe(false);
    // The exchange takes the late deposit and pays out.
    exo.state.status = "done";
    exo.state.actualOut = "7.85";
    rec = (await refreshRoute(rec, [one.p, exo.p], t0 + 60_000)).rec;
    expect(routeStatus(rec)).toEqual({ status: "done", leg: null });
    expect(rec.legs[1]?.order?.actualOut).toBe("7.85");
  });
  it("stops reading it after the grace time", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix");
    let rec = await startRoute(r5(), r5Addr, [one.p, exo.p]);
    const t0 = Date.now() + 10_000;
    one.state.status = "done";
    exo.state.status = "expired";
    rec = (await refreshRoute(rec, [one.p, exo.p], t0)).rec;
    const after = t0 + LATE_GRACE_MS + 1;
    expect(lateLeg(rec, rec.legs[1]!, after)).toBe(false);
    expect(routeSettled(rec, after)).toBe(true);
    exo.state.status = "done";
    expect((await refreshRoute(rec, [one.p, exo.p], after)).changed).toBe(false);
  });
  it("does not read it again when nothing was paid in", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix");
    let rec = await startRoute(r5(), r5Addr, [one.p, exo.p]);
    one.state.status = "expired";
    exo.state.status = "expired";
    rec = (await refreshRoute(rec, [one.p, exo.p], Date.now() + 10_000)).rec;
    expect(lateLeg(rec, rec.legs[1]!)).toBe(false);
    expect(routeSettled(rec)).toBe(true);
  });
});

describe("shielded promises", () => {
  // A unified address with a transparent receiver: 1Click pays that receiver.
  const U1_T = "u16sw4v6wy7f4jzdny55yzl020tp3yqg3c85dc6n7mmq0urfm6adqg79hxmyk85ufn4lun4pfh5q48cc3kvxhxm3w978eqqecdd260gkzjrkun6z7m9mcrt2zszaj0mvk6ufux2zteqwh57cq906hz3rkg63duaeqsvjelv9h5srct0zq8rvlv23wz5hed7zuatqd7p6p4ztugc4t4w2g";
  it("refuses a ZEC payout that is not shielded-only on a shielded exit", () => {
    const a: RouteAddresses = { payout: T1, refunds: { xmr: XMR, eth: ETH }, holds: {} };
    expect(checkRouteAddresses(r3(), a)).toMatch(/shielded-only/);
    expect(checkRouteAddresses(r3(), { ...a, payout: U1 })).toBeNull();
    expect(checkRouteAddresses(r3(), { ...a, payout: U1_T })).toMatch(/shielded-only/);
  });
  it("refuses a ZEC refund that is not shielded-only where 1Click takes the ZEC", () => {
    const r6 = composeRoute({ kind: "R6", legs: [{ quote: q("oneclick", "zec", "btc", "10", "0.05") }, { quote: q("exolix", "btc", "xmr", "0.05", "7") }] });
    const a: RouteAddresses = { payout: XMR, refunds: { zec: T1, btc: BTC }, holds: {} };
    expect(checkRouteAddresses(r6, a)).toMatch(/ZEC refund address: .*This refund needs a shielded-only address/);
    expect(checkRouteAddresses(r6, { ...a, refunds: { zec: U1, btc: BTC } })).toBeNull();
  });
});

describe("R7: one exchange pays a second, unrelated exchange", () => {
  const r7 = (rateType: "float" | "fixed" = "float"): Route => composeRoute({
    kind: "R7",
    legs: [{ quote: q("wizardswap", "btc", "xmr", "0.1", "13") }, { quote: { ...q("exolix", "xmr", "usdt-tron", "13", "7800"), rateType } }],
  });
  const a: RouteAddresses = { payout: TRON, refunds: { btc: BTC }, holds: {} };
  /** Exolix with an order that stays open 3 hours. */
  const exoOpen = (opts: Parameters<typeof fake>[1] = {}) => fake("exolix", { expiresAt: new Date(Date.now() + 3 * 3600_000).toISOString(), ...opts });
  it("puts the middle coin refund in the optional list", () => {
    expect(r7().orderable).toBe(true);
    expect(r7().needs).toEqual({ payout: "usdt-tron", refunds: ["btc"], holds: [], optionalRefunds: ["xmr"] });
  });
  it("makes leg 2 first, then leg 1 pays leg 2's deposit", async () => {
    const wiz = fake("wizardswap");
    const exo = exoOpen();
    const log: string[] = [];
    const list = [wiz.p, exo.p].map((p) => ({ ...p, createOrder: async (r: OrderRequest) => { log.push(p.id); return p.createOrder!(r); } }));
    const rec = await startRoute(r7(), a, list);
    expect(log).toEqual(["exolix", "wizardswap"]);
    expect(exo.orders[0]).toMatchObject({ payoutAddress: TRON, user: NO_USER });
    expect(exo.orders[0]?.refundAddress).toBeUndefined();
    expect(wiz.orders[0]).toMatchObject({ payoutAddress: XMR, refundAddress: BTC, user: NO_USER });
    expect(rec.legs.map((l) => l.payTo)).toEqual(["next", "user"]);
    expect(rec.next).toBe(1);
    expect(rec.notes).toContain("The Exolix order waits for the payment from WizardSwap. If that payment is slow and the order ends first, ask Exolix support with its order id.");
  });
  it("gives leg 2 the middle coin refund address when the user gives one", async () => {
    const exo = exoOpen();
    await startRoute(r7(), { ...a, refunds: { btc: BTC, xmr: XMR } }, [fake("wizardswap").p, exo.p]);
    expect(exo.orders[0]?.refundAddress).toBe(XMR);
  });
  it("refuses a middle coin refund on the wrong chain", () => {
    expect(checkRouteAddresses(r7(), { ...a, refunds: { btc: BTC, xmr: BTC } })).toMatch(/XMR refund address/);
    expect(checkRouteAddresses(r7(), a)).toBeNull();
    expect(checkRouteAddresses(r7(), { ...a, refunds: {} })).toMatch(/refund address for BTC is needed/);
  });
  it("stops with no leg 1 order when leg 2 ends in under 90 minutes", async () => {
    const wiz = fake("wizardswap");
    const soon = new Date(Date.now() + 60 * 60_000).toISOString();
    const err = await startRoute(r7(), a, [wiz.p, fake("exolix", { expiresAt: soon }).p]).then(() => { throw new Error("no error"); }, (e: unknown) => e as RouteOrderError);
    expect(err.message).toBe("Exolix: its order can end before step 1 pays it.");
    expect(err.created.map((l) => l.provider)).toEqual(["exolix"]);
    expect(wiz.orders).toEqual([]);
  });
  it("stops when leg 2 gives no end time: unknown is not long enough", async () => {
    const wiz = fake("wizardswap");
    const err = await startRoute(r7(), a, [wiz.p, fake("exolix").p]).then(() => { throw new Error("no error"); }, (e: unknown) => e as RouteOrderError);
    expect(err.message).toMatch(/gave no end time/);
    expect(err.created.map((l) => l.provider)).toEqual(["exolix"]);
    expect(wiz.orders).toEqual([]);
  });
  it("stops before leg 1 when leg 2's deposit address is not one leg 1 can pay", async () => {
    const wiz = fake("wizardswap");
    const err = await startRoute(r7(), a, [wiz.p, exoOpen({ deposit: BTC }).p]).then(() => { throw new Error("no error"); }, (e: unknown) => e as RouteOrderError);
    expect(err.message).toMatch(/^Exolix: its deposit address did not pass the check/);
    expect(err.created.map((l) => l.provider)).toEqual(["exolix"]);
    expect(wiz.orders).toEqual([]);
  });
  it("with ZEC in the middle, takes a t-address deposit and refuses a shielded one", async () => {
    const zec = (): Route => composeRoute({ kind: "R7", legs: [{ quote: q("wizardswap", "btc", "zec", "0.1", "20") }, { quote: q("exolix", "zec", "usdt-tron", "20", "7800") }] });
    const wiz = fake("wizardswap");
    const err = await startRoute(zec(), a, [wiz.p, exoOpen({ deposit: U1 }).p]).then(() => { throw new Error("no error"); }, (e: unknown) => e as RouteOrderError);
    expect(err.message).toMatch(/ZEC deposit address is not a t-address/);
    expect(wiz.orders).toEqual([]);
    const ok = fake("wizardswap");
    await startRoute(zec(), a, [ok.p, exoOpen().p]);
    expect(ok.orders[0]?.payoutAddress).toBe(T1);
  });
  it("asks for a t-address when the route ends in ZEC paid by an exchange", () => {
    const toZec = composeRoute({ kind: "R7", legs: [{ quote: q("wizardswap", "btc", "xmr", "0.1", "13") }, { quote: q("exolix", "xmr", "zec", "13", "20") }] });
    const z: RouteAddresses = { payout: U1, refunds: { btc: BTC }, holds: {} };
    expect(checkRouteAddresses(toZec, z)).toMatch(/pays only a transparent address/);
    expect(checkRouteAddresses(toZec, { ...z, payout: T1 })).toBeNull();
  });
  it("goes ahead when leg 2 stays open long enough", async () => {
    const later = new Date(Date.now() + 3 * 3600_000).toISOString();
    const rec = await startRoute(r7(), a, [fake("wizardswap").p, fake("exolix", { expiresAt: later }).p]);
    expect(rec.legs.every((l) => l.order)).toBe(true);
  });
  it("returns the made leg 2 when leg 1 fails", async () => {
    const err = await startRoute(r7(), a, [fake("wizardswap", { fail: "down" }).p, exoOpen().p]).then(() => { throw new Error("no error"); }, (e: unknown) => e as RouteOrderError);
    expect(err.message).toBe("WizardSwap: down");
    expect(err.created.map((l) => [l.provider, l.order?.providerOrderId])).toEqual([["exolix", "exolix-1"]]);
  });
  it("is not orderable when leg 2 is a fixed rate", () => {
    expect(r7("fixed").orderable).toBe(false);
  });
});

describe("ZEC held or refunded at an exchange goes to a t-address", () => {
  const zecParts = (): Route => composeRoute({
    kind: "R2",
    legs: [{ quote: q("exolix", "btc", "zec", "0.1", "19.9"), userHeld: true }, { quote: q("exolix", "zec", "usdt-tron", "19.89985", "7800"), deferred: true }],
  });
  it("marks the hold and the refund as transparent", () => {
    expect(zecParts().needs).toMatchObject({ holds: ["zec"], refunds: ["btc", "zec"], transparentHolds: ["zec"], transparentRefunds: ["zec"] });
    expect(r4().needs?.transparentHolds).toBeUndefined();
  });
  it("refuses a u1 and takes a t1 for the ZEC an exchange pays", () => {
    const a: RouteAddresses = { payout: TRON, refunds: { btc: BTC, zec: T1 }, holds: { zec: U1 } };
    expect(checkRouteAddresses(zecParts(), a)).toBe("Your ZEC wallet address: This is a unified address (u1). This company pays only a transparent address (t1 or t3).");
    expect(checkRouteAddresses(zecParts(), { ...a, holds: { zec: T1 } })).toBeNull();
    expect(checkRouteAddresses(zecParts(), { ...a, holds: { zec: T1 }, refunds: { btc: BTC, zec: U1 } })).toMatch(/pays only a transparent address/);
  });
  it("still needs a u1 for the ZEC 1Click pays (R4)", () => {
    const a: RouteAddresses = { payout: XMR, refunds: { btc: BTC, zec: T1 }, holds: { zec: T1 } };
    expect(checkRouteAddresses(r4(), a)).toMatch(/shielded-only/);
    expect(checkRouteAddresses(r4(), { ...a, holds: { zec: U1 } })).toBeNull();
  });
});

describe("address errors name their field", () => {
  const a: RouteAddresses = { payout: XMR, refunds: { btc: BTC, zec: T1 }, holds: { zec: U1 } };
  const err = (p: Promise<unknown>): Promise<RouteOrderError> => p.then(() => { throw new Error("no error"); }, (e: unknown) => e as RouteOrderError);
  it("before any order is made", async () => {
    const e = await err(startRoute(r4(), { ...a, holds: { zec: T1 } }, [fake("oneclick").p, fake("exolix").p]));
    expect(e).toMatchObject({ input: true, field: "hold:zec", created: [] });
    expect(e.message).toBe("Your ZEC wallet address: This is a transparent address (t1). This step needs a shielded-only address (u1).");
    expect(await err(startRoute(r5(), { ...r5Addr, payout: BTC }, [fake("oneclick").p, fake("exolix").p]))).toMatchObject({ field: "payout" });
  });
  it("when a company refuses the user's address", async () => {
    const e = await err(startRoute(r4(), a, [fake("oneclick", { fail: "payout address: no", failField: "payout" }).p, fake("exolix").p]));
    expect(e).toMatchObject({ input: false, field: "hold:zec" });
    const r = await err(startRoute(r4(), a, [fake("oneclick", { fail: "refund address: no", failField: "refund" }).p, fake("exolix").p]));
    expect(r.field).toBe("refund:btc");
  });
  it("on resume, and the user can change the address there", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix");
    let rec = await startRoute(r4(), a, [one.p, exo.p]);
    one.state.status = "done";
    rec = (await refreshRoute(rec, [one.p, exo.p], Date.now() + 10_000)).rec;
    // A record whose ZEC refund for step 2 is not a t-address: Exolix would refuse it.
    const old = { ...rec, addresses: { ...rec.addresses, refunds: { ...rec.addresses.refunds, zec: U1 } } };
    const e = await err(resumeRoute(old, [one.p, exo.p]));
    expect(e).toMatchObject({ input: true, field: "refund:zec" });
    expect(exo.orders).toEqual([]);
    const done = await resumeRoute(old, [one.p, exo.p], undefined, { refunds: { zec: T1 } });
    expect(exo.orders[0]).toMatchObject({ refundAddress: T1 });
    expect(done.addresses.refunds["zec"]).toBe(T1);
  });
});

describe("the quote of each step", () => {
  it("keeps the quote each order was made from, and a status read does not change it", async () => {
    const one = fake("oneclick");
    const exo = fake("exolix");
    const rec = await startRoute(r5(), r5Addr, [one.p, exo.p]);
    // 1Click pays the exchange an exact amount: its quote is that amount, for the input 1Click asked.
    expect(rec.legs[0]!.quoted).toEqual({ amountIn: "5000", amountOut: "0.06", rateType: "float" });
    expect(rec.legs[1]!.quoted).toEqual({ amountIn: "0.06", amountOut: "7.9", rateType: "float" });
    exo.state.status = "done";
    exo.state.actualOut = "7.8";
    const { rec: fresh } = await refreshRoute(rec, [one.p, exo.p], Date.now() + 60_000);
    expect(fresh.legs[1]!.order?.actualOut).toBe("7.8");
    expect(fresh.legs[1]!.quoted).toEqual({ amountIn: "0.06", amountOut: "7.9", rateType: "float" });
  });
});
