/**
 * Quote cache with a request budget, for providers that limit how often we may ask.
 * Same key within `ttlMs`: the stored answer. Same key while a request is in flight: that request.
 * Past the budget, or while the provider says to wait: no request at all.
 */
export class QuoteCache<T> {
  private readonly store = new Map<string, { at: number; value: T }>();
  private readonly flight = new Map<string, Promise<T>>();
  private sent: number[] = [];
  private blockedUntil = 0;

  constructor(
    private readonly ttlMs: number,
    /** Requests allowed per rolling window; 0 means no limit. */
    private readonly budget: number,
    private readonly now: () => number = Date.now,
    /** The window, an hour by default. */
    private readonly windowMs: number = 3600_000,
  ) {}

  /** The stored answer and when it was fetched, or undefined. */
  peek(key: string): { at: number; value: T } | undefined {
    const hit = this.store.get(key);
    return hit && this.now() - hit.at < this.ttlMs ? hit : undefined;
  }

  /** Seconds until a new request is allowed; 0 when one is allowed now. */
  wait(): number {
    const t = this.now();
    this.sent = this.sent.filter((s) => t - s < this.windowMs);
    let until = this.blockedUntil;
    if (this.budget > 0 && this.sent.length >= this.budget) until = Math.max(until, (this.sent[0] ?? t) + this.windowMs);
    return Math.max(0, Math.ceil((until - t) / 1000));
  }

  /** The provider asked us to stop for this long. */
  block(seconds: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + seconds * 1000);
  }

  async get(key: string, fetcher: () => Promise<T>): Promise<{ at: number; value: T }> {
    const hit = this.peek(key);
    if (hit) return hit;
    const running = this.flight.get(key);
    if (running) return { at: this.now(), value: await running };
    const w = this.wait();
    if (w > 0) throw new BudgetError(w);
    this.sent.push(this.now());
    const p = fetcher();
    this.flight.set(key, p);
    try {
      const value = await p;
      const at = this.now();
      this.store.set(key, { at, value });
      if (this.store.size > 500) this.prune();
      return { at, value };
    } finally {
      this.flight.delete(key);
    }
  }

  private prune(): void {
    const t = this.now();
    for (const [k, v] of this.store) if (t - v.at >= this.ttlMs) this.store.delete(k);
  }
}

export class BudgetError extends Error {
  constructor(public readonly seconds: number) {
    super(`busy, next price in ${seconds < 90 ? `${seconds} s` : `${Math.ceil(seconds / 60)} min`}`);
  }
}
