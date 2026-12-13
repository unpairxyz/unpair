/** Trim a decimal string to what the eye needs: 8 places for coins, 2 for stablecoins when large. */
export function amount(s: string, symbol: string): string {
  const n = Number(s);
  if (!Number.isFinite(n)) return s;
  const stable = ["USDC", "USDT"].includes(symbol);
  const places = stable ? 2 : n >= 100 ? 4 : n >= 1 ? 6 : 8;
  return n.toLocaleString("en-US", { maximumFractionDigits: places, minimumFractionDigits: 0 });
}



export function short(addr: string): string {
  return addr.length > 20 ? `${addr.slice(0, 10)}…${addr.slice(-8)}` : addr;
}

/**
 * Time left, plain enough not to look like a clock time: "1 h 5 min left", "40 min left",
 * and minutes with seconds ("9:59 left") only in the last 10 minutes. Minutes round down, so it never shows more time than there is.
 */
export function countdown(iso: string | undefined, now: number): string {
  if (!iso) return "";
  const left = Date.parse(iso) - now;
  if (left <= 0) return "deadline passed";
  const m = Math.floor(left / 60_000);
  if (m >= 60) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""} left`;
  if (m >= 10) return `${m} min left`;
  const s = Math.floor((left % 60_000) / 1000);
  return `${m}:${String(s).padStart(2, "0")} left`;
}

/** Short time: "10 min", "1.5 h", or a dash when the provider gives none. */
export function eta(m: number | null): string {
  if (m === null) return "no estimate";
  if (m < 60) return `${m} min`;
  return `${Math.round((m / 60) * 10) / 10} h`;
}

/** Distance from the market rate, signed: "-0.94%" means you get 0.94% less than market. */
export function pctShort(n: number | undefined): string {
  if (n === undefined) return "";
  if (Math.abs(n) < 0.005) return "at market";
  return n > 0 ? `−${n.toFixed(2)}%` : `+${(-n).toFixed(2)}%`;
}

/** How long ago: "8 s ago", "3 min ago", "2 h ago". */
export function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(s)) return "";
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

/** When a saved order was last kept, short: "14:05" today, "3 Dec" this year, "3 Dec 2025" before. Local time. */
export function savedAt(at: number, now: number): string {
  const d = new Date(at), n = new Date(now);
  if (Number.isNaN(d.getTime())) return "";
  if (d.toDateString() === n.toDateString()) return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() === n.getFullYear() ? {} : { year: "numeric" }) });
}

/** Clock time, 24 h. */
export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour12: false });
}

/** "2027-06-30" as "30 June 2027". */
export function longDate(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** The start and the end of a long text, for a one-line view. The full text is always one tap away. */
export function middle(s: string, head = 14, tail = 8): string {
  return s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : s;
}

/** "1Click (NEAR Intents)" as its short name and the rest, so small screens can show only the first. */
export function nameParts(name: string): [string, string] {
  const i = name.indexOf(" (");
  return i > 0 ? [name.slice(0, i), name.slice(i)] : [name, ""];
}

/**
 * The shortest link that opens an order again. The sealed order goes after "#": a browser never sends that part,
 * so it is in no server or proxy log.
 */
export function orderLink(base: string, key: "order" | "route", token: string): string {
  const u = new URL(base);
  return `${u.origin}${u.pathname}#${key}=${token}`;
}

/** The short line of a term. A note is never cut: its full sentence is the line. */
export function termLine(t: { key: string; short: string; detail: string }): string {
  return t.key === "note" || t.short.endsWith("…") ? t.detail : t.short;
}

/** "Includes about 0.0000312 BTC and 0.0004 XMR network fee". A side with no fee is left out. */
export function feeTotal(f: { inTotal: string; outTotal: string }, from: string, to: string): string {
  const parts = [[f.inTotal, from], [f.outTotal, to]].filter(([n]) => Number(n) > 0).map(([n, s]) => `${amount(n!, s!)} ${s}`);
  return parts.length ? `Includes about ${parts.join(" and ")} network fee` : "Network fees";
}

/** A main amount: at most 6 significant digits, so the eye reads it at once. */
export function sig6(s: string): string {
  const n = Number(s);
  if (!Number.isFinite(n)) return s;
  if (n === 0) return "0";
  return Number(n.toPrecision(6)).toLocaleString("en-US", { maximumFractionDigits: 8 });
}

/** Amounts in a list, all with the same decimals as the first one, so the columns line up. */
export function aligned(s: string, ref: string): string {
  const n = Number(s);
  if (!Number.isFinite(n)) return s;
  const whole = String(Math.floor(Math.abs(Number(ref) || n))).length;
  const d = Math.min(8, Math.max(0, 6 - whole));
  return n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}
