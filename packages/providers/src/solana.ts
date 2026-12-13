import { sha256 } from "@noble/hashes/sha2.js";
import { b58decode } from "./address.js";

/**
 * A small reader for Solana transactions, so the server can check a transaction before a phone wallet signs it.
 * It reads the wire format (legacy and version 0), finds the address of an associated token account, and reads the
 * few instructions a plain transfer uses. It never signs and never sends.
 */

export const SYSTEM_PROGRAM = "11111111111111111111111111111111";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
/** A transaction on the wire is at most this many bytes. */
export const MAX_TX_BYTES = 1232;

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function b58encode(b: Uint8Array): string {
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  let s = "";
  while (n > 0n) {
    s = B58[Number(n % 58n)]! + s;
    n /= 58n;
  }
  for (const x of b) {
    if (x !== 0) break;
    s = `1${s}`;
  }
  return s;
}

/** 32 bytes of a Solana address, or null. */
export function key(s: string): Uint8Array | null {
  const b = s.length >= 32 && s.length <= 44 ? b58decode(s) : null;
  return b && b.length === 32 ? b : null;
}

// ---- ed25519: is a 32-byte value a point on the curve? A program address must not be. ----

const P = 2n ** 255n - 19n;
const pow = (b: bigint, e: bigint): bigint => {
  let r = 1n;
  let x = b % P;
  while (e > 0n) {
    if (e & 1n) r = (r * x) % P;
    x = (x * x) % P;
    e >>= 1n;
  }
  return r;
};
const D = ((P - 121665n) * pow(121666n, P - 2n)) % P;

/** True when the bytes decode to a point on ed25519, as Solana's own check does. */
export function onCurve(b: Uint8Array): boolean {
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(b[i]!);
  y &= (1n << 255n) - 1n;
  if (y >= P) return false;
  const u = (y * y - 1n + P) % P;
  const v = (D * y * y + 1n) % P;
  const w = (u * pow(v, P - 2n)) % P;
  return w === 0n || pow(w, (P - 1n) / 2n) === 1n;
}

/** The program address for these seeds: the first bump from 255 down that gives a value off the curve. */
export function programAddress(seeds: Uint8Array[], program: string): string {
  const prog = key(program);
  if (!prog) throw new Error("bad program address");
  const tail = new TextEncoder().encode("ProgramDerivedAddress");
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(new Uint8Array([...seeds.flatMap((s) => [...s]), bump, ...prog, ...tail]));
    if (!onCurve(h)) return b58encode(h);
  }
  throw new Error("no program address");
}

/** The associated token account of `owner` for `mint` (classic token program). */
export function ataOf(owner: string, mint: string): string {
  const o = key(owner);
  const m = key(mint);
  if (!o || !m) throw new Error("bad address");
  return programAddress([o, key(TOKEN_PROGRAM)!, m], ATA_PROGRAM);
}

// ---- the wire format ----

export interface SolInstruction { programIndex: number; accounts: number[]; data: Uint8Array }
export interface SolTx {
  signatures: Uint8Array[];
  version: "legacy" | 0;
  /** Signatures the message needs, signed accounts that are read only, unsigned accounts that are read only. */
  header: [number, number, number];
  /** The accounts written in the message. Accounts from lookup tables come after these and are not known here. */
  keys: string[];
  blockhash: string;
  instructions: SolInstruction[];
  lookups: { table: string; writable: number[]; readonly: number[] }[];
}

/** Read a base64 wire transaction. Throws on anything that does not parse to the last byte. */
export function parseTx(b64: string): SolTx {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new Error("not base64");
  const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  if (raw.length > MAX_TX_BYTES) throw new Error("transaction too large");
  let i = 0;
  const byte = (): number => {
    if (i >= raw.length) throw new Error("transaction ends too soon");
    return raw[i++]!;
  };
  const bytes = (n: number): Uint8Array => {
    if (i + n > raw.length) throw new Error("transaction ends too soon");
    const out = raw.slice(i, i + n);
    i += n;
    return out;
  };
  const len = (): number => {
    let v = 0;
    for (let s = 0; s < 21; s += 7) {
      const x = byte();
      v |= (x & 0x7f) << s;
      if (x < 0x80) return v;
    }
    throw new Error("bad length");
  };
  const signatures: Uint8Array[] = [];
  for (let n = len(); n > 0; n--) signatures.push(bytes(64));
  let version: SolTx["version"] = "legacy";
  if (raw[i]! & 0x80) {
    const v = byte() & 0x7f;
    if (v !== 0) throw new Error(`transaction version ${v} is not known`);
    version = 0;
  }
  const header: SolTx["header"] = [byte(), byte(), byte()];
  const keys: string[] = [];
  for (let n = len(); n > 0; n--) keys.push(b58encode(bytes(32)));
  const blockhash = b58encode(bytes(32));
  const instructions: SolInstruction[] = [];
  for (let n = len(); n > 0; n--) {
    const programIndex = byte();
    const accounts = [...bytes(len())];
    instructions.push({ programIndex, accounts, data: bytes(len()) });
  }
  const lookups: SolTx["lookups"] = [];
  if (version === 0) {
    for (let n = len(); n > 0; n--) {
      const table = b58encode(bytes(32));
      const writable = [...bytes(len())];
      lookups.push({ table, writable, readonly: [...bytes(len())] });
    }
  }
  if (i !== raw.length) throw new Error("extra bytes after the transaction");
  return { signatures, version, header, keys, blockhash, instructions, lookups };
}

const u64 = (d: Uint8Array, at: number): bigint => {
  let v = 0n;
  for (let k = 7; k >= 0; k--) v = (v << 8n) | BigInt(d[at + k]!);
  return v;
};
const u32 = (d: Uint8Array, at: number): number => (d[at]! | (d[at + 1]! << 8) | (d[at + 2]! << 16) | (d[at + 3]! << 24)) >>> 0;

/** Coins that leave the wallet in one instruction. `to` is an account for SOL, a token account for a token. */
export interface SolTransfer { kind: "sol" | "token"; to: string; amount: bigint; mint?: string; from?: string }

export interface SolRead {
  transfers: SolTransfer[];
  /** Token accounts made in this transaction: address to owner and mint. The address was checked. */
  created: Map<string, { owner: string; mint: string }>;
  /** Data of each call to a program in `markers`. Those calls never get the wallet. */
  markers: Uint8Array[];
  /** The most the wallet pays as a priority fee, in lamports. */
  priorityLamports: bigint;
}

/**
 * Read what the transaction does with the wallet's coins, and refuse anything else. Rules:
 * - one signature, by the wallet, which pays the network fee. No other account signs, and nothing is signed yet;
 * - only these programs: compute budget, system transfer, token TransferChecked, associated token account create,
 *   and the `markers` programs. Any other program is refused;
 * - the wallet is in no instruction except as the sender of a transfer and as the payer of a new token account;
 * - every account a transfer or a new token account uses is written in the message, not taken from a lookup table.
 */
export function readTx(tx: SolTx, wallet: string, markers: readonly string[]): SolRead {
  if (tx.header[0] !== 1 || tx.signatures.length !== 1) throw new Error("the transaction needs more than one signature");
  if (tx.header[1] !== 0) throw new Error("the transaction has a bad header");
  if (tx.signatures.some((s) => s.some((b) => b !== 0))) throw new Error("the transaction is already signed");
  if (tx.keys[0] !== wallet) throw new Error("the transaction is for a different wallet");
  const at = (n: number): string => {
    if (n >= tx.keys.length) throw new Error("the transaction uses an account it does not name");
    return tx.keys[n]!;
  };
  const out: SolRead = { transfers: [], created: new Map(), markers: [], priorityLamports: 0n };
  let limit: bigint | null = null;
  let price = 0n;
  for (const ix of tx.instructions) {
    if (ix.programIndex === 0 || ix.programIndex >= tx.keys.length) throw new Error("the transaction calls a program it does not name");
    const program = tx.keys[ix.programIndex]!;
    const d = ix.data;
    if (program === COMPUTE_BUDGET) {
      if (ix.accounts.length) throw new Error("bad compute budget instruction");
      if (d[0] === 2 && d.length === 5) limit = BigInt(u32(d, 1));
      else if (d[0] === 3 && d.length === 9) price = u64(d, 1);
      else throw new Error("unknown compute budget instruction");
    } else if (program === SYSTEM_PROGRAM) {
      if (d.length !== 12 || u32(d, 0) !== 2 || ix.accounts.length !== 2 || ix.accounts[0] !== 0) throw new Error("the transaction uses the system program for more than a transfer from your wallet");
      out.transfers.push({ kind: "sol", to: at(ix.accounts[1]!), amount: u64(d, 4) });
    } else if (program === TOKEN_PROGRAM) {
      if (d.length !== 10 || d[0] !== 12 || ix.accounts.length !== 4 || ix.accounts[3] !== 0) throw new Error("the transaction uses the token program for more than a transfer from your wallet");
      const [src, mint, dst] = ix.accounts.map(at);
      out.transfers.push({ kind: "token", from: src!, mint: mint!, to: dst!, amount: u64(d, 1) });
    } else if (program === ATA_PROGRAM) {
      if (d.length > 1 || (d.length === 1 && d[0] !== 0 && d[0] !== 1) || ix.accounts.length !== 6) throw new Error("unknown token account instruction");
      const [payer, ata, owner, mint, sys, tok] = ix.accounts.map(at);
      if (ix.accounts.slice(1).includes(0)) throw new Error("the transaction makes a token account with your wallet in it");
      if (payer !== wallet || sys !== SYSTEM_PROGRAM || tok !== TOKEN_PROGRAM) throw new Error("bad token account instruction");
      if (ataOf(owner!, mint!) !== ata) throw new Error("the new token account is not the one of its owner");
      out.created.set(ata!, { owner: owner!, mint: mint! });
    } else if (markers.includes(program)) {
      if (ix.accounts.includes(0)) throw new Error("the transaction gives your wallet to another program");
      out.markers.push(d);
    } else {
      throw new Error(`the transaction calls an unknown program ${program}`);
    }
  }
  // With no limit set, the network allows 200,000 units for each instruction, and at most 1,400,000.
  const units = limit ?? BigInt(Math.min(1_400_000, 200_000 * tx.instructions.length));
  out.priorityLamports = (price * units + 999_999n) / 1_000_000n;
  return out;
}

/** Write a transaction back to base64 wire form. The opposite of `parseTx`. */
export function encodeTx(tx: SolTx): string {
  const out: number[] = [];
  const len = (n: number): void => {
    let v = n;
    for (;;) {
      if (v < 0x80) { out.push(v); return; }
      out.push((v & 0x7f) | 0x80);
      v >>= 7;
    }
  };
  const k = (s: string): void => {
    const b = key(s);
    if (!b) throw new Error(`bad address ${s}`);
    out.push(...b);
  };
  len(tx.signatures.length);
  for (const s of tx.signatures) out.push(...s);
  if (tx.version === 0) out.push(0x80);
  out.push(...tx.header);
  len(tx.keys.length);
  tx.keys.forEach(k);
  k(tx.blockhash);
  len(tx.instructions.length);
  for (const ix of tx.instructions) {
    out.push(ix.programIndex);
    len(ix.accounts.length);
    out.push(...ix.accounts);
    len(ix.data.length);
    out.push(...ix.data);
  }
  if (tx.version === 0) {
    len(tx.lookups.length);
    for (const l of tx.lookups) {
      k(l.table);
      len(l.writable.length);
      out.push(...l.writable);
      len(l.readonly.length);
      out.push(...l.readonly);
    }
  }
  return btoa(String.fromCharCode(...out));
}
