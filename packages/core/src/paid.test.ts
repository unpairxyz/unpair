import { describe, expect, it } from "vitest";
import { PAID_BUCKETS, paidBucket, paidPct, paidRatio, type Quoted } from "./paid.js";

const fixed: Quoted = { amountIn: "1", amountOut: "0.1234", rateType: "fixed" };
const float: Quoted = { ...fixed, rateType: "float" };

describe("paidRatio", () => {
  it("compares what the company sent with the quote", () => {
    const p = paidRatio(fixed, "0.1227")!;
    expect(p.ratio).toBeCloseTo(0.1227 / 0.1234, 12);
    expect(p).toMatchObject({ expected: 0.1234, actual: 0.1227, scaled: false, rateType: "fixed" });
    expect(paidRatio(float, "0.1234")!.ratio).toBe(1);
    expect(paidRatio(float, "0.13")!.ratio).toBeGreaterThan(1);
  });

  it("scales the quote to the deposit that arrived, when the company reports it", () => {
    // 2% more arrived: the quote is 2% more, and the same payment is now short of it.
    const more = paidRatio(fixed, "0.1234", "1.02")!;
    expect(more.scaled).toBe(true);
    expect(more.expected).toBeCloseTo(0.1234 * 1.02, 12);
    expect(more.ratio).toBeCloseTo(1 / 1.02, 12);
    // Half arrived and half was paid: that is the quote, not 50%.
    const half = paidRatio(fixed, "0.0617", "0.5")!;
    expect(half.ratio).toBeCloseTo(1, 12);
    expect(paidBucket(half.ratio)).toBe(">=100");
  });

  it("uses the quote as it is when the received amount is the quote, or not known", () => {
    expect(paidRatio(fixed, "0.1227", "1.0000000")!.scaled).toBe(false);
    expect(paidRatio(fixed, "0.1227", undefined)!.scaled).toBe(false);
    // A received amount of 0 or not a number is not known.
    expect(paidRatio(fixed, "0.1227", "0")!.scaled).toBe(false);
    expect(paidRatio(fixed, "0.1227", "n/a")!.scaled).toBe(false);
  });

  it("gives nothing with no payment amount or no quote", () => {
    expect(paidRatio(fixed, undefined)).toBeNull();
    expect(paidRatio(fixed, "")).toBeNull();
    expect(paidRatio(fixed, "0")).toBeNull();
    expect(paidRatio(undefined, "0.12")).toBeNull();
    expect(paidRatio({ ...fixed, amountOut: "0" }, "0.12")).toBeNull();
    expect(paidRatio({ ...fixed, amountIn: "x" }, "0.12")).toBeNull();
  });
});

describe("paidBucket", () => {
  it("puts each ratio in one bucket, at the edges too", () => {
    expect(PAID_BUCKETS).toEqual([">=100", "99-100", "98-99", "97-98", "<97"]);
    expect(paidBucket(1.05)).toBe(">=100");
    expect(paidBucket(1)).toBe(">=100");
    expect(paidBucket(0.9999999999)).toBe(">=100");
    expect(paidBucket(0.9999)).toBe("99-100");
    expect(paidBucket(0.99)).toBe("99-100");
    expect(paidBucket(0.9899)).toBe("98-99");
    expect(paidBucket(0.98)).toBe("98-99");
    expect(paidBucket(0.975)).toBe("97-98");
    expect(paidBucket(0.97)).toBe("97-98");
    expect(paidBucket(0.9699)).toBe("<97");
    expect(paidBucket(0.5)).toBe("<97");
  });
  it("puts a scaled quote that was paid in full at 100", () => {
    const p = paidRatio({ amountIn: "0.3", amountOut: "0.7", rateType: "float" }, "0.7", "0.3000001")!;
    expect(paidBucket(p.ratio)).toBe(">=100");
  });
});

describe("paidPct", () => {
  it("shows one decimal place, and none for a whole number", () => {
    expect(paidPct(0.1227 / 0.1234)).toBe("99.4");
    expect(paidPct(1)).toBe("100");
    expect(paidPct(1.0031)).toBe("100.3");
    expect(paidPct(0.97)).toBe("97");
  });
});
