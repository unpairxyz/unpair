import { describe, expect, it } from "vitest";
import {
  SHIELDED_FIX, SHIELDED_HELP, TRANSPARENT_HELP, ZEC_ANY_HELP, checkField, checkMemo, fieldHelp, fieldKey, fieldOf, fieldType, firstFieldProblem, memoSpec, oneStepNeeds, routeFields,
  type AddressNeeds, type FieldSpec,
} from "./fields.js";

const U1 = "u1gsqvqxx6lmmqg05uvx57gjdg5j3a54nxw09z4vq4z0yp7dfdcjrqk5wq64quwzrufmujd5e8xu5jn7cyewjaptxc8lsqwa2lk559u4cd";
/** A unified address with an Orchard and a transparent receiver. */
const U1_T = "u16sw4v6wy7f4jzdny55yzl020tp3yqg3c85dc6n7mmq0urfm6adqg79hxmyk85ufn4lun4pfh5q48cc3kvxhxm3w978eqqecdd260gkzjrkun6z7m9mcrt2zszaj0mvk6ufux2zteqwh57cq906hz3rkg63duaeqsvjelv9h5srct0zq8rvlv23wz5hed7zuatqd7p6p4ztugc4t4w2g";
const T1 = "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs";
/** A P2SH address, made for this test with the right checksum. */
const T3 = "t3Jqh1uVC1zzi913778r4mUUc53NFTvkUro";
const ZS = "zs1z7rejlpsa98s2rrrfkwmaxu53e4ue0ulcrw0h4x5g8jl04tak0d3mm47vdtahatqrlkngh9sly";
/** The ZIP 320 example. */
const TEX = "tex1s2rt77ggv6q989lr49rkgzmh5slsksa9khdgte";
const BTC = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const XMR = "44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A";

const shielded: AddressNeeds = { payout: "zec", refunds: ["zec"], holds: ["zec"], shieldedPayout: true, shieldedRefunds: ["zec"] };
const transparent: AddressNeeds = { payout: "zec", refunds: ["zec"], holds: ["zec"], transparentPayout: true, transparentHolds: ["zec"], transparentRefunds: ["zec"] };
const plain: AddressNeeds = { payout: "zec", refunds: ["zec"], holds: [] };
const payout: FieldSpec = { role: "payout", asset: "zec" };
const hold: FieldSpec = { role: "hold", asset: "zec" };
const refund: FieldSpec = { role: "refund", asset: "zec" };

const reason = (f: FieldSpec, v: string, n: AddressNeeds): string | null => {
  const c = checkField(f, v, n);
  return c.ok ? null : c.reason;
};

describe("a shielded-only Zcash field", () => {
  it("takes a u1 with no transparent part", () => {
    expect(checkField(payout, U1, shielded)).toEqual({ ok: true, kind: "unified" });
    expect(checkField(hold, U1, shielded).ok).toBe(true);
    expect(checkField(refund, U1, shielded).ok).toBe(true);
  });
  it("refuses a u1 with a transparent part, and says how to get the right one", () => {
    const c = checkField(hold, U1_T, shielded);
    expect(c).toEqual({ ok: false, code: "type", reason: "This unified address also has a transparent part. Use a shielded-only one.", fix: SHIELDED_FIX });
  });
  it("refuses t1 and t3 by their first letters, before the address is complete", () => {
    expect(reason(hold, T1, shielded)).toBe("This is a transparent address (t1). This step needs a shielded-only address (u1).");
    expect(reason(payout, T3, shielded)).toBe("This is a transparent address (t3). This step needs a shielded-only address (u1).");
    const part = checkField(hold, "t1Hsc", shielded);
    expect(part.ok === false && part.code).toBe("type");
    expect(reason(refund, T1, shielded)).toBe("This is a transparent address (t1). This refund needs a shielded-only address (u1).");
  });
  it("refuses Sapling and TEX", () => {
    expect(reason(hold, ZS, shielded)).toBe("This is a Sapling address (zs). This step needs a shielded-only address (u1).");
    expect(reason(hold, TEX, shielded)).toBe("This is a TEX address (tex1). This step needs a shielded-only address (u1).");
  });
  it("shows what it needs before the user types", () => {
    expect(fieldHelp(hold, shielded)).toBe(SHIELDED_HELP);
    expect(SHIELDED_HELP).toBe("Shielded only: a unified address that starts with u1 and has no transparent part.");
  });
});

describe("a transparent-only Zcash field", () => {
  it("takes t1 and t3", () => {
    expect(checkField(payout, T1, transparent)).toEqual({ ok: true, kind: "p2pkh" });
    expect(checkField(hold, T3, transparent)).toEqual({ ok: true, kind: "p2sh" });
  });
  it("refuses u1 (with or without a transparent part), Sapling and TEX", () => {
    expect(reason(hold, U1, transparent)).toBe("This is a unified address (u1). This company pays only a transparent address (t1 or t3).");
    expect(reason(hold, U1_T, transparent)).toMatch(/unified address \(u1\)/);
    expect(reason(payout, ZS, transparent)).toMatch(/Sapling address \(zs\)/);
    expect(reason(refund, TEX, transparent)).toMatch(/TEX address \(tex1\)/);
  });
  it("shows what it needs before the user types", () => {
    expect(fieldHelp(hold, transparent)).toBe(TRANSPARENT_HELP);
    expect(TRANSPARENT_HELP).toBe("Transparent address that starts with t1 or t3.");
  });
});

describe("a Zcash field with no type rule", () => {
  it("takes t1, t3, u1 and a u1 with a transparent part", () => {
    for (const v of [T1, T3, U1, U1_T]) expect(checkField(payout, v, plain).ok).toBe(true);
  });
  it("refuses Sapling and TEX, which no route here pays", () => {
    expect(reason(payout, ZS, plain)).toMatch(/Sapling address/);
    expect(reason(payout, TEX, plain)).toMatch(/TEX address \(tex1\)/);
  });
  it("says both types are fine", () => {
    expect(fieldHelp(payout, plain)).toBe(ZEC_ANY_HELP);
  });
});

describe("other coins and empty fields", () => {
  const n: AddressNeeds = { payout: "xmr", refunds: ["btc"], holds: [], optionalRefunds: ["eth"] };
  it("checks the format by chain", () => {
    expect(checkField({ role: "payout", asset: "xmr" }, XMR, n).ok).toBe(true);
    expect(checkField({ role: "payout", asset: "xmr" }, BTC, n)).toMatchObject({ ok: false, code: "format" });
    expect(fieldHelp({ role: "refund", asset: "btc" }, n)).toBe("Bitcoin address. It starts with bc1, 1 or 3.");
    expect(fieldType({ role: "payout", asset: "xmr" }, n)).toBe("any");
  });
  it("needs a refund unless it is optional", () => {
    expect(checkField({ role: "refund", asset: "btc" }, " ", n)).toMatchObject({ ok: false, code: "missing" });
    expect(checkField({ role: "refund", asset: "eth" }, "", n)).toEqual({ ok: true, empty: true });
  });
  it("gives the key of the first field that fails", () => {
    expect(firstFieldProblem(n, { payout: XMR, refunds: { btc: BTC }, holds: {} })).toBeNull();
    expect(firstFieldProblem(n, { payout: XMR, refunds: { btc: XMR }, holds: {} })).toMatchObject({ field: "refund:btc", error: expect.stringMatching(/^Your BTC refund address: /) });
    expect(firstFieldProblem(shielded, { payout: U1, refunds: { zec: U1 }, holds: { zec: T1 } })).toMatchObject({ field: "hold:zec" });
  });
  it("lists the fields in form order, and reads keys back", () => {
    expect(routeFields(n).map(fieldKey)).toEqual(["payout", "refund:btc", "refund:eth"]);
    expect(fieldOf("hold:zec", n)).toEqual({ role: "hold", asset: "zec" });
    expect(fieldOf("memo", n)).toBeNull();
  });
});

describe("one-step orders", () => {
  it("need a t-address only from a company that refuses any other ZEC payout", () => {
    expect(oneStepNeeds("exolix", "btc", "zec").transparentPayout).toBe(true);
    expect(oneStepNeeds("oneclick", "btc", "zec").transparentPayout).toBeUndefined();
    expect(oneStepNeeds("exolix", "btc", "xmr").transparentPayout).toBeUndefined();
  });
  it("Beluga needs a refund address for every coin but XMR, and takes none for XMR", () => {
    const btc = oneStepNeeds("beluga", "btc", "xmr");
    expect(btc.refunds).toEqual(["btc"]);
    expect(btc.optionalRefunds).toBeUndefined();
    expect(checkField({ role: "refund", asset: "btc" }, "", btc)).toMatchObject({ ok: false, code: "missing" });
    expect(routeFields(btc).map(fieldKey)).toEqual(["payout", "refund:btc"]);
    const xmr = oneStepNeeds("beluga", "xmr", "btc");
    expect(xmr.refunds).toEqual([]);
    expect(xmr.optionalRefunds).toBeUndefined();
    expect(routeFields(xmr).map(fieldKey)).toEqual(["payout"]);
    // Others keep the optional refund.
    expect(oneStepNeeds("changenow", "xmr", "btc").optionalRefunds).toEqual(["xmr"]);
  });
});

describe("memo and destination tag", () => {
  it("no chain here takes one today", () => {
    expect(memoSpec("monero")).toBeNull();
    expect(checkMemo("monero", "")).toEqual({ ok: true, empty: true });
    expect(checkMemo("monero", "123")).toMatchObject({ ok: false, reason: "This coin takes no memo. Leave it empty." });
  });
  it("an XRP destination tag is a number", () => {
    expect(memoSpec("xrp")?.label).toBe("Destination tag");
    expect(checkMemo("xrp", "12345").ok).toBe(true);
    expect(checkMemo("xrp", "12a")).toMatchObject({ ok: false });
    expect(checkMemo("xrp", "4294967296")).toMatchObject({ ok: false });
  });
});
