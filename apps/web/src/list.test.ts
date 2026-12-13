import { describe, expect, it } from "vitest";
import type { PublicQuote, PublicRoute } from "./api";
import { ago, longDate } from "./format";
import { feeLines, listOf, radioStep } from "./list";

const route = (routeId: string, legs: number, extra: Partial<PublicRoute> = {}) => ({ routeId, legs: Array.from({ length: legs }, () => ({})), ...extra }) as unknown as PublicRoute;
const quote = (routeId: string, provider: string, amountOut: string) => ({ routeId, provider, amountOut }) as unknown as PublicQuote;

describe("listOf", () => {
  it("keeps the server's order and puts every eigenwallet maker on one card where the first ranks", () => {
    const routes = [route("r4:a+b", 2, { pick: true }), route("ew:m2", 1), route("exolix", 1), route("ew:m1", 1)];
    const quotes = [quote("ew:m2", "eigenwallet", "1.0"), quote("exolix", "exolix", "1.1"), quote("ew:m1", "eigenwallet", "1.2")];
    const items = listOf({ routes, quotes });
    expect(items.map((i) => i.r.routeId)).toEqual(["r4:a+b", "ew:m2", "exolix"]);
    expect(items[0]?.q).toBeUndefined();
    expect(items[1]?.group?.map((q) => q.routeId)).toEqual(["ew:m1", "ew:m2"]);
    expect(items[2]?.q?.provider).toBe("exolix");
  });
  it("gives a one-step route no quote when the quote list does not have it", () => {
    expect(listOf({ routes: [route("x", 1)], quotes: [] })[0]?.q).toBeUndefined();
  });
});

describe("card keys", () => {
  it("the eigenwallet card keeps its key when another maker ranks first", () => {
    const quotes = [quote("ew:m1", "eigenwallet", "1.2"), quote("ew:m2", "eigenwallet", "1.1")];
    const keys = (ids: string[]) => listOf({ routes: ids.map((x) => route(x, 1)), quotes }).map((i) => i.key);
    expect(keys(["ew:m1", "exolix", "ew:m2"])).toEqual(["eigenwallet", "exolix"]);
    expect(keys(["ew:m2", "exolix", "ew:m1"])).toEqual(["eigenwallet", "exolix"]);
  });
});

describe("radioStep", () => {
  it("moves with the arrows, around the ends, and leaves other keys alone", () => {
    expect([radioStep("ArrowRight", 0, 2), radioStep("ArrowRight", 1, 2), radioStep("ArrowLeft", 0, 4), radioStep("End", 0, 4)]).toEqual([1, 0, 3, 3]);
    expect(radioStep("Tab", 0, 4)).toBeNull();
  });
});

describe("fee banner", () => {
  it("says the policy in two plain lines", () => {
    expect(feeLines({ ourFeePct: 0, zeroUntil: "2027-06-30", maxAfterPct: 0.3 })).toEqual(["Unpair adds 0% until 30 June 2027.", "After that, at most 0.3%."]);
  });
});

describe("format", () => {
  it("writes ages short", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    expect(ago("2026-12-03T11:59:52Z", now)).toBe("8 s ago");
    expect(ago("2026-12-03T11:57:00Z", now)).toBe("3 min ago");
    expect(ago("2026-12-03T09:00:00Z", now)).toBe("3 h ago");
  });
  it("writes a day in words and keeps a bad day as it is", () => {
    expect(longDate("2027-06-30")).toBe("30 June 2027");
    expect(longDate("soon")).toBe("soon");
  });
});
