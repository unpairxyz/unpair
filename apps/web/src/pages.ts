/** The pages that are not the swap app. Each has its own path under the base, like /how. */
export type Page = "app" | "how" | "leave-kucoin-xmr";

/** The plain pages, by their path under the base. */
const PAGES: readonly Page[] = ["how", "leave-kucoin-xmr"];

/**
 * The page for a path. `base` is where the app is served, "/" or a sub path like "/swap/". The server sends
 * index.html for any path with no file extension, so every page starts here. Any other path is the app.
 */
export function pageOf(pathname: string, base = "/"): Page {
  const b = base.endsWith("/") ? base : `${base}/`;
  if (!pathname.startsWith(b)) return "app";
  const rest = pathname.slice(b.length).replace(/\/+$/, "");
  return PAGES.find((p) => p === rest) ?? "app";
}

/** The link to a page, under the base. */
export function pageHref(page: Page, base = "/"): string {
  const b = base.endsWith("/") ? base : `${base}/`;
  return page === "app" ? b : `${b}${page}`;
}

/** The link that opens the swap with XMR to send. The app picks the coin to get (nav.ts, pairFromUrl). */
export function swapXmrHref(base = "/"): string {
  return `${pageHref("app", base)}?from=xmr`;
}
