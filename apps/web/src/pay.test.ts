import { describe, expect, it } from "vitest";
import { parseScan, payUri, plainAmount, schemeClash, toUnits } from "./pay";

const XMR = `4${"A".repeat(94)}`;
const BTC = "bc1qlwmj0yeugqykk4m869pzq366y0pg0zt8fey9qn";
const ETH = "0x97dcbedfb8a34aab52414cfd6bf6d5585f6e4b10";
const U1 = `u1${"q".repeat(120)}`;

describe("payUri: the text of a deposit QR code", () => {
  it("makes BIP 21, Monero, ZIP 321 and Litecoin links with the exact amount", () => {
    expect(payUri("btc", "bitcoin", BTC, "0.01000000")).toBe(`bitcoin:${BTC}?amount=0.01`);
    expect(payUri("xmr", "monero", XMR, "1.5")).toBe(`monero:${XMR}?tx_amount=1.5`);
    expect(payUri("zec", "zcash", U1, "2.25")).toBe(`zcash:${U1}?amount=2.25`);
    expect(payUri("ltc", "litecoin", "ltc1qxyz", "3")).toBe("litecoin:ltc1qxyz?amount=3");
  });
  it("leaves the amount out when it is not exact or not a plain number", () => {
    expect(payUri("btc", "bitcoin", BTC)).toBe(`bitcoin:${BTC}`);
    expect(payUri("btc", "bitcoin", BTC, "1e-3")).toBe(`bitcoin:${BTC}`);
    expect(payUri("btc", "bitcoin", BTC, "0")).toBe(`bitcoin:${BTC}`);
    // ZIP 321 takes at most 8 decimals.
    expect(payUri("zec", "zcash", U1, "0.123456789")).toBe(`zcash:${U1}`);
  });
  it("makes an EIP-681 link for ETH on Ethereum only, with the value in wei", () => {
    expect(payUri("eth", "ethereum", ETH, "0.5")).toBe(`ethereum:${ETH}@1?value=500000000000000000`);
    expect(payUri("eth", "ethereum", ETH)).toBe(`ethereum:${ETH}@1`);
  });
  it("gives the plain address for tokens, other chains, and any deposit with a memo", () => {
    expect(payUri("usdt-eth", "ethereum", ETH, "100")).toBe(ETH);
    expect(payUri("usdc-base", "base", ETH, "100")).toBe(ETH);
    expect(payUri("sol", "solana", "So11111111111111111111111111111111111111112", "1")).toBe("So11111111111111111111111111111111111111112");
    expect(payUri("btc", "bitcoin", BTC, "0.01", "1234")).toBe(BTC);
  });
  it("reads amounts exactly", () => {
    expect(plainAmount("007.1000")).toBe("7.1");
    expect(plainAmount("abc")).toBeNull();
    expect(toUnits("1.000000000000000001", 18)).toBe("1000000000000000001");
    expect(toUnits("0.1234567891", 8)).toBeNull();
  });
});

describe("parseScan: the address in a scanned QR code", () => {
  it("takes a plain address, and a bech32 address in capitals in small letters", () => {
    expect(parseScan(` ${XMR} `)).toEqual({ address: XMR });
    expect(parseScan(BTC.toUpperCase())).toEqual({ address: BTC });
  });
  it("takes the address from a payment link and drops the amount and every other field", () => {
    expect(parseScan(`bitcoin:${BTC}?amount=0.5&label=Shop`)).toEqual({ address: BTC, scheme: "bitcoin" });
    expect(parseScan(`BITCOIN:${BTC.toUpperCase()}?AMOUNT=1`)).toEqual({ address: BTC, scheme: "bitcoin" });
    expect(parseScan(`monero:${XMR}?tx_amount=1`)).toEqual({ address: XMR, scheme: "monero" });
    expect(parseScan(`zcash:${U1}?amount=1&memo=abc`)).toEqual({ address: U1, scheme: "zcash" });
    expect(parseScan(`zcash:?address=${U1}&amount=1`)).toEqual({ address: U1, scheme: "zcash" });
    expect(parseScan(`litecoin://ltc1qxyz`)).toEqual({ address: "ltc1qxyz", scheme: "litecoin" });
  });
  it("reads EIP-681: the target for ETH, the address parameter for a token transfer", () => {
    expect(parseScan(`ethereum:${ETH}@1?value=1e18`)).toEqual({ address: ETH, scheme: "ethereum", chainId: 1 });
    expect(parseScan(`ethereum:pay-${ETH}@1`)).toEqual({ address: ETH, scheme: "ethereum", chainId: 1 });
    const token = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
    expect(parseScan(`ethereum:${token}@1/transfer?address=${ETH}&uint256=1000000`)).toEqual({ address: ETH, scheme: "ethereum", chainId: 1 });
    expect(parseScan(`ethereum:${token}/approve?address=${ETH}`)).toBeNull();
  });
  it("gives nothing for a web link, several payments, or text with spaces", () => {
    expect(parseScan("https://unpair.xyz/#route=abc")).toBeNull();
    expect(parseScan(`zcash:?address=${U1}&amount=1&address.1=${U1}&amount.1=2`)).toBeNull();
    expect(parseScan("hello world")).toBeNull();
    expect(parseScan("")).toBeNull();
  });
  it("says when a link is for another coin", () => {
    expect(schemeClash({ address: BTC, scheme: "bitcoin" }, "xmr", "monero")).toBe("This QR code is for Bitcoin, not this coin.");
    expect(schemeClash({ address: ETH, scheme: "ethereum" }, "usdc-arb", "arbitrum")).toBeNull();
    expect(schemeClash({ address: XMR }, "xmr", "monero")).toBeNull();
  });
  it("reads back every link it makes", () => {
    for (const [a, c, addr] of [["btc", "bitcoin", BTC], ["xmr", "monero", XMR], ["zec", "zcash", U1], ["eth", "ethereum", ETH]] as const) {
      expect(parseScan(payUri(a, c, addr, "1"))?.address).toBe(addr);
    }
  });
});

describe("parseScan and schemeClash: review fixes", () => {
  const a = "0x" + "ab".repeat(20);
  it("keeps the EVM chain id and refuses a link for another chain", () => {
    const s = parseScan(`ethereum:${a}@56`)!;
    expect(s.chainId).toBe(56);
    expect(schemeClash(s, "eth", "ethereum")).toMatch(/another network/);
    expect(schemeClash(s, "bnb", "bsc")).toBeNull();
    expect(schemeClash(parseScan(`ethereum:${a}`)!, "eth", "ethereum")).toBeNull();
    expect(schemeClash(parseScan(`ethereum:${a}@1`)!, "eth", "ethereum")).toBeNull();
  });
  it("returns null for a bad % code, not an error", () => {
    expect(parseScan("bitcoin:%E0")).toBeNull();
    expect(parseScan("monero:abc%ZZ")).toBeNull();
  });
});

describe("payment links on the new chains", () => {
  const DOGE = "DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L";
  const BCH = "bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a";
  const TON = "EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N";
  it("EIP-681 with the chain id for the coin of each EVM chain", () => {
    expect(payUri("eth-base", "base", ETH, "0.5")).toBe(`ethereum:${ETH}@8453?value=500000000000000000`);
    expect(payUri("eth-arb", "arbitrum", ETH, "1")).toBe(`ethereum:${ETH}@42161?value=1000000000000000000`);
    expect(payUri("eth-op", "optimism", ETH)).toBe(`ethereum:${ETH}@10`);
    expect(payUri("pol", "polygon", ETH, "10")).toBe(`ethereum:${ETH}@137?value=10000000000000000000`);
    expect(payUri("avax", "avalanche", ETH, "2")).toBe(`ethereum:${ETH}@43114?value=2000000000000000000`);
    expect(payUri("bnb", "bsc", ETH, "1")).toBe(`ethereum:${ETH}@56?value=1000000000000000000`);
  });
  it("tokens stay a plain address on every chain", () => {
    for (const [id, chain] of [["usdc-pol", "polygon"], ["usdt-avax", "avalanche"], ["usdc-op", "optimism"], ["usdt-bsc", "bsc"], ["dai-eth", "ethereum"]]) {
      expect(payUri(id!, chain, ETH, "100")).toBe(ETH);
    }
  });
  it("Dogecoin, Bitcoin Cash and TON links", () => {
    expect(payUri("doge", "dogecoin", DOGE, "250.5")).toBe(`dogecoin:${DOGE}?amount=250.5`);
    expect(payUri("bch", "bitcoincash", BCH, "0.2")).toBe(`${BCH}?amount=0.2`);
    expect(payUri("bch", "bitcoincash", BCH.slice(12), "0.2")).toBe(`${BCH}?amount=0.2`);
    expect(payUri("ton", "ton", TON, "1.5")).toBe(`ton://transfer/${TON}?amount=1500000000`);
    expect(payUri("ton", "ton", TON)).toBe(`ton://transfer/${TON}`);
  });
  it("XRP, Cardano, and any deposit with a memo get the plain address", () => {
    expect(payUri("xrp", "xrp", "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh", "20")).toBe("rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh");
    expect(payUri("ada", "cardano", "addr1vx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzers66hrl8", "20")).toBe("addr1vx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzers66hrl8");
    expect(payUri("ton", "ton", TON, "1", "9876")).toBe(TON);
    expect(payUri("xrp", "xrp", "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh", "20", "123")).toBe("rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh");
  });
  it("reads scanned links for the new chains, and refuses one for another network", () => {
    expect(parseScan(`ton://transfer/${TON}?amount=1`)).toEqual({ address: TON, scheme: "ton" });
    expect(parseScan(`dogecoin:${DOGE}?amount=1`)).toEqual({ address: DOGE, scheme: "dogecoin" });
    expect(parseScan("BITCOINCASH:QPM2QSZNHKS23Z7629MMS6S4CWEF74VCWVY22GDX6A")).toEqual({ address: "qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a", scheme: "bitcoincash" });
    expect(schemeClash({ address: ETH, scheme: "ethereum", chainId: 137 }, "usdc-pol", "polygon")).toBeNull();
    expect(schemeClash({ address: ETH, scheme: "ethereum", chainId: 1 }, "usdc-pol", "polygon")).toMatch(/another network/);
    expect(schemeClash({ address: ETH, scheme: "ethereum", chainId: 10 }, "eth-op", "optimism")).toBeNull();
    expect(schemeClash({ address: DOGE, scheme: "dogecoin" }, "btc", "bitcoin")).toMatch(/Dogecoin/);
    expect(schemeClash({ address: TON, scheme: "ton" }, "ton", "ton")).toBeNull();
  });
});
