import type { Asset } from "@unpair/core";
import type { StaleFacts } from "./view";

/** The info sheets. Each one is plain data, so it can live in the browser history. */
export type Info =
  | { kind: "fee" } | { kind: "legend" } | { kind: "inout" } | { kind: "why" }
  | { kind: "market"; keys: Asset["reference"][] } | { kind: "noanswer" } | { kind: "plan" } | { kind: "site"; lines: string[] } | { kind: "how" } | { kind: "makers" }
  | { kind: "facts"; items: StaleFacts[] };
export type SheetSpec = Info | { kind: "routes" } | { kind: "coin"; side: "from" | "to" } | { kind: "options" } | { kind: "history" };
/** step: the address the form asks for now. A step past the last address is the review. */
export type Screen = { s: "home" } | { s: "detail"; id: string } | { s: "form"; id: string; back: "home" | "detail"; step: number };

/**
 * Where the user is: one screen, the sheets over it, and an open order. All of it goes in the history.
 * `order` and `route` are sealed order tokens. `old` is a link from before orders were sealed: it opens a note only.
 */
export interface Nav {
  screen: Screen;
  sheets: SheetSpec[];
  order: string | null;
  route: string | null;
  old?: "order" | "route";
}

/** A sealed order token, as the server makes it (base64url). */
const TOKEN = /^[A-Za-z0-9_-]{40,32000}$/;

export const HOME: Nav = { screen: { s: "home" }, sheets: [], order: null, route: null };

/**
 * The screen a link opens. A form opens at its first address: addresses are never in a link.
 * An order link is /#order=TOKEN or /#route=TOKEN. An old link, /?order=ID, opens a note that it no longer works.
 */
export function navFromUrl(search: string, hash = ""): Nav {
  const p = new URLSearchParams(search);
  const h = new URLSearchParams(hash.replace(/^#/, ""));
  const tok = (k: string) => { const v = h.get(k); return v && TOKEN.test(v) ? v : null; };
  const order = tok("order");
  const route = order ? null : tok("route");
  if (!order && !route && (p.get("order") || p.get("route"))) return { ...HOME, old: p.get("order") ? "order" : "route" };
  const detail = p.get("detail");
  const form = p.get("form");
  const screen: Screen = form ? { s: "form", id: form, back: detail ? "detail" : "home", step: 0 } : detail ? { s: "detail", id: detail } : { s: "home" };
  const sheets: SheetSpec[] = p.get("list") ? [{ kind: "routes" }] : p.get("how") ? [{ kind: "how" }] : p.get("makers") ? [{ kind: "makers" }] : [];
  return { screen, sheets: order || route ? [] : sheets, order, route };
}

/** What a link or the last visit asks for: the pair, the amount, the choice and, for 2 parts, the middle coin. */
export interface LinkedPair { from?: string; to?: string; amount?: string; mode?: "parts"; middle?: "xmr" | "zec" }

/**
 * The pair and amount a link asks for, like /?from=xmr&to=btc. Each value is checked; a bad one is left out.
 * Any two different coins work. A link with one coin gets the other side of the last pair, else BTC, else XMR
 * (when that coin is BTC). With mode=parts both coins must be given, and they can be the same coin when it is not
 * XMR or ZEC (BTC to a new BTC address). `middle` (xmr or zec) is read as it is.
 */
export function pairFromUrl(search: string, lastPair: { from?: string; to?: string } = {}): LinkedPair {
  const p = new URLSearchParams(search);
  const id = (k: string) => { const v = p.get(k)?.trim().toLowerCase() ?? ""; return /^[a-z0-9-]{1,20}$/.test(v) ? v : undefined; };
  const parts = p.get("mode") === "parts";
  /** The other side for a link with one coin. */
  const other = (coin: string, side: "from" | "to"): string => {
    const keep = side === "to" ? lastPair.to : lastPair.from;
    return keep && keep !== coin ? keep : coin === "btc" ? "xmr" : "btc";
  };
  let from = id("from"), to = id("to");
  // The same coin twice works only in 2 parts, and never XMR or ZEC twice (BTC to a new BTC address goes through either).
  if (from && to && from === to && !(parts && from !== "xmr" && from !== "zec")) from = to = undefined;
  else if (parts && (!from || !to)) from = to = undefined;
  else if (from && !to) to = other(from, "to");
  else if (to && !from) from = other(to, "from");
  const a = p.get("amount")?.trim().replace(",", ".") ?? "";
  const m = p.get("middle");
  const out: LinkedPair = parts ? { mode: "parts", ...(m === "xmr" || m === "zec" ? { middle: m } : {}) } : {};
  if (from && to) { out.from = from; out.to = to; }
  if (/^\d*\.?\d+$/.test(a) && a.length <= 30) out.amount = a;
  return out;
}

/**
 * A link or an old visit can name a coin this page does not have. When the coin list comes, such a coin is changed:
 * it becomes XMR, or BTC when the other side is XMR. A known pair stays as it is.
 */
export function knownPair(from: string, to: string, ids: readonly string[]): { from: string; to: string } {
  const has = (id: string) => ids.includes(id);
  if (has(from) && has(to)) return { from, to };
  if (has(from)) return { from, to: from === "xmr" ? "btc" : "xmr" };
  if (has(to)) return { from: to === "xmr" ? "btc" : "xmr", to };
  return { from: "btc", to: "xmr" };
}

/** The link for a place: the pair and amount, then what is open. A form keeps the route it was opened from. */
export function urlOf(base: string, nav: Nav, pair: Record<string, string>): string {
  const u = new URL(base);
  for (const k of ["from", "to", "amount", "priority", "profile", "mode", "middle", "order", "route", "detail", "form", "list", "how", "makers", "step"]) u.searchParams.delete(k);
  u.hash = "";
  if (nav.order) u.hash = `order=${nav.order}`;
  else if (nav.route) u.hash = `route=${nav.route}`;
  else if (!nav.old) {
    for (const [k, v] of Object.entries(pair)) if (v) u.searchParams.set(k, v);
    const s = nav.screen;
    if (s.s === "detail") u.searchParams.set("detail", s.id);
    if (s.s === "form") {
      if (s.back === "detail") u.searchParams.set("detail", s.id);
      u.searchParams.set("form", s.id);
    }
    const top = nav.sheets[nav.sheets.length - 1];
    if (top?.kind === "routes") u.searchParams.set("list", "1");
    if (top?.kind === "how") u.searchParams.set("how", "1");
    if (top?.kind === "makers") u.searchParams.set("makers", "1");
  }
  return u.toString();
}

/** A step that goes deeper: a new screen, a new sheet, the next address. Back undoes it. */
export function deeper(a: Nav, b: Nav): boolean {
  const rank = (n: Nav) => (n.order || n.route || n.old ? 3 : n.screen.s === "form" ? 2 : n.screen.s === "detail" ? 1 : 0);
  if (rank(b) !== rank(a)) return rank(b) > rank(a);
  if (a.screen.s === "form" && b.screen.s === "form") return b.screen.step > a.screen.step;
  return b.sheets.length > a.sheets.length;
}

/**
 * The last pair and amount, so the page opens where the user left it.
 * Off until the user turns it on in Options. Storage can fail: then nothing is kept.
 */
export const memory = {
  on(): boolean {
    try { return localStorage.getItem("keep") === "1"; } catch { return false; }
  },
  setOn(on: boolean): void {
    try {
      if (on) localStorage.setItem("keep", "1");
      else { localStorage.removeItem("keep"); localStorage.removeItem("last"); }
    } catch { /* private mode */ }
  },
  get(): LinkedPair {
    if (!memory.on()) return {};
    try {
      const v = JSON.parse(localStorage.getItem("last") ?? "{}") as Record<string, unknown>;
      const ok = (x: unknown) => (typeof x === "string" && /^[a-z0-9.-]{1,20}$/.test(x) ? x : undefined);
      const out: LinkedPair = {};
      const f = ok(v["from"]), t = ok(v["to"]), a = ok(v["amount"]);
      if (f) out.from = f;
      if (t) out.to = t;
      if (a && /^\d*\.?\d+$/.test(a)) out.amount = a;
      if (v["mode"] === "parts") out.mode = "parts";
      if (v["middle"] === "xmr" || v["middle"] === "zec") out.middle = v["middle"];
      return out;
    } catch {
      return {};
    }
  },
  /** `mode` and `middle` are kept only for Swap in 2 parts. Swap now is the default, so they are left out. */
  set(v: { from: string; to: string; amount: string; mode?: "now" | "parts"; middle?: "xmr" | "zec" }): void {
    if (!memory.on()) return;
    const { mode, middle, ...pair } = v;
    try { localStorage.setItem("last", JSON.stringify(mode === "parts" ? { ...pair, mode, ...(middle ? { middle } : {}) } : pair)); } catch { /* private mode */ }
  },
};
