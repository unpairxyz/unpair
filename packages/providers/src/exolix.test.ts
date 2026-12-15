import { describe, expect, it } from "vitest";
import { refusal } from "./exolix.js";

describe("Exolix refusals", () => {
  it("says the firewall may have stopped the order when the answer is a page", () => {
    const m = refusal(403, "<html><head><title>Attention Required! | Cloudflare</title></head></html>");
    expect(m).toContain("HTTP 403");
    expect(m).toContain("Attention Required");
    expect(m).toContain("Pick another route");
  });
  it("keeps Exolix's own reason", () => {
    expect(refusal(400, { error: "Amount to exchange is below the possible min amount" })).toContain("below the possible min");
    expect(refusal(400, { errors: { amount: "amount must be a positive number" } })).toContain("positive number");
  });
  it("says there was no reason when the JSON has none", () => {
    expect(refusal(403, {})).toContain("gave no reason");
  });
});

describe("calls to companies", () => {
  it("send a plain user agent unless one is given, since some firewalls stop Node's default", async () => {
    const { getJson, USER_AGENT } = await import("./types.js");
    const seen: Record<string, string>[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (_u: string, init?: RequestInit) => { seen.push(init?.headers as Record<string, string>); return new Response("{}"); }) as typeof fetch;
    try {
      await getJson("https://a.test/x", { queue: false, headers: { accept: "application/json" } });
      await getJson("https://a.test/y", { queue: false, headers: { "User-Agent": "own" } });
    } finally { globalThis.fetch = real; }
    expect(seen[0]).toMatchObject({ accept: "application/json", "user-agent": USER_AGENT });
    expect(seen[1]).toEqual({ "User-Agent": "own" });
  });
});

describe("Exolix fixed and floating rates", () => {
  const RATE = { fromAmount: 0.05, minAmount: 0.001, maxAmount: 10, message: null };
  const req = async () => {
    const { asset } = await import("@unpair/core");
    return { from: asset("btc"), to: asset("xmr"), amountIn: "0.05", user: { country: null } } as never;
  };
  /** A fetch that answers the rate calls; `fixed` is the answer to rateType=fixed, or an error to throw. */
  const mock = (fixed: number | Error | { status: number }) => {
    const urls: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (u: string) => {
      urls.push(String(u));
      const type = new URL(String(u)).searchParams.get("rateType");
      if (type === "fixed") {
        if (fixed instanceof Error) throw fixed;
        if (typeof fixed === "object") return new Response("{}", { status: fixed.status });
        return new Response(JSON.stringify({ ...RATE, toAmount: fixed }));
      }
      return new Response(JSON.stringify({ ...RATE, toAmount: 6.3266 }));
    }) as typeof fetch;
    return { urls, restore: () => { globalThis.fetch = real; } };
  };

  it("returns a floating and a fixed quote, each with its own rate type", async () => {
    const { exolix, FIXED_NOTE } = await import("./exolix.js");
    const m = mock(6.1849);
    try {
      const qs = await exolix().quote(await req());
      expect(m.urls.map((u) => new URL(u).searchParams.get("rateType")).sort()).toEqual(["fixed", "float"]);
      expect(qs.map((q) => [q.routeId, q.rateType, q.amountOut, q.facts.rate])).toEqual([["exolix", "float", "6.3266", "floating"], ["exolix:fixed", "fixed", "6.1849", "fixed"]]);
      expect(qs[1]!.notes).toContain(FIXED_NOTE);
      expect(qs[1]!.sourceEndpoint).toContain("rateType=fixed");
      expect(qs[0]!.notes).not.toContain(FIXED_NOTE);
    } finally { m.restore(); }
  });

  it("still returns the floating quote when the fixed call fails or has no amount", async () => {
    const { exolix } = await import("./exolix.js");
    for (const bad of [new TypeError("fetch failed"), { status: 500 }, 0]) {
      const m = mock(bad);
      try {
        const qs = await exolix().quote(await req());
        expect(qs.map((q) => q.routeId)).toEqual(["exolix"]);
      } finally { m.restore(); }
    }
  });

  it("makes the order with the rate type of the picked quote", async () => {
    const { exolix, rateOf } = await import("./exolix.js");
    const payout = "44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A";
    const m = mock(6.1849);
    let qs;
    try { qs = await exolix().quote(await req()); } finally { m.restore(); }
    const bodies: Record<string, unknown>[] = [];
    const real = globalThis.fetch;
    // A mocked answer: no call leaves this test.
    globalThis.fetch = (async (_u: string, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(b);
      return new Response(JSON.stringify({ id: "x1", amount: 0.05, amountTo: b["rateType"] === "fixed" ? 6.1849 : 6.3266, status: "wait", depositAddress: "bc1qdeposit", withdrawalAddress: payout }));
    }) as typeof fetch;
    try {
      for (const q of qs) await exolix().createOrder!({ quote: q, payoutAddress: payout } as never);
    } finally { globalThis.fetch = real; }
    expect(bodies.map((b) => b["rateType"])).toEqual(["float", "fixed"]);
    expect(rateOf(qs[1]!)).toBe("fixed");
  });

  it("refuses a fixed order that pays clearly less than the fixed quote", async () => {
    const { exolix } = await import("./exolix.js");
    const payout = "44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A";
    const m = mock(6.1849);
    let qs;
    try { qs = await exolix().quote(await req()); } finally { m.restore(); }
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ id: "x2", amount: 0.05, amountTo: 6.0, status: "wait", depositAddress: "bc1qdeposit", withdrawalAddress: payout }))) as typeof fetch;
    try {
      await expect(exolix().createOrder!({ quote: qs[1]!, payoutAddress: payout } as never)).rejects.toThrow(/fixed price fell/);
    } finally { globalThis.fetch = real; }
  });

  it("probes the order endpoint once for both rate types", async () => {
    const { exolix, EXOLIX_PROBE } = await import("./exolix.js");
    let n = 0;
    const real = globalThis.fetch;
    globalThis.fetch = (async () => { n++; return new Response(JSON.stringify({ errors: { amount: "amount must be a positive number" } }), { status: 400 }); }) as typeof fetch;
    try { await exolix().probeOrder!(); } finally { globalThis.fetch = real; }
    expect(n).toBe(1);
    expect(EXOLIX_PROBE.amount).toBe("0");
  });
});

describe("Exolix facts", () => {
  it("carry the report of a worse rate on flagged deposits, with its source", async () => {
    const { FACTS, terms } = await import("@unpair/core");
    const f = FACTS.exolix;
    expect(f.kycNote).toContain("OrangeFren reports that Exolix may give a worse rate, up to 2.5%, on deposits its AML check flags. Exolix's terms say there is no other fee during the swap.");
    expect(f.sources).toContainEqual({ about: "report: worse rate up to 2.5% on flagged deposits", url: "https://orangefren.com/service/exolix/", readAt: "2026-12-15" });
    expect(f.sources.find((s) => s.url === "https://exolix.com/terms")?.readAt).toBe("2026-12-15");
    const id = terms({ facts: f, notes: [] } as never).find((t) => t.key === "id");
    expect(id?.detail).toContain("OrangeFren reports");
  });
});
