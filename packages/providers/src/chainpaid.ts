import { EVM_CHAINS, findAsset, type Asset, type Chain } from "@unpair/core";
import { getJson } from "./types.js";

/**
 * How much one payout transaction paid to one address, read from a public explorer or node by our server. The user's
 * browser never calls these, so the user's IP never goes to them. Only BTC, LTC and the EVM chains: any other chain
 * gives null.
 *
 * Null means "not known": a chain we do not read, a transaction not found or not yet in a block, a failed
 * transaction, nothing paid to the address, or any error. A null never stops a status read.
 */
export type ChainFetch = (url: string, init: Parameters<typeof getJson>[1]) => Promise<{ status: number; body: unknown }>;

/** Explorers with the mempool.space API: GET /api/tx/:txid. */
export const UTXO_API: Partial<Record<Chain, string>> = {
  bitcoin: "https://mempool.space/api",
  litecoin: "https://litecoinspace.org/api",
};

/** Public JSON-RPC nodes. No key. */
export const EVM_RPC: Partial<Record<Chain, string>> = {
  ethereum: "https://ethereum-rpc.publicnode.com",
  base: "https://base-rpc.publicnode.com",
  arbitrum: "https://arbitrum-one-rpc.publicnode.com",
  optimism: "https://optimism-rpc.publicnode.com",
  bsc: "https://bsc-rpc.publicnode.com",
  polygon: "https://polygon-bor-rpc.publicnode.com",
  avalanche: "https://avalanche-c-chain-rpc.publicnode.com",
};

/** The hosts above, for the DNS cache. */
export const CHAIN_HOSTS: readonly string[] = [...Object.values(UTXO_API), ...Object.values(EVM_RPC)].map((u) => new URL(u!).host);

/** Each call to an explorer or node has this long. */
export const CHAIN_TIMEOUT_MS = 4_000;

/** keccak256("Transfer(address,address,uint256)"). */
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

/** The amount `txId` paid to `address` in `assetId`, as a decimal string in the asset's unit. Null when not known. */
export async function chainPaid(assetId: string, txId: string, address: string, fetchJson: ChainFetch = getJson): Promise<string | null> {
  const a = findAsset(assetId);
  if (!a || !txId || !address) return null;
  try {
    if (UTXO_API[a.chain]) return await utxoPaid(a, UTXO_API[a.chain]!, txId.trim(), address.trim(), fetchJson);
    if (EVM_RPC[a.chain] && EVM_CHAINS.includes(a.chain)) return await evmPaid(a, EVM_RPC[a.chain]!, txId.trim(), address.trim(), fetchJson);
  } catch {
    // An explorer that is down or slow: not known.
  }
  return null;
}

/** Base58 addresses are case sensitive. Bech32 ones are lower case, but a QR code can show them in upper case. */
function sameUtxoAddress(a: string, b: string): boolean {
  if (a === b) return true;
  return /^(bc1|ltc1)/i.test(a) && a.toLowerCase() === b.toLowerCase();
}

async function utxoPaid(a: Asset, base: string, txId: string, address: string, fetchJson: ChainFetch): Promise<string | null> {
  if (!/^[0-9a-fA-F]{64}$/.test(txId)) return null;
  const r = await fetchJson(`${base}/tx/${txId.toLowerCase()}`, { headers: { accept: "application/json" }, timeoutMs: CHAIN_TIMEOUT_MS, queue: false });
  const body = r.body as { vout?: unknown; status?: { confirmed?: unknown } } | null;
  const vout = body?.vout;
  // The API also gives transactions still in the mempool, which can be replaced (RBF). Only a transaction in a block counts.
  if (r.status !== 200 || !Array.isArray(vout) || body?.status?.confirmed !== true) return null;
  let sats = 0n;
  for (const o of vout as { scriptpubkey_address?: unknown; value?: unknown }[]) {
    if (typeof o?.scriptpubkey_address !== "string" || !sameUtxoAddress(o.scriptpubkey_address, address)) continue;
    if (typeof o.value !== "number" || !Number.isSafeInteger(o.value) || o.value < 0) return null;
    sats += BigInt(o.value);
  }
  return sats > 0n ? units(sats, a.decimals) : null;
}

async function rpc(url: string, method: string, params: unknown[], fetchJson: ChainFetch): Promise<unknown> {
  const r = await fetchJson(url, {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), timeoutMs: CHAIN_TIMEOUT_MS, queue: false,
  });
  const body = r.body as { result?: unknown; error?: unknown } | null;
  if (r.status !== 200 || !body || body.error) throw new Error(`${method} failed`);
  return body.result ?? null;
}

const HEX = /^0x[0-9a-fA-F]*$/;
const big = (h: unknown): bigint | null => (typeof h === "string" && HEX.test(h) && h.length > 2 ? BigInt(h) : null);

async function evmPaid(a: Asset, url: string, txId: string, address: string, fetchJson: ChainFetch): Promise<string | null> {
  const hash = /^[0-9a-fA-F]{64}$/.test(txId) ? `0x${txId}` : txId;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash) || !/^0x[0-9a-fA-F]{40}$/.test(address)) return null;
  const to = address.toLowerCase();
  type Receipt = { status?: unknown; logs?: { address?: unknown; topics?: unknown; data?: unknown }[] } | null;
  if (!a.contract) {
    const [tx, receipt] = await Promise.all([
      rpc(url, "eth_getTransactionByHash", [hash], fetchJson) as Promise<{ to?: unknown; value?: unknown } | null>,
      rpc(url, "eth_getTransactionReceipt", [hash], fetchJson) as Promise<Receipt>,
    ]);
    // Not in a block yet, or failed: nothing is paid yet.
    if (!tx || !receipt || receipt.status !== "0x1") return null;
    // Paid through a contract (a batch payout): the value to the address is not in the transaction itself.
    if (typeof tx.to !== "string" || tx.to.toLowerCase() !== to) return null;
    const v = big(tx.value);
    return v !== null && v > 0n ? units(v, a.decimals) : null;
  }
  const receipt = (await rpc(url, "eth_getTransactionReceipt", [hash], fetchJson)) as Receipt;
  if (!receipt || receipt.status !== "0x1" || !Array.isArray(receipt.logs)) return null;
  const token = a.contract.toLowerCase();
  const topicTo = `0x${to.slice(2).padStart(64, "0")}`;
  let sum = 0n;
  for (const l of receipt.logs) {
    if (typeof l?.address !== "string" || l.address.toLowerCase() !== token || !Array.isArray(l.topics)) continue;
    const t = l.topics as unknown[];
    if (t.length !== 3 || String(t[0]).toLowerCase() !== TRANSFER || String(t[2]).toLowerCase() !== topicTo) continue;
    const v = big(l.data);
    if (v === null) return null;
    sum += v;
  }
  return sum > 0n ? units(sum, a.decimals) : null;
}

/** An integer amount of the smallest unit as a decimal string: 150000000n, 8 -> "1.5". */
export function units(v: bigint, decimals: number): string {
  const s = v.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}
