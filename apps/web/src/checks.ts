import type { Asset } from "@unpair/core";
import { symOf } from "./view";

/**
 * Checks before you send. They all run on this device. None of them sends an address anywhere.
 * Each one says nothing in the normal case.
 */

type Chain = Asset["chain"] | undefined;
export const EVM_CHAINS: readonly string[] = ["ethereum", "base", "arbitrum", "bsc", "optimism", "polygon", "avalanche"];

/** Network names for a short message. */
const NET: Record<string, string> = {
  tron: "Tron", solana: "Solana", ethereum: "Ethereum", base: "Base", arbitrum: "Arbitrum", bsc: "BNB Chain", optimism: "Optimism", polygon: "Polygon", avalanche: "Avalanche",
};
/** Coin names and the first letters of their addresses. */
const COIN: Record<string, [string, string]> = {
  btc: ["Bitcoin", "bc1, 1 or 3"], ltc: ["Litecoin", "ltc1, L or M"], xmr: ["Monero", "4 or 8"], zec: ["Zcash", "u1, t1 or t3"],
  doge: ["Dogecoin", "D or A"], xrp: ["XRP", "r"], ton: ["TON", "UQ or EQ"], ada: ["Cardano", "addr1"], bch: ["Bitcoin Cash", "q or bitcoincash:q"],
};

/** How the right address starts, for the end of a message. Null when there is no fixed start (Solana). */
export function startHint(id: string, chain: Chain): string | null {
  const c = COIN[id];
  if (c) return `${c[0]} addresses start with ${c[1]}.`;
  if (chain === "tron") return "Tron addresses start with T.";
  if (chain && EVM_CHAINS.includes(chain)) return `${NET[chain]} addresses start with 0x.`;
  return null;
}

/**
 * The memo for a payout on XRP or TON. An exchange account needs it (XRP calls it a destination tag); a wallet of
 * your own does not. Null for other coins.
 */
export function memoFor(chain: Chain): { title: string; sub: string; test: RegExp; bad: string } | null {
  if (chain === "xrp") return { title: "Destination tag", sub: "Only if your XRP address is at an exchange. The exchange shows the tag with the address. Without it, the coins can be lost.", test: /^\d{1,10}$/, bad: "A destination tag is a number of 1 to 10 digits." };
  if (chain === "ton") return { title: "Memo", sub: "Only if your TON address is at an exchange. The exchange shows the memo with the address. Without it, the coins can be lost.", test: /^[\x20-\x7e]{1,100}$/, bad: "Use at most 100 plain letters and digits." };
  return null;
}

/** A destination tag fits in 32 bits. */
export function memoOk(chain: Chain, v: string): boolean {
  const m = memoFor(chain);
  if (!m) return false;
  const s = v.trim();
  if (!m.test.test(s)) return false;
  return chain !== "xrp" || Number(s) <= 4294967295;
}

/**
 * What an address that failed the format check looks like, when we can tell. Used for a clearer error.
 * It says what the address is, what this field needs, and how that address starts.
 */
export function wrongNetwork(id: string, chain: Chain, v: string): string | null {
  const s = v.trim();
  const sym = symOf(id);
  const on = chain && NET[chain] ? ` on ${NET[chain]}` : "";
  const hint = startHint(id, chain);
  const need = `Use an address for ${sym}${on}.${hint ? ` ${hint}` : ""}`;
  // A test network address: it holds no real coins.
  if (/^(tb1|bcrt1|tltc1)/i.test(s) || (id === "btc" && /^[mn2][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(s))) return "This is a test network address. Use a real one.";
  if (id === "xmr" && /^[579AB][1-9A-HJ-NP-Za-km-z]{94}/.test(s)) return "This is a Monero test network address. Use a real one.";
  if (/^0x[0-9a-fA-F]{40}$/.test(s) && chain !== undefined && !EVM_CHAINS.includes(chain)) return `This is an Ethereum address. ${need}`;
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(s) && chain !== "tron") return `This is a Tron address. ${need}`;
  if (/^bc1/i.test(s) && id !== "btc") return `This is a Bitcoin address. ${need}`;
  if (/^ltc1/i.test(s) && id !== "ltc") return `This is a Litecoin address. ${need}`;
  if (/^[48][1-9A-HJ-NP-Za-km-z]{94}/.test(s) && id !== "xmr") return `This is a Monero address. ${need}`;
  if (/^(bitcoincash:)?[qp][02-9ac-hj-np-z]{41}$/i.test(s) && id !== "bch") return `This is a Bitcoin Cash address. ${need}`;
  if (/^addr1[02-9ac-hj-np-z]{50,}$/i.test(s) && id !== "ada") return `This is a Cardano address. ${need}`;
  if (/^[EU]Q[A-Za-z0-9_-]{46}$/.test(s) && id !== "ton") return `This is a TON address. ${need}`;
  if (/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(s) && id !== "xrp") return `This looks like an XRP address. ${need}`;
  if (/^D[1-9A-HJ-NP-Za-km-z]{33}$/.test(s) && id !== "doge") return `This looks like a Dogecoin address. ${need}`;
  // Bitcoin Cash still accepts the old format at some wallets; it looks the same as a Bitcoin address.
  if (/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(s) && id === "bch") return `This is the old address format, the same as Bitcoin uses. ${need}`;
  if (/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(s) && id !== "btc") return `This looks like a Bitcoin address. ${need}`;
  return null;
}

/** An LTC address that starts with 3: Bitcoin uses the same start, so the format check cannot tell them apart. */
export function ltcThree(id: string, v: string): string | null {
  return id === "ltc" && /^3/.test(v.trim()) ? "Bitcoin addresses can also start with 3. Check that this is a Litecoin address." : null;
}

/** A ZEC payout to a transparent (t1, t3) or TEX address: everyone can see what it holds. */
export function publicZec(id: string, v: string): string | null {
  return id === "zec" && /^(t1|t3|tex1)/i.test(v.trim()) ? "This ZEC address is public. Anyone can see its balance. Use a shielded address. It starts with u1." : null;
}

/** The coin that pays the network fee on each chain. */
const GAS: Record<string, string> = { ethereum: "ETH", base: "ETH", arbitrum: "ETH", optimism: "ETH", bsc: "BNB", polygon: "POL", avalanche: "AVAX", tron: "TRX", solana: "SOL" };

/** A token (USDT, USDC, DAI) needs the chain's own coin to move it. Null for a coin that pays its own fee. */
export function gasCoin(id: string, chain: Chain): string | null {
  if (!/^(usdt|usdc|dai)-/.test(id) || !chain) return null;
  return GAS[chain] ?? null;
}

/** For a token payout to an address new to this device: it needs the chain's coin to move it later. */
export function gasPayout(id: string, chain: Chain): string | null {
  const g = gasCoin(id, chain);
  return g ? `Your wallet needs a little ${g} to move this ${symOf(id)} later.` : null;
}

/** For a token you send: your wallet needs the chain's coin to send it. */
export function gasSend(id: string, chain: Chain): string | null {
  const g = gasCoin(id, chain);
  return g ? `To send ${symOf(id)}, your wallet needs a little ${g} for the fee.` : null;
}

/** Addresses compare in small letters when the format allows it (bech32 and EVM). */
const norm = (v: string): string => {
  const s = v.trim();
  if (/^bitcoincash:/i.test(s)) return s.slice("bitcoincash:".length).toLowerCase();
  return /^(0x|bc1|ltc1|ltcmweb1|u1|tex1|zs1|addr1)/i.test(s) ? s.toLowerCase() : s;
};

export interface AddressField { k: string; asset: string }

/**
 * The same address in 2 places where different companies see it:
 * - the payout address is also a refund or wallet address, or
 * - a refund address is also the wallet address the step before pays (Swap in 2 parts: part 2's company gets the
 *   XMR refund address, part 1's company pays the XMR wallet address).
 * Null when there is none. `sameCoin`: the same coin on both sides (BTC to a new BTC address). Then the payout address
 * must be new, so the note says so.
 */
export function samePayout(fields: AddressField[], vals: Record<string, string>, sameCoin = false): string | null {
  const same = (a: string, b: string): boolean => !!vals[a]?.trim() && !!vals[b]?.trim() && norm(vals[a]!) === norm(vals[b]!);
  const payout = vals.payout;
  const hit = payout?.trim() ? fields.find((f) => f.k !== "payout" && same(f.k, "payout")) : undefined;
  if (hit) {
    const what = hit.k.startsWith("refund:") ? `your ${symOf(hit.asset)} refund address` : `your ${symOf(hit.asset)} wallet address`;
    return sameCoin
      ? `Your payout address is also ${what}. ${NEW_ADDRESS}`
      : `Your payout address is also ${what}. The companies at both ends will see the same address.`;
  }
  for (const h of fields.filter((f) => f.k.startsWith("hold:"))) {
    const r = fields.find((f) => f.k === `refund:${h.asset}`);
    if (r && same(h.k, r.k)) {
      const sym = symOf(h.asset);
      return `Your ${sym} refund address is the same as the ${sym} address the first company pays. Then both companies see it and can link the 2 parts. Your wallet can make a new address for the refund.`;
    }
  }
  return null;
}

/** Storage for the reuse check. In the page it is localStorage; tests pass a map. */
export interface Store { get(k: string): string | null; set(k: string, v: string): void; del(k: string): void }

const SALT = "unpair.salt";
const SEEN = "unpair.seen";
const MAX = 200;

const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

/** The salt is random and stays on this device, so the stored hashes say nothing on their own. */
function salt(st: Store): string {
  let s = st.get(SALT);
  if (!s) {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    s = hex(b.buffer);
    st.set(SALT, s);
  }
  return s;
}

/** A salted SHA-256 of the address. The address itself is never stored. */
export async function addressHash(st: Store, v: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt(st)}:${norm(v)}`));
  return hex(d).slice(0, 32);
}

const seenList = (st: Store): string[] => {
  try {
    const v = JSON.parse(st.get(SEEN) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/** This address was a payout address in an earlier order made on this device. */
export async function usedBefore(st: Store, v: string): Promise<boolean> {
  if (!v.trim()) return false;
  return seenList(st).includes(await addressHash(st, v));
}

/** Keep a payout address's hash after an order is made. Only the newest few are kept. */
export async function remember(st: Store, v: string): Promise<void> {
  const h = await addressHash(st, v);
  const list = [h, ...seenList(st).filter((x) => x !== h)].slice(0, MAX);
  st.set(SEEN, JSON.stringify(list));
}

/** Forget every address hash and the salt. */
export function forget(st: Store): void {
  st.del(SEEN);
  st.del(SALT);
}

/** How many address hashes this device keeps. */
export const seenCount = (st: Store): number => seenList(st).length;

/** Coins whose wallets can make a new address for each swap. Most Tron, Ethereum and Solana wallets have one address. */
const NEW_EACH = ["btc", "ltc", "xmr", "zec", "doge", "bch", "ada"];

/** The note for the same coin on both sides, when the payout address is not new. */
export const NEW_ADDRESS = "Use a new address that you never used before.";

/** The note for an address used before on this device. `same`: the same coin on both sides, so the address must be new. */
export function reusedNote(id: string, same = false): string {
  if (same) return `You used this address in an earlier swap on this device. ${NEW_ADDRESS}`;
  return NEW_EACH.includes(id)
    ? "You used this address in an earlier swap on this device. Your wallet can make a new address for each swap."
    : "You used this address in an earlier swap on this device. Anyone can link swaps sent to the same address.";
}

/** The page's store: localStorage, and nothing when the browser blocks it. */
export const local: Store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* blocked */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* blocked */ } },
};
