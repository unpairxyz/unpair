import type { ProviderId } from "@unpair/core";

/*
 * Rules for companies that want calls only from real user demand (Trocador). We told Trocador:
 * 1. A price is asked only when a person asks: the first price after they pick the coins and the amount, a change to
 *    them, or a tap on Refresh. Never on a timer, in the background, in a probe, or as a guess at a later step.
 * 2. An order is read at most once in READ_GAPS[id] (2 minutes), only while someone has its page open, and never
 *    after it ends.
 * 3. At most TROCADOR_PER_MINUTE calls a minute from this server, to all its endpoints together.
 * With TROCADOR_LEGS=on (off by default), Trocador can also be one step of a route with more steps, still only for a
 * person's ask: at most DEMAND_CALLS_PER_ASK price calls per ask in total, the one-step price included (compose.ts).
 */

/** Companies the server asks for a price only when a person asks. Automatic asks, guesses and probes skip them. */
export const ON_DEMAND_ONLY: readonly ProviderId[] = ["trocador"];

export const onDemandOnly = (id: ProviderId): boolean => ON_DEMAND_ONLY.includes(id);

/** The shortest time between two status reads of one order, for a company that asks for more than our default. */
export const READ_GAPS: Partial<Record<ProviderId, number>> = { trocador: 120_000 };

/** The shortest time between two reads of one order at `id`: `base`, or longer when the company asks for that. */
export function readGapOf(id: ProviderId, base: number): number {
  return Math.max(base, READ_GAPS[id] ?? 0);
}

/** Calls a minute from this server to Trocador, all endpoints together. */
export const TROCADOR_PER_MINUTE = 10;
/** Of those, calls that only orders and status reads may use, so a swap in progress always gets a turn. */
export const TROCADOR_ORDER_RESERVE = 4;
/** Of those, calls that only new orders may use, so status reads of open orders never take the turn of a new one. */
export const TROCADOR_NEW_ORDER_RESERVE = 1;
/** How long a Trocador price is good for an order. Its answer has no end time; the server keeps an answer this long. */
export const TROCADOR_QUOTE_MS = 10 * 60_000;
/** The wait after a 429 with no Retry-After. */
export const BACKOFF_DEFAULT_S = 60;

/**
 * "quote": prices for the home page and the coin list. "read": status reads, and the new price of the next step of a
 * swap in progress. "order": new orders.
 */
export type CallKind = "quote" | "read" | "order";

/**
 * A hard limit on calls to one company, in a sliding window, in memory only. Price calls may use `limit - reserve`
 * of the window; status reads `limit - orderReserve`; new orders all of it. After a 429 no call goes out until the
 * wait ends. Take a turn just before the request goes out, never before a wait in a queue.
 */
export class CallGate {
  private sent: number[] = [];
  private blockedUntil = 0;

  constructor(
    private readonly limit: number,
    private readonly reserve: number,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
    private readonly orderReserve = 0,
  ) {}

  /** Seconds until a call of `kind` may go out; 0 when it may go now. */
  wait(kind: CallKind): number {
    const t = this.now();
    this.sent = this.sent.filter((s) => t - s < this.windowMs);
    let until = this.blockedUntil;
    const cap = kind === "order" ? this.limit : Math.max(0, this.limit - (kind === "read" ? this.orderReserve : this.reserve));
    if (this.sent.length >= cap) {
      // The call that leaves the window to make room for this one.
      const free = this.sent[this.sent.length - cap];
      until = Math.max(until, free === undefined ? t + this.windowMs : free + this.windowMs);
    }
    return Math.max(0, Math.ceil((until - t) / 1000));
  }

  /** Take a turn for a call of `kind`. Returns 0 when the call may go now, else the seconds to wait. Never waits. */
  take(kind: CallKind): number {
    const w = this.wait(kind);
    if (w === 0) this.sent.push(this.now());
    return w;
  }

  /** The company answered 429: no call of any kind for `seconds`. */
  block(seconds: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + Math.max(1, seconds) * 1000);
  }

  /** Calls in the window now. */
  used(): number {
    const t = this.now();
    return this.sent.filter((s) => t - s < this.windowMs).length;
  }
}

/** Seconds from a Retry-After header: a number of seconds or an HTTP date. Undefined when absent or bad. */
export function retryAfterS(v: string | null | undefined, now = Date.now()): number | undefined {
  if (!v) return undefined;
  const s = v.trim();
  if (/^\d+$/.test(s)) return Math.min(3600, Number(s));
  const at = Date.parse(s);
  if (!Number.isFinite(at)) return undefined;
  return Math.min(3600, Math.max(1, Math.ceil((at - now) / 1000)));
}
