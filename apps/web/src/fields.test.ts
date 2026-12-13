import { describe, expect, it } from "vitest";
import type { PublicQuote, PublicRoute } from "./api";
import { changeOf, fieldFor, fieldView, fieldsOf, firstProblem, helpOf, stepOf, tOnly } from "./fields";

const U1 = "u1gsqvqxx6lmmqg05uvx57gjdg5j3a54nxw09z4vq4z0yp7dfdcjrqk5wq64quwzrufmujd5e8xu5jn7cyewjaptxc8lsqwa2lk559u4cd";
const U1_T = "u16sw4v6wy7f4jzdny55yzl020tp3yqg3c85dc6n7mmq0urfm6adqg79hxmyk85ufn4lun4pfh5q48cc3kvxhxm3w978eqqecdd260gkzjrkun6z7m9mcrt2zszaj0mvk6ufux2zteqwh57cq906hz3rkg63duaeqsvjelv9h5srct0zq8rvlv23wz5hed7zuatqd7p6p4ztugc4t4w2g";
const T1 = "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs";
const XMR = "44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A";
const BTC = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";

const coin = (id: string, symbol: string, chain: string) => ({ id, symbol, chain, name: symbol, decimals: 8 });
const leg = (provider: string, name: string, from: string, to: string) => ({ provider, name, from, to });

/** Shielded Entry: 1Click pays ZEC to your own wallet, then an exchange swaps it to XMR. */
const shieldedEntry = {
  routeId: "r4", kind: "R4", name: "Shielded Entry", from: coin("btc", "BTC", "bitcoin"), to: coin("xmr", "XMR", "monero"), amountOut: "13",
  legs: [leg("oneclick", "1Click", "btc", "zec"), leg("exolix", "Exolix", "zec", "xmr")], whoSees: [], splitKnowledge: false,
  needs: { payout: "xmr", refunds: ["btc", "zec"], holds: ["zec"], transparentRefunds: ["zec"] },
} as unknown as PublicRoute;

/** One step at Exolix to ZEC: Exolix pays only a t-address. */
const toZec = {
  routeId: "exolix", kind: "R1", name: "Direct", from: coin("btc", "BTC", "bitcoin"), to: coin("zec", "ZEC", "zcash"), amountOut: "20",
  legs: [leg("exolix", "Exolix", "btc", "zec")], whoSees: [], splitKnowledge: false,
} as unknown as PublicRoute;
const quote = { execution: "order" } as unknown as PublicQuote;

describe("the order form fields", () => {
  const fields = fieldsOf(shieldedEntry, undefined);
  const hold = fields[stepOf(fields, "hold:zec")]!;
  const refund = fields[stepOf(fields, "refund:zec")]!;
  it("come in form order, with the server's keys", () => {
    expect(fields.map((f) => f.k)).toEqual(["payout", "hold:zec", "refund:btc", "refund:zec"]);
  });
  it("say what each one needs before the user types", () => {
    expect(helpOf(hold)).toBe("Shielded only: a unified address that starts with u1 and has no transparent part.");
    expect(helpOf(refund)).toBe("Transparent address that starts with t1 or t3.");
    expect(helpOf(fields[0]!)).toBe("Monero address. It starts with 4 or 8.");
    expect(helpOf(fields[2]!)).toBe("Bitcoin address. It starts with bc1, 1 or 3.");
    expect(tOnly(refund)).toBe(true);
  });
  it("show a wrong Zcash type at once, from the first letters", () => {
    const v = fieldView(hold, "t1Hs");
    expect(v).toMatchObject({ bad: true, canNext: false, reason: "This is a transparent address (t1). This step needs a shielded-only address (u1)." });
    expect(fieldView(refund, U1)).toMatchObject({ bad: true, reason: "This is a unified address (u1). This company pays only a transparent address (t1 or t3)." });
  });
  it("explain how to get a shielded-only address when a u1 has a transparent part", () => {
    const v = fieldView(hold, U1_T);
    expect(v.reason).toBe("This unified address also has a transparent part. Use a shielded-only one.");
    expect(v.fix).toMatch(/^In your Zcash wallet, open Receive and copy the shielded address/);
  });
  it("wait for a pause before a format error, unless it is another network", () => {
    expect(fieldView(fields[0]!, "44AF").bad).toBe(false);
    expect(fieldView(fields[0]!, "44AF", { touched: true }).reason).toBe("This is not a Monero address.");
    expect(fieldView(fields[0]!, BTC).reason).toMatch(/^This is a Bitcoin address\. Use an address for XMR/);
  });
  it("pass a right address, and keep the button off until every field passes", () => {
    expect(fieldView(hold, U1)).toMatchObject({ ok: true, canNext: true, bad: false });
    const vals = { payout: XMR, "hold:zec": U1, "refund:btc": BTC, "refund:zec": T1 };
    expect(firstProblem(fields, vals)).toBeNull();
    expect(firstProblem(fields, { ...vals, "hold:zec": U1_T })).toMatchObject({ index: 1, k: "hold:zec", reason: "This unified address also has a transparent part. Use a shielded-only one." });
  });
  it("show the server's reason at its field until the address changes", () => {
    const server = { k: "hold:zec", message: "1Click: payout address: no.", value: U1 };
    expect(fieldView(hold, U1, { server })).toMatchObject({ bad: true, canNext: false, reason: "1Click: payout address: no." });
    expect(fieldView(hold, U1.slice(0, -1) + "e", { server }).reason).not.toBe("1Click: payout address: no.");
  });
});

describe("a one-step order", () => {
  it("needs a t-address from Exolix, and has an optional refund with the server's key", () => {
    const fields = fieldsOf(toZec, quote);
    expect(fields.map((f) => [f.k, f.optional])).toEqual([["payout", false], ["refund:btc", true]]);
    expect(helpOf(fields[0]!)).toBe("Transparent address that starts with t1 or t3.");
    expect(fieldView(fields[0]!, U1).reason).toBe("This is a unified address (u1). This company pays only a transparent address (t1 or t3).");
    expect(fieldView(fields[1]!, "")).toMatchObject({ canNext: true, ok: false, bad: false });
  });
  it("shows no memo field, as no coin here takes one", () => {
    expect(fieldsOf(toZec, quote).some((f) => f.memo)).toBe(false);
  });
});

describe("a field on resume", () => {
  const needs = { payout: "xmr", refunds: ["btc", "zec"], holds: ["zec"], transparentRefunds: ["zec"] };
  it("comes back from the server's key", () => {
    expect(fieldFor("refund:zec", needs)).toMatchObject({ title: "ZEC refund address", optional: false });
    expect(fieldFor("payout", needs)?.title).toBe("Your XMR address");
    expect(fieldFor("memo", needs)).toBeNull();
    expect(fieldFor("nothing", needs)).toBeNull();
  });
  it("goes back as the change of a resume", () => {
    expect(changeOf("payout", ` ${XMR} `)).toEqual({ payoutAddress: XMR });
    expect(changeOf("refund:zec", T1)).toEqual({ refunds: { zec: T1 } });
    expect(changeOf("hold:zec", U1)).toEqual({ holds: { zec: U1 } });
  });
});

describe("the one-step form at Beluga", () => {
  const one = (from: [string, string, string], to: [string, string, string]) => ({
    routeId: "beluga", kind: "R1", name: "Direct", from: coin(...from), to: coin(...to), amountOut: "1",
    legs: [leg("beluga", "Beluga", from[0], to[0])], whoSees: [], splitKnowledge: false,
  } as unknown as PublicRoute);
  it("asks for no refund address when XMR is sent", () => {
    expect(fieldsOf(one(["xmr", "XMR", "monero"], ["btc", "BTC", "bitcoin"]), quote).map((f) => f.k)).toEqual(["payout"]);
  });
  it("needs a refund address for any other coin", () => {
    const f = fieldsOf(one(["btc", "BTC", "bitcoin"], ["xmr", "XMR", "monero"]), quote);
    expect(f.map((x) => x.k)).toEqual(["payout", "refund:btc"]);
    expect(f[1]).toMatchObject({ optional: false, sub: "Only used if the swap fails." });
    expect(fieldView(f[1]!, "").canNext).toBe(false);
    expect(fieldView(f[1]!, BTC).canNext).toBe(true);
  });
  it("keeps the optional refund at other companies", () => {
    const r = { ...one(["xmr", "XMR", "monero"], ["btc", "BTC", "bitcoin"]), legs: [leg("changenow", "ChangeNOW", "xmr", "btc")] } as unknown as PublicRoute;
    expect(fieldsOf(r, quote).find((x) => x.k === "refund:xmr")).toMatchObject({ optional: true });
  });
});
