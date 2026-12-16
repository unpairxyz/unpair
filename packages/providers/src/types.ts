import type { Asset, ProviderId, Quote, RouteFacts } from "@unpair/core";

/**
 * The user context a call can carry. The API always passes NO_USER, so no company gets a user's IP address, browser
 * or time zone. No adapter reads it.
 */
export interface UserContext {
  ip: string;
  userAgent: string;
  timezone: string;
}

export interface QuoteRequest {
  from: Asset;
  to: Asset;
  /** Decimal string in `from`'s unit. */
  amountIn: string;
  user: UserContext;
  /**
   * The price is for the next step of a swap in progress, not for the home page. A company with a call limit
   * (Trocador) gives it a turn that home page prices cannot use.
   */
  forOrder?: true;
}

export interface OrderRequest {
  quote: Quote;
  payoutAddress: string;
  payoutMemo?: string;
  refundAddress?: string;
  user: UserContext;
  /**
   * 1Click only, for a step of a longer route. `exactOut`: pay exactly this
   * much, in the quote's `to` unit, into the next step's deposit. `flexIn`: swap
   * whatever amount arrives, at least 1Click's minimum, because an exchange
   * pays it and its amount can move a little.
   */
  exactOut?: string;
  flexIn?: boolean;
  /** How long the deposit may take to arrive. */
  depositWindowMs?: number;
  /**
   * Our own reference for this order, from the page's order key: the same key gives the same reference. A company
   * that takes a reference (Beluga's clientRef) gives back the first order when it sees the same one again, so a
   * retry makes no second order. 1 to 64 of A-Z a-z 0-9 _ . : -
   */
  orderRef?: string;
}

export type OrderStatus =
  | "waiting_deposit" | "confirming" | "exchanging" | "done" | "expired" | "failed" | "refunded" | "action_required";

export interface Order {
  provider: ProviderId;
  via?: string;
  providerOrderId: string;
  status: OrderStatus;
  /** The provider's own status word, for support. */
  providerStatus: string;
  depositAddress: string;
  depositMemo?: string;
  /** Decimal strings in the asset's unit. */
  amountIn: string;
  expectedOut: string;
  /** What the company says it sent, once it paid. Absent when the company does not report it. */
  actualOut?: string;
  /**
   * Set when `actualOut` did not come from the company: "chain", our server read the payout transaction; "user", the
   * user said what arrived. Absent: the company said it. Adapters never set it.
   */
  paidFrom?: "chain" | "user";
  /**
   * The deposit the company says it received, in the `from` unit. Set only by adapters whose company reports the real
   * amount that arrived (not the amount asked for). Absent means not known.
   */
  receivedIn?: string;
  /** Set when any deposit of at least this much is swapped (1Click flexible input). */
  minIn?: string;
  payoutAddress: string;
  expiresAt?: string;
  depositTxId?: string;
  payoutTxId?: string;
  /** What the adapter needs to read the order again. Never shown. */
  track: Record<string, string>;
  /** A link on the provider's site, when it has one that needs no login. */
  trackUrl?: string;
  /** The company's PGP signed letter for this order (Beluga), as the text of an .asc file. */
  letter?: string;
  /**
   * The company's own status word is a final one, though `status` is not (Trocador "halted" is action_required: the
   * user must contact support). The order is not read again.
   */
  final?: true;
}

/** Statuses after which an order is not read again, except an expired order that can still get a late deposit. */
export const SETTLED_STATUSES: readonly OrderStatus[] = ["done", "expired", "failed", "refunded"];

/** The order has ended: no more status reads at its company (see the late reads of an expired order). */
export function isFinal(o: Pick<Order, "status" | "final">): boolean {
  return o.final === true || SETTLED_STATUSES.includes(o.status);
}

export interface Provider {
  id: ProviderId;
  facts: RouteFacts;
  supports(from: Asset, to: Asset): boolean;
  quote(req: QuoteRequest): Promise<Quote[]>;
  /** Absent when the trade finishes on the provider's own app. */
  createOrder?(req: OrderRequest): Promise<Order>;
  order?(track: Record<string, string>, user: UserContext): Promise<Order>;
  /**
   * Ask the order endpoint with a body it must refuse, to learn whether our orders reach the company's own checks.
   * Never a body that could make an order. Present only where that is shown for the company's API.
   */
  probeOrder?(): Promise<ProbeResult>;
}

/** What one probe of an order endpoint found. `up`: the company's own JSON check answered. */
export interface ProbeResult {
  up: boolean;
  /** The HTTP status, or null when no answer came. */
  status: number | null;
  /** For the operator log. Never a user detail: the probe has none. */
  detail: string;
  /** A firewall page (Cloudflare) answered, not the company's API. It stays so until the company allows our server. */
  blocked?: boolean;
}

/**
 * A firewall page in place of the company's API: a Cloudflare block ("Attention Required!") or challenge ("Just a
 * moment..."). Null for anything else. `ray` is the Cloudflare Ray ID on the page, which the company can look up.
 */
export function firewallPage(body: unknown): { kind: "block" | "challenge"; ray?: string } | null {
  if (typeof body !== "string" || !/<html|<!doctype/i.test(body)) return null;
  const challenge = /just a moment|cf_chl|challenge-platform/i.test(body);
  // A Cloudflare error page for a 5xx (502, 521, 522, 524: the company's server is down) also names Cloudflare and has
  // a Ray ID. That is an outage, not a block, so a block needs the block page's own words.
  const block = /attention required|you have been blocked|access denied/i.test(body) && /cloudflare|cf-ray|ray id/i.test(body);
  if (!challenge && !block) return null;
  const ray = /Ray ID:?\s*(?:<[^>]*>\s*)*([0-9a-f]{16})/i.exec(body)?.[1];
  return { kind: challenge ? "challenge" : "block", ...(ray ? { ray } : {}) };
}

/** Plain text for a firewall page, for a log or an error: never the page itself. */
export function firewallText(status: number, page: { kind: "block" | "challenge"; ray?: string }): string {
  return `blocked by the Cloudflare firewall (HTTP ${status}, ${page.kind === "challenge" ? "bot check" : "block page"}${page.ray ? `, Ray ID ${page.ray}` : ""}), not refused by the API`;
}

/** The time a probe may take. */
export const PROBE_TIMEOUT_MS = 10_000;

/**
 * The verdict on a probe's answer. Up only for the company's own refusal of a bad body: a 4xx with a JSON body.
 * Down for a web page (a firewall challenge), 401, 402, 403 or 407 (a key or a firewall), 429, a 5xx, and any 2xx:
 * a probe body must never be taken.
 */
export function probeVerdict(status: number, body: unknown): ProbeResult {
  const json = typeof body === "object" && body !== null;
  const wall = firewallPage(body);
  if (wall) return { up: false, status, blocked: true, detail: firewallText(status, wall) };
  if (!json) {
    const title = typeof body === "string" ? /<title>([^<]{1,80})<\/title>/i.exec(body)?.[1]?.trim() : undefined;
    return { up: false, status, detail: `HTTP ${status}, not JSON${title ? `: "${title}"` : ""}` };
  }
  // Some companies refuse with 200 and an error field (Nanswap: {"error":"Pair not available."}). That is a refusal
  // made by their own checks, so the order path is up. A 2xx with no error field means the body was taken.
  const err = (body as { error?: unknown }).error;
  const made = ["id", "orderId", "payinAddress", "depositAddress"].some((k) => k in (body as object));
  if (status >= 200 && status < 300 && err && !made) return { up: true, status, detail: `HTTP ${status}, JSON refusal in an error field` };
  if (status >= 200 && status < 300) return { up: false, status, detail: `HTTP ${status}: the probe body was taken. Check the probe.` };
  if ([401, 402, 403, 407].includes(status)) return { up: false, status, detail: `HTTP ${status}: refused before its checks (key or firewall)` };
  if (status === 429) return { up: false, status, detail: "HTTP 429: too many requests" };
  if (status >= 400 && status < 500) return { up: true, status, detail: `HTTP ${status}, JSON refusal` };
  return { up: false, status, detail: `HTTP ${status}` };
}

/** POST a probe body that cannot make an order, and judge the answer. A time out or a failed connection is down. */
export async function probePost(url: string, body: unknown, headers: Record<string, string> = {}, timeoutMs = PROBE_TIMEOUT_MS): Promise<ProbeResult> {
  try {
    const r = await getJson<unknown>(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...headers }, body: JSON.stringify(body), timeoutMs, queue: false });
    return probeVerdict(r.status, r.body);
  } catch (e) {
    const name = (e as Error)?.name ?? "";
    return { up: false, status: null, detail: name === "AbortError" ? `no answer in ${Math.round(timeoutMs / 1000)} s` : `no answer: ${name || "connection failed"}` };
  }
}

/**
 * GET a read-only endpoint as the probe, for a company where no POST body is safe (Beluga counts every order we make,
 * paid or not). Up only for 200 with a JSON body. A web page, 401, 403, 429, a 5xx or no answer is down.
 */
export async function probeGet(url: string, headers: Record<string, string> = {}, timeoutMs = PROBE_TIMEOUT_MS): Promise<ProbeResult> {
  try {
    const r = await getJson<unknown>(url, { headers: { accept: "application/json", ...headers }, timeoutMs, queue: false });
    const json = typeof r.body === "object" && r.body !== null;
    if (r.status === 200 && json) return { up: true, status: 200, detail: "HTTP 200, JSON" };
    if (!json) return probeVerdict(r.status, r.body);
    return { up: false, status: r.status, detail: `HTTP ${r.status}` };
  } catch (e) {
    const name = (e as Error)?.name ?? "";
    return { up: false, status: null, detail: name === "AbortError" ? `no answer in ${Math.round(timeoutMs / 1000)} s` : `no answer: ${name || "connection failed"}` };
  }
}

/**
 * A failed order that says the company does not take orders from us now, not that the order itself was wrong:
 * 401, 402, 403, 407, 429 or a 5xx, a web page in place of JSON, or no answer. An error about the user's address,
 * an amount or a moved price is not one.
 */
export function isOutage(e: unknown): boolean {
  if (e instanceof ProviderError) {
    if (e.field) return false;
    const s = e.status;
    if (s === undefined) return false;
    return [401, 402, 403, 407, 429].includes(s) || s >= 500;
  }
  // Not a company's refusal: a time out (AbortError), a failed connection (TypeError from fetch), or a body we could not read.
  return e instanceof Error;
}

export class ProviderError extends Error {
  /** `field`: the company refused the user's payout or refund address. */
  constructor(public readonly provider: ProviderId, message: string, public readonly status?: number, public readonly field?: "payout" | "refund") {
    super(message);
  }
}

/**
 * Requests in flight to one host at a time. Many new connections at once from the server time out at connect
 * (measured on the production host: 40 at once to 2 hosts, 31 timed out; 4 per host, none did).
 */
export const PER_HOST = 4;

/** A queue of turns for each host, PER_HOST at a time. */
export class HostGate {
  private readonly busy = new Map<string, number>();
  private readonly waiting = new Map<string, (() => void)[]>();
  constructor(private readonly max = PER_HOST) {}

  /** Wait for a turn at `host`. Call the function it gives back when done, once. */
  async enter(host: string, signal?: AbortSignal): Promise<() => void> {
    if ((this.busy.get(host) ?? 0) >= this.max) {
      await new Promise<void>((ok, no) => {
        const turn = () => { signal?.removeEventListener("abort", stop); ok(); };
        // Time is up while waiting: leave the queue, so the wait never outlasts the request's own time limit.
        const stop = () => {
          const q = (this.waiting.get(host) ?? []).filter((x) => x !== turn);
          if (q.length) this.waiting.set(host, q);
          else this.waiting.delete(host);
          no(new Error("aborted while waiting for a turn"));
        };
        if (signal?.aborted) return stop();
        signal?.addEventListener("abort", stop, { once: true });
        this.waiting.set(host, [...(this.waiting.get(host) ?? []), turn]);
      });
    }
    this.busy.set(host, (this.busy.get(host) ?? 0) + 1);
    let left = false;
    return () => {
      if (left) return;
      left = true;
      const n = (this.busy.get(host) ?? 1) - 1;
      if (n > 0) this.busy.set(host, n);
      else this.busy.delete(host);
      const q = this.waiting.get(host);
      const next = q?.shift();
      if (q && q.length === 0) this.waiting.delete(host);
      next?.();
    };
  }

  /** Requests in flight to `host` now. */
  inFlight(host: string): number {
    return this.busy.get(host) ?? 0;
  }
}

const gate = new HostGate();

/**
 * fetch with a deadline; the body is read once and parsed as JSON when it is. At most PER_HOST requests to one host
 * at a time. The deadline counts from the call, wait for a turn included.
 * `queue: false` skips the wait for a turn: for order and status calls, so price traffic never holds up an order.
 */
/** The user agent of every call to a company: who we are, and no detail of the user. */
export const USER_AGENT = "unpair (+https://unpair.xyz)";

export async function getJson<T>(url: string, init: RequestInit & { timeoutMs?: number; queue?: boolean } = {}): Promise<{ status: number; body: T; headers?: Headers }> {
  const { timeoutMs, queue, ...rest } = init;
  // The time limit covers the wait for a turn at the host too.
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs ?? 15_000);
  let leave: () => void = () => {};
  if (queue !== false) {
    try {
      leave = await gate.enter(new URL(url).host, ctl.signal);
    } catch (e) {
      clearTimeout(t);
      throw e;
    }
  }
  try {
    // Node's default user agent ("node") is stopped by the firewall in front of some companies (Exolix answers order
    // calls with a "Just a moment..." page). We name ourselves plainly instead.
    const given: Record<string, string> = rest.headers instanceof Headers ? Object.fromEntries(rest.headers.entries()) : Array.isArray(rest.headers) ? Object.fromEntries(rest.headers) : { ...(rest.headers as Record<string, string> | undefined) };
    const headers = Object.keys(given).some((k) => k.toLowerCase() === "user-agent") ? given : { ...given, "user-agent": USER_AGENT };
    const r = await fetch(url, { ...rest, headers, signal: ctl.signal });
    const text = await r.text();
    let body: T;
    try {
      body = JSON.parse(text) as T;
    } catch {
      body = text as unknown as T;
    }
    return { status: r.status, body, ...(r.headers ? { headers: r.headers } : {}) };
  } finally {
    clearTimeout(t);
    leave();
  }
}

/** A value that is recomputed after `ttlMs`; one computation at a time. The old value is given meanwhile, until it is `maxAgeMs` old. */
export function cached<T>(ttlMs: number, load: () => Promise<T>, maxAgeMs = Infinity): () => Promise<T> {
  let value: T | undefined;
  let at = 0;
  let pending: Promise<T> | null = null;
  return async () => {
    if (value !== undefined && Date.now() - at < ttlMs) return value;
    if (!pending) {
      pending = load()
        .then((v) => {
          value = v;
          at = Date.now();
          return v;
        })
        .finally(() => {
          pending = null;
        });
      // A refresh in the background that fails must not stop the process.
      pending.catch(() => {});
    }
    if (value !== undefined && Date.now() - at < maxAgeMs) return value;
    return pending;
  };
}

export function trim(n: number, places = 12): string {
  if (!Number.isFinite(n)) throw new Error("not a number");
  return n.toFixed(places).replace(/\.?0+$/, "");
}

const SECRET_PARAM = /^(api[-_]?key|key|token|secret|jwt|auth|authorization|signature)$/i;

/** "METHOD URL" for a quote's provenance. Query values that look like keys are removed. */
export function endpoint(method: "GET" | "POST", url: string): string {
  const u = new URL(url);
  for (const k of [...u.searchParams.keys()]) if (SECRET_PARAM.test(k)) u.searchParams.set(k, "hidden");
  u.username = "";
  u.password = "";
  return `${method} ${u.toString()}`;
}

/** ISO time with milliseconds. */
export function stamp(at: number = Date.now()): string {
  return new Date(at).toISOString();
}
