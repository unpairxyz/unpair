import { describe, expect, it } from "vitest";
import { checkAddress } from "./address.js";

// The Monero General Fund address, published on getmonero.org.
const FUND = "888tNkZrPN6JsEgekjMnABU4TBzc2Dt29EPAvkRxbANsAnjyPbb3iQ1YBRk1UXcdRsiKc9dhwMVgN5S9cQUiyoogDavup3H";

describe("Monero addresses", () => {
  it("accepts a real address", () => {
    expect(checkAddress("monero", FUND)).toEqual({ ok: true, kind: "subaddress" });
  });
  it("refuses one wrong character", () => {
    const typo = FUND.slice(0, 40) + (FUND[40] === "a" ? "b" : "a") + FUND.slice(41);
    const c = checkAddress("monero", typo);
    expect(c.ok).toBe(false);
  });
  it("refuses a string that only looks like an address", () => {
    expect(checkAddress("monero", `4${"A".repeat(94)}`).ok).toBe(false);
  });
});

/** One character changed, inside the address body, so its checksum no longer matches. */
const typo = (s: string, at: number): string => s.slice(0, at) + (s[at] === "q" ? "p" : s[at] === "a" ? "b" : s[at] === "A" ? "B" : "a") + s.slice(at + 1);

// Real addresses. EVM: the EIP-55 test vector. Tron: the USDT contract. Dogecoin: the example in Dogecoin Core's
// documentation. XRP: the genesis account. TON: the TON Foundation wallet. Cardano: the CIP-19 main network
// vectors. Bitcoin Cash: the cashaddr spec vectors for 1BpEi6DfDAUFd7GtittLSdBeYJvcoaVggu.
const EVM = "0x52908400098527886E0F7030069857D2E4169EE7";
const TRON = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const DOGE = "DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L";
const XRP = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh";
const TON = "EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N";
const ADA_BASE = "addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgse35a3x";
const ADA_ENT = "addr1vx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzers66hrl8";
const BCH = "bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a";
const BCH_P2SH = "bitcoincash:ppm2qsznhks23z7629mms6s4cwef74vcwvn0h829pq";

describe("the new chains", () => {
  it("EVM chains share the 0x format and its checksum", () => {
    for (const c of ["optimism", "polygon", "avalanche"] as const) {
      expect(checkAddress(c, EVM).ok).toBe(true);
      expect(checkAddress(c, EVM.replace("E7", "e7")).ok).toBe(false);
      expect(checkAddress(c, TRON).ok).toBe(false);
    }
  });
  it("Tron: base58check that starts with T", () => {
    expect(checkAddress("tron", TRON).ok).toBe(true);
    expect(checkAddress("tron", typo(TRON, 10)).ok).toBe(false);
  });
  it("Dogecoin: D or A, with its checksum", () => {
    expect(checkAddress("dogecoin", DOGE)).toEqual({ ok: true, kind: "p2pkh" });
    expect(checkAddress("dogecoin", typo(DOGE, 10)).ok).toBe(false);
    expect(checkAddress("dogecoin", "1BoatSLRHtKNngkdXEeobR76b53LETtpyT").ok).toBe(false);
  });
  it("XRP: a classic r address only", () => {
    expect(checkAddress("xrp", XRP)).toEqual({ ok: true, kind: "account" });
    expect(checkAddress("xrp", typo(XRP, 10)).ok).toBe(false);
    expect(checkAddress("xrp", DOGE).ok).toBe(false);
  });
  it("TON: the 48-letter form with its CRC-16", () => {
    expect(checkAddress("ton", TON)).toEqual({ ok: true, kind: "bounceable" });
    expect(checkAddress("ton", typo(TON, 20)).ok).toBe(false);
    expect(checkAddress("ton", `0:${"83dfd552e63729b472fcbcc8c45ebcc6691702558b68ec7527e1ba403a0f31a8"}`).ok).toBe(false);
  });
  it("Cardano: addr1 bech32 on the main network", () => {
    expect(checkAddress("cardano", ADA_BASE)).toEqual({ ok: true, kind: "base" });
    expect(checkAddress("cardano", ADA_ENT)).toEqual({ ok: true, kind: "enterprise" });
    expect(checkAddress("cardano", typo(ADA_BASE, 30)).ok).toBe(false);
    expect(checkAddress("cardano", "stake1uyehkck0lajq8gr28t9uxnuvgcqrc6070x3k9r8048z8y5gh6ffgw").ok).toBe(false);
  });
  it("Bitcoin Cash: cashaddr with or without the prefix, never the old form", () => {
    expect(checkAddress("bitcoincash", BCH)).toEqual({ ok: true, kind: "p2pkh" });
    expect(checkAddress("bitcoincash", BCH.slice("bitcoincash:".length))).toEqual({ ok: true, kind: "p2pkh" });
    expect(checkAddress("bitcoincash", BCH_P2SH)).toEqual({ ok: true, kind: "p2sh" });
    expect(checkAddress("bitcoincash", typo(BCH, 20)).ok).toBe(false);
    expect(checkAddress("bitcoincash", "1BpEi6DfDAUFd7GtittLSdBeYJvcoaVggu").ok).toBe(false);
  });
});
