import { CHAIN_READ, chainReadable } from "@unpair/core";
import { describe, expect, it } from "vitest";
import { CHAIN_HOSTS, EVM_RPC, UTXO_API, chainPaid, units, type ChainFetch } from "./chainpaid.js";

const BTC_TX = "a".repeat(64);
const EVM_TX = `0x${"b".repeat(64)}`;
const BTC_TO = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";
const EVM_TO = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const topic = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}`;

/** A fetch that answers from a table and keeps each call. Never the network. */
function fake(answer: (url: string, body: { method?: string } | null) => { status: number; body: unknown }) {
  const calls: { url: string; method?: string | undefined }[] = [];
  const f: ChainFetch = async (url, init) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as { method?: string }) : null;
    calls.push({ url, method: body?.method });
    return answer(url, body);
  };
  return { f, calls };
}

describe("payout amounts read on the chain", () => {
  it("sums the BTC outputs to the payout address", async () => {
    const { f, calls } = fake(() => ({
      status: 200,
      body: { txid: BTC_TX, status: { confirmed: true }, vout: [{ scriptpubkey_address: BTC_TO, value: 120_000 }, { scriptpubkey_address: "bc1qother", value: 9_999_999 }, { scriptpubkey_address: BTC_TO.toUpperCase(), value: 30_000 }] },
    }));
    expect(await chainPaid("btc", BTC_TX, BTC_TO, f)).toBe("0.0015");
    expect(calls).toEqual([{ url: `https://mempool.space/api/tx/${BTC_TX}`, method: undefined }]);
  });

  it("reads LTC at litecoinspace.org", async () => {
    const { f, calls } = fake(() => ({ status: 200, body: { status: { confirmed: true }, vout: [{ scriptpubkey_address: "ltc1qxyz", value: 250_000_000 }] } }));
    expect(await chainPaid("ltc", BTC_TX, "ltc1qxyz", f)).toBe("2.5");
    expect(calls[0]!.url).toBe(`https://litecoinspace.org/api/tx/${BTC_TX}`);
  });

  it("gives null when nothing went to the address", async () => {
    const { f } = fake(() => ({ status: 200, body: { status: { confirmed: true }, vout: [{ scriptpubkey_address: "bc1qother", value: 5000 }] } }));
    expect(await chainPaid("btc", BTC_TX, BTC_TO, f)).toBeNull();
    // A base58 address is case sensitive.
    const { f: g } = fake(() => ({ status: 200, body: { status: { confirmed: true }, vout: [{ scriptpubkey_address: "1BoatSLRHtKNngkdXEeobR76b53LETtpyT", value: 5000 }] } }));
    expect(await chainPaid("btc", BTC_TX, "1boatslrhtknngkdxeeobr76b53lettpyt", g)).toBeNull();
  });

  it("gives null for a BTC transaction not yet in a block", async () => {
    const vout = [{ scriptpubkey_address: BTC_TO, value: 120_000 }];
    const { f } = fake(() => ({ status: 200, body: { status: { confirmed: false }, vout } }));
    expect(await chainPaid("btc", BTC_TX, BTC_TO, f)).toBeNull();
    const { f: g } = fake(() => ({ status: 200, body: { vout } }));
    expect(await chainPaid("btc", BTC_TX, BTC_TO, g)).toBeNull();
  });

  it("gives the value of an EVM native payout sent straight to the address", async () => {
    const { f, calls } = fake((_u, b) => ({
      status: 200,
      body: b?.method === "eth_getTransactionByHash" ? { result: { hash: EVM_TX, to: EVM_TO.toUpperCase().replace("0X", "0x"), value: "0x16345785d8a0000" } } : { result: { status: "0x1", logs: [] } },
    }));
    expect(await chainPaid("eth-base", EVM_TX, EVM_TO, f)).toBe("0.1");
    expect(calls.map((c) => c.url)).toEqual(["https://base-rpc.publicnode.com", "https://base-rpc.publicnode.com"]);
    expect(calls.map((c) => c.method).sort()).toEqual(["eth_getTransactionByHash", "eth_getTransactionReceipt"]);
  });

  it("gives null for an EVM native payout to another address, not yet in a block, or failed", async () => {
    const tx = (to: string, receipt: unknown) => fake((_u, b) => ({ status: 200, body: { result: b?.method === "eth_getTransactionByHash" ? { to, value: "0x1" } : receipt } })).f;
    expect(await chainPaid("eth", EVM_TX, EVM_TO, tx(OTHER, { status: "0x1", logs: [] }))).toBeNull();
    expect(await chainPaid("eth", EVM_TX, EVM_TO, tx(EVM_TO, null))).toBeNull();
    expect(await chainPaid("eth", EVM_TX, EVM_TO, tx(EVM_TO, { status: "0x0", logs: [] }))).toBeNull();
  });

  it("sums the ERC-20 Transfer logs of the token to the address", async () => {
    const usdc = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
    const log = (token: string, to: string, v: bigint, t0 = TRANSFER) => ({ address: token, topics: [t0, topic(OTHER), topic(to)], data: `0x${v.toString(16).padStart(64, "0")}` });
    const { f, calls } = fake(() => ({
      status: 200,
      body: { result: { status: "0x1", logs: [
        log(usdc.toLowerCase(), EVM_TO, 99_500_000n),
        // Another token, another address, another event: not counted.
        log("0x3333333333333333333333333333333333333333", EVM_TO, 5n),
        log(usdc, OTHER, 7n),
        log(usdc, EVM_TO, 9n, `0x${"0".repeat(64)}`),
      ] } },
    }));
    expect(await chainPaid("usdc-base", EVM_TX, EVM_TO, f)).toBe("99.5");
    expect(calls).toEqual([{ url: "https://base-rpc.publicnode.com", method: "eth_getTransactionReceipt" }]);
  });

  it("gives null when no Transfer went to the address", async () => {
    const { f } = fake(() => ({ status: 200, body: { result: { status: "0x1", logs: [] } } }));
    expect(await chainPaid("usdt-eth", EVM_TX, EVM_TO, f)).toBeNull();
  });

  it("gives null on any failure, and never throws", async () => {
    const boom: ChainFetch = async () => { throw new Error("timeout"); };
    expect(await chainPaid("btc", BTC_TX, BTC_TO, boom)).toBeNull();
    expect(await chainPaid("usdc-eth", EVM_TX, EVM_TO, boom)).toBeNull();
    const { f } = fake(() => ({ status: 404, body: "Transaction not found" }));
    expect(await chainPaid("btc", BTC_TX, BTC_TO, f)).toBeNull();
    const { f: e } = fake(() => ({ status: 200, body: { error: { code: -32000, message: "bad" } } }));
    expect(await chainPaid("eth", EVM_TX, EVM_TO, e)).toBeNull();
  });

  it("reads no other chain, and no bad id or address", async () => {
    const { f, calls } = fake(() => ({ status: 200, body: {} }));
    for (const id of ["xmr", "zec", "sol", "usdt-tron", "doge", "nope"]) expect(await chainPaid(id, BTC_TX, BTC_TO, f)).toBeNull();
    expect(await chainPaid("btc", "not-a-hash", BTC_TO, f)).toBeNull();
    expect(await chainPaid("eth", EVM_TX, "not-an-address", f)).toBeNull();
    expect(calls).toEqual([]);
    expect(chainReadable("xmr")).toBe(false);
    expect(chainReadable("usdt-pol")).toBe(true);
  });

  it("has an explorer or node for each chain the server reads", () => {
    for (const c of CHAIN_READ) expect(UTXO_API[c] ?? EVM_RPC[c]).toMatch(/^https:\/\//);
    expect(CHAIN_HOSTS).toContain("mempool.space");
  });

  it("writes smallest units as decimals", () => {
    expect(units(150_000_000n, 8)).toBe("1.5");
    expect(units(1n, 18)).toBe("0.000000000000000001");
    expect(units(2_000_000n, 6)).toBe("2");
  });
});
