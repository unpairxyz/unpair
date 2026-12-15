import { FACTS, asset, fixedReference, whoSees, type Quote } from "@unpair/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BELUGA_PARTNER, KEY_RETRIES, beluga, belugaJson, status as belugaStatus } from "./beluga.js";
import { providers } from "./registry.js";
import { ProviderError, isOutage } from "./types.js";

const NOW = Date.parse("2026-12-10T15:00:00Z");
const REF = fixedReference({ btc: 80000, xmr: 600, eth: 3000, sol: 150, usd: 1 }, NOW);
const KEYS = { gate: "gate-token", key: "partner-key" };
const user = { ip: "203.0.113.9", userAgent: "secret browser", timezone: "Asia/Test" };
const iso = (ago = 0) => new Date(NOW - ago).toISOString();
const XMR = "44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A";
const BTC = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const ASC = "-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA512\n\nOrder ID: N-fKOUCIhMkd\n-----BEGIN PGP SIGNATURE-----\nx\n-----END PGP SIGNATURE-----\n";

const statusBody = (over: Record<string, unknown> = {}) => ({ network: "mainnet", pausedPairs: [], vault: { xmr: 2357, unlocked: 2000, at: iso() }, proof: { taken_at: iso() }, ...over });
const quoteBody = (over: Record<string, unknown> = {}) => ({
  pair: "BTC>XMR", from: "BTC", to: "XMR", rate: 139.74, feePct: 2, partnerFeePct: 0, totalFeePct: 2, amount: 0.05, expectedOut: 6.847, min: 0.00211, max: 8, paused: false, ...over,
});
const orderBody = (over: Record<string, unknown> = {}) => ({
  id: "N-fKOUCIhMkd", pair: "BTC>XMR", state: "awaiting_deposit", feePct: 2, partnerFeePct: 0, depositAddress: "bc1qdeposit", expiresAt: iso(-20 * 60_000), letter: { ready: false }, ...over,
});

interface Seen { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> | undefined }
/** Every call is answered by `reply`; the calls are kept. No call leaves the process. */
function mock(reply: (url: string, method: string, body: Record<string, unknown> | undefined) => { status?: number; body: unknown; text?: true }): Seen[] {
  const seen: Seen[] = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
    seen.push({ url: String(u), method, headers: (init?.headers ?? {}) as Record<string, string>, body });
    const r = reply(String(u), method, body);
    return new Response(r.text ? String(r.body) : JSON.stringify(r.body), { status: r.status ?? 200 });
  }));
  return seen;
}
afterEach(() => vi.unstubAllGlobals());

const make = () => beluga(async () => REF, () => NOW, KEYS);
const quote = (over: Partial<Quote> = {}): Quote => ({
  routeId: "beluga", provider: "beluga", from: asset("btc"), to: asset("xmr"), amountIn: "0.05", amountOut: "6.847", etaMinutes: null,
  sourceEndpoint: "x", fetchedAt: iso(), rateType: "float", ref: { from: "BTC", to: "XMR" }, facts: FACTS.beluga, notes: [], ...over,
});
const xmrQuote = () => quote({ from: asset("xmr"), to: asset("btc"), amountIn: "6", amountOut: "0.042", ref: { from: "XMR", to: "BTC" } });
const headersOk = (s: Seen) => {
  expect(s.headers["X-Beluga-Gate"]).toBe("gate-token");
  expect(s.headers["X-Beluga-Key"]).toBe("partner-key");
};

describe("Beluga with a partner key", () => {
  it("is made here and sends both addresses", () => {
    const p = make();
    expect(p.facts).toMatchObject({ execution: "here", directConnection: false, dataToProvider: ["addresses", "amounts"], income: "none" });
    expect(p.createOrder).toBeTypeOf("function");
    expect(p.order).toBeTypeOf("function");
    expect(p.probeOrder).toBeTypeOf("function");
  });

  it("takes every pair of its coins, not only pairs with XMR", () => {
    const p = make();
    for (const [a, b] of [["btc", "xmr"], ["xmr", "btc"], ["btc", "eth"], ["sol", "usdt-arb"], ["dai-eth", "usdc-sol"], ["usdt-eth", "xmr"]] as const) expect(p.supports(asset(a), asset(b))).toBe(true);
    expect(p.supports(asset("xmr"), asset("xmr"))).toBe(false);
    for (const id of ["zec", "ltc", "usdc-base", "usdt-tron"]) expect(p.supports(asset("xmr"), asset(id))).toBe(false);
  });

  it("quotes through the partner API only, with both headers and partnerFeeBps=0, and nothing about the user", async () => {
    const seen = mock((u) => ({ body: u.endsWith("/exchange/status") ? statusBody() : quoteBody() }));
    const [q] = await make().quote({ from: asset("btc"), to: asset("xmr"), amountIn: "0.05", user });
    expect(seen.map((s) => s.url)).toEqual([`${BELUGA_PARTNER}/exchange/status`, `${BELUGA_PARTNER}/exchange/quote?from=BTC&to=XMR&amount=0.05&partnerFeeBps=0`]);
    for (const s of seen) headersOk(s);
    expect(JSON.stringify(seen)).not.toMatch(/203\.0\.113\.9|secret browser|Asia\/Test/);
    expect(q).toMatchObject({ amountOut: "6.847", minIn: "0.00211", maxIn: "0.125", ref: { from: "BTC", to: "XMR" } });
    expect(q!.facts.execution).toBe("here");
    expect(q!.notes).toContain("Beluga's fee of 2% is inside this price.");
    expect(q!.notes.join(" ")).not.toMatch(/On beluga\.to/);
    // The keys never show in the quote's provenance.
    expect(JSON.stringify(q)).not.toMatch(/gate-token|partner-key/);
    expect(whoSees(q!).join(" ")).not.toMatch(/IP address/);
  });

  it("gives no quote for a paused pair or an answer with a partner fee", async () => {
    mock((u) => ({ body: u.endsWith("/exchange/status") ? statusBody() : quoteBody({ paused: true }) }));
    await expect(make().quote({ from: asset("btc"), to: asset("xmr"), amountIn: "0.05", user })).rejects.toThrow(/paused/);
    mock((u) => ({ body: u.endsWith("/exchange/status") ? statusBody() : quoteBody({ partnerFeePct: 0.5 }) }));
    await expect(make().quote({ from: asset("btc"), to: asset("xmr"), amountIn: "0.05", user })).rejects.toThrow(/partner fee/);
  });

  it("checks the vault only when XMR is on one side", async () => {
    mock((u) => ({ body: u.endsWith("/exchange/status") ? statusBody({ vault: { unlocked: 1, at: iso() } }) : quoteBody({ pair: "BTC>ETH", to: "ETH", expectedOut: 1.3 }) }));
    await expect(make().quote({ from: asset("btc"), to: asset("eth"), amountIn: "0.05", user })).resolves.toHaveLength(1);
    mock((u) => ({ body: u.endsWith("/exchange/status") ? statusBody({ vault: { unlocked: 1, at: iso() } }) : quoteBody() }));
    await expect(make().quote({ from: asset("btc"), to: asset("xmr"), amountIn: "0.05", user })).rejects.toThrow(/too large/);
  });

  it("posts an order with a refund address, partnerFeeBps 0 and our reference", async () => {
    const seen = mock(() => ({ status: 201, body: orderBody({ clientRef: "u-ref-1" }) }));
    const o = await make().createOrder!({ quote: quote(), payoutAddress: XMR, refundAddress: BTC, orderRef: "u-ref-1", user });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: `${BELUGA_PARTNER}/exchange`, method: "POST" });
    headersOk(seen[0]!);
    expect(seen[0]!.body).toEqual({ from: "BTC", to: "XMR", amount: 0.05, payoutAddress: XMR, refundAddress: BTC, clientRef: "u-ref-1", partnerFeeBps: 0 });
    expect(o).toMatchObject({
      provider: "beluga", providerOrderId: "N-fKOUCIhMkd", status: "waiting_deposit", providerStatus: "awaiting_deposit", depositAddress: "bc1qdeposit",
      amountIn: "0.05", expectedOut: "6.847", payoutAddress: XMR, trackUrl: "https://beluga.to/#o=N-fKOUCIhMkd",
    });
    expect(o.letter).toBeUndefined();
  });

  it("sends no refund address for XMR, even when one is given", async () => {
    const seen = mock(() => ({ status: 201, body: orderBody({ pair: "XMR>BTC", depositAddress: "8Bdeposit" }) }));
    await make().createOrder!({ quote: xmrQuote(), payoutAddress: BTC, refundAddress: XMR, orderRef: "u-ref-2", user });
    expect(seen[0]!.body).toEqual({ from: "XMR", to: "BTC", amount: 6, payoutAddress: BTC, clientRef: "u-ref-2", partnerFeeBps: 0 });
    expect(seen[0]!.body).not.toHaveProperty("refundAddress");
  });

  it("needs a refund address for any other coin, before it calls Beluga", async () => {
    const seen = mock(() => ({ status: 201, body: orderBody() }));
    const e = await make().createOrder!({ quote: quote(), payoutAddress: XMR, user }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ProviderError);
    expect((e as ProviderError).field).toBe("refund");
    expect(seen).toHaveLength(0);
  });

  it("sends the same clientRef for the same order key, so a retry makes no second order", async () => {
    const seen = mock((_u, _m, b) => ({ status: 201, body: orderBody({ clientRef: b?.["clientRef"] }) }));
    const p = make();
    await p.createOrder!({ quote: quote(), payoutAddress: XMR, refundAddress: BTC, orderRef: "u-same", user });
    await p.createOrder!({ quote: quote(), payoutAddress: XMR, refundAddress: BTC, orderRef: "u-same", user });
    expect(seen[0]!.body!["clientRef"]).toBe("u-same");
    expect(seen[1]!.body!["clientRef"]).toBe("u-same");
    // With no order key: a new reference in Beluga's alphabet each time.
    await p.createOrder!({ quote: quote(), payoutAddress: XMR, refundAddress: BTC, user });
    await p.createOrder!({ quote: quote(), payoutAddress: XMR, refundAddress: BTC, user });
    const a = String(seen[2]!.body!["clientRef"]);
    const b = String(seen[3]!.body!["clientRef"]);
    expect(a).toMatch(/^[A-Za-z0-9_.:-]{1,64}$/);
    expect(a).not.toBe(b);
  });

  it("refuses an order that comes back for another reference, pair or payout address", async () => {
    mock(() => ({ status: 200, body: orderBody({ clientRef: "u-other" }) }));
    await expect(make().createOrder!({ quote: quote(), payoutAddress: XMR, refundAddress: BTC, orderRef: "u-mine", user })).rejects.toThrow(/another reference/);
    mock(() => ({ status: 200, body: orderBody({ pair: "ETH>XMR" }) }));
    await expect(make().createOrder!({ quote: quote(), payoutAddress: XMR, refundAddress: BTC, user })).rejects.toThrow(/another pair/);
    mock(() => ({ status: 201, body: orderBody({ payoutAddress: "4other" }) }));
    await expect(make().createOrder!({ quote: quote(), payoutAddress: XMR, refundAddress: BTC, user })).rejects.toThrow(/different payout address/);
  });

  it("passes on Beluga's reason, and a refused key or a web page is an outage", async () => {
    mock(() => ({ status: 400, body: { error: "orders for BTC → XMR aren't open yet" } }));
    const closed = await make().createOrder!({ quote: quote(), payoutAddress: XMR, refundAddress: BTC, user }).catch((x: unknown) => x);
    expect((closed as Error).message).toMatch(/aren't open yet/);
    expect(isOutage(closed)).toBe(false);
    mock(() => ({ status: 400, body: { error: "refundAddress is not a Bitcoin address" } }));
    expect(((await make().createOrder!({ quote: quote(), payoutAddress: XMR, refundAddress: BTC, user }).catch((x: unknown) => x)) as ProviderError).field).toBe("refund");
    mock(() => ({ status: 401, body: { error: "missing or unknown X-Beluga-Key" } }));
    expect(isOutage(await make().createOrder!({ quote: quote(), payoutAddress: XMR, refundAddress: BTC, user }).catch((x: unknown) => x))).toBe(true);
    mock(() => ({ status: 403, body: "<html><head><title>Forbidden</title></head></html>", text: true }));
    const page = await make().createOrder!({ quote: quote(), payoutAddress: XMR, refundAddress: BTC, user }).catch((x: unknown) => x);
    expect(isOutage(page)).toBe(true);
    expect((page as Error).message).toMatch(/Beluga did not take the order \(HTTP 403, "Forbidden"\)/);
  });

  it("reads the order by id with both headers, with the signed letter when it is ready", async () => {
    const seen = mock(() => ({ body: orderBody({ state: "paying", payoutAddress: XMR, amount: 0.05, expectedOut: 6.85, depositAmount: 0.05, depositTxids: ["txin"], letter: { ready: true, version: 1, asc: ASC } }) }));
    const o = await make().order!({ id: "N-fKOUCIhMkd", amountIn: "0.05", expectedOut: "6.847", payout: XMR }, user);
    expect(seen[0]).toMatchObject({ url: `${BELUGA_PARTNER}/exchange/N-fKOUCIhMkd`, method: "GET" });
    headersOk(seen[0]!);
    expect(o).toMatchObject({ status: "exchanging", providerStatus: "paying", expectedOut: "6.85", depositTxId: "txin", letter: ASC, receivedIn: "0.05" });
    mock(() => ({ body: orderBody({ state: "completed", outTxid: "txout", outAmount: 6.9, letter: { ready: true, asc: "<script>" } }) }));
    const done = await make().order!({ id: "N-fKOUCIhMkd", amountIn: "0.05", expectedOut: "6.847", payout: XMR }, user);
    expect(done).toMatchObject({ status: "done", actualOut: "6.9", payoutTxId: "txout", payoutAddress: XMR, amountIn: "0.05" });
    expect(done.letter).toBeUndefined();
    // No deposit amount in the answer: not known, and `amount` (asked for) is not taken as received.
    expect(done.receivedIn).toBeUndefined();
  });

  it("reads the field names in Beluga's integrator docs: inTx, outTx, amountOut", async () => {
    const H = "a".repeat(64), O = "b".repeat(64);
    mock(() => ({ body: orderBody({ state: "completed", inTx: `${H}, ${"c".repeat(64)}`, outTx: O, amountOut: 6.91, amountIn: 0.05 }) }));
    const o = await make().order!({ id: "N-fKOUCIhMkd", amountIn: "0.05", expectedOut: "6.847", payout: XMR }, user);
    expect(o).toMatchObject({ status: "done", depositTxId: H, payoutTxId: O, actualOut: "6.91" });
    mock(() => ({ body: orderBody({ state: "completed", inTx: "<b>x</b>", outTx: "not a tx!" }) }));
    const bad = await make().order!({ id: "N-fKOUCIhMkd", amountIn: "0.05", expectedOut: "6.847", payout: XMR }, user);
    expect(bad.depositTxId).toBeUndefined();
    expect(bad.payoutTxId).toBeUndefined();
    expect(bad.actualOut).toBeUndefined();
  });

  it("asks for the Ethereum stablecoins as USDC_ETH, USDT_ETH and DAI_ETH, and takes answers that name them USDC, USDT and DAI", async () => {
    const usdc = { from: asset("usdc-eth"), to: asset("xmr"), amountIn: "500", user };
    const seen = mock((u) => (u.includes("/status") ? { body: statusBody() } : { body: quoteBody({ pair: "USDC>XMR", from: "USDC", to: "XMR", amount: 500, expectedOut: 1.51, min: 100, max: 500000 }) }));
    const [q] = await make().quote(usdc);
    expect(q?.amountOut).toBe("1.51");
    expect(seen.find((s) => s.url.includes("/quote"))?.url).toContain("from=USDC_ETH");
    // A pair paused under the old name stays paused.
    mock((u) => (u.includes("/status") ? { body: statusBody({ pausedPairs: ["USDC>XMR"] }) } : { body: quoteBody() }));
    await expect(make().quote(usdc)).rejects.toThrow(/paused/);
    // An order for USDC_ETH that comes back as "USDC>XMR" is the same pair; "USDC_ARB>XMR" is not.
    const order = { quote: quote({ from: asset("usdc-eth"), amountIn: "500", ref: { from: "USDC_ETH", to: "XMR" } }), payoutAddress: XMR, refundAddress: "0x52908400098527886E0F7030069857D2E4169EE7", user, orderRef: "u-test1" };
    const sent = mock(() => ({ status: 201, body: orderBody({ pair: "USDC>XMR", clientRef: "u-test1", depositAddress: "0xdeposit" }) }));
    await expect(make().createOrder!(order)).resolves.toMatchObject({ depositAddress: "0xdeposit" });
    expect(sent[0]?.body).toMatchObject({ from: "USDC_ETH", to: "XMR" });
    mock(() => ({ status: 201, body: orderBody({ pair: "USDC_ARB>XMR", clientRef: "u-test1" }) }));
    await expect(make().createOrder!(order)).rejects.toThrow(/another pair/);
  });

  it("maps every order state", () => {
    expect(["awaiting_deposit", "confirming", "swapping", "paying", "completed", "expired", "review", "refund_pending", "refunded"].map(belugaStatus)).toEqual([
      "waiting_deposit", "confirming", "exchanging", "exchanging", "done", "expired", "action_required", "action_required", "refunded",
    ]);
  });

  it("probes with a read of its status, never an order", async () => {
    const seen = mock(() => ({ body: statusBody() }));
    expect(await make().probeOrder!()).toMatchObject({ up: true, status: 200 });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: `${BELUGA_PARTNER}/exchange/status`, method: "GET", body: undefined });
    headersOk(seen[0]!);
    mock(() => ({ status: 401, body: { error: "missing or unknown X-Beluga-Key" } }));
    expect((await make().probeOrder!()).up).toBe(false);
    mock(() => ({ status: 403, body: "<html><title>Forbidden</title></html>", text: true }));
    expect((await make().probeOrder!()).up).toBe(false);
    mock(() => ({ status: 200, body: "<html>maintenance</html>", text: true }));
    expect((await make().probeOrder!()).up).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    expect(await make().probeOrder!()).toMatchObject({ up: false, status: null });
  });
});

describe("Beluga without both keys", () => {
  it("stays as before: keyless quotes, the order on beluga.to, no probe", () => {
    for (const p of [beluga(async () => REF, () => NOW), beluga(async () => REF, () => NOW, { gate: "g", key: "" }), beluga(async () => REF, () => NOW, { gate: "", key: "k" })]) {
      expect(p.facts).toBe(FACTS.beluga);
      expect(p.facts.execution).toBe("external");
      expect(p.createOrder).toBeUndefined();
      expect(p.order).toBeUndefined();
      expect(p.probeOrder).toBeUndefined();
      expect(p.supports(asset("btc"), asset("eth"))).toBe(false);
    }
  });
  it("the registry makes it orderable only with BELUGA_GATE and BELUGA_KEY", () => {
    const of = (env: Record<string, string>) => providers(env).find((p) => p.id === "beluga")!;
    expect(of({}).facts.execution).toBe("external");
    expect(of({ BELUGA_GATE: "g" }).facts.execution).toBe("external");
    expect(of({ BELUGA_GATE: "g", BELUGA_KEY: "k" }).facts.execution).toBe("here");
  });
});

describe("Beluga key blips", () => {
  it("asks again after a 401 for an unknown key, and stops at other answers", async () => {
    const answers = [401, 401, 200];
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => {
      calls.push(String(u));
      const s = answers.shift() ?? 200;
      return new Response(JSON.stringify(s === 401 ? { error: "missing or unknown X-Beluga-Key" } : { ok: true }), { status: s, headers: { "content-type": "application/json" } });
    });
    const r = await belugaJson<{ ok?: boolean }>("https://beluga.to/api/partner/usage", {}, async () => undefined);
    expect(r.status).toBe(200);
    expect(calls).toHaveLength(3);
    vi.unstubAllGlobals();
  });
  it("gives up after the retries, and never retries a 401 with another reason", async () => {
    let n = 0;
    vi.stubGlobal("fetch", async () => { n++; return new Response(JSON.stringify({ error: "missing or unknown X-Beluga-Key" }), { status: 401, headers: { "content-type": "application/json" } }); });
    expect((await belugaJson("https://beluga.to/api/partner/usage", {}, async () => undefined)).status).toBe(401);
    expect(n).toBe(1 + KEY_RETRIES);
    n = 0;
    vi.stubGlobal("fetch", async () => { n++; return new Response(JSON.stringify({ error: "gate" }), { status: 401, headers: { "content-type": "application/json" } }); });
    await belugaJson("https://beluga.to/api/partner/usage", {}, async () => undefined);
    expect(n).toBe(1);
    vi.unstubAllGlobals();
  });
});
