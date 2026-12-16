import type { RouteOrderView } from "./api";
import { checkUrl } from "./checkon";
import { amount } from "./format";
import { shortName, symOf } from "./view";

/** Swap in 2 parts: the route kind the server gives it. */
export const isParts = (r: Pick<RouteOrderView, "kind">): boolean => r.kind === "R2";

const money = (n: number): string => `$${n >= 100 ? Math.round(n).toLocaleString("en-US") : n.toFixed(2)}`;

/** "3 Dec, 14:05", in the user's own time zone. */
export function dayTime(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${day}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * The price line at "Your turn": what the coins in your wallet were worth then, and now. Facts only, no advice.
 * "when it arrived" only when the server read the order shortly before it saw the coins arrive. Else the time it saw them.
 * Only the price now when the price then is not known. Null when there is no price now.
 */
export function priceLine(held: RouteOrderView["held"]): string | null {
  if (!held?.amount || held.nowUsd === null) return null;
  const n = Number(held.amount);
  if (!(n > 0)) return null;
  const sym = symOf(held.asset);
  // No price "then" when we did not see the coins arrive (an older copy of the link, or a long gap): only now.
  if (held.thenUsd === null) return `Your ${amount(held.amount, sym)} ${sym} is ${money(n * held.nowUsd)} now.`;
  const when = held.sure ? "when it arrived" : `on ${dayTime(held.at)}`;
  return `Your ${amount(held.amount, sym)} ${sym} was ${money(n * held.thenUsd)} ${when}. It is ${money(n * held.nowUsd)} now.`;
}

/** Stablecoin users: a plain note that the middle coin's price moves while they wait. */
export function moveNote(from: string, held: string): string | null {
  return /^(usdt|usdc)/.test(from) ? `The ${symOf(held)} price moves while you wait.` : null;
}

/** One company of the route, for the tracker and the reminder: its part, name, order id and site. */
export interface PartRow { n: number; name: string; orderId?: string; site?: string }

/** The companies of a route, in order. `sites` maps a provider to its site. */
export function partRows(r: Pick<RouteOrderView, "legs">, sites: Record<string, string>): PartRow[] {
  return r.legs.map((l, i) => {
    const site = (l.order ? checkUrl(l.provider, l.order.providerOrderId, l.order.trackUrl) : undefined) ?? sites[l.provider];
    return { n: i + 1, name: shortName(l.name), ...(l.order ? { orderId: l.order.providerOrderId } : {}), ...(site ? { site } : {}) };
  });
}

/** The site of a company, from its terms link: "https://exolix.com/terms" gives "https://exolix.com". */
export function siteOf(termsUrl: string | undefined): string | undefined {
  if (!termsUrl) return undefined;
  try {
    const u = new URL(termsUrl);
    return u.protocol === "https:" ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The reminder file: a few plain lines the user keeps, made in the browser. It holds the order link, so it says to keep it private.
 * Nothing in it is sent anywhere.
 */
export function reminderText(o: { link: string; from: string; to: string; middle?: string; rows: PartRow[]; waiting: boolean; now: Date; at?: Date | null }): string {
  const wallet = o.middle === "zec" ? "Zcash" : "Monero";
  const f = symOf(o.from), t = symOf(o.to);
  const day = o.now.toISOString().slice(0, 10);
  const rows = o.rows.map((p) => `Part ${p.n}: ${p.name}. ${p.orderId ? `Order id: ${p.orderId}.` : "Not started yet."}${p.site ? ` ${p.site}` : ""}`);
  return [
    `Unpair: swap in 2 parts, ${f} to ${t}`,
    "",
    o.waiting ? "Part 2 waits for you. You choose when to send it, and how much." : `Part 1 pays your own ${wallet} wallet. Then you choose when to send part 2.`,
    ...(o.at ? [`The time you picked for part 2: ${dayTime(o.at.toISOString())}.`] : []),
    // The same coin on both sides: part 2 pays the new address the user gave when part 1 started. It cannot change now.
    ...(o.from === o.to ? [`Part 2 pays the new ${t} address you gave. Do not use that address for other payments.`] : []),
    "Open this link on any device to see the order and start part 2:",
    o.link,
    "",
    ...rows,
    "",
    "Keep this file private. The link opens your order.",
    "Unpair keeps no copy of the link.",
    `Saved ${day}.`,
    "",
  ].join("\n");
}

/** Save a text file from the browser. Nothing goes to a server. */
export function saveText(name: string, text: string, type = "text/plain;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The amount for part 2, as typed. Valid: a positive number. The software never fills it in by itself. */
export const amountOk = (v: string): boolean => /^\d*\.?\d+$/.test(v) && Number(v) > 0;

/** The typed amount is more than part 1 sent. It can be true (the wallet may hold more), so the page asks first. */
export const overSent = (v: string, sent: string | undefined): boolean => amountOk(v) && !!sent && Number(sent) > 0 && Number(v) > Number(sent);
