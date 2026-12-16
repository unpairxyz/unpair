import type { Asset, NetworkFees, Pick, Priority, Profile, ReferencePrice, Term, Tier } from "@unpair/core";

export type { Term };

/** The coin between the 2 parts, or between the 2 companies: Monero or Zcash. */
export type Middle = "xmr" | "zec";

/** Same origin in production (the API is served under /v1 of the page host); VITE_API_URL for local runs. */
export const API = ((import.meta.env["VITE_API_URL"] as string | undefined) ?? "").replace(/\/$/, "");

export interface PublicQuote {
  routeId: string;
  provider: "houdini" | "changenow" | "eigenwallet" | "exolix" | "godex" | "trocador" | "nanswap" | "wizardswap" | "oneclick" | "beluga" | "relay" | "lifi";
  via?: string;
  from: Asset;
  to: Asset;
  amountIn: string;
  amountOut: string;
  etaMinutes: number | null;
  minIn?: string;
  maxIn?: string;
  provenMaxIn?: string;
  /** How far maxIn is backed, for example "Stated by the maker, not proven." */
  capacity?: string;
  sourceEndpoint: string;
  fetchedAt: string;
  validUntil?: string;
  rateType: "fixed" | "float";
  notes: string[];
  costPct?: number;
  trust?: number;
  privacy?: number;
  ourFee: number;
  ourIncome: string;
  whoSees: string[];
  split: boolean;
  tier: Tier;
  factsStale: boolean;
  factsReadAt: string;
  factsSources: { about: string; url: string; readAt: string }[];
  badges: string[];
  quarantine?: string;
  pick?: boolean;
  /** False when the company does not take orders from us now. `orderNote` says so in plain words. */
  orderable?: false;
  orderNote?: string;
  execution: "here" | "external" | "sign";
  accepted: string[];
  terms: Term[];
  url?: string;
  /** An eigenwallet maker's multiaddr. Not a web link. */
  peer?: string;
  /** What the eigenwallet app's offer list shows for this maker: peer ID, price in BTC per XMR, and its limits in BTC. */
  maker?: AppMaker;
  /** Network fees the user pays, already out of amountOut. */
  networkFees?: NetworkFees;
  /** For a route signed in a phone wallet: the EVM chain id the wallet signs on. */
  signChainId?: number;
}

export interface PublicRouteLeg {
  routeId: string;
  provider: PublicQuote["provider"];
  name: string;
  via?: string;
  from: string;
  to: string;
  amountIn: string;
  amountOut: string;
  etaMinutes: number | null;
  sourceEndpoint: string;
  fetchedAt: string;
  validUntil?: string;
  rateType: "fixed" | "float";
  costPct?: number;
  tier?: Tier;
  quarantine?: string;
  custody: "none" | "transit" | "full";
  holder: string;
  userHeld: boolean;
  networkFee?: string;
  networkFees?: NetworkFees;
  deferred?: boolean;
  ourIncome: string;
  factsReadAt: string;
  factsSources: { about: string; url: string; readAt: string }[];
  termsUrl: string;
  notes: string[];
  accepted: string[];
  terms: Term[];
}

export interface PublicRoute {
  routeId: string;
  kind: "R1" | "R2" | "R3" | "R4" | "R5" | "R6" | "R7" | "R8" | "R9" | "R10" | "SP";
  name: string;
  from: Asset;
  to: Asset;
  amountIn: string;
  amountOut: string;
  legs: PublicRouteLeg[];
  etaMinutes: number | null;
  operators: string[];
  splitKnowledge: boolean;
  seesBoth: string[];
  whoSees: string[];
  legal: "L0" | "L1";
  steps: { kind: "send" | "swap" | "hold" | "receive" | "app"; who: string; asset: string; amount?: string; text: string }[];
  /** The user holds the coins between steps. No wait time and no amount: those are the user's own choice. */
  waitLadder?: { afterLeg: number; asset: string; note: string };
  orderable: boolean;
  /** Asset ids of the addresses an order asks for. */
  needs?: {
    payout: string; refunds: string[]; holds: string[]; shieldedPayout?: true; shieldedRefunds?: string[];
    /** Refunds the user may leave empty (the middle coin of a route at 2 companies). */
    optionalRefunds?: string[];
    /** Zcash addresses that must be transparent (t1 or t3): the company that pays them is not known to pay a shielded one. */
    transparentPayout?: true; transparentHolds?: string[]; transparentRefunds?: string[];
  };
  notes: string[];
  costPct?: number;
  ourFee: number;
  ourIncome: string;
  tier: Tier;
  factsStale: boolean;
  badges: string[];
  quarantine?: string;
  /** Set when a company on the route does not take orders from us now. `orderable` is then false. */
  orderNote?: string;
  pick?: boolean;
  part?: { index: number; of: number };
  /** Set by the page on a route kept from the person's own last ask (see kept.ts): the answer it came from, for its order. */
  quoteSet?: string;
  /** Set by the page on a kept route: when its price was read. */
  keptAt?: string;
}

export interface SplitPlanView {
  slices: PublicRoute[];
  amountIn: string;
  amountOut: string;
  kept: string;
  bendPoints: number;
  againstRouteId: string;
  note: string;
}

export type ReferenceDetail = { method: string; at: string | null; prices: Partial<Record<Asset["reference"], ReferencePrice | null>> };

export interface QuotesResponse {
  from: string;
  to: string;
  amount: string;
  priority: Priority;
  profile: Profile;
  /** "parts": Swap in 2 parts, with XMR or ZEC in the user's own wallet between the parts. */
  mode: "now" | "parts";
  /** Swap in 2 parts: the middle coin used, and the middle coins that have a route at 2 different companies. */
  middle?: Middle;
  middles?: Middle[];
  /** Swap in 2 parts: the middle coin the request asked for. `middle` can differ when only the other has a route at 2 companies. */
  middleAsked?: Middle;
  pick: Pick | null;
  /**
   * The two picks behind the "Use 2 unrelated companies" switch, and where it starts. Null for Swap in 2 parts.
   * `why`: the switch starts off because the swap is small, or both sides are stablecoins.
   */
  picks: { split: Pick | null; cheapest: Pick | null; splitOn: boolean; why?: "small" | "stable" } | null;
  feePolicy: FeePolicy;
  reference: Partial<Record<Asset["reference"], number | null>>;
  referenceDetail: ReferenceDetail;
  quotes: PublicQuote[];
  /** Every route, one-step ones included, ranked. */
  routes: PublicRoute[];
  splitPlan: SplitPlanView | null;
  failures: { provider: string; message: string }[];
  quoteSet: string;
}

export interface OrderView {
  provider: string;
  via?: string;
  providerOrderId: string;
  status: "waiting_deposit" | "confirming" | "exchanging" | "done" | "expired" | "failed" | "refunded" | "action_required";
  providerStatus: string;
  depositAddress: string;
  depositMemo?: string;
  amountIn: string;
  expectedOut: string;
  actualOut?: string;
  /** Where `actualOut` came from, when not the company: the payout on the blockchain, or what the user said. */
  paidFrom?: "chain" | "user";
  /** The deposit the company says it received, when it reports one. */
  receivedIn?: string;
  payoutAddress: string;
  expiresAt?: string;
  depositTxId?: string;
  payoutTxId?: string;
  trackUrl?: string;
  /** The company's PGP signed letter for this order (Beluga), as the text of an .asc file. */
  letter?: string;
}

export interface OrderResponse {
  id: string;
  /** The sealed order. The server keeps no copy: the browser holds it and sends it back. */
  token: string;
  from: string;
  to: string;
  routeId: string;
  updatedAt: number;
  order: OrderView;
  /** The quote the order was made from, sealed in the token. Absent on an order made before it was kept. */
  quoted?: QuotedView;
}

/** The quote an order or step was made from. A status read never changes it. */
export interface QuotedView { amountIn: string; amountOut: string; rateType: "fixed" | "float" }

export type RouteStatus = OrderView["status"] | "waiting_you";

export interface RouteOrderView {
  id: string;
  /** The sealed route order. The server keeps no copy: the browser holds it and sends it back. */
  token: string;
  /** When the route order was made, in ms. */
  createdAt: number;
  updatedAt: number;
  routeId: string;
  kind: PublicRoute["kind"];
  name: string;
  from: string;
  to: string;
  amountIn: string;
  amountOut: string;
  status: RouteStatus;
  /** 1-based step the route is at; null when done. */
  step: number | null;
  steps: number;
  legs: { index: number; segment: number; provider: string; name: string; from: string; to: string; amountIn: string; amountOut: string; payTo: "user" | "held" | "next"; mode?: string; order: OrderView | null; quoted?: QuotedView }[];
  deposit: { step: number; asset: string; address: string; amount: string; memo?: string; minIn?: string; expiresAt?: string } | null;
  next: { step: number; ready: boolean; amount?: string } | null;
  /**
   * While the coins wait in the user's wallet: the amount, and the USD price of one coin when we first saw them there
   * (`at`), and now. `sure`: we read the order shortly before, so "when it arrived" is true.
   */
  held?: { asset: string; amount?: string; at: string; sure: boolean; thenUsd: number | null; nowUsd: number | null } | null;
  receipt: string[];
  planned: string[];
  notes: string[];
}

/** Addresses changed on resume. */
export interface AddressChange { payoutAddress?: string; payoutMemo?: string; refunds?: Record<string, string>; holds?: Record<string, string> }

export interface RouteOrderBody {
  quoteSet: string;
  routeId: string;
  payoutAddress: string;
  payoutMemo?: string;
  /** The same key twice within 10 minutes makes one order only. */
  idempotencyKey?: string;
  refunds: Record<string, string>;
  holds: Record<string, string>;
}

export interface ProviderFacts {
  name: string;
  /** aggregator, instant_exchange, orderbook_bridge or atomic_swap. */
  kind?: string;
  custody: "none" | "transit" | "full";
  holders: string[];
  kyc: number;
  termsUrl: string;
  execution: "here" | "external" | "sign";
  /** What happens to the coins when a swap fails, in the facts' own words. */
  refundNote?: string;
}

export interface FeePolicy {
  ourFeePct: number;
  zeroUntil: string;
  maxAfterPct: number;
  text: string;
}

export interface ConfigResponse {
  providers: string[];
  facts: Record<string, ProviderFacts>;
  geofence: string[];
  profiles: Profile[];
  defaultProfile: Profile;
  feePolicy: FeePolicy;
  /** Our maker board is on. Without it, the Makers sheet has nothing to show. */
  makers?: boolean;
  /** Routes at 2 exchanges (R7) are on. */
  joinedSplit?: boolean;
}

/** An eigenwallet maker as the app's offer list shows it. */
export interface AppMaker { peerId: string; rate?: string; minBtc?: string; maxBtc?: string }

/** One eigenwallet maker as our board sees it. No address and no reserve proof. */
export interface MakerView {
  peer: string;
  version: string | null;
  /** Runs a version without known fixes. */
  old: boolean;
  online: boolean;
  network: "clearnet" | "onion" | "both";
  /** BTC per XMR. */
  price: string | null;
  /** Positive: the maker asks more than the market. */
  vsMarketPct: number | null;
  minBtc: string | null;
  maxBtc: string | null;
  checkedMaxBtc: string | null;
  reserve: { checked: boolean; state: string; amount: string | null; coversMax: boolean | null };
  sharedWallet: { id: string; makers: number } | null;
  uptime24h: number | null;
  uptime7d: number | null;
  latencyMs: number | null;
  refund: { kind: string; depositPct: number | null } | null;
  change24hPct: number | null;
  lastQuoteAt: string | null;
}

export type MakersResponse =
  | { enabled: false; makers: []; summary: null }
  | {
    enabled: true;
    updatedAt: string;
    /** Time between board rounds, in seconds. Null when the board did not say. */
    intervalSecs: number | null;
    tor: boolean;
    proofNodes: number;
    market: string | null;
    summary: { listed: number; online: number; selling: number; verified: number; operators: number; onionOnly: number; statedMaxBtc: string; checkedMaxBtc: string; medianPrice: string | null };
    makers: MakerView[];
  };

/**
 * The page waits this long for prices, then stops and says so. The server answers in about 15 s at most, and in about
 * 12 s for Swap in 2 parts.
 */
export const QUOTES_TIME_LIMIT_MS = 25_000;
export const SLOW_QUOTES = `The prices took more than ${QUOTES_TIME_LIMIT_MS / 1000} s. No price is shown. Try again.`;

/** Run `go` with a signal that stops it after `ms`. Past the limit it fails with `message`. */
export async function withTimeLimit<T>(ms: number, go: (signal: AbortSignal) => Promise<T>, message: string): Promise<T> {
  const ctl = new AbortController();
  let late = false;
  const t = setTimeout(() => { late = true; ctl.abort(); }, ms);
  try {
    // A fetch that does not stop on the signal still loses the race.
    return await Promise.race([
      go(ctl.signal),
      new Promise<never>((_, no) => ctl.signal.addEventListener("abort", () => no(new Error(message)), { once: true })),
    ]);
  } catch (e) {
    throw late ? new Error(message) : e;
  } finally {
    clearTimeout(t);
  }
}

/**
 * A GET that public/preload.js started while the page's code loaded, for the same path, at most 10 s ago.
 * Each one is used once. Only for the API on this host.
 */
export function preloaded(path: string, now = Date.now(), w: { __unpairPre?: Record<string, { at: number; p: Promise<Response> }> } = (typeof window === "undefined" ? {} : window) as never): Promise<Response> | undefined {
  const m = w.__unpairPre;
  const hit = m?.[path];
  if (!hit) return undefined;
  delete m![path];
  return API === "" && now - hit.at < 10_000 ? hit.p : undefined;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await ((!init?.method && preloaded(path)) || fetch(`${API}${path}`, {
    ...init,
    headers: { accept: "application/json", ...(init?.headers ?? {}) },
  }));
  const body = (await r.json().catch(() => ({}))) as T & { error?: string; created?: unknown; field?: unknown; value?: unknown };
  // A failed route order lists the orders that exist anyway. `answered`: our server sent this error itself. A proxy
  // in front of it (a time-out page, for example) can answer while our server still makes the order.
  // `field`: the address field the error is about ("payout", "refund:btc", "hold:zec", "memo"); `value`: the address
  // there now, on a resume.
  if (!r.ok) throw failure(r.status, body, r.headers);
  return body;
}

/** The error for an answer that is not ok. A 429 gets the plain message from `tooMany`, with the wait the answer asks for. */
export function failure(status: number, body: { error?: string; created?: unknown; field?: unknown; value?: unknown }, headers: Headers, now = Date.now()): Error & ServerFailure {
  if (status === 429) {
    // The edge in front of our server sends no JSON. No order was made either way.
    const retryAfterMs = retryAfterOf(headers.get("retry-after"), now);
    return Object.assign(new Error(tooMany(retryAfterMs)), { status, answered: true }, retryAfterMs !== undefined ? { retryAfterMs } : {});
  }
  return Object.assign(new Error(body.error ?? `The server answered ${status}.`), { status, answered: typeof body.error === "string" },
    Array.isArray(body.created) ? { created: body.created } : {},
    typeof body.field === "string" ? { field: body.field } : {},
    typeof body.value === "string" ? { value: body.value } : {});
}

/** What a failed call adds to its Error. `retryAfterMs`: only on a 429 with a Retry-After header. */
export interface ServerFailure {
  status: number;
  answered: boolean;
  created?: unknown[];
  field?: string;
  value?: string;
  retryAfterMs?: number;
}

/** A Retry-After header in ms: seconds, or an HTTP date. Undefined when there is none or it does not parse. At most 10 minutes. */
export function retryAfterOf(v: string | null, now = Date.now()): number | undefined {
  if (!v) return undefined;
  const t = v.trim();
  const ms = /^\d+$/.test(t) ? Number(t) * 1000 : Date.parse(t) - now;
  return Number.isFinite(ms) ? Math.min(Math.max(0, ms), 600_000) : undefined;
}

/** The message for any 429, from the edge or from our server. */
export function tooMany(retryAfterMs?: number): string {
  const s = retryAfterMs === undefined ? 0 : Math.ceil(retryAfterMs / 1000);
  return `Too many requests came from your network. ${s > 0 ? `Wait ${s} s` : "Wait a few seconds"} and try again. On a shared network (Tor, VPN or mobile data), you can get to this limit sooner.`;
}

const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** A transaction for the user's phone wallet to sign, after the server checked it. Amounts in base units. */
export type SignTx = EvmSignTx | SolanaSignTx;

/** A contract call on an EVM chain. */
export interface EvmSignTx {
  provider: "lifi";
  kind: "evm";
  chainId: number;
  from: string;
  to: string;
  data: string;
  value: string;
  gas?: string;
  /** `resetFirst`: the token needs approve(0) before a new approval. */
  approval?: { token: string; spender: string; amount: string; resetFirst?: boolean };
  amountIn: string;
  amountOut: string;
  minOut: string;
  toAddress: string;
  tool: string;
  fetchedAt: string;
}

/** A whole Solana transaction, base64 and not signed. The wallet signs and sends it. Amounts are decimal strings. */
export interface SolanaSignTx {
  provider: "lifi";
  kind: "solana";
  from: string;
  transaction: string;
  /** The NEAR Intents deposit address. The server checked that it pays `toAddress`. */
  depositAddress: string;
  amountIn: string;
  amountOut: string;
  minOut: string;
  toAddress: string;
  tool: string;
  fetchedAt: string;
}

export interface SignStatusView {
  status: OrderView["status"];
  providerStatus: string;
  amountOut?: string;
  /** The token of `amountOut`. After a refund or a partial transfer it is not the token you asked for. */
  amountSymbol?: string;
  payoutTxId?: string;
  trackUrl?: string;
}

/** Which companies take orders from us now, as the server knows it at `at`. */
export interface OrderableResponse { at: string; providers: Partial<Record<PublicQuote["provider"], { taking: boolean; note?: string }>> }

/** The order check before the address form may take this long. After that the form opens as before. */
export const ORDERABLE_TIME_LIMIT_MS = 4_000;

/** The path of a price ask. */
export function quotesPath(from: string, to: string, amount: string, priority: Priority, mode: "now" | "parts", middle?: Middle, auto = false): string {
  return `/v1/quotes?${new URLSearchParams({ from, to, amount, priority, ...(mode === "parts" ? { mode, ...(middle ? { middle } : {}) } : {}), ...(auto ? { auto: "1" } : {}) })}`;
}

export const api = {
  /** Just before the address form: do these companies take orders from us now? */
  orderable: (providers: string[]) =>
    withTimeLimit(ORDERABLE_TIME_LIMIT_MS, (signal) => call<OrderableResponse>(`/v1/orderable?${new URLSearchParams({ providers: providers.join(",") })}`, { signal }), "The order check took too long."),
  config: () => call<ConfigResponse>("/v1/config"),
  makers: () => call<MakersResponse>("/v1/makers"),
  assets: () => call<{ assets: Asset[] }>("/v1/assets"),
  /**
   * Fails with SLOW_QUOTES after QUOTES_TIME_LIMIT_MS. `auto`: the page asks on its own, not the person (a timer, a
   * retry, back on the tab). The server then skips the companies that want only real demand (Trocador).
   */
  quotes: (from: string, to: string, amount: string, priority: Priority, mode: "now" | "parts", middle?: Middle, auto = false) =>
    withTimeLimit(QUOTES_TIME_LIMIT_MS, (signal) =>
      call<QuotesResponse>(quotesPath(from, to, amount, priority, mode, middle, auto), { signal }), SLOW_QUOTES),
  createOrder: (body: { quoteSet: string; routeId: string; payoutAddress: string; refundAddress?: string; payoutMemo?: string; idempotencyKey?: string }) =>
    call<OrderResponse & { accepted: string[] }>("/v1/orders", post(body)),
  /** The token goes in the body, never in a URL, so it is not in any server log. */
  order: (token: string) => call<OrderResponse>("/v1/orders/status", post({ token })),
  signTx: (body: { quoteSet: string; routeId: string; fromAddress: string; payoutAddress: string }) =>
    call<{ tx: SignTx; fromAsset: string; toAsset: string }>("/v1/sign/lifi", post(body)),
  /** POST, so the transaction hash is in no URL and in no server log. */
  signStatus: (txHash: string, from: string) => call<SignStatusView>("/v1/sign/status", post({ txHash, from })),
  createRoute: (body: RouteOrderBody) => call<RouteOrderView & { accepted: string[] }>("/v1/routes", post(body)),
  route: (token: string) => call<RouteOrderView>("/v1/routes/status", post({ token })),
  /** What the user says arrived, for a finished order with no known amount. The answer has the new token. */
  reportPaid: <T extends OrderResponse | RouteOrderView>(token: string, amount: string) => call<T>("/v1/orders/paid", post({ token, amount })),
  /** `more`: the user said yes to an amount over what the step before sent. */
  /** `change`: an address the user changed after the server refused it. Keys of `refunds` and `holds` are asset ids. */
  resumeRoute: (token: string, amount?: string, more = false, change?: AddressChange) =>
    call<RouteOrderView>("/v1/routes/resume", post({ token, ...(amount ? { amount } : {}), ...(more ? { more } : {}), ...(change ?? {}) })),
};
