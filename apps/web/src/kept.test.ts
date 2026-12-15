import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { quotesPath, type PublicQuote, type PublicRoute, type QuotesResponse } from "./api";
import { KEPT_MAX_MS, TYPING_PAUSE_MS, keepOf, keptEnded, keptTag, mergeKept, onDemand, pageAsk, untilOf } from "./kept";
import { tagsOf } from "./view";

const T0 = Date.parse("2026-12-15T10:00:00.000Z");
const leg = (provider: string, extra: object = {}) => ({ provider, name: provider, from: "btc", to: "xmr", fetchedAt: new Date(T0).toISOString(), ...extra });
const route = (routeId: string, provider: string, extra: object = {}) =>
  ({ routeId, kind: "R1", name: "Direct", legs: [leg(provider)], splitKnowledge: false, amountOut: "13", badges: [], factsStale: false, ...extra }) as unknown as PublicRoute;
const quote = (routeId: string, provider: string) => ({ routeId, provider } as PublicQuote);
const answer = (over: Partial<QuotesResponse> = {}): QuotesResponse => ({
  from: "btc", to: "xmr", amount: "0.1", priority: "price", profile: "split", mode: "now", pick: null, picks: null,
  routes: [route("exolix", "exolix", { pick: true }), route("trocador:ex", "trocador"), route("godex", "godex")],
  quotes: [quote("exolix", "exolix"), quote("trocador:ex", "trocador"), quote("godex", "godex")],
  failures: [], quoteSet: "set-own",
  ...over,
}) as QuotesResponse;
/** The answer to an automatic ask: the server skipped Trocador. */
const autoAnswer = (over: Partial<QuotesResponse> = {}): QuotesResponse => answer({
  routes: [route("godex", "godex", { pick: true }), route("exolix", "exolix")],
  quotes: [quote("godex", "godex"), quote("exolix", "exolix")],
  quoteSet: "set-auto",
  ...over,
});

describe("automatic price asks", () => {
  it("send auto=1, and the person's own asks do not", () => {
    expect(quotesPath("btc", "xmr", "0.1", "price", "now", undefined, true)).toBe("/v1/quotes?from=btc&to=xmr&amount=0.1&priority=price&auto=1");
    expect(quotesPath("btc", "xmr", "0.1", "price", "now")).toBe("/v1/quotes?from=btc&to=xmr&amount=0.1&priority=price");
    expect(quotesPath("btc", "btc", "0.1", "price", "parts", "zec", true)).toBe("/v1/quotes?from=btc&to=btc&amount=0.1&priority=price&mode=parts&middle=zec&auto=1");
  });

  it("only a tap or a change by the person is the person's ask; opening the page and every repeat are the page's own", () => {
    const k = "btc>xmr>0.01>price>now>";
    // The first ask when the page opens: from the defaults, a link or the last visit.
    expect(pageAsk({ tap: false, last: "", key: k, pageChange: false })).toBe(true);
    // A timer, a 429 retry, back on the tab, back from an order page, a reload: the same key.
    expect(pageAsk({ tap: false, last: k, key: k, pageChange: false })).toBe(true);
    // The page changed the pair itself (a coin not in the list).
    expect(pageAsk({ tap: false, last: "", key: "eth>xmr>0.01>price>now>", pageChange: true })).toBe(true);
    expect(pageAsk({ tap: false, last: k, key: "eth>xmr>0.01>price>now>", pageChange: true })).toBe(true);
    // The person: a new amount, coin or choice, or a tap on Refresh or Try again, also on the first ask.
    expect(pageAsk({ tap: false, last: k, key: "btc>xmr>0.02>price>now>", pageChange: false })).toBe(false);
    expect(pageAsk({ tap: true, last: k, key: k, pageChange: false })).toBe(false);
    expect(pageAsk({ tap: true, last: "", key: k, pageChange: false })).toBe(false);
  });

  it("the page asks with the flag, and only Refresh and Try again count as a tap", () => {
    const src = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/const isAuto = pageAsk\(\{ tap: userAsk\.current, last: asked\.current, key, pageChange: fixed\.current \}\);/);
    expect(src).toMatch(/api\.quotes\([^)]*isAuto\)/);
    expect(src.match(/userAsk\.current = true;/g) ?? []).toHaveLength(1);
    expect(src).toMatch(/const refresh = \(\) => \{ userAsk\.current = true; setNonce/);
    // Every other new ask (timers, retries) is a repeat of the same key.
    expect(src.match(/setNonce\(/g) ?? []).toHaveLength(4);
  });

  it("wait for a pause in typing of at least 600 ms", () => {
    expect(TYPING_PAUSE_MS).toBeGreaterThanOrEqual(600);
    const src = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/typing \? TYPING_PAUSE_MS : 0/);
  });
});

describe("the Trocador route from the person's own ask", () => {
  it("is kept with the answer it came from", () => {
    const k = keepOf(answer(), T0)!;
    expect(k.quoteSet).toBe("set-own");
    expect(k.routes.map((x) => [x.r.routeId, x.at])).toEqual([["trocador:ex", 1]]);
    expect(k.quotes.map((q) => q.routeId)).toEqual(["trocador:ex"]);
    expect(keepOf(autoAnswer(), T0)).toBeNull();
    expect(onDemand(route("a", "trocador"))).toBe(true);
    expect(onDemand(route("b", "exolix"))).toBe(false);
  });

  it("is put back into an automatic answer, in its place, with its age and its own quote set, never as the pick", () => {
    const k = keepOf(answer({ routes: [route("exolix", "exolix"), route("trocador:ex", "trocador", { pick: true }), route("godex", "godex")] }), T0);
    const now = T0 + 3 * 60_000;
    const { res, kept } = mergeKept(autoAnswer(), k, now);
    expect(kept).toBe(k);
    expect(res.routes.map((r) => r.routeId)).toEqual(["godex", "trocador:ex", "exolix"]);
    const t = res.routes[1]!;
    expect(t.quoteSet).toBe("set-own");
    expect(t.keptAt).toBe(new Date(T0).toISOString());
    expect(t.pick).toBeUndefined();
    expect(res.quoteSet).toBe("set-auto");
    expect(res.quotes.map((q) => q.routeId)).toEqual(["godex", "exolix", "trocador:ex"]);
    // Its age shows on the row: it is never shown as a new price.
    expect(tagsOf(t, [], now)).toContainEqual(["age", "Price from 3 min ago"]);
    expect(keptTag(new Date(T0).toISOString(), T0 + 30_000)).toBe("Price from 30 s ago");
  });

  it("is dropped when it ended, or for another pair, amount or choice", () => {
    const k = keepOf(answer(), T0)!;
    expect(keptEnded(k, T0 + KEPT_MAX_MS - 1)).toBe(false);
    const late = mergeKept(autoAnswer(), k, T0 + KEPT_MAX_MS);
    expect(late.kept).toBeNull();
    expect(late.res.routes.some((r) => r.routeId === "trocador:ex")).toBe(false);
    for (const over of [{ amount: "0.2" }, { to: "zec" }, { mode: "parts" as const }]) {
      const m = mergeKept(autoAnswer(over), k, T0 + 1000);
      expect(m.kept, JSON.stringify(over)).toBeNull();
      expect(m.res.routes.some((r) => r.routeId === "trocador:ex")).toBe(false);
    }
    // The same amount written another way is the same amount.
    expect(mergeKept(autoAnswer({ amount: "0.10" }), k, T0 + 1000).kept).toBe(k);
    // A step whose price has an end time that passed.
    const timed = keepOf(answer({ routes: [route("trocador:ex", "trocador", { legs: [leg("trocador", { validUntil: new Date(T0 + 60_000).toISOString() })] })] }), T0)!;
    expect(mergeKept(autoAnswer(), timed, T0 + 61_000).kept).toBeNull();
    expect(mergeKept(autoAnswer(), null, T0).res).toEqual(autoAnswer());
  });

  it("is not put in twice when the answer has it", () => {
    const k = keepOf(answer(), T0);
    const { res } = mergeKept(answer({ quoteSet: "set-2" }), k, T0 + 1000);
    expect(res.routes.filter((r) => r.routeId === "trocador:ex")).toHaveLength(1);
    expect(res.routes.find((r) => r.routeId === "trocador:ex")?.quoteSet).toBeUndefined();
  });

  it("ends at review KEPT_MAX_MS after its price, or sooner when its price ends sooner", () => {
    const keptAt = new Date(T0).toISOString();
    expect(untilOf({ legs: [leg("trocador")] as unknown as PublicRoute["legs"], keptAt })).toBe(new Date(T0 + KEPT_MAX_MS).toISOString());
    const soon = new Date(T0 + 60_000).toISOString();
    expect(untilOf({ legs: [leg("trocador", { validUntil: soon })] as unknown as PublicRoute["legs"], keptAt })).toBe(soon);
    expect(untilOf({ legs: [leg("exolix")] as unknown as PublicRoute["legs"] })).toBeUndefined();
    expect(untilOf({ legs: [leg("exolix")] as unknown as PublicRoute["legs"] }, { validUntil: soon })).toBe(soon);
  });
});
