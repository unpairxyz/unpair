import { describe, expect, it } from "vitest";
import { forget, gasPayout, gasSend, ltcThree, memoFor, memoOk, publicZec, remember, reusedNote, samePayout, seenCount, startHint, usedBefore, wrongNetwork, type Store } from "./checks";

const XMR = `4${"A".repeat(94)}`;
const EVM = "0x52908400098527886E0F7030069857D2E4169EE7";
const TRON = "TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7";

describe("wrongNetwork", () => {
  it("names the network of an address pasted in the wrong field", () => {
    expect(wrongNetwork("usdt-tron", "tron", EVM)).toBe("This is an Ethereum address. Use an address for USDT on Tron. Tron addresses start with T.");
    expect(wrongNetwork("usdt-eth", "ethereum", TRON)).toBe("This is a Tron address. Use an address for USDT on Ethereum. Ethereum addresses start with 0x.");
    expect(wrongNetwork("ltc", "litecoin" as never, "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq")).toBe("This is a Bitcoin address. Use an address for LTC. Litecoin addresses start with ltc1, L or M.");
    expect(wrongNetwork("btc", "bitcoin" as never, XMR)).toBe("This is a Monero address. Use an address for BTC. Bitcoin addresses start with bc1, 1 or 3.");
    expect(wrongNetwork("usdt-sol", "solana", TRON)).toBe("This is a Tron address. Use an address for USDT on Solana.");
    expect(wrongNetwork("usdt-sol", "solana", "1BoatSLRHtKNngkdXEeobR76b53LETtpyT")).toBe("This looks like a Bitcoin address. Use an address for USDT on Solana.");
  });
  it("says how the right address starts", () => {
    expect(startHint("xmr", "monero" as never)).toBe("Monero addresses start with 4 or 8.");
    expect(startHint("usdc-base", "base")).toBe("Base addresses start with 0x.");
    expect(startHint("usdc-sol", "solana")).toBeNull();
  });
  it("asks to check an LTC address that starts with 3", () => {
    expect(ltcThree("ltc", "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy")).toMatch(/Litecoin/);
    expect(ltcThree("ltc", "MGxNPPB7eBoWPUaprtX9v9CXJZoD2465zN")).toBeNull();
    expect(ltcThree("btc", "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy")).toBeNull();
  });
  it("finds test network addresses", () => {
    expect(wrongNetwork("btc", "bitcoin" as never, "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx")).toMatch(/test network/);
    expect(wrongNetwork("btc", "bitcoin" as never, "mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn")).toMatch(/test network/);
    expect(wrongNetwork("xmr", "monero" as never, `5${"A".repeat(94)}`)).toMatch(/Monero test network/);
  });
  it("stays quiet for the right network and for text it does not know", () => {
    expect(wrongNetwork("usdt-eth", "ethereum", EVM)).toBeNull();
    expect(wrongNetwork("usdt-tron", "tron", TRON)).toBeNull();
    expect(wrongNetwork("xmr", "monero" as never, XMR)).toBeNull();
    expect(wrongNetwork("btc", "bitcoin" as never, "hello")).toBeNull();
  });
});

describe("publicZec", () => {
  it("speaks only for a public ZEC address", () => {
    expect(publicZec("zec", "t1Rv4exT7bqhZqi2j7xz8bUHDMxwosrjADU")).toBe("This ZEC address is public. Anyone can see its balance. Use a shielded address. It starts with u1.");
    expect(publicZec("zec", "tex1s2rt77ggv6q989lr49rkgzmh5slsksa9khdgte")).not.toBeNull();
    expect(publicZec("zec", `u1${"q".repeat(120)}`)).toBeNull();
    expect(publicZec("btc", "t1Rv4exT7bqhZqi2j7xz8bUHDMxwosrjADU")).toBeNull();
  });
});

describe("gas", () => {
  it("names the coin that pays the fee for a token, and is quiet for coins", () => {
    expect(gasSend("usdt-tron", "tron")).toBe("To send USDT, your wallet needs a little TRX for the fee.");
    expect(gasPayout("usdc-base", "base")).toBe("Your wallet needs a little ETH to move this USDC later.");
    expect(gasSend("usdt-bsc", "bsc")).toMatch(/BNB/);
    expect(gasSend("usdc-sol", "solana")).toMatch(/SOL/);
    expect(gasSend("btc", "bitcoin" as never)).toBeNull();
    expect(gasSend("eth", "ethereum")).toBeNull();
  });
});

describe("samePayout", () => {
  const fields = [{ k: "payout", asset: "usdt-eth" }, { k: "refund:eth", asset: "eth" }, { k: "hold:xmr", asset: "xmr" }];
  it("speaks when the payout is also a refund or wallet address, in any letter case", () => {
    expect(samePayout(fields, { payout: EVM, "refund:eth": EVM.toLowerCase() })).toBe("Your payout address is also your ETH refund address. The companies at both ends will see the same address.");
  });
  it("is quiet when the addresses differ or are missing", () => {
    expect(samePayout(fields, { payout: EVM, "refund:eth": "0x0000000000000000000000000000000000000001" })).toBeNull();
    expect(samePayout(fields, { "refund:eth": EVM })).toBeNull();
    expect(samePayout(fields, { payout: EVM, "refund:eth": "" })).toBeNull();
  });
  it("speaks when the refund for part 2 is the address part 1 pays", () => {
    const parts = [{ k: "hold:xmr", asset: "xmr" }, { k: "payout", asset: "usdt-tron" }, { k: "refund:btc", asset: "btc" }, { k: "refund:xmr", asset: "xmr" }];
    expect(samePayout(parts, { "hold:xmr": XMR, payout: TRON, "refund:xmr": XMR })).toMatch(/^Your XMR refund address is the same as the XMR address the first company pays\./);
    expect(samePayout(parts, { "hold:xmr": XMR, payout: TRON, "refund:xmr": `8${"B".repeat(94)}` })).toBeNull();
  });
  it("asks for a new address when BTC goes to BTC and the payout is the BTC refund address", () => {
    const btc = [{ k: "hold:xmr", asset: "xmr" }, { k: "payout", asset: "btc" }, { k: "refund:btc", asset: "btc" }, { k: "refund:xmr", asset: "xmr" }];
    const a = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";
    expect(samePayout(btc, { payout: a, "refund:btc": a.toUpperCase() }, true)).toBe("Your payout address is also your BTC refund address. Use a new address that you never used before.");
    expect(samePayout(btc, { payout: a, "refund:btc": "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh" }, true)).toBeNull();
  });
});

describe("reusedNote", () => {
  it("says a new address is easy only for coins whose wallets make one", () => {
    expect(reusedNote("xmr")).toMatch(/new address for each swap/);
    expect(reusedNote("usdt-tron")).toMatch(/Anyone can link swaps sent to the same address/);
  });
  it("asks for a new address for the same coin on both sides", () => {
    expect(reusedNote("btc", true)).toBe("You used this address in an earlier swap on this device. Use a new address that you never used before.");
  });
});

describe("address reuse on this device", () => {
  const mem = (): Store & { m: Map<string, string> } => {
    const m = new Map<string, string>();
    return { m, get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), del: (k) => void m.delete(k) };
  };
  it("knows an address used before, and stores only salted hashes", async () => {
    const st = mem();
    expect(await usedBefore(st, EVM)).toBe(false);
    await remember(st, EVM);
    expect(await usedBefore(st, EVM)).toBe(true);
    expect(await usedBefore(st, EVM.toLowerCase())).toBe(true);
    expect(await usedBefore(st, TRON)).toBe(false);
    expect([...st.m.values()].join(" ")).not.toContain(EVM.slice(2, 12));
    await remember(st, EVM);
    expect(seenCount(st)).toBe(1);
  });
  it("forgets everything, salt too", async () => {
    const st = mem();
    await remember(st, XMR);
    forget(st);
    expect(st.m.size).toBe(0);
    expect(await usedBefore(st, XMR)).toBe(false);
  });
  it("gives a different hash on another device", async () => {
    const a = mem(), b = mem();
    await remember(a, XMR);
    await remember(b, XMR);
    expect(a.m.get("unpair.seen")).not.toBe(b.m.get("unpair.seen"));
  });
});

// Real addresses: the Dogecoin Core example, the XRP genesis account, the TON Foundation wallet, the CIP-19
// Cardano vector and the cashaddr spec vector.
const DOGE = "DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L";
const XRP = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh";
const TON = "EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N";
const ADA = "addr1vx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzers66hrl8";
const BCH = "bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a";

describe("the new chains", () => {
  it("names the network of an address pasted in the wrong field", () => {
    expect(wrongNetwork("usdc-pol", "polygon", TRON)).toBe("This is a Tron address. Use an address for USDC on Polygon. Polygon addresses start with 0x.");
    expect(wrongNetwork("doge", "dogecoin", EVM)).toBe("This is an Ethereum address. Use an address for DOGE. Dogecoin addresses start with D or A.");
    expect(wrongNetwork("btc", "bitcoin" as never, BCH)).toBe("This is a Bitcoin Cash address. Use an address for BTC. Bitcoin addresses start with bc1, 1 or 3.");
    expect(wrongNetwork("xrp", "xrp", ADA)).toBe("This is a Cardano address. Use an address for XRP. XRP addresses start with r.");
    expect(wrongNetwork("usdt-tron", "tron", TON)).toBe("This is a TON address. Use an address for USDT on Tron. Tron addresses start with T.");
    expect(wrongNetwork("ton", "ton", XRP)).toBe("This looks like an XRP address. Use an address for TON. TON addresses start with UQ or EQ.");
    expect(wrongNetwork("ada", "cardano", DOGE)).toBe("This looks like a Dogecoin address. Use an address for ADA. Cardano addresses start with addr1.");
    expect(wrongNetwork("bch", "bitcoincash", "1BpEi6DfDAUFd7GtittLSdBeYJvcoaVggu")).toMatch(/^This is the old address format/);
  });
  it("stays quiet for the right network", () => {
    expect(wrongNetwork("eth-op", "optimism", EVM)).toBeNull();
    expect(wrongNetwork("avax", "avalanche", EVM)).toBeNull();
    expect(wrongNetwork("doge", "dogecoin", DOGE)).toBeNull();
    expect(wrongNetwork("bch", "bitcoincash", BCH)).toBeNull();
  });
  it("names the fee coin of each chain for a token", () => {
    expect(gasSend("usdc-pol", "polygon")).toBe("To send USDC, your wallet needs a little POL for the fee.");
    expect(gasSend("usdt-avax", "avalanche")).toMatch(/AVAX/);
    expect(gasSend("usdc-op", "optimism")).toMatch(/ETH/);
    expect(gasPayout("dai-eth", "ethereum")).toBe("Your wallet needs a little ETH to move this DAI later.");
    expect(gasSend("eth-base", "base")).toBeNull();
    expect(gasSend("pol", "polygon")).toBeNull();
  });
  it("asks for an XRP destination tag and a TON memo, and nothing for other chains", () => {
    expect(memoFor("xrp")?.title).toBe("Destination tag");
    expect(memoFor("ton")?.title).toBe("Memo");
    expect(memoFor("dogecoin")).toBeNull();
    expect(memoOk("xrp", "123456")).toBe(true);
    expect(memoOk("xrp", "4294967295")).toBe(true);
    expect(memoOk("xrp", "4294967296")).toBe(false);
    expect(memoOk("xrp", "12a")).toBe(false);
    expect(memoOk("ton", "104987321")).toBe(true);
    expect(memoOk("ton", "x".repeat(101))).toBe(false);
    expect(memoOk("ethereum", "1")).toBe(false);
  });
  it("UI text has no em dash", () => {
    for (const c of ["xrp", "ton"] as const) expect(`${memoFor(c)!.sub} ${memoFor(c)!.bad}`).not.toMatch(/\u2014/);
  });
});
