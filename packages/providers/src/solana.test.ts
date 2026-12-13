import { describe, expect, it } from "vitest";
import { SOL_TX, USDC_TX } from "./testdata/solana.js";
import { ATA_PROGRAM, COMPUTE_BUDGET, SYSTEM_PROGRAM, TOKEN_PROGRAM, ataOf, b58encode, encodeTx, key, onCurve, parseTx, readTx, type SolTx } from "./solana.js";

const WALLET = "11111111111111111111111111111112";
const MARKER = "3i5JeuZuUxeKtVysUnwQNGerJP2bSMX9fTFfS4Nxe3Br";
const FEE = "34FKjAdVcTax2DHqV2XnbXa9J3zmyKcFuFKWbcmgxjgm";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const read = (tx: SolTx | string) => readTx(typeof tx === "string" ? parseTx(tx) : tx, WALLET, [MARKER]);
/** The transaction with one change, written and read again, as the server would get it. */
function changed(b64: string, edit: (t: SolTx) => void): SolTx {
  const t = parseTx(b64);
  edit(t);
  return parseTx(encodeTx(t));
}
const ixOf = (t: SolTx, program: string, nth = 0) => t.instructions.filter((i) => t.keys[i.programIndex] === program)[nth]!;

describe("Solana wire format", () => {
  it("reads a version 0 transaction and writes it back the same", () => {
    const t = parseTx(SOL_TX);
    expect(t.version).toBe(0);
    expect(t.header).toEqual([1, 0, 5]);
    expect(t.keys[0]).toBe(WALLET);
    expect(t.signatures).toHaveLength(1);
    expect(t.instructions.map((i) => t.keys[i.programIndex])).toEqual([COMPUTE_BUDGET, COMPUTE_BUDGET, MARKER, SYSTEM_PROGRAM, SYSTEM_PROGRAM]);
    expect(encodeTx(t)).toBe(SOL_TX);
    expect(encodeTx(parseTx(USDC_TX))).toBe(USDC_TX);
  });

  it("refuses short, long, or unknown transactions", () => {
    const raw = atob(SOL_TX);
    expect(() => parseTx(btoa(raw.slice(0, -1)))).toThrow(/too soon/);
    expect(() => parseTx(btoa(`${raw}\u0000`))).toThrow(/extra bytes/);
    expect(() => parseTx("not base64!")).toThrow(/base64/);
    expect(() => parseTx(btoa(raw.slice(0, 65) + String.fromCharCode(0x81) + raw.slice(66)))).toThrow(/version 1/);
    expect(() => parseTx(btoa("x".repeat(1300)))).toThrow(/too large/);
  });

  it("finds associated token accounts as Solana does", () => {
    // LI.FI's USDC and USDT fee accounts, and a NEAR Intents deposit's USDC account, all seen in LI.FI transactions.
    expect(ataOf(FEE, USDC)).toBe("8jjWmLhYdqrtFMcEkiMDdqkEN85cvEFnNS4LFgNf5NRv");
    expect(ataOf(FEE, "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB")).toBe("Mr5mefDzgiFc3ov8opbe1H2jG4Deac7cJ5edArfqQuH");
    expect(ataOf("E9fibZ8GTTYBvabk7mnABmVV1LTwNJLeDk7DHSpPsema", USDC)).toBe("DhTdByuiZnTt5MmCXbLk3CoREyyjnK3MafuqbNGbJneu");
    expect(onCurve(key(FEE)!)).toBe(true);
    expect(onCurve(key("8jjWmLhYdqrtFMcEkiMDdqkEN85cvEFnNS4LFgNf5NRv")!)).toBe(false);
    expect(b58encode(key(WALLET)!)).toBe(WALLET);
  });
});

describe("what a transaction does with the wallet", () => {
  it("reads the SOL route: a fee to LI.FI and the rest to the deposit address", () => {
    const r = read(SOL_TX);
    expect(r.transfers).toEqual([
      { kind: "sol", to: FEE, amount: 2_500_000n },
      { kind: "sol", to: "2fUbxiAfpTzZuvoPiMcfUcqbpaqGgQr88vYfrQY3eqn4", amount: 997_500_000n },
    ]);
    expect(r.markers.map((m) => [...m].map((b) => b.toString(16).padStart(2, "0")).join(""))).toEqual(["005582941ba85ec700"]);
    // 50,036 micro-lamports a unit, 650,000 units.
    expect(r.priorityLamports).toBe(32_524n);
  });

  it("reads the USDC route, with the deposit's new token account", () => {
    const r = read(USDC_TX);
    const from = ataOf(WALLET, USDC);
    expect(r.transfers).toEqual([
      { kind: "token", from, mint: USDC, to: ataOf(FEE, USDC), amount: 125_000n },
      { kind: "token", from, mint: USDC, to: "8GFShJFmm6nyPorCHvJVyJRwBzJToiwbYCS4vNgRAXAc", amount: 49_875_000n },
    ]);
    expect(r.created.get("8GFShJFmm6nyPorCHvJVyJRwBzJToiwbYCS4vNgRAXAc")).toEqual({ owner: "CfpPxKkQjbRq52x8Hb2mn3iJPe43dBe1S7m4TQAhf6mX", mint: USDC });
  });

  it("refuses another wallet, a second signer, or a signature already there", () => {
    expect(() => readTx(parseTx(SOL_TX), FEE, [MARKER])).toThrow(/different wallet/);
    expect(() => read(changed(SOL_TX, (t) => { t.header = [2, 0, 5]; }))).toThrow(/more than one signature/);
    expect(() => read(changed(SOL_TX, (t) => { t.signatures[0]![0] = 1; }))).toThrow(/already signed/);
  });

  it("refuses an unknown program, and any other use of the system or token program", () => {
    expect(() => readTx(parseTx(SOL_TX), WALLET, [])).toThrow(/unknown program/);
    // System Assign: hands the wallet to another program.
    expect(() => read(changed(SOL_TX, (t) => { ixOf(t, SYSTEM_PROGRAM).data = new Uint8Array([1, 0, 0, 0, ...new Array<number>(32).fill(7)]); }))).toThrow(/system program/);
    // A transfer from an account that is not the wallet.
    expect(() => read(changed(SOL_TX, (t) => { ixOf(t, SYSTEM_PROGRAM).accounts = [1, 2]; }))).toThrow(/system program/);
    // Token Approve: lets someone else spend the wallet's USDC later.
    expect(() => read(changed(USDC_TX, (t) => { const ix = ixOf(t, TOKEN_PROGRAM); ix.data = new Uint8Array([4, ...ix.data.slice(1, 9)]); ix.accounts = ix.accounts.slice(0, 3); }))).toThrow(/token program/);
    // The wallet given to the marker program.
    expect(() => read(changed(SOL_TX, (t) => { ixOf(t, MARKER).accounts.push(0); }))).toThrow(/another program/);
    // A transfer to an account from a lookup table, which the server cannot see.
    expect(() => read(changed(SOL_TX, (t) => { ixOf(t, SYSTEM_PROGRAM, 1).accounts = [0, 40]; }))).toThrow(/does not name/);
  });

  it("refuses a token account that is not its owner's own", () => {
    expect(() => read(changed(USDC_TX, (t) => { ixOf(t, ATA_PROGRAM).accounts[2] = 0; }))).toThrow(/wallet in it/);
    expect(() => read(changed(USDC_TX, (t) => { t.keys[7] = FEE; }))).toThrow(/not the one of its owner/);
  });

  it("counts the priority fee", () => {
    const r = read(changed(SOL_TX, (t) => { ixOf(t, COMPUTE_BUDGET, 1).data = new Uint8Array([3, 0, 0, 0, 0, 1, 0, 0, 0]); }));
    // 2^32 micro-lamports a unit, 650,000 units.
    expect(r.priorityLamports).toBe((2n ** 32n * 650_000n + 999_999n) / 1_000_000n);
  });
});
