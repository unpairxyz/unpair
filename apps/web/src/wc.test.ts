import { describe, expect, it } from "vitest";
import { MemoryStorage, SOLANA_LIFI_ID, SOL_CHAINS, WC_PROJECT_ID, WC_RELAY, accountFor, approveData, approveTx, approveWaitSec, caip, explorerAddr, explorerTx, isSolSig, isTxHash, shortAddr, solAccountFor } from "./wc";

const DIAMOND = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const WALLET = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

describe("approve call data", () => {
  it("encodes approve(spender, amount) for the exact amount", () => {
    // approve(0x1231…4EaE, 100 USDC): the selector, then the spender and the amount as 32-byte words.
    expect(approveData(DIAMOND, "100000000")).toBe(
      "0x095ea7b3"
      + "0000000000000000000000001231deb6f5749ef6ce6943a275a1d3e7486f4eae"
      + "0000000000000000000000000000000000000000000000000000000005f5e100",
    );
  });

  it("refuses an approval with no limit, zero, or a bad spender", () => {
    expect(() => approveData(DIAMOND, (2n ** 256n - 1n).toString())).toThrow(/no limit/);
    expect(() => approveData(DIAMOND, "0")).toThrow();
    expect(() => approveData(DIAMOND, "1.5")).toThrow();
    expect(() => approveData("0x123", "1")).toThrow(/spender/);
  });

  it("approves 0 only as a reset, for a token like USDT", () => {
    expect(approveTx(WALLET, { token: USDC_BASE, spender: DIAMOND, amount: "5" }, true).data).toBe(`0x095ea7b3${"0".repeat(24)}${DIAMOND.slice(2).toLowerCase()}${"0".repeat(64)}`);
    expect(() => approveData(DIAMOND, "0", true)).not.toThrow();
    expect(() => approveData(DIAMOND, "1", true)).not.toThrow();
  });

  it("links a wallet address on the explorer", () => {
    expect(explorerAddr(1, WALLET)).toBe(`https://etherscan.io/address/${WALLET}`);
    expect(explorerAddr(7, WALLET)).toBeNull();
    expect(explorerAddr(1, "0x12")).toBeNull();
  });

  it("makes the approve transaction to the token, with no coin sent", () => {
    expect(approveTx(WALLET, { token: USDC_BASE, spender: DIAMOND, amount: "1" })).toEqual({
      from: WALLET, to: USDC_BASE, value: "0x0", data: `0x095ea7b3${"0".repeat(24)}${DIAMOND.slice(2).toLowerCase()}${"0".repeat(63)}1`,
    });
  });
});

describe("in-memory storage for WalletConnect", () => {
  it("keeps, lists and removes values, and writes nothing to the browser", async () => {
    const s = new MemoryStorage();
    await s.setItem("wc@2:core:0.3//keychain", { a: 1 });
    await s.setItem("b", "x");
    expect(await s.getItem("wc@2:core:0.3//keychain")).toEqual({ a: 1 });
    expect(await s.getKeys()).toEqual(["wc@2:core:0.3//keychain", "b"]);
    expect(await s.getEntries()).toEqual([["wc@2:core:0.3//keychain", { a: 1 }], ["b", "x"]]);
    await s.removeItem("b");
    expect(await s.getItem("b")).toBeUndefined();
    expect(s.size).toBe(1);
    // Two stores share nothing.
    expect(await new MemoryStorage().getKeys()).toEqual([]);
  });

  it("stores a copy, so a later change to the object does not change it", async () => {
    const s = new MemoryStorage();
    const v = { n: 1 };
    await s.setItem("k", v);
    v.n = 2;
    expect(await s.getItem("k")).toEqual({ n: 1 });
  });
});

describe("WalletConnect helpers", () => {
  it("reads the wallet address for the chain asked", () => {
    const acc = ["eip155:1:0x0000000000000000000000000000000000000002", `eip155:8453:${WALLET}`, "solana:x:abc"];
    expect(accountFor(acc, 8453)).toBe(WALLET);
    expect(accountFor(acc, 42161)).toBeNull();
    expect(accountFor(["eip155:8453:0x12"], 8453)).toBeNull();
    expect(caip(8453)).toBe("eip155:8453");
  });

  it("has a default project id and one relay", () => {
    expect(WC_PROJECT_ID).toMatch(/^[0-9a-f]{32}$/);
    expect(WC_RELAY).toBe("wss://relay.walletconnect.org");
  });

  it("shortens, checks hashes and links to explorers", () => {
    expect(shortAddr(WALLET)).toBe("0x5aAe…eAed");
    const h = `0x${"ab".repeat(32)}`;
    expect(isTxHash(h)).toBe(true);
    expect(isTxHash("0x12")).toBe(false);
    expect(explorerTx(8453, h)).toBe(`https://basescan.org/tx/${h}`);
    expect(explorerTx(999, h)).toBeNull();
    expect(approveWaitSec(1)).toBeGreaterThan(approveWaitSec(8453));
  });
});

describe("Solana through WalletConnect", () => {
  const SOL = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
  const SIG = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";

  it("finds the Solana account on mainnet, by its new or old chain name", () => {
    expect(solAccountFor([`eip155:1:${WALLET}`, `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:${SOL}`])).toEqual({ chain: SOL_CHAINS[0], address: SOL });
    expect(solAccountFor([`solana:4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZ:${SOL}`])).toEqual({ chain: SOL_CHAINS[1], address: SOL });
    // Devnet, or not an address.
    expect(solAccountFor([`solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1:${SOL}`])).toBeNull();
    expect(solAccountFor(["solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:0xabc"])).toBeNull();
  });

  it("takes a signature only in base58, and links to Solscan", () => {
    expect(isSolSig(SIG)).toBe(true);
    expect(isSolSig(`0x${"ab".repeat(32)}`)).toBe(false);
    expect(isSolSig({ signature: SIG })).toBe(false);
    expect(explorerTx(SOLANA_LIFI_ID, SIG)).toBe(`https://solscan.io/tx/${SIG}`);
    expect(explorerAddr(SOLANA_LIFI_ID, SOL)).toBe(`https://solscan.io/account/${SOL}`);
    expect(explorerAddr(SOLANA_LIFI_ID, WALLET)).toBeNull();
  });
});
