/**
 * Payment links for deposit QR codes, and the reading of a scanned QR code. All on the device, no network.
 *
 * A link is made only where a common standard exists and is safe:
 * - bitcoin: BIP 21, `bitcoin:<address>?amount=<BTC>`
 * - litecoin: the same form, `litecoin:<address>?amount=<LTC>`
 * - monero: `monero:<address>?tx_amount=<XMR>`
 * - zcash: ZIP 321, `zcash:<address>?amount=<ZEC>`
 * - dogecoin: the same form as BIP 21, `dogecoin:<address>?amount=<DOGE>`
 * - bitcoincash: the cashaddr prefix is the scheme, `bitcoincash:<q...>?amount=<BCH>`
 * - TON: `ton://transfer/<address>?amount=<nanotons>`, as TON wallets read it
 * - the coin of an EVM chain (ETH on Ethereum, Base, Arbitrum and Optimism, BNB, POL, AVAX): EIP-681 with the
 *   chain id, `ethereum:<address>@<chainId>?value=<wei>`. The chain id stops a wallet from paying on another chain.
 * Tokens, XRP, Cardano, Solana, Tron, and any deposit with a memo get the plain address: a wallet could drop the memo
 * or read a link for the wrong token.
 */

/** A decimal amount as the server sends it: digits, one optional point. */
const DECIMAL = /^\d+(\.\d+)?$/;

/** "1.2300" gives "1.23", "5.000" gives "5". Null for anything that is not a plain positive decimal. */
export function plainAmount(v: string | undefined): string | null {
  if (!v || !DECIMAL.test(v)) return null;
  const [i, f = ""] = v.split(".");
  const frac = f.replace(/0+$/, "");
  const int = i!.replace(/^0+(?=\d)/, "");
  const out = frac ? `${int}.${frac}` : int;
  return Number(out) > 0 ? out : null;
}

/** A decimal in whole units to the smallest unit, as a whole number in text. Null when it has more decimals than the unit. */
export function toUnits(v: string, decimals: number): string | null {
  const a = plainAmount(v);
  if (!a) return null;
  const [i, f = ""] = a.split(".");
  if (f.length > decimals) return null;
  return BigInt(`${i}${f.padEnd(decimals, "0")}`).toString();
}

const SCHEME: Record<string, string> = { btc: "bitcoin", ltc: "litecoin", xmr: "monero", zec: "zcash", doge: "dogecoin", bch: "bitcoincash" };
const AMOUNT_KEY: Record<string, string> = { bitcoin: "amount", litecoin: "amount", monero: "tx_amount", zcash: "amount", dogecoin: "amount", bitcoincash: "amount" };
/** ZIP 321 allows at most 8 decimals. BIP 21 amounts are in BTC with 8 decimals. Monero has 12. */
const MAX_DECIMALS: Record<string, number> = { bitcoin: 8, litecoin: 8, monero: 12, zcash: 8, dogecoin: 8, bitcoincash: 8 };

/** EIP-155 chain ids of the EVM chains we use. */
export const CHAIN_IDS: Record<string, number> = { ethereum: 1, base: 8453, arbitrum: 42161, bsc: 56, optimism: 10, polygon: 137, avalanche: 43114 };
/** The coin of each EVM chain, by asset id: these pay their own fee and have 18 decimals. */
const EVM_NATIVE: Record<string, string> = { eth: "ethereum", "eth-base": "base", "eth-arb": "arbitrum", "eth-op": "optimism", bnb: "bsc", pol: "polygon", avax: "avalanche" };

/**
 * The text for a deposit QR code: a payment link when the coin has a safe standard, else the address alone.
 * `amount` is left out of the link when it is not exact (a "send about" deposit), or when there is a memo.
 */
export function payUri(asset: string, chain: string | undefined, address: string, amount?: string, memo?: string): string {
  if (memo) return address;
  const scheme = SCHEME[asset];
  const a = plainAmount(amount);
  if (scheme) {
    // A cashaddr may already carry its prefix.
    const addr = scheme === "bitcoincash" ? address.replace(/^bitcoincash:/i, "") : address;
    if (!a || (a.split(".")[1] ?? "").length > MAX_DECIMALS[scheme]!) return `${scheme}:${addr}`;
    return `${scheme}:${addr}?${AMOUNT_KEY[scheme]}=${a}`;
  }
  // EIP-681 for a chain's own coin, with its chain id. A token transfer link names the token contract: one mistake
  // sends the wrong coin, so tokens get the plain address.
  const evm = EVM_NATIVE[asset];
  if (evm && chain === evm && /^0x[0-9a-fA-F]{40}$/.test(address)) {
    const wei = a ? toUnits(a, 18) : null;
    return `ethereum:${address}@${CHAIN_IDS[evm]}${wei ? `?value=${wei}` : ""}`;
  }
  if (asset === "ton" && chain === "ton" && /^[A-Za-z0-9_-]{48}$/.test(address)) {
    const nano = a ? toUnits(a, 9) : null;
    return `ton://transfer/${address}${nano ? `?amount=${nano}` : ""}`;
  }
  return address;
}

/** What a scanned QR code gives: the address, and the scheme of its payment link when it had one. */
export interface Scanned { address: string; scheme?: string; chainId?: number | undefined }

/** Bech32 addresses in capital letters, as some QR codes hold them. The checks read them in small letters. */
const BECH32_UP = /^(BC1|LTC1|LTCMWEB1|U1|TEX1|ZS1|ADDR1|BITCOINCASH:[QP]|[QP](?=[02-9AC-HJ-NP-Z]{41}$))[02-9AC-HJ-NP-Z]+$/;

/**
 * Read a scanned QR code. It takes a plain address or a payment link, and gives back the address only:
 * the amount and any other field are never used. Null when there is no single address in it
 * (a link to a web page, a ZIP 321 request with more than one payment, or text with spaces).
 */
export function parseScan(raw: string): Scanned | null {
  const text = raw.trim();
  if (!text || /\s/.test(text)) return null;
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$/.exec(text);
  // A plain address. A Bitcoin-style address has no colon, so the regex does not match it.
  if (!m) return { address: up(text) };
  const scheme = m[1]!.toLowerCase();
  if (scheme === "http" || scheme === "https") return null;
  // ton://transfer/<address>: the address is after "transfer/".
  if (scheme === "ton") {
    const t = /^\/\/transfer\/([A-Za-z0-9_+/=-]{48})(?:\?.*)?$/.exec(m[2]!);
    return t ? { address: t[1]!, scheme } : null;
  }
  let rest = m[2]!.replace(/^\/\//, "");
  const q = rest.indexOf("?");
  const params = new URLSearchParams(q >= 0 ? rest.slice(q + 1) : "");
  rest = q >= 0 ? rest.slice(0, q) : rest;
  // ZIP 321 with more than one payment: not one address.
  if ([...params.keys()].some((k) => /^address\.\d+$/.test(k))) return null;
  if (scheme === "ethereum") {
    // EIP-681: ethereum:[pay-]<target>[@chainId][/function]?params. For a token transfer the target is the token
    // contract and the person paid is the "address" parameter.
    const t = /^(?:pay-)?(0x[0-9a-fA-F]{40})(?:@(\d+))?(?:\/(\w+))?$/.exec(rest);
    if (!t) return null;
    const chainId = t[2] ? Number(t[2]) : undefined;
    if (t[3] === "transfer") {
      const to = params.get("address");
      return to && /^0x[0-9a-fA-F]{40}$/.test(to) ? { address: to, scheme, chainId } : null;
    }
    return t[3] ? null : { address: t[1]!, scheme, chainId };
  }
  // ZIP 321 lets the address sit in the "address" parameter when the path is empty.
  const addr = rest || (scheme === "zcash" ? params.get("address") ?? "" : "");
  if (!addr || /[/@]/.test(addr) || /^https?:/i.test(addr)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(addr);
  } catch {
    return null;
  }
  return { address: up(decoded), scheme };
}

const up = (a: string): string => (BECH32_UP.test(a) ? a.toLowerCase() : a);

/** EIP-681 chain ids for the EVM chains we use. */
const EVM_IDS: Record<number, string> = Object.fromEntries(Object.entries(CHAIN_IDS).map(([c, id]) => [id, c]));

/** The payment link schemes we know, and the coins or chains each one fits. */
const FITS: Record<string, (asset: string, chain?: string) => boolean> = {
  bitcoin: (a) => a === "btc",
  litecoin: (a) => a === "ltc",
  monero: (a) => a === "xmr",
  zcash: (a) => a === "zec",
  ethereum: (_a, c) => !!c && c in CHAIN_IDS,
  solana: (_a, c) => c === "solana",
  tron: (_a, c) => c === "tron",
  dogecoin: (a) => a === "doge",
  bitcoincash: (a) => a === "bch",
  ton: (_a, c) => c === "ton",
  xrpl: (_a, c) => c === "xrp",
  ripple: (_a, c) => c === "xrp",
  "web+cardano": (_a, c) => c === "cardano",
};

/** A scanned link for another coin: "This QR code is for Bitcoin." Null when it fits, or the scheme is not known. */
export function schemeClash(s: Scanned, asset: string, chain?: string): string | null {
  if (!s.scheme) return null;
  const fit = FITS[s.scheme];
  if (s.scheme === "ethereum" && s.chainId !== undefined && chain && EVM_IDS[s.chainId] !== chain) {
    return "This QR code is for another network, not the one this coin uses.";
  }
  if (!fit || fit(asset, chain)) return null;
  return `This QR code is for ${s.scheme.charAt(0).toUpperCase()}${s.scheme.slice(1)}, not this coin.`;
}
