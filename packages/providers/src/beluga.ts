import { FACTS, ratesOf, type Quote, type Reference } from "@unpair/core";
import { BudgetError, QuoteCache } from "./cache.js";
import { referencePrices } from "./reference.js";
import { ProviderError, endpoint, getJson, probeGet, stamp, trim, type Order, type OrderRequest, type OrderStatus, type Provider, type QuoteRequest } from "./types.js";

const BASE = "https://beluga.to/api";
const STATUS = `${BASE}/exchange/status`;
/** The partner API. Every call carries the gate and the key headers. */
export const BELUGA_PARTNER = `${BASE}/partner`;
/** The documented link to the Exchange tab. Beluga documents no link that fills in a pair. */
const LINK = "https://beluga.to/#exchange";

/** Beluga's id for each asset the app has, and the name its coin menu shows. */
const COINS: Record<string, { id: string; name: string }> = {
  xmr: { id: "XMR", name: "XMR" }, btc: { id: "BTC", name: "BTC" }, eth: { id: "ETH", name: "ETH" }, sol: { id: "SOL", name: "SOL" },
  "usdc-eth": { id: "USDC", name: "USDC" }, "usdt-eth": { id: "USDT", name: "USDT" },
  "usdc-arb": { id: "USDC_ARB", name: "USDC · Arbitrum" }, "usdc-sol": { id: "USDC_SOL", name: "USDC · Solana" }, "usdt-sol": { id: "USDT_SOL", name: "USDT · Solana" },
};

/**
 * The partner API's codes: the network is part of the code. With a key Beluga takes every pair of these: BTC, ETH,
 * SOL and XMR with each other and with every stablecoin, both ways, and stablecoin to stablecoin.
 * USDT_ARB is USDT0 on Arbitrum One, the contract of our usdt-arb.
 */
const PARTNER_COINS: Record<string, string> = {
  xmr: "XMR", btc: "BTC", eth: "ETH", sol: "SOL",
  "usdc-eth": "USDC_ETH", "usdt-eth": "USDT_ETH", "dai-eth": "DAI_ETH", "usdc-arb": "USDC_ARB", "usdt-arb": "USDT_ARB", "usdc-sol": "USDC_SOL", "usdt-sol": "USDT_SOL",
};

/**
 * Beluga's newsletter (2026-12-11): the Ethereum stablecoins are USDC_ETH, USDT_ETH and DAI_ETH. Its answers still
 * name them USDC, USDT and DAI (pair "USDC>XMR", paused "USDC>XMR"), so a pair is compared with both names as one.
 */
const OLD_NAME: Readonly<Record<string, string>> = { USDC_ETH: "USDC", USDT_ETH: "USDT", DAI_ETH: "DAI" };
export const belugaCode = (c: string): string => OLD_NAME[c] ?? c;
export const samePair = (got: string, from: string, to: string): boolean => {
  const [a, b] = got.split(">");
  return a !== undefined && b !== undefined && belugaCode(a) === belugaCode(from) && belugaCode(b) === belugaCode(to);
};

/** Beluga's partner key: both halves are needed. */
export interface BelugaKeys { gate: string; key: string }

/** Our own limits: a new service with an unknown operator. */
export const BELUGA_CAP_USD = 10_000;
/** The most of its unlocked XMR one order may use. */
export const BELUGA_VAULT_SHARE = 0.05;
const PROOF_MAX_AGE_MS = 15 * 60_000;
const QUOTE_MAX_AGE_MS = 60_000;
const CLOCK_SKEW_MS = 60_000;
const TIMEOUT_MS = 8_000;
/** Beluga allows 120 requests a minute (300 with a partner key). These budgets together use at most 72 (162 with a key). */
const QUOTES_PER_MINUTE = 60;
const PARTNER_QUOTES_PER_MINUTE = 150;
const STATUS_PER_MINUTE = 12;

const NEW_SERVICE = "New service since November 2026. Operator not named. Holds your coins for minutes.";

interface BQuote { from?: unknown; to?: unknown; amount?: unknown; limits?: { min?: unknown; max?: unknown }; ours?: { out?: unknown; feePct?: unknown }; at?: unknown }
interface PQuote { pair?: unknown; from?: unknown; to?: unknown; rate?: unknown; feePct?: unknown; partnerFeePct?: unknown; totalFeePct?: unknown; amount?: unknown; expectedOut?: unknown; min?: unknown; max?: unknown; paused?: unknown }
/**
 * A partner order. The docs name id, pair, state, feePct, depositAddress, expiresAt, clientRef, letter, amountIn,
 * inTx, amountOut and outTx. depositTxids, outTxid and outAmount are the names beluga.to's own order page reads.
 */
interface POrder {
  id?: string; pair?: string; state?: string; from?: string; to?: string; amount?: number | string; expectedOut?: number | string; depositAddress?: string; payoutAddress?: string;
  expiresAt?: string; clientRef?: string; depositAmount?: number | string; depositTxids?: string[]; outTxid?: string; outAmount?: number | string;
  /** The names in Beluga's integrator docs (2026-12-10): inTx is comma-separated, amountIn is what arrived. */
  inTx?: string; amountIn?: number | string; outTx?: string; amountOut?: number | string; updatedAt?: string;
  letter?: { ready?: boolean; asc?: unknown }; error?: string;
}
interface BStatus { network?: unknown; pausedPairs?: unknown; vault?: { unlocked?: unknown; at?: unknown }; proof?: { taken_at?: unknown } }

const fail = (m: string, status?: number): ProviderError => new ProviderError("beluga", m, status);

/**
 * Beluga's edge sometimes answers 401 "missing or unknown X-Beluga-Key" for a key that works on the next call
 * (seen live on 2026-12-10: about half the calls, on every endpoint). A 401 makes nothing, and an order create
 * carries its clientRef, so asking again is safe. Up to 3 more tries, 400 ms apart.
 */
export const KEY_RETRIES = 3;
const keyBlip = (r: { status: number; body: unknown }): boolean =>
  r.status === 401 && /unknown X-Beluga-Key/i.test(String((r.body as { error?: unknown } | null)?.error ?? ""));
export async function belugaJson<T>(url: string, init: Parameters<typeof getJson>[1], wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms))): Promise<{ status: number; body: T }> {
  let r = await getJson<T>(url, init);
  for (let i = 0; i < KEY_RETRIES && keyBlip(r); i++) {
    await wait(400);
    r = await getJson<T>(url, init);
  }
  return r;
}

/** A cached GET to Beluga. A 429 stops every cache for a minute. */
function reader(caches: { block(seconds: number): void }[], headers: Record<string, string>) {
  return async function read<T>(cache: QuoteCache<T>, url: string): Promise<{ at: number; value: T }> {
    try {
      return await cache.get(url, async () => {
        const r = await belugaJson<T & { error?: string }>(url, { timeoutMs: TIMEOUT_MS, headers: { accept: "application/json", ...headers } });
        if (r.status === 429) for (const c of caches) c.block(60);
        if (r.status === 400) throw fail(typeof r.body?.error === "string" ? r.body.error.slice(0, 120) : "it does not take this amount", 400);
        if (r.status === 503) throw fail("its price sources disagree now", 503);
        if (r.status !== 200 || !r.body || typeof r.body !== "object") throw fail(`no answer (${r.status})`, r.status);
        return r.body;
      });
    } catch (e) {
      if (e instanceof BudgetError) throw fail(e.message, 429);
      if (e instanceof ProviderError) throw e;
      throw fail("no answer");
    }
  };
}

/** True when an ISO time is not older than `maxAge` and not in the future. */
function recent(at: unknown, maxAge: number, now: number): boolean {
  if (typeof at !== "string") return false;
  const age = now - Date.parse(at);
  return age <= maxAge && age >= -CLOCK_SKEW_MS;
}

/** Throws when Beluga's status does not clearly say the pair is open, or the proof is old. Returns the unlocked XMR. */
export function checkStatus(s: BStatus | null, from: string, to: string, now: number): number {
  const paused = s?.pausedPairs;
  // An entry looks like "XMR>BTC". Anything we cannot read counts as paused.
  if (s?.network !== "mainnet" || !Array.isArray(paused) || !paused.every((p) => typeof p === "string" && /^[A-Z0-9_]+>[A-Z0-9_]+$/.test(p))) throw fail("its status is not clear, so we do not quote it");
  if (paused.some((p) => samePair(p, from, to))) throw fail("this pair is paused there");
  if (!recent(s.proof?.taken_at, PROOF_MAX_AGE_MS, now) || !recent(s.vault?.at, PROOF_MAX_AGE_MS, now)) throw fail("its reserve proof is older than 15 minutes");
  const unlocked = s.vault?.unlocked;
  if (typeof unlocked !== "number" || !(unlocked > 0) || !Number.isFinite(unlocked)) throw fail("its vault size is not known");
  return unlocked;
}

const positive = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/**
 * Beluga (beluga.to). Without a partner key: priced through its keyless quote API, and orders are made on its own
 * site. Only its limits, its own price and the time are read; the prices of other services in its answer are left
 * out. With a partner key (gate and key): only the partner API, and orders are made here, with no partner fee.
 */
export function beluga(reference: () => Promise<Reference> = referencePrices, now: () => number = Date.now, keys?: BelugaKeys): Provider {
  const partner = keys?.gate && keys.key ? keys : undefined;
  if (partner) return belugaPartner(partner, reference, now);
  const quotes = new QuoteCache<BQuote>(15_000, QUOTES_PER_MINUTE, now, 60_000);
  const statuses = new QuoteCache<BStatus>(30_000, STATUS_PER_MINUTE, now, 60_000);
  const read = reader([quotes, statuses], {});
  return {
    id: "beluga",
    facts: FACTS.beluga,
    supports: (from, to) => from.id !== to.id && from.id in COINS && to.id in COINS && (from.id === "xmr" || to.id === "xmr"),
    async quote(req: QuoteRequest): Promise<Quote[]> {
      const f = COINS[req.from.id];
      const t = COINS[req.to.id];
      const amount = Number(req.amountIn);
      if (!f || !t || !positive(amount)) return [];
      const rates = ratesOf(await reference().catch(() => undefined));
      const usd = rates[req.from.reference];
      if (!positive(usd)) throw fail("no market price to check our size limit");
      if (amount * usd > BELUGA_CAP_USD) throw fail("we show it only up to 10,000 USD: it is a new service");

      const status = await read(statuses, STATUS);
      const unlocked = checkStatus(status.value, f.id, t.id, now());
      const url = `${BASE}/quote?${new URLSearchParams({ from: f.id, to: t.id, amount: trim(amount) })}`;
      const got = await read(quotes, url);
      const b = got.value;
      const out = b.ours?.out;
      const min = b.limits?.min;
      const max = b.limits?.max;
      if (!positive(out) || !positive(min) || !positive(max)) throw fail("its answer has no price");
      if (b.from !== f.id || b.to !== t.id || typeof b.amount !== "number" || Math.abs(b.amount - amount) > amount * 1e-9) throw fail("its answer is for another order");
      if (!recent(b.at, QUOTE_MAX_AGE_MS, now())) throw fail("its price is too old");
      if (amount < min) throw fail(`the smallest amount is ${trim(min)} ${req.from.symbol}`);
      if (amount > max) throw fail(`the largest amount is ${trim(max)} ${req.from.symbol}`);
      const xmr = req.from.id === "xmr" ? amount : out;
      if (xmr > unlocked * BELUGA_VAULT_SHARE) throw fail("this is too large for the coins it holds now");

      const feePct = b.ours?.feePct;
      const fee = typeof feePct === "number" && Number.isFinite(feePct) && feePct >= 0 ? [feePct > 0 ? `Beluga's fee of ${feePct}% is inside this price.` : "Beluga takes no fee on this pair now."] : [];
      return [{
        routeId: "beluga",
        provider: "beluga",
        from: req.from,
        to: req.to,
        amountIn: req.amountIn,
        amountOut: trim(out),
        // Beluga gives its wait for the deposit, not the whole time.
        etaMinutes: null,
        minIn: trim(min),
        maxIn: trim(Math.floor(Math.min(max, BELUGA_CAP_USD / usd) * 1e8) / 1e8),
        capacity: "Our limit for this service: 10,000 USD.",
        sourceEndpoint: endpoint("GET", url),
        fetchedAt: stamp(got.at),
        rateType: "float",
        legs: [
          { operator: "Beluga", backend: "beluga", seesInput: true, seesOutput: true, sees: "both addresses, the amounts and the time, and your IP address, because you open its site" },
          { operator: "Hyperliquid and the bridges Beluga uses", backend: "hyperliquid", seesInput: true, seesOutput: true, sees: "the amounts, and addresses that can be linked to the trade" },
        ],
        ref: { url: LINK },
        facts: FACTS.beluga,
        notes: [NEW_SERVICE, ...fee, "We show it only up to 10,000 USD.", `On beluga.to, choose ${f.name} to ${t.name} and type the amount.`],
      }];
    },
  };
}

/** Fee words from Beluga's own fee percentage. Empty when it gives none we can read. */
function feeNote(feePct: unknown): string[] {
  return typeof feePct === "number" && Number.isFinite(feePct) && feePct >= 0 ? [feePct > 0 ? `Beluga's fee of ${feePct}% is inside this price.` : "Beluga takes no fee on this pair now."] : [];
}

/** How long a new order may take to get its deposit address, and how often it is read meanwhile. */
const ADDRESS_WAIT_MS = 25_000;
const ADDRESS_POLL_MS = 2_500;

/** The order reference Beluga takes: 1 to 64 of A-Z a-z 0-9 _ . : - */
const CLIENT_REF = /^[A-Za-z0-9_.:-]{1,64}$/;

/** Beluga's partner API: quotes, orders and order status, with the gate and key headers on every call. */
function belugaPartner(keys: BelugaKeys, reference: () => Promise<Reference>, now: () => number): Provider {
  const auth = { "X-Beluga-Gate": keys.gate, "X-Beluga-Key": keys.key };
  const quotes = new QuoteCache<PQuote>(15_000, PARTNER_QUOTES_PER_MINUTE, now, 60_000);
  const statuses = new QuoteCache<BStatus>(30_000, STATUS_PER_MINUTE, now, 60_000);
  const read = reader([quotes, statuses], auth);
  const facts = { ...FACTS.beluga, execution: "here" as const, directConnection: false, dataToProvider: ["addresses" as const, "amounts" as const] };

  const getOrder = async (id: string): Promise<POrder> => {
    const r = await belugaJson<POrder>(`${BELUGA_PARTNER}/exchange/${encodeURIComponent(id)}`, { headers: { accept: "application/json", ...auth }, queue: false });
    if (r.status !== 200 || typeof r.body !== "object" || !r.body?.id) throw refused("exchange", r.status, r.body);
    return r.body;
  };

  const p: Provider = {
    id: "beluga",
    facts,
    supports: (from, to) => from.id !== to.id && from.id in PARTNER_COINS && to.id in PARTNER_COINS,
    async quote(req: QuoteRequest): Promise<Quote[]> {
      const f = PARTNER_COINS[req.from.id];
      const t = PARTNER_COINS[req.to.id];
      const amount = Number(req.amountIn);
      if (!f || !t || !positive(amount)) return [];
      const rates = ratesOf(await reference().catch(() => undefined));
      const usd = rates[req.from.reference];
      if (!positive(usd)) throw fail("no market price to check our size limit");
      if (amount * usd > BELUGA_CAP_USD) throw fail("we show it only up to 10,000 USD: it is a new service");

      // The partner status: paused pairs, the vault and its proof, as on the keyless status.
      const status = await read(statuses, `${BELUGA_PARTNER}/exchange/status`);
      const unlocked = checkStatus(status.value, f, t, now());
      // partnerFeeBps=0 every time: we add no fee.
      const url = `${BELUGA_PARTNER}/exchange/quote?${new URLSearchParams({ from: f, to: t, amount: trim(amount), partnerFeeBps: "0" })}`;
      const got = await read(quotes, url);
      const b = got.value;
      if (b.paused === true) throw fail("this pair is paused there");
      const out = b.expectedOut;
      const min = b.min;
      const max = b.max;
      if (!positive(out) || !positive(min) || !positive(max)) throw fail("its answer has no price");
      if (typeof b.from !== "string" || typeof b.to !== "string" || belugaCode(b.from) !== belugaCode(f) || belugaCode(b.to) !== belugaCode(t) || typeof b.amount !== "number" || Math.abs(b.amount - amount) > amount * 1e-9) throw fail("its answer is for another order");
      if (typeof b.partnerFeePct === "number" && b.partnerFeePct > 0) throw fail("its answer has a partner fee in it");
      if (amount < min) throw fail(`the smallest amount is ${trim(min)} ${req.from.symbol}`);
      if (amount > max) throw fail(`the largest amount is ${trim(max)} ${req.from.symbol}`);
      // The vault holds XMR: it limits only an order with XMR on one side.
      const xmr = req.from.id === "xmr" ? amount : req.to.id === "xmr" ? out : 0;
      if (xmr > unlocked * BELUGA_VAULT_SHARE) throw fail("this is too large for the coins it holds now");

      return [{
        routeId: "beluga",
        provider: "beluga",
        from: req.from,
        to: req.to,
        amountIn: req.amountIn,
        amountOut: trim(out),
        etaMinutes: null,
        minIn: trim(min),
        maxIn: trim(Math.floor(Math.min(max, BELUGA_CAP_USD / usd) * 1e8) / 1e8),
        capacity: "Our limit for this service: 10,000 USD.",
        sourceEndpoint: endpoint("GET", url),
        fetchedAt: stamp(got.at),
        rateType: "float",
        legs: [
          { operator: "Beluga", backend: "beluga", seesInput: true, seesOutput: true, sees: "both addresses, the amounts and the time" },
          { operator: "Hyperliquid and the bridges Beluga uses", backend: "hyperliquid", seesInput: true, seesOutput: true, sees: "the amounts, and addresses that can be linked to the trade" },
        ],
        ref: { from: f, to: t },
        facts,
        notes: [NEW_SERVICE, ...feeNote(b.totalFeePct ?? b.feePct), "We show it only up to 10,000 USD."],
      }];
    },
    async createOrder(req: OrderRequest): Promise<Order> {
      const q = req.quote;
      const from = String(q.ref["from"] ?? PARTNER_COINS[q.from.id] ?? "");
      const to = String(q.ref["to"] ?? PARTNER_COINS[q.to.id] ?? "");
      // XMR sources take no refund address. Every other source needs one.
      const xmrIn = from === "XMR";
      if (!xmrIn && !req.refundAddress) throw new ProviderError("beluga", `A refund address for ${q.from.symbol} is needed. Use your own wallet, not an exchange account.`, undefined, "refund");
      const clientRef = req.orderRef && CLIENT_REF.test(req.orderRef) ? req.orderRef : `u-${randomHex(16)}`;
      const body: Record<string, string | number> = { from, to, amount: Number(q.amountIn), payoutAddress: req.payoutAddress, clientRef, partnerFeeBps: 0 };
      if (!xmrIn) body["refundAddress"] = req.refundAddress!;
      const r = await belugaJson<POrder>(`${BELUGA_PARTNER}/exchange`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...auth }, body: JSON.stringify(body), timeoutMs: 30_000, queue: false });
      if ((r.status !== 200 && r.status !== 201) || typeof r.body !== "object" || !r.body?.id) throw refused("exchange", r.status, r.body);
      let o = r.body;
      // The same clientRef gives back the first order: it must be this order.
      if (o.clientRef !== undefined && o.clientRef !== clientRef) throw fail("order came back with another reference");
      if (o.pair !== undefined && !samePair(o.pair, from, to)) throw fail("order came back for another pair");
      if (o.payoutAddress !== undefined && o.payoutAddress !== req.payoutAddress) throw fail("order came back with a different payout address");
      // A new order can need a few seconds for its deposit address.
      const until = Date.now() + ADDRESS_WAIT_MS;
      while (!o.depositAddress && Date.now() < until) {
        await new Promise((ok) => setTimeout(ok, ADDRESS_POLL_MS));
        o = await getOrder(o.id!).catch(() => o);
      }
      if (!o.depositAddress) throw fail("order came back with no deposit address");
      return toOrder(o, { id: o.id!, amountIn: q.amountIn, expectedOut: q.amountOut, payout: req.payoutAddress });
    },
    // A read that cannot make an order: Beluga counts unpaid orders against our key, so no POST is ever a probe.
    probeOrder: async () => {
      let r = await probeGet(`${BELUGA_PARTNER}/exchange/status`, auth);
      for (let i = 0; i < KEY_RETRIES && !r.up && r.status === 401; i++) r = await probeGet(`${BELUGA_PARTNER}/exchange/status`, auth);
      return r;
    },
    async order(track): Promise<Order> {
      return toOrder(await getOrder(track["id"] ?? ""), track);
    },
  };
  return p;
}

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Beluga's refusal. Errors are {"error": "..."}. An address it refuses is shown at that field. */
function refused(what: string, status: number, body: unknown): ProviderError {
  if (typeof body === "string") {
    const title = /<title>([^<]{1,80})<\/title>/i.exec(body)?.[1]?.trim();
    return new ProviderError("beluga", `Beluga did not take the order (HTTP ${status}${title ? `, "${title}"` : ""}). Pick another route.`, status);
  }
  const why = typeof (body as { error?: unknown } | null)?.error === "string" ? (body as { error: string }).error.slice(0, 160) : "";
  const field = status === 400 && /address/i.test(why) ? (/refund/i.test(why) ? "refund" : "payout") : undefined;
  return new ProviderError("beluga", why ? `${what} ${status}: ${why}` : `Beluga did not take the order (HTTP ${status}) and gave no reason. Pick another route.`, status, field);
}

const dec = (x: unknown): string | undefined => {
  const n = typeof x === "string" ? Number(x) : x;
  return positive(n) ? trim(n) : undefined;
};

/** The signed letter, when it is ready and looks like a PGP clearsigned text. */
function letterOf(o: POrder): string | undefined {
  const asc = o.letter?.ready ? o.letter.asc : undefined;
  return typeof asc === "string" && asc.startsWith("-----BEGIN PGP SIGNED MESSAGE-----") && asc.length <= 16_000 ? asc : undefined;
}

/** `track` keeps what a status answer can leave out. The id stays private: it opens the order on beluga.to. */
function toOrder(o: POrder, track: Record<string, string>): Order {
  const id = o.id ?? track["id"] ?? "";
  const st = o.state ?? "new";
  const txOk = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9]{1,128}$/.test(t);
  const inTx = [o.depositTxids?.[0], ...(typeof o.inTx === "string" ? o.inTx.split(",").map((t) => t.trim()) : [])].find(txOk);
  const outTx = [o.outTxid, o.outTx].find(txOk);
  const out = outTx ? dec(o.outAmount ?? o.amountOut) : undefined;
  // What arrived: depositAmount, or amountIn in the integrator docs. Not `amount`, which is the amount asked for.
  const received = dec(o.depositAmount ?? o.amountIn);
  const letter = letterOf(o);
  return {
    provider: "beluga",
    providerOrderId: id,
    status: status(st),
    providerStatus: st,
    depositAddress: o.depositAddress ?? "",
    amountIn: dec(o.amount) ?? track["amountIn"] ?? "",
    expectedOut: dec(o.expectedOut) ?? track["expectedOut"] ?? "",
    ...(out ? { actualOut: out } : {}),
    ...(received && Number(received) > 0 ? { receivedIn: received } : {}),
    payoutAddress: o.payoutAddress ?? track["payout"] ?? "",
    ...(o.expiresAt ? { expiresAt: o.expiresAt } : {}),
    ...(inTx ? { depositTxId: inTx } : {}),
    ...(outTx ? { payoutTxId: outTx } : {}),
    track: { id, ...(track["amountIn"] ? { amountIn: track["amountIn"] } : {}), ...(track["expectedOut"] ? { expectedOut: track["expectedOut"] } : {}), ...(track["payout"] ? { payout: track["payout"] } : {}) },
    trackUrl: `https://beluga.to/#o=${encodeURIComponent(id)}`,
    ...(letter ? { letter } : {}),
  };
}

/**
 * Beluga's order states, from its integrator docs (https://beluga.to/docs/integrators): awaiting_deposit, confirming,
 * swapping, paying, completed; also expired (a late deposit is still swapped), review (held for a check),
 * refund_pending and refunded. Its bridge orders (https://beluga.to/docs/order-lifecycle) add new, crediting and
 * awaiting_tokens.
 */
export function status(s: string): OrderStatus {
  switch (s) {
    case "new": case "awaiting_deposit": case "awaiting_tokens": return "waiting_deposit";
    case "confirming": return "confirming";
    case "swapping": case "paying": case "crediting": return "exchanging";
    case "completed": return "done";
    case "expired": return "expired";
    case "review": case "refund_pending": return "action_required";
    case "refunded": return "refunded";
    // A word the docs do not name: ask the person to look at the company's page. The order is read again.
    default: return "action_required";
  }
}
