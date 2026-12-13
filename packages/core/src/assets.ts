/** The assets the router prices. Each provider maps these ids to its own. */
export type Chain =
  | "monero" | "bitcoin" | "litecoin" | "zcash" | "ethereum" | "base" | "arbitrum" | "solana" | "tron" | "bsc"
  | "optimism" | "polygon" | "avalanche" | "dogecoin" | "xrp" | "ton" | "cardano" | "bitcoincash";

export interface Asset {
  /** Stable id used in URLs and by every adapter, for example `usdc-base`. */
  id: string;
  symbol: string;
  chain: Chain;
  name: string;
  decimals: number;
  /** Contract address on the chain; absent for the chain's native coin. */
  contract?: string;
  /** Reference price source key; stablecoins are pinned to 1 USD. */
  reference: "xmr" | "btc" | "ltc" | "zec" | "eth" | "sol" | "bnb" | "pol" | "avax" | "trx" | "doge" | "xrp" | "ton" | "ada" | "bch" | "usd";
}

export const ASSETS: readonly Asset[] = [
  { id: "xmr", symbol: "XMR", chain: "monero", name: "Monero", decimals: 12, reference: "xmr" },
  { id: "btc", symbol: "BTC", chain: "bitcoin", name: "Bitcoin", decimals: 8, reference: "btc" },
  { id: "ltc", symbol: "LTC", chain: "litecoin", name: "Litecoin", decimals: 8, reference: "ltc" },
  { id: "zec", symbol: "ZEC", chain: "zcash", name: "Zcash", decimals: 8, reference: "zec" },
  { id: "eth", symbol: "ETH", chain: "ethereum", name: "Ether", decimals: 18, reference: "eth" },
  { id: "sol", symbol: "SOL", chain: "solana", name: "Solana", decimals: 9, reference: "sol" },
  { id: "bnb", symbol: "BNB", chain: "bsc", name: "BNB", decimals: 18, reference: "bnb" },
  { id: "usdc-eth", symbol: "USDC", chain: "ethereum", name: "USD Coin on Ethereum", decimals: 6, contract: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", reference: "usd" },
  { id: "usdc-base", symbol: "USDC", chain: "base", name: "USD Coin on Base", decimals: 6, contract: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", reference: "usd" },
  { id: "usdc-arb", symbol: "USDC", chain: "arbitrum", name: "USD Coin on Arbitrum", decimals: 6, contract: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", reference: "usd" },
  { id: "usdc-sol", symbol: "USDC", chain: "solana", name: "USD Coin on Solana", decimals: 6, contract: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", reference: "usd" },
  { id: "usdt-eth", symbol: "USDT", chain: "ethereum", name: "Tether on Ethereum", decimals: 6, contract: "0xdAC17F958D2ee523a2206206994597C13D831ec7", reference: "usd" },
  { id: "usdt-tron", symbol: "USDT", chain: "tron", name: "Tether on Tron", decimals: 6, contract: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", reference: "usd" },
  { id: "usdt-sol", symbol: "USDT", chain: "solana", name: "Tether on Solana", decimals: 6, contract: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", reference: "usd" },
  // Added 2026-12-09. Each one is quoted by at least 2 providers. Contracts are the issuer's own token on that chain,
  // not a bridged copy. USDC and USDT on BNB Chain have 18 decimals. USDT on Arbitrum and Optimism is USDT0.
  { id: "eth-base", symbol: "ETH", chain: "base", name: "Ether on Base", decimals: 18, reference: "eth" },
  { id: "eth-arb", symbol: "ETH", chain: "arbitrum", name: "Ether on Arbitrum", decimals: 18, reference: "eth" },
  { id: "eth-op", symbol: "ETH", chain: "optimism", name: "Ether on Optimism", decimals: 18, reference: "eth" },
  { id: "usdc-bsc", symbol: "USDC", chain: "bsc", name: "USD Coin on BNB Chain", decimals: 18, contract: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", reference: "usd" },
  { id: "usdc-pol", symbol: "USDC", chain: "polygon", name: "USD Coin on Polygon", decimals: 6, contract: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", reference: "usd" },
  { id: "usdc-op", symbol: "USDC", chain: "optimism", name: "USD Coin on Optimism", decimals: 6, contract: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", reference: "usd" },
  { id: "usdc-avax", symbol: "USDC", chain: "avalanche", name: "USD Coin on Avalanche", decimals: 6, contract: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", reference: "usd" },
  { id: "usdt-bsc", symbol: "USDT", chain: "bsc", name: "Tether on BNB Chain", decimals: 18, contract: "0x55d398326f99059fF775485246999027B3197955", reference: "usd" },
  { id: "usdt-pol", symbol: "USDT", chain: "polygon", name: "Tether on Polygon", decimals: 6, contract: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", reference: "usd" },
  { id: "usdt-arb", symbol: "USDT", chain: "arbitrum", name: "Tether on Arbitrum", decimals: 6, contract: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", reference: "usd" },
  { id: "usdt-op", symbol: "USDT", chain: "optimism", name: "Tether on Optimism", decimals: 6, contract: "0x01bFF41798a0BcF287b996046Ca68b395DbC1071", reference: "usd" },
  { id: "usdt-avax", symbol: "USDT", chain: "avalanche", name: "Tether on Avalanche", decimals: 6, contract: "0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7", reference: "usd" },
  { id: "dai-eth", symbol: "DAI", chain: "ethereum", name: "Dai on Ethereum", decimals: 18, contract: "0x6B175474E89094C44Da98b954EedeAC495271d0F", reference: "usd" },
  { id: "pol", symbol: "POL", chain: "polygon", name: "Polygon", decimals: 18, reference: "pol" },
  { id: "avax", symbol: "AVAX", chain: "avalanche", name: "Avalanche", decimals: 18, reference: "avax" },
  { id: "trx", symbol: "TRX", chain: "tron", name: "Tron", decimals: 6, reference: "trx" },
  { id: "doge", symbol: "DOGE", chain: "dogecoin", name: "Dogecoin", decimals: 8, reference: "doge" },
  { id: "xrp", symbol: "XRP", chain: "xrp", name: "XRP", decimals: 6, reference: "xrp" },
  { id: "ton", symbol: "TON", chain: "ton", name: "Toncoin", decimals: 9, reference: "ton" },
  { id: "ada", symbol: "ADA", chain: "cardano", name: "Cardano", decimals: 6, reference: "ada" },
  { id: "bch", symbol: "BCH", chain: "bitcoincash", name: "Bitcoin Cash", decimals: 8, reference: "bch" },
];

export const CHAIN_NAMES: Record<Chain, string> = {
  monero: "Monero", bitcoin: "Bitcoin", litecoin: "Litecoin", zcash: "Zcash", ethereum: "Ethereum",
  base: "Base", arbitrum: "Arbitrum", solana: "Solana", tron: "Tron", bsc: "BNB Chain",
  optimism: "Optimism", polygon: "Polygon", avalanche: "Avalanche", dogecoin: "Dogecoin", xrp: "XRP Ledger", ton: "TON",
  cardano: "Cardano", bitcoincash: "Bitcoin Cash",
};

/** Chains that use Ethereum's address format and contracts. */
export const EVM_CHAINS: readonly Chain[] = ["ethereum", "base", "arbitrum", "bsc", "optimism", "polygon", "avalanche"];

/** Chains where an exchange account needs a memo (a destination tag on XRP, a comment on TON) besides the address. */
export const MEMO_CHAINS: readonly Chain[] = ["xrp", "ton"];

export function asset(id: string): Asset {
  const a = ASSETS.find((x) => x.id === id);
  if (!a) throw new Error(`unknown asset ${id}`);
  return a;
}

export function findAsset(id: string): Asset | undefined {
  return ASSETS.find((x) => x.id === id);
}

/** Decimal string to the atomic unit, exact. "1.5" with 8 decimals is "150000000". */
export function toAtomic(amount: string, decimals: number): string {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!m) throw new Error(`bad amount ${amount}`);
  const whole = m[1] ?? "0";
  const frac = (m[2] ?? "").slice(0, decimals).padEnd(decimals, "0");
  const s = (whole + frac).replace(/^0+(?=\d)/, "");
  return s === "" ? "0" : s;
}

/** Atomic unit to a decimal string with trailing zeros removed. */
export function fromAtomic(atomic: string, decimals: number): string {
  const s = atomic.replace(/^0+(?=\d)/, "").padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}
