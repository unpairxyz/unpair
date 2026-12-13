import { moveLink, type SavedLink } from "./links";

/**
 * The page for the old host (xmr.unpair.xyz). It sends the browser to the main host with the same path and query.
 * The saved orders live in this host's browser storage, so they go along in "#import=", but only when there are
 * some and the address has no "#" of its own. A "#" that is there (an order link) stays as it is.
 * No network call is made here.
 */
export const MAIN = "https://unpair.xyz";

export interface Where { hostname: string; pathname: string; search: string; hash: string }

/** The address to go to. Null on the main host itself, so the page never sends a browser in a loop. */
export function handoffUrl(loc: Where, saved: SavedLink[], to: string = MAIN): string | null {
  const target = new URL(to);
  if (loc.hostname === target.hostname) return null;
  const path = loc.pathname.startsWith("/") ? loc.pathname : `/${loc.pathname}`;
  const base = `${target.origin}${path}${loc.search}`;
  if (loc.hash && loc.hash !== "#") return `${base}${loc.hash}`;
  if (saved.length === 0) return base;
  // A list too large to encode still sends the browser on, without the orders.
  try { return moveLink(base, saved); } catch { return base; }
}
