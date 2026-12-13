/**
 * Open order links, kept in this browser so a lost link can be found again. The server keeps no copy.
 * Each entry is a sealed token: nobody can read the addresses in it without the server's key.
 * A finished order stays 7 days, so the user still has its order id for support. Any entry goes after 30 days at most.
 * Storage can fail: then nothing is kept.
 */
export interface SavedLink {
  kind: "order" | "route";
  /** The order's random id, from the server. It names no one. */
  id: string;
  token: string;
  /** How far the order got: the count of provider orders made. A newer copy of a link has a higher stage. */
  stage: number;
  /** "BTC to XMR", for the home row. */
  label: string;
  /** When this browser last saved the link. A poll moves it on. The 30 days count from here. */
  at: number;
  /** When this browser first saved the order: the day it was made. A poll does not change it. Older entries have none. */
  made?: number;
  /** Came from a "#import=" link or an orders file and not opened yet. Its label and stage are not from the server yet. */
  fromLink?: true;
  /** When this browser first saw the order finished. The entry goes 7 days after this. */
  ended?: number;
}

const KEY = "orders";
const MAX_AGE_MS = 30 * 24 * 3600_000;
/** How long a finished order stays in the list. */
export const KEEP_ENDED_MS = 7 * 24 * 3600_000;
const MAX = 10;

/** A saved link with the right fields, before its age is checked. */
function shaped(x: unknown): x is Omit<SavedLink, "at"> {
  if (!x || typeof x !== "object") return false;
  const l = x as Record<string, unknown>;
  return (l["kind"] === "order" || l["kind"] === "route") && typeof l["id"] === "string" && typeof l["token"] === "string"
    && typeof l["stage"] === "number" && typeof l["label"] === "string";
}

function read(now = Date.now()): SavedLink[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is SavedLink => shaped(x) && typeof (x as SavedLink).at === "number" && now - (x as SavedLink).at < MAX_AGE_MS
      && ((x as SavedLink).made === undefined || typeof (x as SavedLink).made === "number")
      && ((x as SavedLink).ended === undefined || (typeof (x as SavedLink).ended === "number" && now - (x as SavedLink).ended! < KEEP_ENDED_MS)));
  } catch {
    return [];
  }
}

/** A sealed token and an order id, as the server makes them. Anything else in a moved list is dropped. */
const TOKEN = /^[A-Za-z0-9_-]{40,32000}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const LABEL = /^[\w .-]{1,40}$/;

/** base64url to text. Null when it does not decode. */
function unbase64url(s: string): string | null {
  try {
    const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** Text to base64url, for the "Open my orders on" link. */
function base64url(s: string): string {
  const b = new TextEncoder().encode(s);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * The good entries of a list from outside this browser: a "#import=" link or an orders file. Each entry is checked.
 * A bad one is dropped, and so is a second copy of the same order. Only the known fields are copied. At most MAX.
 */
function cleanList(v: unknown[]): Omit<SavedLink, "at">[] {
  const seen = new Set<string>();
  return v.filter(shaped).filter((l) => TOKEN.test(l.token) && ID.test(l.id) && LABEL.test(l.label) && Number.isInteger(l.stage) && l.stage >= 0)
    .filter((l) => { if (seen.has(l.id)) return false; seen.add(l.id); return true; })
    .slice(0, MAX).map((l) => ({ kind: l.kind, id: l.id, token: l.token, stage: l.stage, label: l.label }));
}

/**
 * The saved links that a link from the old address carries: "#import=" and a base64url JSON list of saved links.
 * Each entry is checked. A bad one is dropped. At most MAX are kept. Nothing goes to the server.
 */
export function movedLinks(hash: string): Omit<SavedLink, "at">[] {
  const m = /^#?import=([A-Za-z0-9_-]+)$/.exec(hash);
  const text = m ? unbase64url(m[1]!) : null;
  if (!text) return [];
  try {
    const v = JSON.parse(text) as unknown;
    if (!Array.isArray(v)) return [];
    return cleanList(v);
  } catch {
    return [];
  }
}

/** The mark and version of an orders file. A file with another version is not read. */
export const ORDERS_FILE = "unpair-orders";
export const ORDERS_FILE_VERSION = 1;
/** A bigger file is not an orders file: 10 orders are far less than this. */
export const ORDERS_FILE_MAX_BYTES = 512 * 1024;

/**
 * The text of an orders file: JSON with a mark, a version and the saved links. Only the fields that open an order go
 * in it, no times. It is made in the browser. Nothing goes to the server.
 */
export function ordersFile(list: SavedLink[]): string {
  const orders = list.slice(0, MAX).map(({ kind, id, token, stage, label }) => ({ kind, id, token, stage, label }));
  return `${JSON.stringify({ format: ORDERS_FILE, version: ORDERS_FILE_VERSION, orders }, null, 2)}\n`;
}

/** The name of an orders file, with the day: "unpair-orders-2026-12-13.json". */
export function ordersFileName(now = Date.now()): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${ORDERS_FILE}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
}

/**
 * Read an orders file. Null when the text is not an orders file of this version. Else the good entries, checked as for
 * a "#import=" link: a bad entry is dropped. The text is only parsed as JSON. Nothing in it is run.
 */
export function readOrdersFile(text: string): Omit<SavedLink, "at">[] | null {
  if (text.length > ORDERS_FILE_MAX_BYTES) return null;
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    const f = v as Record<string, unknown>;
    if (f["format"] !== ORDERS_FILE || f["version"] !== ORDERS_FILE_VERSION || !Array.isArray(f["orders"])) return null;
    return cleanList(f["orders"]);
  } catch {
    return null;
  }
}

/** The link that opens these saved links on another address. `to` is the new page, like https://unpair.xyz/. */
export function moveLink(to: string, list: SavedLink[]): string {
  const out = list.slice(0, MAX).map(({ kind, id, token, stage, label }) => ({ kind, id, token, stage, label }));
  return `${to}#import=${base64url(JSON.stringify(out))}`;
}

/** The newest order first, by the day it was made. A poll does not move an order up. */
const byMade = (a: SavedLink, b: SavedLink): number => (b.made ?? b.at) - (a.made ?? a.at);

/**
 * Which entries stay when there are more than MAX. An open order goes last, then one not opened yet, then a finished
 * one: a finished order or a loaded one never pushes out an open order. Among the same kind, the oldest goes first.
 */
const rank = (l: SavedLink): number => (l.ended !== undefined ? 2 : l.fromLink ? 1 : 0);

/** The entries that stay, newest first. */
function fit(list: SavedLink[]): SavedLink[] {
  if (list.length <= MAX) return [...list].sort(byMade);
  return [...list].sort((a, b) => rank(a) - rank(b) || byMade(a, b)).slice(0, MAX).sort(byMade);
}

function write(list: SavedLink[]): void {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(fit(list)));
    else localStorage.removeItem(KEY);
  } catch { /* private mode or storage off */ }
}

/**
 * Orders this browser made or the user took as their own, in this page's memory. It also works when storage is
 * off, until the page reloads.
 */
const mine = new Set<string>();

/** Save a copy of an order, unless the browser has a newer one. `end`: the order is finished. */
function put(l: Omit<SavedLink, "at" | "ended">, now: number, end: boolean): void {
  mine.add(l.id);
  const all = read(now);
  const had = all.find((x) => x.id === l.id);
  if (had && !had.fromLink && had.stage > l.stage) return;
  const { kind, id, token, stage, label } = l;
  const next: SavedLink = { kind, id, token, stage, label, at: now, made: had?.made ?? had?.at ?? now };
  if (end) next.ended = had?.ended ?? now;
  write([next, ...all.filter((x) => x.id !== l.id)]);
}

export const links = {
  /** Newest first, by the day each order was made. */
  list(now = Date.now()): SavedLink[] {
    return read(now).sort(byMade);
  },
  /** Keep this copy, unless the browser already has a newer one of the same order. */
  save(l: Omit<SavedLink, "at" | "ended">, now = Date.now()): void {
    put(l, now, false);
  },
  /**
   * Keep this copy of a finished order for 7 days, so the user still has its order id for support. The 7 days count
   * from the first time this browser saw it finished: a later poll does not move them.
   */
  finish(l: Omit<SavedLink, "at" | "ended">, now = Date.now()): void {
    put(l, now, true);
  },
  /** A newer copy of this order's link, when this browser has one. */
  newer(id: string, stage: number, now = Date.now()): SavedLink | null {
    return read(now).find((x) => x.id === id && !x.fromLink && x.stage > stage) ?? null;
  },
  /**
   * This browser made the order, or the user took it as their own. A link someone else sent is not known: the page
   * warns first, and keeps the link only after the user says yes.
   */
  known(id: string, now = Date.now()): boolean {
    return mine.has(id) || read(now).some((x) => x.id === id);
  },
  remove(id: string, now = Date.now()): void {
    const all = read(now);
    if (all.some((x) => x.id === id)) write(all.filter((x) => x.id !== id));
  },
  /** Remove every saved link from this browser. */
  clear(): void {
    write([]);
  },
  /**
   * On load: read the links a "#import=" link carries, then take the "#" off the address, so a reload or a copy of
   * the address does not carry them again. Nothing is saved here: the page asks first (see `addMoved`).
   * Off unless the build turns it on (VITE_ACCEPT_IMPORT).
   */
  readHash(loc: { hash: string; pathname: string; search: string } = window.location, on = ACCEPT_IMPORT): Omit<SavedLink, "at">[] {
    if (!/^#import=/.test(loc.hash)) return [];
    const got = on ? movedLinks(loc.hash) : [];
    try { window.history.replaceState(window.history.state, "", `${loc.pathname}${loc.search}`); } catch { /* sandboxed */ }
    return got;
  },
  /**
   * Save links from a "#import=" link, after the user said yes. Each one is marked "from a link" until it is opened.
   * The label and the stage in the link are not used: anyone can write them. Opening the order sets both from the
   * server's answer. An order this browser already has is not touched. An added order does not push out an open
   * one: when the list is full, it is not added. Gives how many were added.
   */
  addMoved(list: Omit<SavedLink, "at">[], now = Date.now(), label: string = FROM_LINK): number {
    const have = new Set(read(now).map((l) => l.id));
    const add = list.filter((l) => !have.has(l.id));
    // Oldest first, so the first one in the list ends up first.
    for (const l of [...add].reverse()) {
      const all = read(now);
      write([{ kind: l.kind, id: l.id, token: l.token, stage: 0, label, fromLink: true, at: now, made: now }, ...all]);
    }
    const kept = new Set(read(now).map((l) => l.id));
    return add.filter((l) => kept.has(l.id)).length;
  },
};

/** The label of an order that came from a link and is not opened yet. */
export const FROM_LINK = "from a link";
/** The label of an order that came from an orders file and is not opened yet. */
export const FROM_FILE = "from a file";

/** Read "#import=" links. Only the build for the new address sets VITE_ACCEPT_IMPORT. */
export const ACCEPT_IMPORT: boolean = ((import.meta.env?.["VITE_ACCEPT_IMPORT"] as string | undefined) ?? "") === "on";

/** The new address of this page, when a build sets it (VITE_MOVED_TO). Then the page offers to open the saved orders there. */
export const MOVED_TO: string | null = ((import.meta.env["VITE_MOVED_TO"] as string | undefined) ?? "").trim() || null;

/** An order has ended: its link can go. */
export const ended = (status: string): boolean => ["done", "failed", "refunded", "expired"].includes(status);
