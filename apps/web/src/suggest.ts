/**
 * Suggestions the user can choose: a round amount, and a random time for part 2. They are applied by themselves
 * only for the same coin on both sides (`firstAmount`, `SAME_WINDOW`), and the user can still change them.
 * Everything here runs on the device. Nothing is sent or stored on a server.
 */

/** Decimal places of a step such as 0.05 (2) or 5 (0). */
const placesOf = (step: number): number => Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
const clean = (s: string): string => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);

/**
 * Round amounts below `held`, largest first, at most 2: `held` rounded down to a half step and to a whole step of
 * its first digit. 0.3712 gives ["0.35", "0.3"]. 12.3 gives ["10"]. An amount that is already round gives none.
 * Each one is at least half of `held`, so most of the coins still go.
 */
export function roundDown(held: string): string[] {
  const h = Number(held);
  if (!(h > 0) || !Number.isFinite(h)) return [];
  const mag = 10 ** Math.floor(Math.log10(h));
  const out: string[] = [];
  for (const step of [mag / 2, mag]) {
    const places = placesOf(step);
    const c = clean((Math.floor(h / step + 1e-9) * step).toFixed(places));
    const n = Number(c);
    if (n > 0 && n < h && n >= h / 2 && !out.includes(c)) out.push(c);
  }
  return out;
}

/** A round amount: at most 2 significant digits, and the second one is 0 or 5. "0.35", "1500" and "0.01" are round. */
export function isRound(v: string): boolean {
  const n = Number(v);
  if (!(n > 0)) return true;
  const digits = v.replace(".", "").replace(/^0+/, "").replace(/0+$/, "");
  return digits.length <= 1 || (digits.length === 2 && /[05]$/.test(digits));
}

/** The round amount to offer for part 1 on home: only when the typed amount is not round. */
export function roundHint(amount: string): string | null {
  if (!/^\d*\.?\d+$/.test(amount) || isRound(amount)) return null;
  return roundDown(amount)[0] ?? null;
}

/**
 * The amount part 2 starts with. Empty for most pairs: the user types it. For the same coin on both sides
 * (BTC to a new BTC address), the round amount is on from the start: `held` when it is round, else the largest
 * round amount below it. The user can change it.
 */
export function firstAmount(held: string | undefined, same: boolean): string {
  if (!same || !held || !(Number(held) > 0)) return "";
  return isRound(held) ? held : roundDown(held)[0] ?? held;
}

/** The window "Pick a time for me" starts on for the same coin on both sides. Other pairs start with no time. */
export const SAME_WINDOW = "3d";

/** The windows the user can choose for "Pick a time for me". */
export const WINDOWS: readonly { key: string; label: string; ms: number }[] = [
  { key: "1d", label: "Within 1 day", ms: 864e5 },
  { key: "3d", label: "Within 3 days", ms: 3 * 864e5 },
  { key: "1w", label: "Within 1 week", ms: 7 * 864e5 },
];

/** The earliest time picked: an hour from now, so part 1 has time to arrive. */
export const MIN_WAIT_MS = 36e5;

/** A random number in [0, 1) from the browser's crypto, made on this device. */
export const cryptoRandom = (): number => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;

/**
 * A random time inside the window, from an hour after `now` to `now + windowMs`, on a whole minute.
 * `rand` gives a number in [0, 1). The page uses `cryptoRandom`.
 */
export function pickTime(now: number, windowMs: number, rand: () => number = cryptoRandom): Date {
  const span = Math.max(0, windowMs - MIN_WAIT_MS);
  const t = now + MIN_WAIT_MS + Math.floor(rand() * span);
  return new Date(Math.floor(t / 6e4) * 6e4);
}

/**
 * A number in [0, 1) made from `seed`: the same seed gives the same number. FNV-1a, 32 bits, then a final step that stirs the bits.
 * The page seeds it with the route order's own random id, which only the user's link and our server know.
 */
export function seedRandom(seed: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  // Stir the bits once more, so the high bits change with each letter of the seed.
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return () => (h >>> 0) / 2 ** 32;
}

/**
 * The time "Pick a time for me" starts on for the same coin on both sides. It is the same each time the order opens:
 * a time in `windowMs` from when the order was made, picked with the order's id. Null when that time is past.
 */
export function firstTime(id: string, createdAt: number, windowMs: number, now: number): Date | null {
  const at = pickTime(createdAt, windowMs, seedRandom(`${id}:${windowMs}`));
  return at.getTime() > now ? at : null;
}

const two = (n: number): string => String(n).padStart(2, "0");
/** 20261209T140500Z */
export const icsDate = (d: Date): string => `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}T${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}Z`;
/** Text in an ICS field: backslash, semicolon, comma and new lines escaped (RFC 5545, 3.3.11). */
export const icsEscape = (s: string): string => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
/** Lines longer than 75 characters go on, after a line break and a space (RFC 5545, 3.1). The text is ASCII. */
export function icsFold(line: string): string {
  const parts: string[] = [];
  for (let i = 0; i < line.length; i += i === 0 ? 75 : 74) parts.push(line.slice(i, i === 0 ? 75 : i + 74));
  return parts.join("\r\n ");
}

/**
 * A calendar file with one event at `start`, 30 minutes long, with an alarm at the start.
 * It holds no order link: calendars often sync to a server, and the link opens the order.
 */
export function icsText(o: { start: Date; now: Date; uid: string; title: string; body: string }): string {
  const end = new Date(o.start.getTime() + 30 * 6e4);
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Unpair//Reminder//EN", "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT", `UID:${o.uid}`, `DTSTAMP:${icsDate(o.now)}`, `DTSTART:${icsDate(o.start)}`, `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(o.title)}`, `DESCRIPTION:${icsEscape(o.body)}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsEscape(o.title)}`, "TRIGGER:PT0M", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR", "",
  ].map(icsFold).join("\r\n");
}

/** A random id for the calendar event, made on this device. */
export const eventUid = (): string => `${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("")}@unpair.xyz`;
