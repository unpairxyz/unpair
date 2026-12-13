/**
 * Which order status answers to use. Each request gets a number. An answer is dropped when an answer to a later
 * request, or a step started here, came first, or when it is from an earlier step than the one shown. In memory
 * only, so it also works when the browser blocks storage.
 */
export class PollGuard {
  private sent = 0;
  private used = 0;
  private stage = -1;

  /** A number for a new request. */
  ask(): number {
    return ++this.sent;
  }

  /** True when the answer to request `n`, at `stage`, is new enough to use. Then it is the newest. */
  take(n: number, stage: number): boolean {
    if (n < this.used || stage < this.stage) return false;
    this.used = n;
    this.stage = stage;
    return true;
  }

  /** An answer that did not come from a poll (a step started here): newer than any request in flight. */
  own(stage: number): boolean {
    return this.take(this.ask(), stage);
  }
}

/** The longest wait between automatic requests after 429 answers. */
export const MAX_BUSY_WAIT_MS = 120_000;

/**
 * The wait before the next automatic request. `busy`: 429 answers since the last good answer.
 * After a 429 the wait doubles each time, up to MAX_BUSY_WAIT_MS. It is never shorter than the Retry-After.
 */
export function nextWait(baseMs: number, busy: number, retryAfterMs?: number): number {
  if (busy <= 0) return baseMs;
  return Math.max(Math.min(MAX_BUSY_WAIT_MS, baseMs * 2 ** busy), retryAfterMs ?? 0);
}

/** True for the error of a 429 answer. */
export const isBusy = (e: unknown): e is Error & { status: 429; retryAfterMs?: number } => (e as { status?: unknown } | null)?.status === 429;
