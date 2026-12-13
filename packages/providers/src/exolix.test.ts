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
