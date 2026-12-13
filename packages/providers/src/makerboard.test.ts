import { ASSETS, type Asset } from "@unpair/core";
import { describe, expect, it } from "vitest";
import type { FeeRates } from "./btcfees.js";
import { BOARD_SOURCE, CAPACITY_NOTE, CHECKED_CAPACITY_NOTE, eigenwallet, fromBoard } from "./eigenwallet.js";
import { BOARD_MAX_AGE_MS, boardPicks, dialAddress, makerBoard, type BoardMaker, type MakerBoard } from "./makerboard.js";

export function boardMaker(over: Partial<BoardMaker> = {}): BoardMaker {
  return {
    peer_id: "12D3KooWAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    version: "5.1.0",
    online: true,
    listed: true,
    clearnet: true,
    onion: true,
    via: "clearnet",
    addresses: ["/onion3/abc:9939", "/dns4/maker.example/tcp/443/wss"],
    rendezvous: 3,
    latency_ms: 400,
    quote: { price_sats: 650_000, min_sats: 100_000, max_sats: 50_000_000, refund: "partial", deposit_ratio: 0.01, at: 1_000 },
    reserve: { state: "verified", bucket: "20 to 50 XMR", floor_xmr: 20, covers_max: false, nodes: 2, checked_at: 1_000 },
    checked_max_sats: 13_000_000,
    group: { id: "abc123", size: 1 },
    uptime_24h: 0.98,
    uptime_7d: 0.95,
    vs_median_pct: -0.5,
    change_24h_pct: 0.2,
    first_seen: 0,
    last_seen: 1_000,
    last_ok: 1_000,
    error: null,
    ...over,
  };
}

const rates: FeeRates = { fast: 2, halfHour: 1, state: "live", source: "test" } as FeeRates;
const btc = ASSETS.find((a) => a.id === "btc") as Asset;
const xmr = ASSETS.find((a) => a.id === "xmr") as Asset;
const user = { ip: "0.0.0.0", userAgent: "t", timezone: "UTC" };

function fakeBoard(makers: BoardMaker[], updatedAt = Math.floor(Date.now() / 1000)): MakerBoard {
  return { makers: async () => ({ updatedAt, makers }), summary: async () => { throw new Error("unused"); } };
}

describe("board picks", () => {
  it("keeps only online, selling, checked makers that are up most of the day", () => {
    const ok = boardMaker();
    const list = [
      ok,
      boardMaker({ peer_id: "offline", online: false }),
      boardMaker({ peer_id: "no-max", quote: { ...ok.quote!, max_sats: 0 } }),
      boardMaker({ peer_id: "no-price", quote: { ...ok.quote!, price_sats: 0 } }),
      boardMaker({ peer_id: "failed", reserve: { ...ok.reserve, state: "failed" } }),
      boardMaker({ peer_id: "none", reserve: { ...ok.reserve, state: "none" }, checked_max_sats: null }),
      boardMaker({ peer_id: "tiny", checked_max_sats: 0 }),
      boardMaker({ peer_id: "flaky", uptime_24h: 0.3 }),
      boardMaker({ peer_id: "new", uptime_24h: null }),
    ];
    expect(boardPicks(list).map((m) => m.peer_id)).toEqual([ok.peer_id, "new"]);
  });

  it("dials clearnet first", () => {
    expect(dialAddress(boardMaker())).toBe("/dns4/maker.example/tcp/443/wss");
    expect(dialAddress(boardMaker({ addresses: ["/onion3/abc:9939"] }))).toBe("/onion3/abc:9939");
  });

  it("caps the max at the checked max", () => {
    const [m] = fromBoard([boardMaker()]);
    expect(m!.maxSwapAmount).toBe(13_000_000);
    expect(m!.price).toBe(650_000);
  });
});

describe("eigenwallet with the board", () => {
  it("quotes board makers at their live price, capped at the checked size", async () => {
    const p = eigenwallet(async () => rates, fakeBoard([boardMaker(), boardMaker({ peer_id: "12D3KooWBBBB", online: false })]));
    const small = await p.quote({ from: btc, to: xmr, amountIn: "0.01", user });
    expect(small).toHaveLength(1);
    expect(small[0]!.sourceEndpoint).toBe(BOARD_SOURCE);
    expect(small[0]!.capacity).toBe(CHECKED_CAPACITY_NOTE);
    expect(Number(small[0]!.maxIn)).toBeGreaterThan(0.13);
    expect(Number(small[0]!.maxIn)).toBeLessThan(0.14);
    expect(small[0]!.notes.some((n) => n.includes("reserve proof on 2 Monero nodes: 20 to 50 XMR"))).toBe(true);
    expect(small[0]!.notes.some((n) => n.includes("98% of our checks"))).toBe(true);
    expect(small[0]!.notes.at(-1)).toBe("Needs the eigenwallet desktop app.");
    // The app's offer list shows the maker's own limits, so the ref keeps them beside the checked max.
    expect(small[0]!.ref).toMatchObject({ peerId: boardMaker().peer_id, priceSats: 650_000, minSats: boardMaker().quote!.min_sats, maxSats: boardMaker().quote!.max_sats });
    // Above the checked max: no quote, even though the maker states 0.5 BTC.
    expect(await p.quote({ from: btc, to: xmr, amountIn: "0.3", user })).toHaveLength(0);
  });

  it("falls back to the public list when the board fails, is old, or has no maker to offer", async () => {
    const list = [{ peerId: "12D3KooWLIST", multiAddr: "/dns4/list.example/tcp/443/wss", testnet: false, version: "5.1.0", price: 650_000, minSwapAmount: 1000, maxSwapAmount: 100_000_000, age: 1 }];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify(list), { status: 200 })) as typeof fetch;
    try {
      const broken: MakerBoard = { makers: async () => { throw new Error("down"); }, summary: async () => { throw new Error("down"); } };
      const q = await eigenwallet(async () => rates, broken).quote({ from: btc, to: xmr, amountIn: "0.3", user });
      expect(q).toHaveLength(1);
      expect(q[0]!.capacity).toBe(CAPACITY_NOTE);
      expect(q[0]!.sourceEndpoint).toContain("api.eigenwallet.org");
      // A board that answers on time but has no maker to offer: no proof was checked.
      const unchecked = fakeBoard([boardMaker({ reserve: { state: "unavailable", bucket: null, floor_xmr: null, covers_max: null, nodes: 0, checked_at: 1_000 }, checked_max_sats: null })]);
      const q2 = await eigenwallet(async () => rates, unchecked).quote({ from: btc, to: xmr, amountIn: "0.3", user });
      expect(q2).toHaveLength(1);
      expect(q2[0]!.sourceEndpoint).toContain("api.eigenwallet.org");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("a shared wallet is named in the notes", async () => {
    const p = eigenwallet(async () => rates, fakeBoard([boardMaker({ group: { id: "g", size: 3 } })]));
    const [q] = await p.quote({ from: btc, to: xmr, amountIn: "0.01", user });
    expect(q!.notes).toContain("It shares one wallet with 2 other makers.");
  });
});

describe("board client", () => {
  it("reads makers and refuses old data", async () => {
    let now = 2_000_000_000_000;
    const calls: string[] = [];
    const fetchJson = (async (url: string) => {
      calls.push(url);
      return { status: 200, body: { updated_at: 2_000_000_000, makers: [boardMaker()] } };
    }) as never;
    const b = makerBoard("http://127.0.0.1:8397/", fetchJson, () => now);
    expect((await b.makers()).makers).toHaveLength(1);
    expect(calls).toEqual(["http://127.0.0.1:8397/makers"]);
    // Cached for a minute.
    await b.makers();
    expect(calls).toHaveLength(1);
    now += BOARD_MAX_AGE_MS + 1;
    await expect(b.makers()).rejects.toThrow("old");
  });

  it("refuses a bad answer", async () => {
    const b = makerBoard("http://x", (async () => ({ status: 500, body: "no" })) as never);
    await expect(b.makers()).rejects.toThrow("500");
    await expect(b.summary()).rejects.toThrow("500");
  });
});
