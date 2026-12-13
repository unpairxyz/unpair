import { describe, expect, it } from "vitest";
import { LOST_ANSWER, afterFailure, freeOrderKey, madeWithKey, orderKey } from "./form";

describe("order keys", () => {
  it("give one key per price and route until the key is freed", () => {
    const k = orderKey("set1", "r1");
    expect(k).toMatch(/^[0-9a-f]{32}$/);
    expect(orderKey("set1", "r1")).toBe(k);
    expect(orderKey("set1", "r2")).not.toBe(k);
    expect(orderKey("set2", "r1")).not.toBe(k);
    freeOrderKey("set1", "r1");
    expect(orderKey("set1", "r1")).not.toBe(k);
  });
});

describe("a failed order", () => {
  it("frees its key only when our server said it made nothing", () => {
    expect(afterFailure({ message: "Exolix: down", status: 502, answered: true }, "k1")).toEqual({ free: true, again: false, message: "Exolix: down" });
    expect(afterFailure({ message: "Bad address", status: 400, answered: true }, "k1").free).toBe(true);
    // Orders made anyway keep the key.
    expect(afterFailure({ message: "x", status: 502, answered: true, created: [{}] }, "k1").free).toBe(false);
    // No answer, or a time-out page from a proxy: our server may still make the order.
    expect(afterFailure({ message: "Failed to fetch" }, "k1").free).toBe(false);
    expect(afterFailure({ message: "The server answered 524.", status: 524, answered: false }, "k1").free).toBe(false);
  });
  it("asks for a new price when the key was used, and says the order is not here when its answer was lost", () => {
    const lost = afterFailure({ message: "An order for this price was already made. Look in your orders on the home screen, or get a new price.", status: 409, answered: true }, "k2");
    expect(lost).toEqual({ free: false, again: true, message: LOST_ANSWER });
    madeWithKey("k3");
    const mine = afterFailure({ message: "An order for this price was already made.", status: 409, answered: true }, "k3");
    expect(mine).toEqual({ free: false, again: true, message: "An order for this price was already made." });
  });
});
