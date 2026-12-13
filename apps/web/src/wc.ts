/**
 * Small helpers for signing on a phone wallet through WalletConnect. No WalletConnect code here: that loads only
 * when the signing sheet opens. Everything here is pure, so it is tested on its own.
 */

/**
 * The WalletConnect (Reown) project id. A public id. Reown accepts a page only from an origin on the project's
 * allowlist, and "unpair.xyz" does not match "xmr.unpair.xyz". So the allowlist must have xmr.unpair.xyz (or
 * *.unpair.xyz). For localhost, set VITE_WC_PROJECT_ID to a separate dev project id.
 */
export const WC_PROJECT_ID: string = ((import.meta.env?.["VITE_WC_PROJECT_ID"] as string | undefined) ?? "").trim() || "ad7f6480cc9e6bedccbf38bcddf4e0bf";

/** The one relay the page talks to. The CSP must allow it. */
export const WC_RELAY = "wss://relay.walletconnect.org";

/**
 * A key-value store in memory only, for WalletConnect. Nothing goes to localStorage or IndexedDB: when the page
 * closes, the session keys are gone. Same shape as WalletConnect's IKeyValueStorage.
 */
export class MemoryStorage {
  private readonly m = new Map<string, unknown>();
  async getKeys(): Promise<string[]> {
    return [...this.m.keys()];
  }
  async getEntries<T = unknown>(): Promise<[string, T][]> {
    return [...this.m.entries()] as [string, T][];
  }
  async getItem<T = unknown>(key: string): Promise<T | undefined> {
    return this.m.get(key) as T | undefined;
  }
  async setItem<T = unknown>(key: string, value: T): Promise<void> {
    // A copy, so a later change to the object does not change what is stored, as with a real store.
    this.m.set(key, value === undefined ? value : JSON.parse(JSON.stringify(value)));
  }
  async removeItem(key: string): Promise<void> {
    this.m.delete(key);
  }
  get size(): number {
    return this.m.size;
  }
}

const HEX_ADDR = /^0x[0-9a-fA-F]{40}$/;

/** A 32-byte word for call data: an address or a number, hex, no 0x. */
function word(hex: string): string {
  return hex.toLowerCase().padStart(64, "0");
}

/**
 * Call data for ERC-20 approve(spender, amount). The amount is an integer string in base units. It must be the
 * exact amount of the swap: an approval with no limit is refused here.
 */
export function approveData(spender: string, amount: string, reset = false): string {
  if (!HEX_ADDR.test(spender)) throw new Error("bad spender address");
  if (!/^\d+$/.test(amount)) throw new Error("bad amount");
  const n = BigInt(amount);
  // 0 only to reset an old approval, for tokens like USDT that need it.
  if (n <= 0n && !(reset && n === 0n)) throw new Error("amount must be more than 0");
  // 2^255 and more is "no limit" in practice. Never ask for it.
  if (n >= 2n ** 255n) throw new Error("approval with no limit is not allowed");
  return `0x095ea7b3${word(spender.slice(2))}${word(n.toString(16))}`;
}

/** The approve transaction for the wallet: to the token, no coin sent. `reset`: approve 0, to clear an old approval. */
export function approveTx(from: string, approval: { token: string; spender: string; amount: string }, reset = false) {
  if (!HEX_ADDR.test(approval.token)) throw new Error("bad token address");
  return { from, to: approval.token, data: reset ? approveData(approval.spender, "0", true) : approveData(approval.spender, approval.amount), value: "0x0" };
}

/** LI.FI's number for Solana. The server sends it as the chain to sign on, so the page asks for a Solana account. */
export const SOLANA_LIFI_ID = 1151111081099710;

/**
 * Solana mainnet as WalletConnect names it: the start of the genesis hash. Some older wallets still use the second,
 * older name. The page asks for both and uses the one the wallet gives.
 */
export const SOL_CHAINS = ["solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", "solana:4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZ"] as const;

/**
 * A Solana transaction's recent block hash ends after about 150 blocks, about one minute. When the user waits longer
 * than this before signing, the page gets a new transaction first.
 */
export const SOL_TX_FRESH_MS = 40_000;

const B58_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** The Solana account the phone gave, as "solana:<chain>:<address>", and the chain name to send requests on. */
export function solAccountFor(accounts: readonly string[]): { chain: string; address: string } | null {
  for (const a of accounts) {
    const i = a.lastIndexOf(":");
    const chain = a.slice(0, i);
    const addr = a.slice(i + 1);
    if ((SOL_CHAINS as readonly string[]).includes(chain) && B58_ADDR.test(addr)) return { chain, address: addr };
  }
  return null;
}

/** A Solana transaction signature as the wallet gives it back: 64 bytes in base58. */
export const isSolSig = (s: unknown): s is string => typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{86,88}$/.test(s);

/** "eip155:8453" for chain 8453. */
export const caip = (chainId: number): string => `eip155:${chainId}`;

/**
 * The wallet address the phone gave for this chain. WalletConnect accounts look like "eip155:8453:0xabc...".
 * Null when the wallet gave none for this chain.
 */
export function accountFor(accounts: readonly string[], chainId: number): string | null {
  for (const a of accounts) {
    const [ns, id, addr] = a.split(":");
    if (ns === "eip155" && id === String(chainId) && addr && HEX_ADDR.test(addr)) return addr;
  }
  return null;
}

/** "0x5aAe…eAed": the start and end of an address. */
export function shortAddr(a: string): string {
  return a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

/** A transaction hash as the wallet gives it back. */
export const isTxHash = (h: unknown): h is string => typeof h === "string" && /^0x[0-9a-fA-F]{64}$/.test(h);

/** Seconds to wait for an approval to land in a block before the swap is sent, by chain. */
export function approveWaitSec(chainId: number): number {
  return chainId === 1 ? 30 : chainId === 56 ? 10 : 8;
}

const EXPLORER: Record<number, string> = { 1: "https://etherscan.io", 8453: "https://basescan.org", 42161: "https://arbiscan.io", 56: "https://bscscan.com", 10: "https://optimistic.etherscan.io", 137: "https://polygonscan.com", 43114: "https://snowtrace.io", [SOLANA_LIFI_ID]: "https://solscan.io" };

/** A link to the transaction on the chain's public explorer. */
export function explorerTx(chainId: number, hash: string): string | null {
  return EXPLORER[chainId] ? `${EXPLORER[chainId]}/tx/${hash}` : null;
}

/** A link to the wallet address on the chain's public explorer. */
export function explorerAddr(chainId: number, address: string): string | null {
  if (chainId === SOLANA_LIFI_ID) return B58_ADDR.test(address) ? `${EXPLORER[chainId]}/account/${address}` : null;
  return EXPLORER[chainId] && HEX_ADDR.test(address) ? `${EXPLORER[chainId]}/address/${address}` : null;
}
