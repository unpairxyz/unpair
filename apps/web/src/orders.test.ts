import { describe, expect, it } from "vitest";
import { FROM_FILE, FROM_LINK, type SavedLink } from "./links";
import { hostOf, loadNote, rowOf } from "./orders";

describe("the Orders sheet", () => {
  const day = (d: number, h = 12) => new Date(2026, 11, d, h, 0).getTime();
  const saved = (extra: Partial<SavedLink> = {}): SavedLink => ({ kind: "route", id: "a", token: "t", stage: 1, label: "BTC to XMR", at: day(3), ...extra });

  it("names each order by its pair and the day it was made", () => {
    expect(rowOf(saved({ made: day(3), at: day(8, 9) }), day(8, 18))).toEqual({ name: "BTC to XMR", sub: "Made 3 Dec" });
    expect(rowOf(saved({ made: day(8, 9), at: day(8, 17) }), day(8, 18))).toEqual({ name: "BTC to XMR", sub: "Made 09:00" });
    // An older entry has no "made": the time it was saved is all there is.
    expect(rowOf(saved(), day(8))).toEqual({ name: "BTC to XMR", sub: "Made 3 Dec" });
  });
  it("marks an order from a link that is not opened yet", () => {
    expect(rowOf(saved({ label: FROM_LINK, stage: 0, fromLink: true }), day(8))).toEqual({ name: "Order from a link", sub: "Not opened yet" });
  });
  it("marks an order from a file that is not opened yet", () => {
    expect(rowOf(saved({ label: FROM_FILE, stage: 0, fromLink: true }), day(8))).toEqual({ name: "Order from a file", sub: "Not opened yet" });
  });
  it("marks a finished order with the day it finished", () => {
    expect(rowOf(saved({ made: day(3), ended: day(5) }), day(8))).toEqual({ name: "BTC to XMR", sub: "Finished 5 Dec" });
    expect(rowOf(saved({ made: day(3), ended: day(8, 9) }), day(8, 18))).toEqual({ name: "BTC to XMR", sub: "Finished 09:00" });
  });
  it("says what a file load did", () => {
    expect(loadNote(null, 0, 0)).toBe("This is not an orders file. Nothing was added.");
    expect(loadNote(0, 0, 0)).toBe("No order in this file is correct. Nothing was added.");
    expect(loadNote(2, 0, 0)).toBe("These orders are already here.");
    expect(loadNote(1, 0, 0)).toBe("This order is already here.");
    expect(loadNote(3, 1, 1)).toMatch(/^Added 1 order\. Add only orders you made yourself\./);
    expect(loadNote(3, 2, 2)).toMatch(/^Added 2 orders\./);
    expect(loadNote(3, 3, 1)).toMatch(/^Added 1 order\. The list is full, so 2 orders were not added\./);
    expect(loadNote(3, 1, 0)).toBe("Nothing was added. The list is full, so 1 order was not added. Remove an order you do not need, then load the file again.");
  });
  it("shows the host of the new address", () => {
    expect(hostOf("https://unpair.xyz/")).toBe("unpair.xyz");
    expect(hostOf("not a link")).toBe("not a link");
  });
});
