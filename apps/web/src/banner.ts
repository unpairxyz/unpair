/**
 * The "leave an exchange" line on home.
 *
 * Facts, checked on 2026-12-05 with the primary sources:
 * - KuCoin: XMR trading ended 2026-11-30 08:00 UTC. XMR withdrawals end 2026-12-31 08:00 UTC.
 *   https://www.kucoin.com/announcement/en-kucoin-will-delist-xmr-on-2026-11-30
 * - Kraken: from 2026-08-15, XMR withdrawals have a rolling 30-day limit (1,500 USD for a person, 10,000 USD for a company).
 *   https://support.kraken.com/articles/360001449826-deposit-and-withdrawal-limits-by-verification-level
 * - CoinEx: the whole exchange stops. All withdrawals end 2026-12-22 02:00 UTC (checked 2026-12-13).
 *   https://www.coinex.com/en/announcements/detail/53539656293908
 */

/** KuCoin closes XMR withdrawals at this time. */
export const KUCOIN_END = Date.UTC(2026, 11, 31, 8);
/** CoinEx closes all withdrawals at this time. */
export const COINEX_END = Date.UTC(2026, 11, 22, 2);
/** The line goes away for good at the start of this day (UTC): it shows up to and on 2027-01-31. */
export const BANNER_END = Date.UTC(2027, 1, 1);
/** The key in this browser that says the user closed the line. It holds no pair, amount or address. */
export const CLOSED_KEY = "exit-xmr-closed";

/** The words of the line. After KuCoin's date, the line speaks of it in the past. */
export function bannerText(now: number): string {
  return now < KUCOIN_END
    ? "KuCoin XMR withdrawals end 2026-12-31. Kraken limits them."
    : "KuCoin XMR withdrawals ended 2026-12-31. Kraken limits them.";
}

/** The line shows until its end date, and never again after the user closes it. */
export function bannerShows(now: number, closed: boolean): boolean {
  return !closed && now < BANNER_END;
}

type Store = Pick<Storage, "getItem" | "setItem">;
const local = (): Store | null => {
  try { return globalThis.localStorage ?? null; } catch { return null; }
};

/** The close is kept in this browser. Storage can fail (private mode): then the line comes back on the next visit. */
export const bannerClose = {
  closed(s: Store | null = local()): boolean {
    try { return s?.getItem(CLOSED_KEY) === "1"; } catch { return false; }
  },
  close(s: Store | null = local()): void {
    try { s?.setItem(CLOSED_KEY, "1"); } catch { /* private mode */ }
  },
};

/** "Move XMR out": send XMR. A pair that already sends XMR stays as it is. Else XMR goes to BTC. */
export function exitPair(from: string, to: string): { from: string; to: string } {
  if (from === "xmr") return { from, to };
  return { from: "xmr", to: "btc" };
}
