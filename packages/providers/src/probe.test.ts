import { asset } from "@unpair/core";
import { afterEach, describe, expect, it } from "vitest";
import { CHANGENOW_PROBE, changenow } from "./changenow.js";
import { EXOLIX_PROBE, exolix } from "./exolix.js";
import { GODEX_PROBE, godex } from "./godex.js";
import { HOUDINI_PROBE, houdini } from "./houdini.js";
import { NANSWAP_PROBE, nanswap } from "./nanswap.js";
import { ONECLICK_BASE, ONECLICK_PROBE, oneclick } from "./oneclick.js";
import { ProviderError, USER_AGENT, firewallPage, isOutage, probePost, probeVerdict, type Provider } from "./types.js";
import { wizardswap } from "./wizardswap.js";

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

interface Seen { url: string; method: string; body: unknown; headers: Record<string, string> }
/** Every call is answered with `status` and `body`; the calls are kept. */
function answer(status: number, body: string, type = "application/json"): Seen[] {
  const seen: Seen[] = [];
  globalThis.fetch = (async (u: string, init?: RequestInit) => {
    seen.push({ url: String(u), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: init?.headers as Record<string, string> });
    return new Response(body, { status, headers: { "content-type": type } });
  }) as typeof fetch;
  return seen;
}

const CHALLENGE = "<!DOCTYPE html><html><head><title>Just a moment...</title></head><body></body></html>";

describe("probe verdict", () => {
  it("is up only for the company's own JSON refusal", () => {
    expect(probeVerdict(400, { status: 400, errors: { amount: "amount must be a positive number" } }).up).toBe(true);
    expect(probeVerdict(422, { message: "bad" }).up).toBe(true);
    expect(probeVerdict(404, { error: "not found" }).up).toBe(true);
  });
  it("is down for a web page, a key or firewall refusal, too many requests, a server error, and a taken body", () => {
    const page = probeVerdict(403, CHALLENGE);
    expect(page.up).toBe(false);
    expect(page.blocked).toBe(true);
    expect(page.detail).toContain("bot check");
    expect(probeVerdict(400, "<html></html>").up).toBe(false);
    expect(probeVerdict(401, { error: "Please include your API Key" }).up).toBe(false);
    expect(probeVerdict(402, {}).up).toBe(false);
    expect(probeVerdict(403, { error: "Forbidden" }).up).toBe(false);
    expect(probeVerdict(429, { message: "slow down" }).up).toBe(false);
    expect(probeVerdict(500, { message: "oops" }).up).toBe(false);
    expect(probeVerdict(503, "Service Unavailable").up).toBe(false);
    expect(probeVerdict(200, { id: "x" }).up).toBe(false);
    expect(probeVerdict(200, { error: "Pair not available." }).up).toBe(true);
    expect(probeVerdict(200, { error: "x", id: "y" }).up).toBe(false);
  });
});

/** The shape of the page Cloudflare sends when its firewall blocks a call (as the Godex probe gets it). */
const BLOCK = `<!DOCTYPE html><html><head><title>Attention Required! | Cloudflare</title></head><body><h1>Sorry, you have been blocked</h1>
<span class="cf-footer-item">Cloudflare Ray ID: <strong class="font-semibold">8f1a2b3c4d5e6f70</strong></span></body></html>`;

describe("firewall pages", () => {
  it("finds a Cloudflare block page and its Ray ID", () => {
    expect(firewallPage(BLOCK)).toEqual({ kind: "block", ray: "8f1a2b3c4d5e6f70" });
    expect(firewallPage(CHALLENGE)).toEqual({ kind: "challenge" });
  });
  it("is null for JSON, plain text and other pages", () => {
    expect(firewallPage({ error: "cloudflare" })).toBeNull();
    expect(firewallPage("Service Unavailable")).toBeNull();
    expect(firewallPage("<html><title>Not Found</title></html>")).toBeNull();
  });
  it("is null for a Cloudflare 5xx page: the company's server is down, that is not a block", () => {
    const down = `<!DOCTYPE html><html><head><title>api.example | 522: Connection timed out</title></head><body><div id="cf-error-details">
<span>Cloudflare Ray ID: <strong>8f1a2b3c4d5e6f70</strong></span><a href="https://www.cloudflare.com/5xx-error-landing">Cloudflare</a></div></body></html>`;
    expect(firewallPage(down)).toBeNull();
    const r = probeVerdict(522, down);
    expect(r.up).toBe(false);
    expect(r.blocked).toBeUndefined();
    expect(r.detail).toBe('HTTP 522, not JSON: "api.example | 522: Connection timed out"');
  });
  it("a block page is a blocked probe, with plain text and the Ray ID, not the page", () => {
    const r = probeVerdict(403, BLOCK);
    expect(r).toMatchObject({ up: false, status: 403, blocked: true });
    expect(r.detail).toBe("blocked by the Cloudflare firewall (HTTP 403, block page, Ray ID 8f1a2b3c4d5e6f70), not refused by the API");
  });
  it("other down answers are not blocked", () => {
    expect(probeVerdict(503, "Service Unavailable").blocked).toBeUndefined();
    expect(probeVerdict(403, { error: "Forbidden" }).blocked).toBeUndefined();
  });
});

describe("Godex calls", () => {
  const xmr = { id: "xmr", symbol: "XMR" } as never;
  const btc = { id: "btc", symbol: "BTC" } as never;
  it("sends the key and our user agent on quotes, orders, status and the probe, to the documented API host", async () => {
    const seen = answer(200, JSON.stringify({ amount: "0.0068", min_amount: "0.01", max_amount: "100", rate_expired_at: "0" }));
    const g = godex("k");
    await g.quote({ from: xmr, to: btc, amountIn: "1", user: { ip: "0.0.0.0", userAgent: "x", timezone: "UTC" } } as never);
    const quote = { amountIn: "1", ref: { coinFrom: "XMR", networkFrom: "XMR", coinTo: "BTC", networkTo: "BTC" } };
    await g.createOrder!({ quote, payoutAddress: "bc1qexample" } as never).catch(() => {});
    await g.order!({ id: "t1" }, {} as never).catch(() => {});
    await g.probeOrder!();
    expect(seen.map((s) => `${s.method} ${new URL(s.url).host}${new URL(s.url).pathname}`)).toEqual([
      "POST api.godex.io/api/v1/info", "POST api.godex.io/api/v1/transaction", "GET api.godex.io/api/v1/transaction/t1", "POST api.godex.io/api/v1/transaction",
    ]);
    for (const s of seen) expect(s.headers).toMatchObject({ "public-key": "k", "user-agent": USER_AGENT });
  });
  it("a firewall page on a quote is a plain failure, with no HTML in the text", async () => {
    answer(403, BLOCK, "text/html");
    const e = await godex("k").quote({ from: xmr, to: btc, amountIn: "1", user: { ip: "0.0.0.0", userAgent: "x", timezone: "UTC" } } as never).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ProviderError);
    expect((e as ProviderError).status).toBe(403);
    expect((e as ProviderError).message).toBe("info 403: blocked by the Cloudflare firewall (HTTP 403, block page, Ray ID 8f1a2b3c4d5e6f70), not refused by the API");
    expect(isOutage(e)).toBe(true);
  });
  it("the probe reads the block page as blocked", async () => {
    answer(403, BLOCK, "text/html");
    expect(await godex("k").probeOrder!()).toMatchObject({ up: false, status: 403, blocked: true });
  });
});

describe("probe calls", () => {
  it("JSON 400 is up", async () => {
    answer(400, JSON.stringify({ message: "amount should not be empty" }));
    expect(await probePost("https://a.test/order", { amount: "0" })).toMatchObject({ up: true, status: 400 });
  });
  it("an HTML 403 challenge is down", async () => {
    answer(403, CHALLENGE, "text/html");
    const r = await probePost("https://a.test/order", { amount: "0" });
    expect(r).toMatchObject({ up: false, status: 403, blocked: true });
    expect(r.detail).not.toContain("<");
  });
  it("401 is down", async () => {
    answer(401, JSON.stringify({ error: "Please include your API Key" }));
    expect((await probePost("https://a.test/order", {})).up).toBe(false);
  });
  it("a 5xx is down", async () => {
    answer(502, "Bad Gateway", "text/plain");
    expect(await probePost("https://a.test/order", {})).toMatchObject({ up: false, status: 502 });
    answer(500, JSON.stringify({ message: "internal" }));
    expect(await probePost("https://a.test/order", {})).toMatchObject({ up: false, status: 500 });
  });
  it("no answer in the time limit is down", async () => {
    globalThis.fetch = ((_u: string, init?: RequestInit) => new Promise((_ok, no) => {
      init?.signal?.addEventListener("abort", () => { const e = new Error("aborted"); e.name = "AbortError"; no(e); });
    })) as typeof fetch;
    const r = await probePost("https://a.test/order", {}, {}, 20);
    expect(r).toMatchObject({ up: false, status: null });
    expect(r.detail).toContain("no answer");
  });
  it("a failed connection is down", async () => {
    globalThis.fetch = (async () => { throw new TypeError("fetch failed"); }) as typeof fetch;
    expect(await probePost("https://a.test/order", {})).toMatchObject({ up: false, status: null });
  });
});

/** A probe body can never be an order: no payout address, and no amount above 0 (or nothing to quote at all). */
function neverAnOrder(body: Record<string, unknown>): void {
  const address = body["withdrawalAddress"] ?? body["toAddress"] ?? body["withdrawal"] ?? body["addressTo"] ?? body["recipient"] ?? body["address"] ?? body["payoutAddress"];
  expect(address === undefined || address === "").toBe(true);
  const amount = body["amount"] ?? body["deposit_amount"] ?? body["fromAmount"];
  if (amount !== undefined) expect(Number(amount)).toBe(0);
}

describe("company probes", () => {
  const cases: [string, () => Provider, string, Record<string, unknown>][] = [
    ["Exolix", () => exolix(), "https://exolix.com/api/v2/transactions", EXOLIX_PROBE],
    ["Nanswap", () => nanswap("k"), "https://api.nanswap.com/v1/create-order", NANSWAP_PROBE],
    ["Godex", () => godex("k"), "https://api.godex.io/api/v1/transaction", GODEX_PROBE],
    ["1Click", () => oneclick(), `${ONECLICK_BASE}/quote`, ONECLICK_PROBE],
    ["Houdini", () => houdini("k", "s"), "https://api-partner.houdiniswap.com/v2/exchanges", HOUDINI_PROBE],
    ["ChangeNOW", () => changenow("k"), "https://api.changenow.io/v2/exchange", CHANGENOW_PROBE],
  ];
  for (const [name, make, url, body] of cases) {
    it(`${name} posts a body that cannot make an order to its order endpoint`, async () => {
      neverAnOrder(body);
      const seen = answer(400, JSON.stringify({ message: "bad request" }));
      const r = await make().probeOrder!();
      expect(r.up).toBe(true);
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ url, method: "POST", body });
      neverAnOrder(seen[0]!.body as Record<string, unknown>);
    });
  }
  it("1Click's probe is dry", () => {
    expect(ONECLICK_PROBE.dry).toBe(true);
  });
  it("sends the key where orders send it, so an expired key shows", async () => {
    const seen = answer(401, JSON.stringify({ error: "bad key" }));
    expect((await nanswap("k1").probeOrder!()).up).toBe(false);
    expect(seen[0]!.headers["nanswap-api-key"]).toBe("k1");
    await godex("k2").probeOrder!();
    expect(seen[1]!.headers["public-key"]).toBe("k2");
    await houdini("k3", "s3").probeOrder!();
    expect(seen[2]!.headers["Authorization"]).toBe("k3:s3");
    // Asked as the server: no visitor's details.
    expect(seen[2]!.headers["x-user-ip"]).toBe("0.0.0.0");
    await changenow("k4").probeOrder!();
    expect(seen[3]!.headers["x-changenow-api-key"]).toBe("k4");
  });
  it("is absent where no order is made here, or where no safe body is known", () => {
    expect(nanswap(undefined).probeOrder).toBeUndefined();
    expect(godex(undefined).probeOrder).toBeUndefined();
    // WizardSwap answers every body with an empty page, so no JSON check can be read, and its API makes orders even
    // for a wrong address.
    expect(wizardswap().probeOrder).toBeUndefined();
    expect(changenow(undefined).probeOrder).toBeUndefined();
  });
});

describe("Houdini gets no user details", () => {
  // Even when a caller passes a real user context, Houdini gets only our server's values.
  const visitor = { ip: "203.0.113.9", userAgent: "secret browser", timezone: "Asia/Test" };
  const server = { "x-user-ip": "0.0.0.0", "x-user-agent": "unpair", "x-user-timezone": "UTC" };
  const reply = JSON.stringify({
    quotes: [{ quoteId: "q1", type: "standard", swap: "s", swapName: "S", amountIn: 0.1, amountOut: 2 }],
    houdiniId: "h1", depositAddress: "dep", inAmount: 0.1, outAmount: 2, receiverAddress: "pay", status: 0,
  });
  it("sends the server's values with the fresh quote, the order and the status read", async () => {
    const seen = answer(200, reply);
    const h = houdini("k", "s");
    const [quote] = await h.quote({ from: asset("btc"), to: asset("xmr"), amountIn: "0.1", user: visitor });
    await h.createOrder!({ quote: quote!, payoutAddress: "pay", user: visitor });
    await h.order!({ houdiniId: "h1" }, visitor);
    expect(seen.map((s) => `${s.method} ${new URL(s.url).pathname}`)).toEqual(["GET /v2/quotes", "GET /v2/quotes", "POST /v2/exchanges", "GET /v2/orders/h1"]);
    for (const s of seen) {
      expect(s.headers).toMatchObject(server);
      expect(JSON.stringify(s.headers)).not.toMatch(/203\.0\.113\.9|secret browser|Asia\/Test/);
    }
  });
});

describe("order failures that close a company", () => {
  it("counts a key or firewall refusal, too many requests, a server error, and no answer", () => {
    for (const s of [401, 402, 403, 429, 500, 503]) expect(isOutage(new ProviderError("exolix", "x", s))).toBe(true);
    const abort = new Error("aborted");
    abort.name = "AbortError";
    expect(isOutage(abort)).toBe(true);
    expect(isOutage(new TypeError("fetch failed"))).toBe(true);
  });
  it("does not count the user's input, a refused amount, or a moved price", () => {
    expect(isOutage(new ProviderError("exolix", "bad address", 400, "payout"))).toBe(false);
    expect(isOutage(new ProviderError("exolix", "minimum 0.1 XMR", 400))).toBe(false);
    expect(isOutage(new ProviderError("exolix", "Exolix pays only a t-address.", undefined, "payout"))).toBe(false);
    expect(isOutage(new ProviderError("houdini", "the price moved; go back for a new quote", 409))).toBe(false);
    expect(isOutage(new ProviderError("godex", "order came back with a different payout address"))).toBe(false);
    expect(isOutage("text")).toBe(false);
  });
});

