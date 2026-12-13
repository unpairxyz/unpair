import { afterEach, describe, expect, it } from "vitest";
import { FROM_FILE, FROM_LINK, KEEP_ENDED_MS, ORDERS_FILE_MAX_BYTES, ended, links, moveLink, movedLinks, ordersFile, ordersFileName, readOrdersFile } from "./links";

describe("saved order links", () => {
  afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });
  const fake = () => {
    const m = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
    return m;
  };
  const link = (id: string, stage: number, token = `t-${id}-${stage}`) => ({ kind: "route" as const, id, token, stage, label: "BTC to XMR" });

  it("keep the newest copy of each order, newest order first", () => {
    fake();
    links.save(link("a", 1), 1000);
    links.save(link("b", 1), 2000);
    links.save(link("a", 2), 3000);
    // "b" was made last, so it stays first. A new copy of "a" does not move it up.
    expect(links.list(3000).map((l) => l.token)).toEqual(["t-b-1", "t-a-2"]);
    // An older copy does not replace a newer one.
    links.save(link("a", 1), 4000);
    expect(links.list(4000).find((l) => l.id === "a")?.token).toBe("t-a-2");
  });

  it("keep the time an order was made when a poll saves it again", () => {
    fake();
    links.save(link("a", 1), 1000);
    links.save(link("a", 1), 5000);
    links.save(link("a", 2), 9000);
    const [a] = links.list(9000);
    expect(a?.made).toBe(1000);
    expect(a?.at).toBe(9000);
    // An entry saved before "made" existed is still read.
    localStorage.setItem("orders", JSON.stringify([{ kind: "route", id: "o", token: "t", stage: 1, label: "BTC to XMR", at: 4000 }]));
    expect(links.list(9000).map((l) => [l.id, l.made])).toEqual([["o", undefined]]);
    // Its first save after that keeps the best time it has: the last save.
    links.save(link("o", 1), 9000);
    expect(links.list(9000)[0]?.made).toBe(4000);
  });

  it("find a newer copy of a link opened from an old one", () => {
    fake();
    links.save(link("a", 2), 1000);
    expect(links.newer("a", 1, 1000)?.token).toBe("t-a-2");
    expect(links.newer("a", 2, 1000)).toBeNull();
    expect(links.newer("b", 0, 1000)).toBeNull();
  });

  it("forget an order when it ends, and any link after 30 days", () => {
    const m = fake();
    links.save(link("a", 1), 0);
    links.save(link("b", 1), 0);
    links.remove("a", 0);
    expect(links.list(0).map((l) => l.id)).toEqual(["b"]);
    expect(links.list(31 * 24 * 3600_000)).toEqual([]);
    links.remove("b", 0);
    expect(m.has("orders")).toBe(false);
    expect(ended("done")).toBe(true);
    expect(ended("waiting_deposit")).toBe(false);
  });

  it("remove all saved links at once", () => {
    const m = fake();
    links.save(link("a", 1), 0);
    links.save(link("b", 1), 0);
    links.clear();
    expect(links.list(0)).toEqual([]);
    expect(m.has("orders")).toBe(false);
    // Nothing to clear, and no storage: no error.
    expect(() => links.clear()).not.toThrow();
    delete (globalThis as { localStorage?: unknown }).localStorage;
    expect(() => links.clear()).not.toThrow();
  });

  it("live without storage, and drop bad entries", () => {
    expect(links.list()).toEqual([]);
    expect(() => links.save(link("a", 1))).not.toThrow();
    const m = fake();
    m.set("orders", "not json");
    expect(links.list()).toEqual([]);
    m.set("orders", JSON.stringify([{ kind: "x" }, { ...link("a", 1), at: Date.now() }]));
    expect(links.list().map((l) => l.id)).toEqual(["a"]);
  });
});

describe("orders moved from the old address", () => {
  afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; delete (globalThis as { window?: unknown }).window; });
  const fake = () => {
    const m = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
    const replaced: string[] = [];
    (globalThis as { window?: unknown }).window = { history: { state: null, replaceState: (_s: unknown, _t: string, u: string) => { replaced.push(u); } } };
    return { m, replaced };
  };
  const tok = (n: number) => `T${String(n).padStart(3, "0")}${"x".repeat(44)}`;
  const entry = (n: number) => ({ kind: "route" as const, id: `id${n}`, token: tok(n), stage: 1, label: "BTC to XMR" });
  const enc = (v: unknown) => btoa(JSON.stringify(v)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  it("reads the valid entries, drops bad ones, clears the #, and saves nothing on its own", () => {
    const { m, replaced } = fake();
    const list = [entry(1), { ...entry(2), token: "short" }, { ...entry(3), kind: "other" }, { ...entry(4), label: "<b>x</b>" }, entry(5)];
    const got = links.readHash({ hash: `#import=${enc(list)}`, pathname: "/swap/", search: "?from=btc" }, true);
    expect(got.map((l) => l.id)).toEqual(["id1", "id5"]);
    expect(replaced).toEqual(["/swap/?from=btc"]);
    expect(m.has("orders")).toBe(false);
  });
  it("reads nothing when the build does not turn it on, and still clears the #", () => {
    const { replaced } = fake();
    expect(links.readHash({ hash: `#import=${enc([entry(1)])}`, pathname: "/", search: "" }, false)).toEqual([]);
    expect(replaced).toEqual(["/"]);
  });
  it("after a yes, keeps them marked, with no label or stage from the link", () => {
    fake();
    links.save({ ...entry(9), token: tok(99), stage: 2, label: "BTC to XMR" }, 500);
    const n = links.addMoved([{ ...entry(1), stage: 99, label: "My swap" }, entry(5), { ...entry(9), stage: 50 }], 1000);
    expect(n).toBe(2);
    const all = links.list(1000);
    expect(all.map((l) => l.id)).toEqual(["id1", "id5", "id9"]);
    expect(all[0]).toMatchObject({ label: FROM_LINK, stage: 0, fromLink: true });
    // The order this browser had is not touched.
    expect(all[2]).toMatchObject({ token: tok(99), stage: 2 });
    // A marked entry is never used as a newer copy of an order.
    expect(links.newer("id1", 0, 1000)).toBeNull();
    // Opening the order replaces the mark with what the server says.
    links.save({ ...entry(1), stage: 1, label: "BTC to XMR" }, 2000);
    expect(links.list(2000).find((l) => l.id === "id1")).toEqual({ ...entry(1), stage: 1, label: "BTC to XMR", at: 2000, made: 1000 });
  });
  it("keeps at most 10", () => {
    fake();
    const list = Array.from({ length: 14 }, (_, i) => entry(i));
    expect(movedLinks(`#import=${enc(list)}`)).toHaveLength(10);
    expect(links.readHash({ hash: `#import=${enc(list)}`, pathname: "/", search: "" }, true)).toHaveLength(10);
  });
  it("ignores a broken or missing list", () => {
    fake();
    expect(movedLinks("#import=%%%")).toEqual([]);
    expect(movedLinks(`#import=${enc({ not: "a list" })}`)).toEqual([]);
    expect(links.readHash({ hash: "#route=abc", pathname: "/", search: "" }, true)).toEqual([]);
  });
  it("makes a link that the new address reads back", () => {
    fake();
    const saved = [{ ...entry(1), at: 1 }, { ...entry(2), at: 2 }];
    const link = moveLink("https://unpair.example/", saved);
    expect(link.startsWith("https://unpair.example/#import=")).toBe(true);
    expect(movedLinks(new URL(link).hash).map((l) => l.id)).toEqual(["id1", "id2"]);
    expect(link).not.toContain('"at"');
  });

  it("know an order only after this browser saved it, also with storage off", () => {
    const m = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
    const link = (id: string, stage: number) => ({ kind: "route" as const, id, token: `t-${id}-${stage}`, stage, label: "BTC to XMR" });
    expect(links.known("k1")).toBe(false);
    links.save(link("k1", 1));
    expect(links.known("k1")).toBe(true);
    // Storage that throws: the page still knows what it saved in this visit.
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => { throw new Error("off"); }, setItem: () => { throw new Error("off"); }, removeItem: () => { throw new Error("off"); } };
    expect(links.known("k2")).toBe(false);
    links.save(link("k2", 1));
    expect(links.known("k2")).toBe(true);
  });
});

describe("finished orders", () => {
  afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });
  const fake = () => {
    const m = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
    return m;
  };
  const link = (id: string, stage: number) => ({ kind: "route" as const, id, token: `t-${id}-${stage}`, stage, label: "BTC to XMR" });

  it("keeps a finished order 7 days from the first time it was seen finished", () => {
    fake();
    links.save(link("a", 1), 1000);
    links.finish(link("a", 2), 5000);
    expect(links.list(5000)).toEqual([{ ...link("a", 2), at: 5000, made: 1000, ended: 5000 }]);
    // A later poll of the same finished order does not move the 7 days.
    links.finish(link("a", 2), 9000);
    expect(links.list(9000)[0]?.ended).toBe(5000);
    expect(links.list(5000 + KEEP_ENDED_MS - 1).map((l) => l.id)).toEqual(["a"]);
    expect(links.list(5000 + KEEP_ENDED_MS)).toEqual([]);
  });
  it("keeps an open order 30 days, a finished one 7", () => {
    fake();
    links.save(link("open", 1), 0);
    links.finish(link("done", 1), 0);
    expect(links.list(8 * 24 * 3600_000).map((l) => l.id)).toEqual(["open"]);
  });
  it("lets a new order push out a finished one first, not the oldest open one", () => {
    fake();
    links.save(link("old-open", 1), 0);
    links.finish(link("done", 1), 50);
    for (let i = 0; i < 9; i++) links.save(link(`n${i}`, 1), 100 + i);
    const ids = links.list(200).map((l) => l.id);
    expect(ids).toHaveLength(10);
    expect(ids).toContain("old-open");
    expect(ids).not.toContain("done");
  });
  it("drops an entry with a bad end time", () => {
    const m = fake();
    m.set("orders", JSON.stringify([{ ...link("a", 1), at: 10, ended: "soon" }, { ...link("b", 1), at: 10, ended: 10 }]));
    expect(links.list(20).map((l) => l.id)).toEqual(["b"]);
  });
  it("does not let an older copy replace a finished order", () => {
    fake();
    links.finish(link("a", 2), 1000);
    links.save(link("a", 1), 2000);
    expect(links.list(2000)[0]).toMatchObject({ stage: 2, ended: 1000 });
  });
});

describe("the orders file", () => {
  afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });
  const fake = () => {
    const m = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
    return m;
  };
  const tok = (n: number) => `T${String(n).padStart(3, "0")}${"x".repeat(44)}`;
  const entry = (n: number) => ({ kind: "order" as const, id: `id${n}`, token: tok(n), stage: 1, label: "BTC to XMR" });
  const file = (orders: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ format: "unpair-orders", version: 1, orders, ...extra });

  it("writes a versioned JSON file with only what opens each order, and reads it back", () => {
    const text = ordersFile([{ ...entry(1), at: 5, made: 3, ended: 4 }, { ...entry(2), at: 6, fromLink: true }]);
    const v = JSON.parse(text) as Record<string, unknown>;
    expect(v["format"]).toBe("unpair-orders");
    expect(v["version"]).toBe(1);
    expect(v["orders"]).toEqual([entry(1), entry(2)]);
    expect(text).not.toMatch(/"at"|"made"|"ended"|"fromLink"/);
    expect(readOrdersFile(text)).toEqual([entry(1), entry(2)]);
  });
  it("names the file by the day", () => {
    expect(ordersFileName(new Date(2026, 11, 3, 9).getTime())).toBe("unpair-orders-2026-12-03.json");
  });
  it("is not an orders file: other JSON, another version, a broken text, a list alone", () => {
    expect(readOrdersFile("not json")).toBeNull();
    expect(readOrdersFile("")).toBeNull();
    expect(readOrdersFile(JSON.stringify([entry(1)]))).toBeNull();
    expect(readOrdersFile("null")).toBeNull();
    expect(readOrdersFile(file([entry(1)], { version: 2 }))).toBeNull();
    expect(readOrdersFile(file([entry(1)], { version: "1" }))).toBeNull();
    expect(readOrdersFile(file([entry(1)], { format: "other" }))).toBeNull();
    expect(readOrdersFile(file({ id1: entry(1) }))).toBeNull();
    expect(readOrdersFile(`${file([entry(1)])}${" ".repeat(ORDERS_FILE_MAX_BYTES)}`)).toBeNull();
  });
  it("drops each bad entry, a second copy of an order, and any field it does not know", () => {
    const got = readOrdersFile(file([
      entry(1),
      { ...entry(2), token: "short" },
      { ...entry(3), kind: "other" },
      { ...entry(4), label: "<img src=x onerror=alert(1)>" },
      { ...entry(5), id: "../../x" },
      { ...entry(6), stage: -1 },
      { ...entry(7), stage: 1.5 },
      { ...entry(8), token: `${tok(8)}"><script>` },
      "a string", null, 42,
      { ...entry(1), token: tok(99) },
      { ...entry(9), at: 1, ended: 1, fromLink: true, __proto__: { x: 1 }, extra: "y" },
    ]));
    expect(got).toEqual([entry(1), entry(9)]);
  });
  it("reads at most 10 orders", () => {
    expect(readOrdersFile(file(Array.from({ length: 14 }, (_, i) => entry(i))))).toHaveLength(10);
  });
  it("adds the orders marked as from a file, and keeps what the browser has", () => {
    fake();
    links.save({ ...entry(1), token: tok(50), stage: 3 }, 500);
    const got = readOrdersFile(file([entry(1), entry(2)]))!;
    expect(links.addMoved(got, 1000, FROM_FILE)).toBe(1);
    const all = links.list(1000);
    expect(all.find((l) => l.id === "id2")).toMatchObject({ label: FROM_FILE, stage: 0, fromLink: true });
    expect(all.find((l) => l.id === "id1")).toMatchObject({ token: tok(50), stage: 3 });
    // A second load adds nothing.
    expect(links.addMoved(got, 2000, FROM_FILE)).toBe(0);
  });
  it("does not push out an open order when the list is full", () => {
    fake();
    for (let i = 0; i < 10; i++) links.save({ ...entry(100 + i), token: tok(100 + i) }, 100 + i);
    const got = readOrdersFile(file([entry(1), entry(2)]))!;
    expect(links.addMoved(got, 1000, FROM_FILE)).toBe(0);
    expect(links.list(1000).map((l) => l.id)).not.toContain("id1");
    expect(links.list(1000)).toHaveLength(10);
  });
  it("lets a loaded order take the place of a finished one, not of an open one", () => {
    fake();
    for (let i = 0; i < 8; i++) links.save({ ...entry(100 + i), token: tok(100 + i) }, 100 + i);
    links.finish({ ...entry(200), token: tok(200) }, 300);
    links.finish({ ...entry(201), token: tok(201) }, 301);
    const got = readOrdersFile(file([entry(1), entry(2), entry(3)]))!;
    expect(links.addMoved(got, 1000, FROM_FILE)).toBe(2);
    const ids = links.list(1000).map((l) => l.id);
    expect(ids).toHaveLength(10);
    expect(ids.filter((id) => id.startsWith("id10"))).toHaveLength(8);
    expect(ids).not.toContain("id200");
    expect(ids).not.toContain("id201");
  });
});
