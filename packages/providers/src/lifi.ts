import { CHAIN_NAMES, FACTS, fromAtomic, toAtomic, type Asset, type Chain, type Quote } from "@unpair/core";
import { b58decode, checkAddress } from "./address.js";
import { BudgetError, QuoteCache } from "./cache.js";
import { ONECLICK_BASE, mapTokens, type OneClickStatus, type TokenInfo } from "./oneclick.js";
import { ataOf, parseTx, readTx } from "./solana.js";
import { ProviderError, cached, endpoint, getJson, stamp, type OrderStatus, type Provider, type QuoteRequest } from "./types.js";

/**
 * LI.FI (li.fi), a router over bridges and swaps. It gives no deposit address:
 * the user's own wallet signs a call to LI.FI's contract. So its routes run
 * only as "sign": the page pairs with the user's phone wallet (WalletConnect),
 * gets the wallet address, and then asks our server for the transaction.
 *
 * Price quotes use a placeholder address that no one holds a key for. The real
 * transaction is asked for again with the user's address, and it is checked
 * against what the user saw before the page shows it.
 *
 * Solana sources: LI.FI gives a whole Solana transaction, not a contract call.
 * We ask only for NEAR Intents routes (allowBridges=near), because only those
 * can be checked to the end: the transaction is plain transfers that we read
 * byte by byte, and NEAR Intents' own API tells us where the deposit address
 * pays. See `signSolana`.
 *
 * Fees: we send integrator=unpair and no fee, so we earn nothing here. LI.FI
 * keeps its own fee of 0.25% inside the price.
 *
 * Limits: with no key, LI.FI allows 75 quotes in two hours. LIFI_API_KEY raises it.
 */
export const LIFI_BASE = "https://li.quest/v1";

/** Our chain to LI.FI's chain id, from GET /chains. Sources are EVM chains and Solana: the user signs on a phone wallet. */
export const LIFI_CHAIN: Partial<Record<Chain, number>> = {
  ethereum: 1, base: 8453, arbitrum: 42161, bsc: 56, optimism: 10, polygon: 137, avalanche: 43114, bitcoin: 20000000000001, solana: 1151111081099710,
};

const EVM: readonly Chain[] = ["ethereum", "base", "arbitrum", "bsc", "optimism", "polygon", "avalanche"];
/** Chains a route can start on: the user's phone wallet signs there. */
const SOURCES: readonly Chain[] = [...EVM, "solana"];

/** LI.FI's contract on each source chain, from its deployment list. A transaction to any other address is refused. */
export const LIFI_DIAMOND: Partial<Record<Chain, string>> = {
  ethereum: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
  base: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
  arbitrum: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
  bsc: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
  // The same address on these 3, read from LI.FI quotes on 2026-12-09.
  optimism: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
  polygon: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
  avalanche: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
};

const NATIVE_EVM = "0x0000000000000000000000000000000000000000";
/** LI.FI writes SOL as the system program's address. Some answers use the wrapped SOL mint. */
const NATIVE_SOL = "11111111111111111111111111111111";
const WRAPPED_SOL = "So11111111111111111111111111111111111111112";

/**
 * LI.FI's Solana program that marks a transaction with LI.FI's transaction id: data 0x00 and the 8-byte id. It gets
 * the clock and one LI.FI account, never the wallet. Read from LI.FI's own transactions on 2026-12-08.
 */
export const LIFI_SOLANA_MARKER = "3i5JeuZuUxeKtVysUnwQNGerJP2bSMX9fTFfS4Nxe3Br";
/** The account that gets LI.FI's 0.25% fee on Solana: SOL directly, a token to its associated token account. */
export const LIFI_SOLANA_FEE_OWNER = "34FKjAdVcTax2DHqV2XnbXa9J3zmyKcFuFKWbcmgxjgm";
/** LI.FI's fee in basis points. A transaction that pays LI.FI more is refused. */
const LIFI_FEE_BPS = 25n;
/** The most priority fee a Solana transaction may ask of the wallet: 0.001 SOL. LI.FI asks about 0.00007 SOL. */
const MAX_PRIORITY_LAMPORTS = 1_000_000n;
/** NEAR Intents refunds the deposit when it would pay less than this, in percent below the quote the user saw. */
const SOL_MIN_OUT_PCT = 1;

/** Placeholder addresses for a price quote. No one holds a key for them, and they are never shown. */
export const LIFI_DRY: Partial<Record<Chain, string>> = {
  ethereum: "0x0000000000000000000000000000000000000001",
  base: "0x0000000000000000000000000000000000000001",
  arbitrum: "0x0000000000000000000000000000000000000001",
  bsc: "0x0000000000000000000000000000000000000001",
  optimism: "0x0000000000000000000000000000000000000001",
  polygon: "0x0000000000000000000000000000000000000001",
  avalanche: "0x0000000000000000000000000000000000000001",
  bitcoin: "1111111111111111111114oLvT2",
  // The Solana key of value 1. The system program (all 1s) is refused as a wallet.
  solana: "11111111111111111111111111111112",
};

/** Error codes that mean LI.FI has no route for this pair or amount: no quote, not a failure. */
const NO_ROUTE = new Set([1001, 1002, 1004]);

/** The transaction is refused when it pays this much less than the quote the user saw, in percent. */
export const LIFI_MAX_DRIFT_PCT = 0.5;
/** Price quotes allowed in two hours. LI.FI allows 75 with no key; the rest is kept for real transactions. */
const QUOTES_NO_KEY = 50;
/** With a key: LI.FI allows 100 a minute. */
const QUOTES_PER_MIN_KEY = 80;
/** Real transactions allowed in two hours with no key. With the 50 price quotes, this stays under LI.FI's 75. */
const SIGNS_NO_KEY = 20;
/** Real transactions allowed a minute with a key. With the 80 price quotes, this stays under LI.FI's 100. */
const SIGNS_PER_MIN_KEY = 15;

/**
 * Tokens that refuse approve(spender, X) while the allowance is not 0. The wallet first sets the allowance to 0.
 * USDT on Ethereum is the known one. The page cannot read the allowance, so it always sets it to 0 first.
 */
const RESET_FIRST: readonly { chain: Chain; token: string }[] = [
  { chain: "ethereum", token: "0xdAC17F958D2ee523a2206206994597C13D831ec7" },
];

export interface LifiToken { address: string; chainId: number; symbol?: string; decimals: number }
export interface LifiFee { name?: string; amount?: string; included?: boolean; feeSplit?: { lifiFee?: string; integratorFee?: string } }
export interface LifiQuote {
  id?: string;
  tool?: string;
  toolDetails?: { name?: string };
  action: {
    fromToken: LifiToken;
    toToken: LifiToken;
    fromAmount: string;
    fromChainId: number;
    toChainId: number;
    fromAddress?: string;
    toAddress?: string;
  };
  estimate: {
    toAmount: string;
    toAmountMin?: string;
    fromAmount?: string;
    approvalAddress?: string;
    /** Seconds. */
    executionDuration?: number;
    feeCosts?: LifiFee[];
  };
  /**
   * EVM: a contract call. Solana: `data` is the whole transaction, base64, with an empty signature for the wallet.
   */
  transactionRequest?: { to?: string; from?: string; data?: string; value?: string; chainId?: number; gasLimit?: string; gasPrice?: string };
  /** LI.FI's id for this transfer, "0x" and 16 hex. On Solana it is written in the transaction. */
  transactionId?: string;
}

/** The transaction the user's wallet signs, after our checks. Amounts are integer strings in base units. */
export interface SignTx {
  provider: "lifi";
  kind: "evm";
  /** EVM chain id of the source chain. */
  chainId: number;
  from: string;
  to: string;
  data: string;
  /** Hex, as the wallet takes it. */
  value: string;
  /** Hex gas limit, when LI.FI gave one. */
  gas?: string;
  /**
   * An ERC-20 source: approve exactly `amount` to `spender` on `token` first. `resetFirst`: the token refuses a new
   * approval while the old one is not 0, so the wallet first approves 0.
   */
  approval?: { token: string; spender: string; amount: string; resetFirst?: boolean };
  amountIn: string;
  /** Decimal strings in the `to` asset's unit. */
  amountOut: string;
  minOut: string;
  toAddress: string;
  /** The bridge or swap LI.FI picked. */
  tool: string;
  fetchedAt: string;
}

/**
 * A Solana transaction the user's wallet signs and sends, after our checks. The coins go to a NEAR Intents deposit
 * address, and NEAR Intents said that address pays `toAddress`.
 */
export interface SolanaSignTx {
  provider: "lifi";
  kind: "solana";
  from: string;
  /** The wire transaction, base64, not signed. Its recent block hash ends in about one minute. */
  transaction: string;
  depositAddress: string;
  amountIn: string;
  /** Decimal strings in the `to` asset's unit, from NEAR Intents' own quote. */
  amountOut: string;
  minOut: string;
  toAddress: string;
  tool: string;
  fetchedAt: string;
}

export interface SignRequest {
  quote: Quote;
  /** The user's wallet address, from the phone wallet session. */
  fromAddress: string;
  /** Where the coins go: the user's address, or the deposit address of the next step. */
  toAddress: string;
}

export interface SignStatus {
  status: OrderStatus;
  /** LI.FI's own words, for support. */
  providerStatus: string;
  amountOut?: string;
  /**
   * The token of `amountOut`, as LI.FI names it. After a refund or a partial transfer it is not the token the user
   * asked for, so the page must not show the amount with that token's symbol.
   */
  amountSymbol?: string;
  payoutTxId?: string;
  /** LI.FI's public explorer page for this transfer. */
  trackUrl?: string;
}

export interface LifiProvider extends Provider {
  signTx(req: SignRequest): Promise<SignTx>;
  signSolana(req: SignRequest): Promise<SolanaSignTx>;
  signStatus(txHash: string, fromChain: Chain): Promise<SignStatus>;
}

/** LI.FI's id for our asset: the contract, the chain's own coin, or "bitcoin". */
export function tokenOf(a: Asset): string | null {
  if (LIFI_CHAIN[a.chain] === undefined) return null;
  if (a.chain === "bitcoin") return a.contract ? null : "bitcoin";
  if (a.chain === "solana") return a.contract ?? NATIVE_SOL;
  return a.contract ?? NATIVE_EVM;
}

const sameEvm = (a: string | undefined, b: string | undefined): boolean => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const sameAddr = (chain: Chain, a: string | undefined, b: string | undefined): boolean => (EVM.includes(chain) ? sameEvm(a, b) : !!a && a === b);
/** LI.FI writes the native coin as 0x000..., sometimes as 0xeeee...; both mean the coin. */
const sameToken = (chain: Chain, got: string | undefined, want: string): boolean => {
  if (!got) return false;
  if (want === NATIVE_EVM && EVM.includes(chain)) return /^0x(0{40}|e{40})$/i.test(got);
  if (want === NATIVE_SOL && chain === "solana") return got === NATIVE_SOL || got === WRAPPED_SOL;
  return sameAddr(chain, got, want);
};
const hex = (bytes: Iterable<number>): string => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

/**
 * The ways a bridge can write a Bitcoin address in its call data: the text, or for bc1 addresses, the 5-bit groups
 * after the version (NEAR Intents does this), or the witness program bytes.
 */
function btcForms(addr: string): string[] {
  const out = [hex(new TextEncoder().encode(addr))];
  const a = addr.toLowerCase();
  const sep = a.lastIndexOf("1");
  if (a.startsWith("bc1") && sep > 0 && a.length - sep > 8) {
    const five = [...a.slice(sep + 2, -6)].map((c) => BECH32.indexOf(c));
    if (five.every((v) => v >= 0)) {
      out.push(hex(five));
      const bytes: number[] = [];
      let acc = 0;
      let bits = 0;
      for (const v of five) {
        acc = (acc << 5) | v;
        bits += 5;
        if (bits >= 8) { bits -= 8; bytes.push((acc >> bits) & 0xff); }
      }
      if (bytes.length >= 20) out.push(hex(bytes));
    }
  }
  return out;
}

/**
 * The transaction data must name the payout address, so a wrong answer cannot pay someone else. An EVM address is
 * one 32-byte word. A Bitcoin address is in one of the forms of `btcForms`. Any other form is refused.
 */
export function dataPaysTo(chain: Chain, data: string, toAddress: string): boolean {
  const d = data.toLowerCase();
  if (EVM.includes(chain)) return d.includes(toAddress.slice(2).toLowerCase().padStart(64, "0"));
  if (chain === "bitcoin") return btcForms(toAddress).some((f) => d.includes(f));
  return false;
}
const resetFirst = (chain: Chain, token: string): boolean => RESET_FIRST.some((r) => r.chain === chain && sameEvm(r.token, token));
const big = (v: string | undefined): bigint => {
  try {
    return BigInt(v ?? "0");
  } catch {
    return -1n;
  }
};

/** A Solana transaction signature: 64 bytes in base58. */
export const isSolanaSig = (s: string): boolean => /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(s) && b58decode(s)?.length === 64;

/** Our status for LI.FI's status and substatus. */
export function lifiStatus(status: string, substatus?: string): OrderStatus {
  switch (status) {
    // Sent, but LI.FI has not seen the transaction yet.
    case "NOT_FOUND": return "confirming";
    case "PENDING": return "exchanging";
    case "DONE":
      if (substatus === "REFUNDED") return "refunded";
      // A different token than asked for came out: the user must look at it.
      if (substatus === "PARTIAL") return "action_required";
      return "done";
    // LI.FI also writes FAILED/REFUNDED: the transfer failed and the coins went back.
    case "FAILED": return substatus === "REFUNDED" ? "refunded" : "failed";
    case "INVALID": return "failed";
    default: return "exchanging";
  }
}

/** The LI.FI adapter. `apiKey` is the optional LIFI_API_KEY. */
export function lifi(apiKey?: string, now: () => number = Date.now): LifiProvider {
  const headers: Record<string, string> = { accept: "application/json", ...(apiKey ? { "x-lifi-api-key": apiKey } : {}) };
  const quotes = apiKey
    ? new QuoteCache<LifiQuote | null>(30_000, QUOTES_PER_MIN_KEY, now, 60_000)
    : new QuoteCache<LifiQuote | null>(60_000, QUOTES_NO_KEY, now, 2 * 3600_000);
  // Real transactions have their own budget. Nothing is kept from them: the time to keep an answer is 0.
  const signs = apiKey
    ? new QuoteCache<LifiQuote | null>(0, SIGNS_PER_MIN_KEY, now, 60_000)
    : new QuoteCache<LifiQuote | null>(0, SIGNS_NO_KEY, now, 2 * 3600_000);

  const fail = (msg: string, code?: number): ProviderError => new ProviderError("lifi", msg, code);

  function params(from: Asset, to: Asset, amount: string, fromAddress: string, toAddress: string): URLSearchParams | null {
    const fromChain = LIFI_CHAIN[from.chain];
    const toChain = LIFI_CHAIN[to.chain];
    const fromToken = tokenOf(from);
    const toToken = tokenOf(to);
    if (!fromChain || !toChain || !fromToken || !toToken || !SOURCES.includes(from.chain)) return null;
    return new URLSearchParams({
      fromChain: String(fromChain), toChain: String(toChain), fromToken, toToken, fromAmount: amount, fromAddress, toAddress, integrator: "unpair",
      // From Solana: NEAR Intents only, and no swap before it, so the transaction stays one we can read to the end.
      ...(from.chain === "solana" ? { allowBridges: "near", allowExchanges: "none" } : {}),
    });
  }

  /** One quote. Null when LI.FI has no route. `dry`: a price only, shared through the cache. */
  async function get(p: URLSearchParams, dry: boolean): Promise<LifiQuote | null> {
    const url = `${LIFI_BASE}/quote?${p}`;
    const call = async (): Promise<LifiQuote | null> => {
      const r = await getJson<LifiQuote & { message?: string; code?: number }>(url, { headers, timeoutMs: 20_000, queue: dry });
      if (r.status === 200) {
        if (!r.body || typeof r.body !== "object" || !r.body.action || !r.body.estimate) throw fail("bad answer");
        return r.body;
      }
      const b: { message?: string; code?: number } = typeof r.body === "object" && r.body ? r.body : {};
      if (r.status === 429) { quotes.block(600); signs.block(600); }
      if (r.status === 404 || (b.code !== undefined && NO_ROUTE.has(b.code))) return null;
      const msg = String(b.message ?? "").slice(0, 160);
      throw fail(msg ? `quote ${r.status}: ${msg}` : `quote ${r.status}`, r.status);
    };
    try {
      return (await (dry ? quotes : signs).get(p.toString(), call)).value;
    } catch (e) {
      if (e instanceof BudgetError) throw fail(dry ? e.message : `too many swaps signed now. Try again in ${e.message.replace(/^busy, next price in /, "")}`, 429);
      throw e;
    }
  }

  /** The answer must be for the chains, tokens, amount and addresses we asked, in our decimals, with no fee for us. */
  function check(res: LifiQuote, p: URLSearchParams, from: Asset, to: Asset): void {
    const a = res.action;
    if (a.fromChainId !== Number(p.get("fromChain")) || !sameToken(from.chain, a.fromToken?.address, p.get("fromToken")!) || a.fromAmount !== p.get("fromAmount")) throw fail("the quote does not match the request");
    if (a.toChainId !== Number(p.get("toChain")) || !sameToken(to.chain, a.toToken?.address, p.get("toToken")!)) throw fail("the quote does not match the request");
    if (a.fromToken.decimals !== from.decimals || a.toToken.decimals !== to.decimals) throw fail("the token has other decimals than ours");
    if (a.fromAddress && !sameAddr(from.chain, a.fromAddress, p.get("fromAddress")!)) throw fail("the quote came back for a different wallet");
    if (!a.toAddress || !sameAddr(to.chain, a.toAddress, p.get("toAddress")!)) throw fail("the quote came back with a different payout address");
    if ((res.estimate.feeCosts ?? []).some((f) => big(f.feeSplit?.integratorFee) !== 0n)) throw fail("the quote carries a fee we did not ask for");
    if (!/^\d+$/.test(res.estimate.toAmount ?? "")) throw fail("bad amount in the quote");
  }

  /**
   * Read LI.FI's Solana transaction and refuse it unless it does only this: LI.FI's id marker, a priority fee under
   * MAX_PRIORITY_LAMPORTS, at most 0.25% to LI.FI's fee account, and the rest, exactly, to one deposit address. For a
   * token, the deposit is the deposit address's own token account, made in the same transaction.
   */
  function solanaChecks(raw: string, wallet: string, from: Asset, total: bigint, txId: string | undefined): { deposit: string; depositAmount: bigint } {
    let read;
    try {
      read = readTx(parseTx(raw), wallet, [LIFI_SOLANA_MARKER]);
    } catch (e) {
      throw fail((e as Error).message);
    }
    if (read.markers.length !== 1) throw fail("the transaction has no LI.FI id");
    const mark = [...read.markers[0]!].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (txId !== undefined && (!/^0x[0-9a-fA-F]{16}$/.test(txId) || mark !== `00${txId.slice(2).toLowerCase()}`)) throw fail("the transaction has a different LI.FI id");
    if (read.priorityLamports > MAX_PRIORITY_LAMPORTS) throw fail("the transaction asks too high a network fee");
    const mint = from.contract;
    const feeTo = mint ? ataOf(LIFI_SOLANA_FEE_OWNER, mint) : LIFI_SOLANA_FEE_OWNER;
    let fee = 0n;
    const deposits: { owner: string; amount: bigint }[] = [];
    for (const t of read.transfers) {
      if (mint) {
        if (t.kind !== "token") throw fail("the transaction sends SOL it should not");
        if (t.mint !== mint) throw fail("the transaction sends a different token");
        if (t.from !== ataOf(wallet, mint)) throw fail("the transaction sends from a different token account");
      } else if (t.kind !== "sol") {
        throw fail("the transaction sends a token it should not");
      }
      if (t.to === feeTo) {
        fee += t.amount;
        continue;
      }
      const owner = mint ? read.created.get(t.to) : { owner: t.to, mint: "" };
      if (!owner || (mint && owner.mint !== mint)) throw fail("the transaction pays a token account it does not make");
      deposits.push({ owner: owner.owner, amount: t.amount });
    }
    if (deposits.length !== 1) throw fail("the transaction must pay one deposit address");
    const dep = deposits[0]!;
    if (dep.owner === wallet || dep.owner === LIFI_SOLANA_FEE_OWNER) throw fail("the transaction pays no deposit address");
    if (fee * 10_000n > total * LIFI_FEE_BPS) throw fail("the transaction pays LI.FI more than its 0.25% fee");
    if (fee + dep.amount !== total) throw fail("the transaction sends a different amount");
    return { deposit: dep.owner, depositAmount: dep.amount };
  }

  /** NEAR Intents' token list, for the asset ids in its quotes. Kept one hour. */
  const nearTokens = cached(3600_000, async () => {
    const r = await getJson<TokenInfo[]>(`${ONECLICK_BASE}/tokens`, { headers: { accept: "application/json" }, queue: false });
    if (r.status !== 200 || !Array.isArray(r.body)) throw fail(`NEAR Intents tokens ${r.status}`);
    return mapTokens(r.body);
  });

  /**
   * Ask NEAR Intents (1Click, a GET of the public status) what the deposit address does. It must be new, for our two
   * tokens and this amount, pay `toAddress` on the destination chain, refund to the wallet, and pay no less than the
   * quote the user saw: 0.5% at most below it, and 1% at most below it for the least amount before a refund.
   */
  async function nearPays(depositAddress: string, amountIn: bigint, q: Quote, wallet: string, toAddress: string): Promise<{ amountOut: string; minOut: string }> {
    const r = await getJson<OneClickStatus>(`${ONECLICK_BASE}/status?${new URLSearchParams({ depositAddress })}`, { headers: { accept: "application/json" }, queue: false, timeoutMs: 15_000 });
    const qr = r.status === 200 ? r.body?.quoteResponse : undefined;
    if (!qr?.quote || !qr.quoteRequest) throw fail(`NEAR Intents did not confirm the deposit address (${r.status})`);
    const { quote: nq, quoteRequest: rq } = qr;
    if (r.body.status !== "PENDING_DEPOSIT") throw fail("the deposit address is already in use");
    if (nq.depositAddress !== depositAddress || nq.depositMemo) throw fail("NEAR Intents has a different deposit address");
    if (rq.recipientType !== "DESTINATION_CHAIN" || !sameAddr(q.to.chain, rq.recipient, toAddress)) throw fail("NEAR Intents does not pay your address");
    if (rq.refundType !== "ORIGIN_CHAIN" || rq.refundTo !== wallet) throw fail("NEAR Intents does not refund to your wallet");
    const map = await nearTokens();
    const fromT = map.get(q.from.id);
    const toT = map.get(q.to.id);
    if (!fromT || !toT || rq.originAsset !== fromT.assetId || rq.destinationAsset !== toT.assetId || toT.decimals !== q.to.decimals) throw fail("NEAR Intents swaps a different token");
    if (nq.amountIn !== String(amountIn) && rq.amount !== String(amountIn)) throw fail("NEAR Intents expects a different amount");
    const deadline = Date.parse(nq.deadline ?? rq.deadline ?? "");
    if (!(deadline > now() + 60_000)) throw fail("the NEAR Intents quote ends too soon");
    if (!/^\d+$/.test(nq.amountOut ?? "") || !/^\d+$/.test(nq.minAmountOut ?? "")) throw fail("bad amount from NEAR Intents");
    const amountOut = fromAtomic(nq.amountOut, q.to.decimals);
    const minOut = fromAtomic(nq.minAmountOut, q.to.decimals);
    const seen = Number(q.amountOut);
    if (seen > 0 && ((seen - Number(amountOut)) / seen) * 100 > LIFI_MAX_DRIFT_PCT) throw fail("the price moved. Ask for a new quote");
    if (Number(minOut) > Number(amountOut) || (seen > 0 && ((seen - Number(minOut)) / seen) * 100 > SOL_MIN_OUT_PCT)) throw fail("the least amount you get is too low");
    return { amountOut, minOut };
  }

  const p: LifiProvider = {
    id: "lifi",
    facts: FACTS.lifi,
    // Never to Solana. From an EVM chain LI.FI picks bridges such as Mayan or Layerswap, which decide the payout and
    // the refund off chain or in their own order data. We cannot read either, so `dataPaysTo` refuses those
    // transactions. We do not show a price that cannot be signed. From Solana to Solana is the wallet's own swap.
    supports: (from, to) => from.id !== to.id && SOURCES.includes(from.chain) && to.chain !== "solana" && tokenOf(from) !== null && tokenOf(to) !== null,

    async quote(req: QuoteRequest): Promise<Quote[]> {
      if (!p.supports(req.from, req.to)) return [];
      const amount = toAtomic(req.amountIn, req.from.decimals);
      if (/^0+$/.test(amount)) return [];
      const q = params(req.from, req.to, amount, LIFI_DRY[req.from.chain]!, LIFI_DRY[req.to.chain]!);
      if (!q) return [];
      const res = await get(q, true);
      if (!res) return [];
      try {
        check(res, q, req.from, req.to);
      } catch (e) {
        if (e instanceof ProviderError && /decimals/.test(e.message)) return [];
        throw e;
      }
      const amountOut = fromAtomic(res.estimate.toAmount, req.to.decimals);
      const minOut = fromAtomic(res.estimate.toAmountMin ?? res.estimate.toAmount, req.to.decimals);
      const tool = res.toolDetails?.name ?? res.tool ?? "";
      const notes = [
        `You get at least ${minOut} ${req.to.symbol}, or the coins go back to your wallet.`,
        `Your wallet pays the gas on ${CHAIN_NAMES[req.from.chain]}.`,
      ];
      if (req.from.chain === "solana") {
        notes.push("NEAR Intents moves the coins. We check that its deposit address pays your address before your wallet signs.");
        if (req.from.contract) notes.push(`Your wallet also pays about 0.002 SOL to open the deposit's ${req.from.symbol} account.`);
      } else if (req.from.contract) notes.push(`Your wallet first approves exactly ${req.amountIn} ${req.from.symbol}, never more.`);
      if (tool) notes.push(`LI.FI picked ${tool} for this price. It can pick another one when you sign.`);
      const eta = Math.max(1, Math.ceil((res.estimate.executionDuration ?? 60) / 60));
      return [{
        routeId: "lifi",
        provider: "lifi",
        ...(tool ? { via: tool } : {}),
        from: req.from,
        to: req.to,
        amountIn: req.amountIn,
        amountOut,
        etaMinutes: eta,
        sourceEndpoint: endpoint("GET", `${LIFI_BASE}/quote?${q}`),
        fetchedAt: stamp(now()),
        rateType: "float",
        ref: { fromToken: q.get("fromToken")!, toToken: q.get("toToken")!, amount, amountOut: res.estimate.toAmount },
        facts: FACTS.lifi,
        notes,
      }];
    },

    async signTx(req: SignRequest): Promise<SignTx> {
      const q = req.quote;
      if (!p.supports(q.from, q.to) || !EVM.includes(q.from.chain)) throw fail("LI.FI does not take this pair");
      const fromAddress = req.fromAddress.trim();
      const toAddress = req.toAddress.trim();
      const w = checkAddress(q.from.chain, fromAddress);
      if (!w.ok) throw fail(`wallet address: ${w.reason}`);
      const t = checkAddress(q.to.chain, toAddress);
      if (!t.ok) throw fail(`payout address: ${t.reason}`);
      const amount = toAtomic(q.amountIn, q.from.decimals);
      const ps = params(q.from, q.to, amount, fromAddress, toAddress);
      if (!ps || ps.get("fromToken") !== q.ref["fromToken"] || ps.get("toToken") !== q.ref["toToken"]) throw fail("the token changed. Ask for a new quote");
      const res = await get(ps, false);
      if (!res) throw fail("no route for this pair now. Ask for a new quote");
      check(res, ps, q.from, q.to);
      const tx = res.transactionRequest;
      const diamond = LIFI_DIAMOND[q.from.chain]!;
      if (!tx?.to || !tx.data || !/^0x[0-9a-fA-F]*$/.test(tx.data)) throw fail("no transaction in the quote");
      if (tx.chainId !== undefined && tx.chainId !== LIFI_CHAIN[q.from.chain]) throw fail("the transaction is for another chain");
      if (!sameEvm(tx.to, diamond)) throw fail("the transaction goes to an unknown contract");
      if (tx.from && !sameEvm(tx.from, fromAddress)) throw fail("the transaction is for a different wallet");
      if (!dataPaysTo(q.to.chain, tx.data, toAddress)) throw fail("the transaction does not pay your address");
      const value = big(tx.value);
      if (q.from.contract) {
        if (value !== 0n) throw fail("the transaction sends coins it should not");
        if (!sameEvm(res.estimate.approvalAddress, diamond)) throw fail("the approval is for an unknown contract");
      } else if (value !== BigInt(amount)) {
        throw fail("the transaction sends a different amount");
      }
      const seen = Number(q.amountOut);
      const live = Number(fromAtomic(res.estimate.toAmount, q.to.decimals));
      if (seen > 0 && ((seen - live) / seen) * 100 > LIFI_MAX_DRIFT_PCT) throw fail("the price moved. Ask for a new quote");
      return {
        provider: "lifi",
        kind: "evm",
        chainId: LIFI_CHAIN[q.from.chain]!,
        from: fromAddress,
        to: tx.to,
        data: tx.data,
        value: `0x${value.toString(16)}`,
        ...(tx.gasLimit && /^0x[0-9a-fA-F]+$/.test(tx.gasLimit) ? { gas: tx.gasLimit } : {}),
        ...(q.from.contract ? { approval: { token: q.from.contract, spender: diamond, amount, ...(resetFirst(q.from.chain, q.from.contract) ? { resetFirst: true } : {}) } } : {}),
        amountIn: q.amountIn,
        amountOut: fromAtomic(res.estimate.toAmount, q.to.decimals),
        minOut: fromAtomic(res.estimate.toAmountMin ?? res.estimate.toAmount, q.to.decimals),
        toAddress,
        tool: res.toolDetails?.name ?? res.tool ?? "",
        fetchedAt: stamp(now()),
      };
    },

    async signSolana(req: SignRequest): Promise<SolanaSignTx> {
      const q = req.quote;
      if (q.from.chain !== "solana" || !p.supports(q.from, q.to)) throw fail("LI.FI does not take this pair");
      const fromAddress = req.fromAddress.trim();
      const toAddress = req.toAddress.trim();
      const w = checkAddress("solana", fromAddress);
      if (!w.ok) throw fail(`wallet address: ${w.reason}`);
      const t = checkAddress(q.to.chain, toAddress);
      if (!t.ok) throw fail(`payout address: ${t.reason}`);
      const amount = toAtomic(q.amountIn, q.from.decimals);
      const ps = params(q.from, q.to, amount, fromAddress, toAddress);
      if (!ps || ps.get("fromToken") !== q.ref["fromToken"] || ps.get("toToken") !== q.ref["toToken"]) throw fail("the token changed. Ask for a new quote");
      const res = await get(ps, false);
      if (!res) throw fail("no route for this pair now. Ask for a new quote");
      check(res, ps, q.from, q.to);
      if (res.tool !== "near") throw fail("LI.FI picked a bridge we cannot check");
      const raw = res.transactionRequest?.data;
      if (!raw) throw fail("no transaction in the quote");
      const tx = solanaChecks(raw, fromAddress, q.from, BigInt(amount), res.transactionId);
      const seen = Number(q.amountOut);
      const live = Number(fromAtomic(res.estimate.toAmount, q.to.decimals));
      if (seen > 0 && ((seen - live) / seen) * 100 > LIFI_MAX_DRIFT_PCT) throw fail("the price moved. Ask for a new quote");
      const near = await nearPays(tx.deposit, tx.depositAmount, q, fromAddress, toAddress);
      return {
        provider: "lifi",
        kind: "solana",
        from: fromAddress,
        transaction: raw,
        depositAddress: tx.deposit,
        amountIn: q.amountIn,
        amountOut: near.amountOut,
        minOut: near.minOut,
        toAddress,
        tool: res.toolDetails?.name ?? res.tool ?? "",
        fetchedAt: stamp(now()),
      };
    },

    async signStatus(txHash: string, fromChain: Chain): Promise<SignStatus> {
      const chain = LIFI_CHAIN[fromChain];
      if (!chain || !SOURCES.includes(fromChain)) throw fail("unknown chain");
      if (fromChain === "solana" ? !isSolanaSig(txHash) : !/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw fail("bad transaction hash");
      const r = await getJson<{ status?: string; substatus?: string; code?: number; receiving?: { txHash?: string; amount?: string; token?: LifiToken }; lifiExplorerLink?: string }>(
        `${LIFI_BASE}/status?${new URLSearchParams({ txHash, fromChain: String(chain) })}`, { headers, queue: false });
      // 404 with code 1003: LI.FI has not seen the transaction yet.
      if (r.status === 404) return { status: "confirming", providerStatus: "NOT_FOUND" };
      if (r.status !== 200 || typeof r.body?.status !== "string") throw fail(`status ${r.status}`, r.status);
      const b = r.body;
      const got = b.receiving?.amount && b.receiving.token && /^\d+$/.test(b.receiving.amount) && b.receiving.amount !== "0" ? fromAtomic(b.receiving.amount, b.receiving.token.decimals) : undefined;
      return {
        status: lifiStatus(b.status!, b.substatus),
        providerStatus: b.substatus ? `${b.status}/${b.substatus}` : b.status!,
        ...(got ? { amountOut: got } : {}),
        ...(got && /^[A-Za-z0-9.$_-]{1,16}$/.test(b.receiving!.token!.symbol ?? "") ? { amountSymbol: b.receiving!.token!.symbol } : {}),
        ...(b.receiving?.txHash ? { payoutTxId: b.receiving.txHash } : {}),
        ...(b.lifiExplorerLink && /^https:\/\/scan\.li\.fi\//.test(b.lifiExplorerLink) ? { trackUrl: b.lifiExplorerLink } : {}),
      };
    },
  };
  return p;
}
