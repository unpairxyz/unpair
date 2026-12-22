import { describe, expect, it } from "vitest";
import { FACTS, type ProviderId } from "./facts.js";
import { EXCLUDED_PLACES, SANCTIONED_REGIONS, excludesPlace, inPlaces, placeOf } from "./places.js";

describe("place of a request", () => {
  it("joins the country and the region code", () => {
    expect(placeOf("ua", "43", "Crimea")).toEqual({ country: "UA", region: "UA-43" });
    expect(placeOf("US", "TX", "Texas")).toEqual({ country: "US", region: "US-TX" });
    expect(placeOf("UA", "UA-14", null)).toEqual({ country: "UA", region: "UA-14" });
  });
  it("finds the sanctioned regions by name, also when a database files them under RU", () => {
    expect(placeOf("RU", "", "Republic of Crimea")).toEqual({ country: "RU", region: "UA-43" });
    expect(placeOf("RU", "SEV", "Sevastopol")).toEqual({ country: "RU", region: "UA-40" });
    expect(placeOf("RU", "CR", null)).toEqual({ country: "RU", region: "UA-43" });
    expect(placeOf("UA", "", "Luhansk Oblast")).toEqual({ country: "UA", region: "UA-09" });
    expect(placeOf("UA", "", "Zaporizhzhia Oblast")).toEqual({ country: "UA", region: "UA-23" });
    expect(placeOf("UA", "", "Kherson")).toEqual({ country: "UA", region: "UA-65" });
    // A name match counts in UA and RU only.
    expect(placeOf("US", "", "Donetsk")).toEqual({ country: "US" });
  });
  it("has no country when the edge sent none", () => {
    expect(placeOf(undefined, "43", "Crimea")).toEqual({});
    expect(placeOf("", null, null)).toEqual({});
  });
  it("matches countries and regions on a list", () => {
    const list = ["IR", ...SANCTIONED_REGIONS];
    expect(inPlaces({ country: "IR" }, list)).toBe(true);
    expect(inPlaces({ country: "UA", region: "UA-14" }, list)).toBe(true);
    expect(inPlaces({ country: "UA", region: "UA-30" }, list)).toBe(false);
    expect(inPlaces({ country: "UA" }, list)).toBe(false);
    expect(inPlaces({ country: "T1" }, ["T1", "XX"])).toBe(true);
  });
});

describe("companies that exclude a place", () => {
  it("has a list for every company", () => {
    expect(Object.keys(EXCLUDED_PLACES).sort()).toEqual(Object.keys(FACTS).sort());
  });
  it("excludes only the sanctioned countries and regions, at every company", () => {
    for (const id of Object.keys(FACTS) as ProviderId[]) {
      for (const c of ["US", "DE", "NO", "GB", "IN", "RU", "CN", "T1"]) expect(excludesPlace(id, { country: c }), `${id} ${c}`).toBe(false);
      for (const c of ["CU", "IR", "KP", "SY"]) expect(excludesPlace(id, { country: c }), `${id} ${c}`).toBe(true);
      expect(excludesPlace(id, { country: "UA", region: "UA-43" }), id).toBe(true);
    }
    expect(excludesPlace("beluga", { country: "UA", region: "UA-30" })).toBe(false);
  });
  it("never excludes a request with no country (a local run)", () => {
    expect(excludesPlace("godex", {})).toBe(false);
  });
});
