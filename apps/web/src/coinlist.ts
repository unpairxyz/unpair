import type { Asset } from "@unpair/core";

/** One coin in the picker, with each network it is on. */
export interface CoinGroup {
  symbol: string;
  /** The coin's name without its network: "USD Coin". */
  name: string;
  /** The assets of this coin, in the order of the asset list. */
  items: Asset[];
  /** The networks show under the coin: the search named a network, or the coin picked now is on a network. */
  open: boolean;
}

/** "USD Coin on Base" is "USD Coin". */
export const coinName = (a: Pick<Asset, "name">): string => a.name.replace(/ on .*$/, "");

/**
 * The picker list: one row per coin, and under it one row per network. Search reads the symbol, the name and the
 * network. A search that matches a coin shows all its networks; one that matches only a network shows that network.
 * `chainName` gives the network's name for the search, so "base" finds USDC on Base and ETH on Base.
 */
export function groupCoins(assets: readonly Asset[], query: string, cur: string, chainName: (c: Asset["chain"]) => string): CoinGroup[] {
  const s = query.trim().toLowerCase();
  const out: CoinGroup[] = [];
  const by = new Map<string, CoinGroup>();
  for (const a of assets) {
    let g = by.get(a.symbol);
    if (!g) {
      g = { symbol: a.symbol, name: coinName(a), items: [], open: false };
      by.set(a.symbol, g);
      out.push(g);
    }
    g.items.push(a);
  }
  const kept: CoinGroup[] = [];
  for (const g of out) {
    const coinHit = !s || `${g.symbol} ${g.name}`.toLowerCase().includes(s);
    const items = coinHit ? g.items : g.items.filter((a) => `${a.name} ${chainName(a.chain)}`.toLowerCase().includes(s));
    if (items.length === 0) continue;
    const many = g.items.length > 1;
    // Open when the search named a network or the coin's symbol, or when this coin is picked now and there is no search.
    const open = many && (s ? !coinHit || g.symbol.toLowerCase() === s : g.items.some((a) => a.id === cur));
    kept.push({ ...g, items, open });
  }
  return kept;
}

/** The networks of a coin, for its second line: "Ethereum, Base, Arbitrum and 2 more". */
export function networksLine(items: readonly Pick<Asset, "chain">[], chainName: (c: Asset["chain"]) => string, max = 3): string {
  const names = items.map((a) => chainName(a.chain));
  if (names.length <= max) return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}
