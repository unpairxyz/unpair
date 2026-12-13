/**
 * Address format checks per chain, run before an address goes to a provider.
 * They check the format and the checksum, not that anyone owns the address.
 *
 * Zcash: a transparent address, or a unified address (ZIP 316) with an Orchard
 * or a transparent receiver. 1Click pays an Orchard-only unified address
 * straight into the shielded pool; a unified address that also has a
 * transparent receiver is paid to that receiver. Sapling-only is refused.
 */
import type { Chain } from "@unpair/core";
import { blake2b } from "@noble/hashes/blake2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";

export type AddressCheck =
  | { ok: true; kind: string; landing?: "shielded" | "transparent" }
  | { ok: false; reason: string };

const yes = (kind: string, landing?: "shielded" | "transparent"): AddressCheck => (landing ? { ok: true, kind, landing } : { ok: true, kind });
const no = (reason: string): AddressCheck => ({ ok: false, reason });

/** Check an address for a chain. Trims spaces first. */
export function checkAddress(chain: Chain, input: string): AddressCheck {
  const s = input.trim();
  if (s === "") return no("No address.");
  switch (chain) {
    case "bitcoin": return utxo(s, "bc", { 0x00: "p2pkh", 0x05: "p2sh" }, "Bitcoin");
    case "litecoin": return utxo(s, "ltc", { 0x30: "p2pkh", 0x32: "p2sh", 0x05: "p2sh" }, "Litecoin");
    case "zcash": return zcash(s);
    case "ethereum": case "base": case "arbitrum": case "bsc": case "optimism": case "polygon": case "avalanche": return evm(s);
    case "solana": return solana(s);
    case "tron": return tron(s);
    case "monero": return monero(s);
    case "dogecoin": return dogecoin(s);
    case "xrp": return xrp(s);
    case "ton": return ton(s);
    case "cardano": return cardano(s);
    case "bitcoincash": return bitcoinCash(s);
  }
}

// ---- base58 ----

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function b58decode(s: string, alphabet = B58): Uint8Array | null {
  let n = 0n;
  for (const ch of s) {
    const v = alphabet.indexOf(ch);
    if (v < 0) return null;
    n = n * 58n + BigInt(v);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.push(Number(n & 0xffn));
    n >>= 8n;
  }
  bytes.reverse();
  let lead = 0;
  for (const ch of s) {
    if (ch !== alphabet[0]) break;
    lead++;
  }
  return new Uint8Array([...new Array<number>(lead).fill(0), ...bytes]);
}

/** Payload of a base58check string, or null when the checksum fails. */
function b58check(s: string, alphabet = B58): Uint8Array | null {
  const raw = b58decode(s, alphabet);
  if (!raw || raw.length < 5) return null;
  const payload = raw.subarray(0, raw.length - 4);
  const sum = sha256(sha256(payload));
  for (let i = 0; i < 4; i++) if (sum[i] !== raw[raw.length - 4 + i]) return null;
  return payload;
}

// ---- bech32 and bech32m ----

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const BECH32 = 1;
const BECH32M = 0x2bc830a3;

function polymod(values: number[]): number {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >>> i) & 1) chk ^= GEN[i]!;
  }
  return chk >>> 0;
}

function hrpExpand(hrp: string): number[] {
  const out: number[] = [];
  for (const c of hrp) out.push(c.charCodeAt(0) >>> 5);
  out.push(0);
  for (const c of hrp) out.push(c.charCodeAt(0) & 31);
  return out;
}

/** Bech32 or bech32m decode, no length cap. The 5-bit words, without the checksum. */
export function bech32Decode(s: string): { hrp: string; words: number[]; variant: "bech32" | "bech32m" } | null {
  const lower = s.toLowerCase();
  if (lower !== s && s.toUpperCase() !== s) return null;
  const pos = lower.lastIndexOf("1");
  if (pos < 1 || pos + 7 > lower.length) return null;
  const hrp = lower.slice(0, pos);
  const values: number[] = [];
  for (const c of lower.slice(pos + 1)) {
    const v = CHARSET.indexOf(c);
    if (v < 0) return null;
    values.push(v);
  }
  const pm = polymod([...hrpExpand(hrp), ...values]);
  const variant = pm === BECH32 ? "bech32" : pm === BECH32M ? "bech32m" : null;
  if (!variant) return null;
  return { hrp, words: values.slice(0, -6), variant };
}

function fromWords(words: number[]): Uint8Array | null {
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const w of words) {
    acc = (acc << 5) | w;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      out.push((acc >>> bits) & 0xff);
    }
  }
  if (bits >= 5 || ((acc << (8 - bits)) & 0xff) !== 0) return null;
  return new Uint8Array(out);
}

// ---- chains ----

function utxo(s: string, hrp: string, versions: Record<number, string>, name: string): AddressCheck {
  if (s.toLowerCase().startsWith(`${hrp}1`)) {
    if (s.length > 90) return no(`This is not a ${name} address.`);
    const d = bech32Decode(s);
    if (!d || d.hrp !== hrp || d.words.length < 1) return no(`The ${name} address checksum does not match. Check for typos.`);
    const version = d.words[0]!;
    const program = fromWords(d.words.slice(1));
    if (!program || version > 16) return no(`This is not a ${name} address.`);
    if (version === 0) {
      if (d.variant !== "bech32" || (program.length !== 20 && program.length !== 32)) return no(`This is not a ${name} address.`);
      return yes(program.length === 20 ? "p2wpkh" : "p2wsh");
    }
    if (d.variant !== "bech32m" || program.length < 2 || program.length > 40) return no(`This is not a ${name} address.`);
    return yes(version === 1 ? "p2tr" : `witness v${version}`);
  }
  const p = b58check(s);
  if (!p || p.length !== 21) return no(`This is not a ${name} address.`);
  const kind = versions[p[0]!];
  return kind ? yes(kind) : no(`This is not a ${name} address.`);
}

function evm(s: string): AddressCheck {
  if (!/^0x[0-9a-fA-F]{40}$/.test(s)) return no("This is not an address for this chain. It starts with 0x and has 40 hex digits.");
  const hex = s.slice(2);
  if (hex === hex.toLowerCase() || hex === hex.toUpperCase()) return yes("account");
  // Mixed case carries the EIP-55 checksum.
  const hash = keccak_256(new TextEncoder().encode(hex.toLowerCase()));
  for (let i = 0; i < 40; i++) {
    const c = hex[i]!;
    if (!/[a-fA-F]/.test(c)) continue;
    const nibble = (hash[i >> 1]! >> (i % 2 === 0 ? 4 : 0)) & 0xf;
    if ((nibble >= 8) !== (c === c.toUpperCase())) return no("The address checksum does not match. Check for typos.");
  }
  return yes("account");
}

function solana(s: string): AddressCheck {
  if (s.length < 32 || s.length > 44) return no("This is not a Solana address.");
  const raw = b58decode(s);
  return raw && raw.length === 32 ? yes("account") : no("This is not a Solana address.");
}

function tron(s: string): AddressCheck {
  if (!s.startsWith("T")) return no("This is not a Tron address.");
  const p = b58check(s);
  return p && p.length === 21 && p[0] === 0x41 ? yes("account") : no("This is not a Tron address.");
}

/** Dogecoin: base58check, version 0x1e (starts with D) or 0x16 (a script address, starts with 9 or A). */
function dogecoin(s: string): AddressCheck {
  if (/^(n|2)/.test(s) && b58check(s)?.[0] === 0x71) return no("This is a Dogecoin test network address. Use a real one.");
  const p = b58check(s);
  if (!p || p.length !== 21) return no("This is not a Dogecoin address.");
  if (p[0] === 0x1e) return yes("p2pkh");
  if (p[0] === 0x16) return yes("p2sh");
  return no("This is not a Dogecoin address.");
}

/** The XRP Ledger's own base58 alphabet. */
const XRP_B58 = "rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz";

/**
 * XRP: a classic address (starts with r), base58check in the XRP alphabet, version 0. An X-address holds the
 * destination tag inside it; not every exchange reads it, so it is refused: the user gives the r address and the tag.
 */
function xrp(s: string): AddressCheck {
  if (/^[XT][1-9A-HJ-NP-Za-km-z]{40,50}$/.test(s) && b58check(s, XRP_B58)) return no("This is an X-address. Paste the classic address that starts with r, and put the tag in the tag field.");
  if (!/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(s)) return no("This is not an XRP address. It starts with r.");
  const p = b58check(s, XRP_B58);
  return p && p.length === 21 && p[0] === 0x00 ? yes("account") : no("The XRP address checksum does not match. Check for typos.");
}

/** CRC-16/XMODEM, as TON addresses use it. */
function crc16(data: Uint8Array): number {
  let crc = 0;
  for (const b of data) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/**
 * TON: the user-friendly form, 48 characters of base64 or base64url. 36 bytes: a flag, the workchain, the 32-byte
 * account and a CRC-16 of the rest. Flag 0x11 is bounceable (EQ), 0x51 non-bounceable (UQ); 0x80 more is testnet.
 * The raw form (0:hex) has no checksum, so it is refused.
 */
function ton(s: string): AddressCheck {
  if (/^-?\d+:[0-9a-fA-F]{64}$/.test(s)) return no("This is a raw TON address. Paste the form your wallet shows, that starts with UQ or EQ.");
  if (!/^[A-Za-z0-9_+/-]{48}$/.test(s)) return no("This is not a TON address. It has 48 letters and starts with UQ or EQ.");
  let raw: Uint8Array;
  try {
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
    raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } catch {
    return no("This is not a TON address.");
  }
  if (raw.length !== 36) return no("This is not a TON address.");
  const sum = crc16(raw.subarray(0, 34));
  if (raw[34] !== sum >> 8 || raw[35] !== (sum & 0xff)) return no("The TON address checksum does not match. Check for typos.");
  const flag = raw[0]!;
  if (flag & 0x80) return no("This is a TON test network address. Use a real one.");
  if (flag !== 0x11 && flag !== 0x51) return no("This is not a TON address.");
  if (raw[1] !== 0x00 && raw[1] !== 0xff) return no("This is not a TON address.");
  return yes(flag === 0x11 ? "bounceable" : "non-bounceable");
}

/**
 * Cardano: a Shelley address, bech32 with "addr". The header byte gives the type (high 4 bits) and the network (low 4
 * bits, 1 is mainnet). A stake address (stake1) cannot get a payment. Old Byron addresses (Ae2, DdzFF) are refused.
 */
function cardano(s: string): AddressCheck {
  const lower = s.toLowerCase();
  if (lower.startsWith("addr_test1")) return no("This is a Cardano test network address. Use a real one.");
  if (lower.startsWith("stake1")) return no("This is a Cardano stake address. Paste the address to receive, that starts with addr1.");
  if (!lower.startsWith("addr1")) return no("This is not a Cardano address. It starts with addr1.");
  const d = bech32Decode(s);
  if (!d || d.hrp !== "addr" || d.variant !== "bech32") return no("The Cardano address checksum does not match. Check for typos.");
  const data = fromWords(d.words);
  if (!data || data.length < 29) return no("This is not a Cardano address.");
  const type = data[0]! >> 4;
  if ((data[0]! & 0x0f) !== 1) return no("This is not a Cardano main network address.");
  if (type <= 3 && data.length === 57) return yes("base");
  if ((type === 6 || type === 7) && data.length === 29) return yes("enterprise");
  if ((type === 4 || type === 5) && data.length > 29 && data.length <= 64) return yes("pointer");
  return no("This is not a Cardano address.");
}

// ---- Bitcoin Cash cashaddr ----

function cashPolymod(values: number[]): bigint {
  const GEN = [0x98f2bc8e61n, 0x79b76d99e2n, 0xf33e5fb3c4n, 0xae2eabe2a8n, 0x1e4f43e470n];
  let c = 1n;
  for (const d of values) {
    const c0 = c >> 35n;
    c = ((c & 0x07ffffffffn) << 5n) ^ BigInt(d);
    for (let i = 0; i < 5; i++) if ((c0 >> BigInt(i)) & 1n) c ^= GEN[i]!;
  }
  return c ^ 1n;
}

/**
 * Bitcoin Cash: cashaddr, with or without the "bitcoincash:" prefix. q is a key hash, p a script hash. The old
 * format (1 or 3) is refused: it looks the same as a Bitcoin address, and coins sent to the wrong chain are lost.
 */
function bitcoinCash(s: string): AddressCheck {
  const lower = s.toLowerCase();
  if (lower !== s && s.toUpperCase() !== s) return no("This is not a Bitcoin Cash address.");
  if (lower.startsWith("bchtest:") || lower.startsWith("bchreg:")) return no("This is a Bitcoin Cash test network address. Use a real one.");
  if (/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(s)) return no("This is the old address format, the same as Bitcoin uses. Paste the Bitcoin Cash address that starts with q or bitcoincash:q.");
  const body = lower.startsWith("bitcoincash:") ? lower.slice("bitcoincash:".length) : lower;
  if (!/^[qp][02-9ac-hj-np-z]{41}$/.test(body)) return no("This is not a Bitcoin Cash address. It starts with q or bitcoincash:q.");
  const values = [...body].map((c) => CHARSET.indexOf(c));
  const prefix = [..."bitcoincash"].map((c) => c.charCodeAt(0) & 31);
  if (cashPolymod([...prefix, 0, ...values]) !== 0n) return no("The Bitcoin Cash address checksum does not match. Check for typos.");
  const data = fromWords(values.slice(0, -8));
  if (!data || data.length !== 21) return no("This is not a Bitcoin Cash address.");
  if (data[0] === 0x00) return yes("p2pkh");
  if (data[0] === 0x08) return yes("p2sh");
  return no("This is not a Bitcoin Cash address.");
}

/** Monero base58: blocks of 8 bytes written as 11 characters; the last block is shorter. Null when it does not decode. */
const XMR_BLOCK = [0, 2, 3, 5, 6, 7, 9, 10, 11];
function xmrB58(s: string): Uint8Array | null {
  const out: number[] = [];
  for (let i = 0; i < s.length; i += 11) {
    const chunk = s.slice(i, i + 11);
    const size = XMR_BLOCK.indexOf(chunk.length);
    if (size < 0) return null;
    let n = 0n;
    for (const ch of chunk) {
      const d = B58.indexOf(ch);
      if (d < 0) return null;
      n = n * 58n + BigInt(d);
    }
    if (n >> BigInt(size * 8) !== 0n) return null;
    for (let b = size - 1; b >= 0; b--) out.push(Number((n >> BigInt(b * 8)) & 0xffn));
  }
  return Uint8Array.from(out);
}

/** Main-network prefixes: 18 standard, 42 subaddress, 19 integrated. */
const XMR_KIND: Record<number, { kind: string; bytes: number }> = { 18: { kind: "standard", bytes: 69 }, 42: { kind: "subaddress", bytes: 69 }, 19: { kind: "integrated", bytes: 77 } };

function monero(s: string): AddressCheck {
  if (!/^[48][1-9A-HJ-NP-Za-km-z]{94}$/.test(s) && !/^4[1-9A-HJ-NP-Za-km-z]{105}$/.test(s)) return no("This is not a Monero address.");
  const raw = xmrB58(s);
  const k = raw ? XMR_KIND[raw[0]!] : undefined;
  if (!raw || !k || raw.length !== k.bytes) return no("This is not a Monero address.");
  // The last 4 bytes are the start of the keccak-256 hash of the rest. One wrong character breaks it.
  const sum = keccak_256(raw.subarray(0, raw.length - 4));
  for (let i = 0; i < 4; i++) if (sum[i] !== raw[raw.length - 4 + i]) return no("This Monero address has a typo: its check digits do not match.");
  return yes(k.kind);
}

function zcash(s: string): AddressCheck {
  const lower = s.toLowerCase();
  if (/^(u|zu|tu)1/.test(lower)) {
    const u = decodeUnified(s);
    if (!u) return no("This unified address does not decode. Check for typos.");
    if (u.revision === 2) return no("This new address format is not accepted yet. Paste a unified address that starts with u1, or a transparent address.");
    const r = u.receivers;
    if (r.unknown.length > 0) return no("This unified address uses a newer format. Paste a transparent address from the same wallet.");
    if (r.p2pkh || r.p2sh) return yes("unified", "transparent");
    if (r.orchard) return yes("unified", "shielded");
    return no("This unified address has only a Sapling receiver, which the route cannot pay. Paste an Orchard or transparent address.");
  }
  if (/^(utest|zutest|tutest)1/.test(lower) || lower.startsWith("ztestsapling1") || /^tm/.test(s)) return no("This is a testnet address.");
  if (lower.startsWith("zs1")) return no("This is a Sapling address, which the route cannot pay. Paste a unified or transparent address.");
  if (lower.startsWith("tex1")) return no("This is a TEX address (tex1), which the route cannot pay yet. Paste a unified address (u1) or a t-address from the same wallet.");
  if (!/^t[13]/.test(s) || s.length < 34 || s.length > 36) return no("This is not a Zcash address.");
  const p = b58check(s);
  if (!p || p.length !== 22) return no("The Zcash address checksum does not match. Check for typos.");
  const prefix = (p[0]! << 8) | p[1]!;
  if (prefix === 0x1cb8) return yes("p2pkh", "transparent");
  if (prefix === 0x1cbd) return yes("p2sh", "transparent");
  return no("This is not a Zcash address.");
}

// ---- unified addresses (ZIP 316): bech32m, F4Jumble inverse, then the receiver list ----

export interface Receivers { p2pkh: boolean; p2sh: boolean; sapling: boolean; orchard: boolean; unknown: number[] }

const UA_HRP: Record<string, { revision: 0 | 2; shieldedOnly: boolean }> = {
  u: { revision: 0, shieldedOnly: false },
  zu: { revision: 2, shieldedOnly: true },
  tu: { revision: 2, shieldedOnly: false },
};

function personal(tag: string, i: number, j: number): Uint8Array {
  const p = new Uint8Array(16);
  for (let k = 0; k < tag.length; k++) p[k] = tag.charCodeAt(k);
  p[13] = i;
  p[14] = j & 0xff;
  p[15] = (j >>> 8) & 0xff;
  return p;
}

function hFn(i: number, u: Uint8Array, len: number): Uint8Array {
  return blake2b(u, { dkLen: len, personalization: personal("UA_F4Jumble_H", i, 0) });
}

function gFn(i: number, u: Uint8Array, len: number): Uint8Array {
  const out = new Uint8Array(len);
  for (let j = 0; j * 64 < len; j++) {
    const block = blake2b(u, { dkLen: 64, personalization: personal("UA_F4Jumble_G", i, j) });
    out.set(block.subarray(0, Math.min(64, len - j * 64)), j * 64);
  }
  return out;
}

function xor(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i]! ^ b[i]!;
  return out;
}

function f4jumbleInverse(y: Uint8Array): Uint8Array | null {
  const len = y.length;
  if (len < 48 || len > 4194368) return null;
  const lenL = Math.min(64, len >>> 1);
  const lenR = len - lenL;
  const w = y.subarray(0, lenL);
  const z = y.subarray(lenL);
  const yy = xor(w, hFn(1, z, lenL));
  const x = xor(z, gFn(1, yy, lenR));
  const a = xor(yy, hFn(0, x, lenL));
  const b = xor(x, gFn(0, a, lenR));
  const out = new Uint8Array(len);
  out.set(a, 0);
  out.set(b, lenL);
  return out;
}

function readCompact(buf: Uint8Array, at: number): [number, number] | null {
  const b0 = buf[at];
  if (b0 === undefined) return null;
  if (b0 < 253) return [b0, at + 1];
  if (b0 === 253 && at + 3 <= buf.length) return [buf[at + 1]! | (buf[at + 2]! << 8), at + 3];
  return null;
}

/** Mainnet unified address to its receivers. Null when it does not decode. */
export function decodeUnified(s: string): { revision: 0 | 2; receivers: Receivers } | null {
  const d = bech32Decode(s.trim());
  if (!d || d.variant !== "bech32m") return null;
  const spec = UA_HRP[d.hrp];
  if (!spec) return null;
  const data = fromWords(d.words);
  if (!data) return null;
  const raw = f4jumbleInverse(data);
  if (!raw) return null;
  // The last 16 bytes are the HRP padded with zeros.
  const pad = raw.subarray(raw.length - 16);
  for (let i = 0; i < 16; i++) if (pad[i] !== (i < d.hrp.length ? d.hrp.charCodeAt(i) : 0)) return null;
  const body = raw.subarray(0, raw.length - 16);
  const r: Receivers = { p2pkh: false, p2sh: false, sapling: false, orchard: false, unknown: [] };
  let at = 0;
  let count = 0;
  while (at < body.length) {
    const t = readCompact(body, at);
    if (!t) return null;
    const l = readCompact(body, t[1]);
    if (!l) return null;
    const [typecode] = t;
    const [length, start] = l;
    if (start + length > body.length) return null;
    if (typecode === 0x00) { if (length !== 20) return null; r.p2pkh = true; }
    else if (typecode === 0x01) { if (length !== 20) return null; r.p2sh = true; }
    else if (typecode === 0x02) { if (length !== 43) return null; r.sapling = true; }
    else if (typecode === 0x03) { if (length !== 43) return null; r.orchard = true; }
    // Metadata is not allowed in revision 0. Revision 2 is refused by the caller, so its metadata is only kept.
    else if (typecode >= 0xe0 && spec.revision === 0) return null;
    else r.unknown.push(typecode);
    at = start + length;
    count++;
  }
  if (count === 0 || (r.p2pkh && r.p2sh)) return null;
  if (spec.shieldedOnly && (r.p2pkh || r.p2sh)) return null;
  return { revision: spec.revision, receivers: r };
}
