import { afterEach, describe, expect, it } from "vitest";
import { HOME, deeper, knownPair, memory, navFromUrl, pairFromUrl, urlOf, type Nav } from "./nav";

const BASE = "https://example.org/";
const PAIR = { from: "btc", to: "xmr", amount: "0.01", priority: "price", profile: "split" };
/** A token as the server makes it: base64url, 40 characters or more. */
const TOK = "AQ7x" + "Ab_-9".repeat(12);
const parse = (url: string) => { const u = new URL(url); return navFromUrl(u.search, u.hash); };

describe("navFromUrl and urlOf", () => {
  it("open the same place from the link they make", () => {
    const places: Nav[] = [
      HOME,
      { ...HOME, screen: { s: "detail", id: "r4:oneclick+exolix" } },
      { ...HOME, sheets: [{ kind: "routes" }] },
      { ...HOME, sheets: [{ kind: "how" }] },
      { ...HOME, sheets: [{ kind: "makers" }] },
      { ...HOME, order: TOK },
      { ...HOME, route: TOK },
    ];
    for (const n of places) expect(parse(urlOf(BASE, n, PAIR))).toEqual(n);
  });
  it("opens a form at its first address, and keeps the detail it came from", () => {
    const n: Nav = { ...HOME, screen: { s: "form", id: "x", back: "detail", step: 2 } };
    expect(parse(urlOf(BASE, n, PAIR)).screen).toEqual({ s: "form", id: "x", back: "detail", step: 0 });
  });
  it("puts the order token after the #, with no pair, and no sheet that holds data", () => {
    const u = new URL(urlOf(BASE + "?from=btc&order=old", { ...HOME, order: TOK }, PAIR));
    expect([...u.searchParams.keys()]).toEqual([]);
    expect(u.hash).toBe(`#order=${TOK}`);
    // Leaving the order drops the token from the link.
    expect(new URL(urlOf(u.toString(), HOME, PAIR)).hash).toBe("");
    const v = new URL(urlOf(BASE, { ...HOME, sheets: [{ kind: "site", lines: ["a"] }] }, PAIR));
    expect(v.searchParams.get("list")).toBeNull();
    expect(v.searchParams.get("amount")).toBe("0.01");
  });
});

describe("order links", () => {
  it("read a token from the part after the #", () => {
    expect(navFromUrl("", `#order=${TOK}`)).toEqual({ ...HOME, order: TOK });
    expect(navFromUrl("", `#route=${TOK}`)).toEqual({ ...HOME, route: TOK });
    expect(navFromUrl("?from=xmr", `#route=${TOK}`).route).toBe(TOK);
  });
  it("ignore a token that is not one", () => {
    expect(navFromUrl("", "#order=short")).toEqual(HOME);
    expect(navFromUrl("", `#order=${TOK}!`)).toEqual(HOME);
    expect(navFromUrl("", "")).toEqual(HOME);
  });
  it("open a note for an old link with an order id", () => {
    expect(navFromUrl("?order=0123456789abcdef0123456789abcdef")).toEqual({ ...HOME, old: "order" });
    expect(navFromUrl("?route=0123456789abcdef0123456789abcdef")).toEqual({ ...HOME, old: "route" });
    // A new link wins over an old one.
    expect(navFromUrl("?order=abc", `#order=${TOK}`)).toEqual({ ...HOME, order: TOK });
    expect(deeper(HOME, { ...HOME, old: "order" })).toBe(true);
  });
});

describe("deeper", () => {
  it("knows forward from back", () => {
    const detail: Nav = { ...HOME, screen: { s: "detail", id: "a" } };
    expect(deeper(HOME, detail)).toBe(true);
    expect(deeper(detail, HOME)).toBe(false);
    expect(deeper(HOME, { ...HOME, sheets: [{ kind: "fee" }] })).toBe(true);
    const f = (step: number): Nav => ({ ...HOME, screen: { s: "form", id: "a", back: "home", step } });
    expect(deeper(f(0), f(1))).toBe(true);
    expect(deeper(f(1), f(0))).toBe(false);
    expect(deeper(f(2), { ...HOME, order: "x" })).toBe(true);
  });
});

describe("memory", () => {
  afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });
  const fake = () => {
    const m = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
    return m;
  };
  it("keeps nothing until the user turns it on", () => {
    const m = fake();
    memory.set({ from: "zec", to: "xmr", amount: "5" });
    expect(m.has("last")).toBe(false);
    expect(memory.get()).toEqual({});
  });
  it("keeps the last pair when on, forgets it when off, drops bad values, and lives without storage", () => {
    const m = fake();
    memory.setOn(true);
    memory.set({ from: "zec", to: "xmr", amount: "5" });
    expect(memory.get()).toEqual({ from: "zec", to: "xmr", amount: "5" });
    m.set("last", JSON.stringify({ from: "<b>", to: "xmr", amount: "1e9" }));
    expect(memory.get()).toEqual({ to: "xmr" });
    memory.setOn(false);
    expect(m.has("last")).toBe(false);
    expect(memory.get()).toEqual({});
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
    expect(memory.get()).toEqual({});
    expect(memory.on()).toBe(false);
    expect(() => memory.setOn(true)).not.toThrow();
    expect(() => memory.set({ from: "a", to: "b", amount: "1" })).not.toThrow();
  });
  it("keeps Swap in 2 parts with the pair", () => {
    fake();
    memory.setOn(true);
    memory.set({ from: "btc", to: "usdt-tron", amount: "0.1", mode: "parts" });
    expect(memory.get()).toEqual({ from: "btc", to: "usdt-tron", amount: "0.1", mode: "parts" });
    memory.set({ from: "btc", to: "xmr", amount: "0.1", mode: "now" });
    expect(memory.get()).toEqual({ from: "btc", to: "xmr", amount: "0.1" });
    memory.setOn(false);
  });
});

describe("pairFromUrl", () => {
  it("fills the form from a link", () => {
    expect(pairFromUrl("?from=xmr&to=btc")).toEqual({ from: "xmr", to: "btc" });
    expect(pairFromUrl("?from=XMR&to=usdt-tron&amount=2.5")).toEqual({ from: "xmr", to: "usdt-tron", amount: "2.5" });
    expect(pairFromUrl("?amount=0,5")).toEqual({ amount: "0.5" });
    expect(pairFromUrl("")).toEqual({});
  });
  it("fills the other side of a link with one coin: the last pair's side, else BTC, else XMR", () => {
    expect(pairFromUrl("?from=xmr")).toEqual({ from: "xmr", to: "btc" });
    expect(pairFromUrl("?to=xmr")).toEqual({ from: "btc", to: "xmr" });
    expect(pairFromUrl("?from=zec")).toEqual({ from: "zec", to: "btc" });
    expect(pairFromUrl("?from=btc")).toEqual({ from: "btc", to: "xmr" });
    expect(pairFromUrl("?from=zec", { from: "btc", to: "eth" })).toEqual({ from: "zec", to: "eth" });
    expect(pairFromUrl("?to=eth", { from: "eth", to: "btc" })).toEqual({ from: "btc", to: "eth" });
  });
  it("takes any two different coins, and old XMR links still fill", () => {
    expect(pairFromUrl("?from=btc&to=eth")).toEqual({ from: "btc", to: "eth" });
    expect(pairFromUrl("?from=xmr&to=btc")).toEqual({ from: "xmr", to: "btc" });
    expect(pairFromUrl("?from=usdc-eth&to=usdt-tron&amount=500")).toEqual({ from: "usdc-eth", to: "usdt-tron", amount: "500" });
  });
  it("leaves out bad values", () => {
    expect(pairFromUrl("?from=xmr&to=xmr")).toEqual({});
    expect(pairFromUrl("?from=%3Cb%3E&to=xmr&amount=1e9")).toEqual({ from: "btc", to: "xmr" });
    expect(pairFromUrl("?amount=-1")).toEqual({});
  });
  it("reads the links the page makes", () => {
    const pair = { from: "xmr", to: "btc", amount: "3", priority: "price", profile: "split" };
    expect(pairFromUrl(new URL(urlOf(BASE, HOME, pair)).search)).toEqual({ from: "xmr", to: "btc", amount: "3" });
  });
  it("reads Swap in 2 parts: any two coins, and the middle coin", () => {
    expect(pairFromUrl("?from=btc&to=usdt-tron&amount=0.1&mode=parts")).toEqual({ mode: "parts", from: "btc", to: "usdt-tron", amount: "0.1" });
    expect(pairFromUrl("?from=xmr&to=btc&mode=parts")).toEqual({ mode: "parts", from: "xmr", to: "btc" });
    expect(pairFromUrl("?from=btc&to=usdt-tron&mode=parts&middle=zec")).toEqual({ mode: "parts", middle: "zec", from: "btc", to: "usdt-tron" });
    expect(pairFromUrl("?from=btc&to=usdt-tron&mode=parts&middle=eth")).toEqual({ mode: "parts", from: "btc", to: "usdt-tron" });
    expect(pairFromUrl("?from=btc&to=usdt-tron&middle=zec")).toEqual({ from: "btc", to: "usdt-tron" });
    expect(pairFromUrl("?from=btc&mode=parts")).toEqual({ mode: "parts" });
    const zec = urlOf(BASE, HOME, { from: "btc", to: "eth", amount: "1", mode: "parts", middle: "zec" });
    expect(pairFromUrl(new URL(zec).search)).toEqual({ mode: "parts", middle: "zec", from: "btc", to: "eth", amount: "1" });
    expect(pairFromUrl("?from=btc&to=eth&mode=later")).toEqual({ from: "btc", to: "eth" });
    const link = urlOf(BASE, HOME, { from: "btc", to: "ltc", amount: "1", mode: "parts" });
    expect(pairFromUrl(new URL(link).search)).toEqual({ mode: "parts", from: "btc", to: "ltc", amount: "1" });
  });
  it("reads the same coin twice only in 2 parts, and never XMR or ZEC twice", () => {
    expect(pairFromUrl("?from=btc&to=btc&amount=0.1&mode=parts")).toEqual({ mode: "parts", from: "btc", to: "btc", amount: "0.1" });
    expect(pairFromUrl("?from=btc&to=btc&mode=parts&middle=zec")).toEqual({ mode: "parts", middle: "zec", from: "btc", to: "btc" });
    expect(pairFromUrl("?from=btc&to=btc&amount=0.1")).toEqual({ amount: "0.1" });
    expect(pairFromUrl("?from=xmr&to=xmr&mode=parts")).toEqual({ mode: "parts" });
    expect(pairFromUrl("?from=zec&to=zec&mode=parts")).toEqual({ mode: "parts" });
    const link = urlOf(BASE, HOME, { from: "ltc", to: "ltc", amount: "2", mode: "parts" });
    expect(pairFromUrl(new URL(link).search)).toEqual({ mode: "parts", from: "ltc", to: "ltc", amount: "2" });
  });
});

describe("knownPair", () => {
  const ids = ["btc", "xmr", "zec"];
  it("keeps a known pair", () => {
    expect(knownPair("xmr", "zec", ids)).toEqual({ from: "xmr", to: "zec" });
  });
  it("changes a coin the page does not have", () => {
    expect(knownPair("foo", "xmr", ids)).toEqual({ from: "btc", to: "xmr" });
    expect(knownPair("xmr", "foo", ids)).toEqual({ from: "xmr", to: "btc" });
    expect(knownPair("zec", "foo", ids)).toEqual({ from: "zec", to: "xmr" });
    expect(knownPair("foo", "bar", ids)).toEqual({ from: "btc", to: "xmr" });
  });
});

describe("links under a sub path", () => {
  it("keep the path of the page", () => {
    const u = new URL(urlOf("https://unpair.example/swap/?from=xmr", { ...HOME, screen: { s: "detail", id: "exolix" } }, { from: "btc", to: "eth", amount: "1" }));
    expect(u.pathname).toBe("/swap/");
    expect(u.searchParams.get("detail")).toBe("exolix");
    expect(new URL(urlOf("https://unpair.example/swap/", { ...HOME, route: "T".repeat(48) }, {})).toString()).toBe(`https://unpair.example/swap/#route=${"T".repeat(48)}`);
  });
});
