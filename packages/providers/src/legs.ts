import type { ProviderId, Quote } from "@unpair/core";

/** A leg price is kept this long, then asked again. */
export const LEG_TTL_MS = 30_000;
/**
 * A float price is used again for an amount up to 3% larger than the one asked, never for a smaller one. Scaling up
 * counts the payout fee a little more than once, so the payout shown is never above a fresh quote. The gap is at most
 * 3% of the payout fee, for example 3% of a 0.3% fee: under 0.01%.
 */
export const LEG_NEAR = 0.03;

/**
 * Legs whose price can be scaled to a near amount: a float rate, and nothing in the quote tied to the amount asked.
 * Trocador's quote carries a trade id made for that amount, and 1Click's a quote for that amount. A fixed rate is a
 * price for that one amount.
 */
export function rescalable(q: Quote): boolean {
  return q.rateType === "float" && q.provider !== "trocador" && q.provider !== "oneclick" && !q.networkFees && !q.quotedOut;
}

/** True when `amountIn` is inside the quote's own min and max, where it states them. */
export function inLimits(q: Quote, amountIn: string): boolean {
  const a = Number(amountIn);
  if (q.minIn !== undefined && a < Number(q.minIn)) return false;
  if (q.maxIn !== undefined && a > Number(q.maxIn)) return false;
  return true;
}

/** The same leg at `amountIn`: the rate of `q`, scaled. A link in `ref.url` gets the new amount. */
export function rescale(q: Quote, amountIn: string): Quote {
  if (q.amountIn === amountIn) return q;
  const k = Number(amountIn) / Number(q.amountIn);
  const out = Number(q.amountOut) * k;
  const places = Math.min(q.to.decimals, 12);
  const ref = typeof q.ref["url"] === "string" ? { ...q.ref, url: q.ref["url"].replace(/([?&]amount=)[^&]*/, `$1${encodeURIComponent(amountIn)}`) } : q.ref;
  return { ...q, amountIn, amountOut: out.toFixed(places).replace(/\.?0+$/, ""), ref };
}

interface Entry { amount: number; at: number; value: Promise<Quote[]> }

/**
 * Leg prices for multi-step routes, shared by every request in the server.
 * One call per provider, pair and near amount, inside LEG_TTL_MS: a second ask for an amount equal to one already
 * asked (or on its way), or up to LEG_NEAR larger, gets that answer, scaled. A smaller amount is asked again, and so is
 * an amount outside a quote's min or max. An ask that fails is not kept.
 */
export class LegCache {
  private readonly store = new Map<string, Entry[]>();

  constructor(private readonly now: () => number = Date.now, private readonly ttlMs = LEG_TTL_MS) {}

  async get(provider: ProviderId, from: string, to: string, amountIn: string, fetcher: () => Promise<Quote[]>): Promise<Quote[]> {
    const key = `${provider}|${from}|${to}`;
    const amount = Number(amountIn);
    const tried = new Set<Entry>();
    for (;;) {
      const t = this.now();
      // Looked up again after each wait: another request may have asked for this amount meanwhile.
      const list = (this.store.get(key) ?? []).filter((e) => t - e.at < this.ttlMs);
      // The largest amount not above this one first, so an exact match wins.
      const e = list
        .filter((x) => !tried.has(x) && amount >= x.amount && amount / x.amount - 1 <= LEG_NEAR)
        .sort((x, y) => y.amount - x.amount)[0];
      if (!e) break;
      tried.add(e);
      const qs = await e.value.catch(() => null);
      if (!qs) continue;
      if (e.amount === amount) return qs;
      // Each quote must scale and take the new amount; else it is asked again at its own amount. A fixed quote next to
      // float ones from the same call (Exolix gives both) is a price for its own amount only: it is left out, and the
      // float ones scale. Every float one must scale, so a set from Trocador is still asked again.
      const floats = qs.filter((q) => q.rateType === "float");
      if (floats.length > 0 && floats.length < qs.length && floats.every((q) => rescalable(q) && inLimits(q, amountIn))) return floats.map((q) => rescale(q, amountIn));
      if (qs.every((q) => rescalable(q) && inLimits(q, amountIn))) return qs.map((q) => rescale(q, amountIn));
    }
    const value = fetcher();
    const entry: Entry = { amount, at: this.now(), value };
    this.store.set(key, [...(this.store.get(key) ?? []).filter((x) => this.now() - x.at < this.ttlMs), entry]);
    value.catch(() => {
      const now = this.store.get(key);
      if (now) this.store.set(key, now.filter((x) => x !== entry));
    });
    if (this.store.size > 2000) this.prune();
    return value;
  }

  private prune(): void {
    const t = this.now();
    for (const [k, v] of this.store) {
      const live = v.filter((e) => t - e.at < this.ttlMs);
      if (live.length) this.store.set(k, live);
      else this.store.delete(k);
    }
  }
}
