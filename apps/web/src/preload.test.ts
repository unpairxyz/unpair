import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Priority } from "@unpair/core";
import { preloaded, quotesPath } from "./api";
import { memory, pairFromUrl } from "./nav";

/** Run public/preload.js with a fake browser. It gives the paths it asked for. */
function run(search: string, store: Record<string, string> = {}, hash = ""): string[] {
  const code = readFileSync(new URL("../public/preload.js", import.meta.url), "utf8");
  const asked: string[] = [];
  const win: { __unpairPre?: Record<string, unknown> } = {};
  const ls = { getItem: (k: string) => store[k] ?? null };
  const fetch = (p: string) => { asked.push(p); return Promise.resolve(new Response("{}")); };
  new Function("window", "location", "localStorage", "fetch", code)(win, { search, hash }, ls, fetch);
  expect(Object.keys(win.__unpairPre ?? {})).toEqual(asked);
  return asked;
}

/** The quotes link the page asks for first, with the same rules as App (Swap now, the default sort). */
function pageLink(search: string, store: Record<string, string> = {}): string {
  const g = globalThis as unknown as { localStorage?: unknown };
  g.localStorage = { getItem: (k: string) => store[k] ?? null, setItem() {}, removeItem() {} };
  const linked = pairFromUrl(search, memory.get());
  const last = linked.from || linked.amount ? {} : memory.get();
  delete g.localStorage;
  const p = new URLSearchParams(search).get("priority");
  // The first ask when the page opens is the page's own: auto=1, so the server does not ask Trocador.
  return quotesPath(linked.from ?? last.from ?? "btc", linked.to ?? last.to ?? "xmr", linked.amount ?? last.amount ?? "0.01", (p ?? "price") as Priority, "now", undefined, true);
}

describe("preload.js: the first calls start before the page's code", () => {
  it("asks for the same quotes link as the page", () => {
    const kept = { keep: "1", last: JSON.stringify({ from: "eth", to: "zec", amount: "0.5" }) };
    for (const [s, store] of [["", {}], ["?from=xmr&to=btc&amount=2", {}], ["?from=ltc", kept], ["?to=btc", {}], ["", kept], ["?amount=3", kept], ["?from=btc&to=xmr&amount=1,5", {}], ["?from=btc&to=xmr&priority=speed", {}]] as const) {
      expect(run(s, store), s).toEqual(["/v1/config", "/v1/assets", pageLink(s, store)]);
    }
  });
  it("asks with auto=1: opening the page is not the person's ask", () => {
    for (const s of ["", "?from=btc&to=xmr&amount=2"]) expect(run(s)[2], s).toMatch(/&auto=1$/);
  });
  it("asks for no prices on an order page or for Swap in 2 parts", () => {
    expect(run("", {}, "#route=abc")).toEqual(["/v1/config", "/v1/assets"]);
    expect(run("?order=abc")).toEqual(["/v1/config", "/v1/assets"]);
    expect(run("?from=btc&to=eth&mode=parts")).toEqual(["/v1/config", "/v1/assets"]);
    expect(run("", { keep: "1", last: JSON.stringify({ from: "btc", to: "eth", mode: "parts" }) })).toEqual(["/v1/config", "/v1/assets"]);
  });
  it("is used once, and only while it is fresh", () => {
    const p = Promise.resolve(new Response("{}"));
    const w = { __unpairPre: { "/v1/a": { at: 1_000, p }, "/v1/b": { at: 1_000, p } } };
    expect(preloaded("/v1/a", 2_000, w)).toBe(p);
    expect(preloaded("/v1/a", 2_000, w)).toBeUndefined();
    expect(preloaded("/v1/b", 20_000, w)).toBeUndefined();
    expect(preloaded("/v1/c", 2_000, {})).toBeUndefined();
  });
});
