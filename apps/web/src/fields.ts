import { findAsset, type Asset } from "@unpair/core";
import {
  checkField, checkMemo, fieldHelp, fieldOf, fieldOptional, fieldType, memoSpec, oneStepNeeds,
  type AddressNeeds, type FieldCheck, type FieldSpec,
} from "@unpair/providers/check";
import type { PublicQuote, PublicRoute } from "./api";
import { wrongNetwork } from "./checks";
import { seenBy } from "./knows";
import { sig6 } from "./format";
import { shortName, symOf } from "./view";

/**
 * The fields of the order form, and what each one shows. The rule for each address is the server's own rule
 * (`checkField`), so a wrong address type shows while the user types, not after the order is sent.
 */

/**
 * One screen of the form. `spec`: the address rule for this field; null for the wallet question and for the memo.
 * `memo`: the memo or tag for the payout, on a chain that has one.
 */
export interface Field { k: string; asset: string; title: string; sub: string; who: string | null; spec: FieldSpec | null; needs: AddressNeeds; optional: boolean; memo?: true }

/** The name of a middle coin's chain, for "your own Monero wallet". */
const COIN_NAME: Record<string, string> = { xmr: "Monero", zec: "Zcash" };
export const coinName = (id: string): string => COIN_NAME[id] ?? symOf(id);

/** The fact under a field that needs a t-address. It says what is true, not when or how much to move. */
export const T_NOTE = "Coins at a t-address are public. Your wallet can move them to its shielded balance.";

/**
 * The last step pays ZEC from a company that is not known to pay a shielded address. Exolix is the one such company
 * here: it refuses any other ZEC payout. In 2 parts, part 2 is quoted again, so this reads the part 2 company of today.
 */
const T_PAYOUT: readonly string[] = ["exolix", "nanswap"];
const tPayout = (r: PublicRoute): boolean => r.to.id === "zec" && T_PAYOUT.includes(r.legs[r.legs.length - 1]?.provider ?? "");

/** The part (or step) a refund belongs to: the one that takes that coin in. */
export function partOf(r: PublicRoute, id: string): number {
  const i = r.legs.findIndex((l) => l.from === id);
  return i >= 0 ? i + 1 : 1;
}

/** The memo or tag field for a payout on a chain that has one. Empty for every chain here today. */
function memoField(r: PublicRoute, payout: string, needs: AddressNeeds): Field[] {
  const m = memoSpec(findAsset(payout)?.chain);
  return m ? [{ k: "memo", asset: payout, title: m.label, sub: `For your ${symOf(payout)} address. Leave it empty for your own wallet.`, who: seenBy(r, "payout"), spec: null, needs, optional: true, memo: true }] : [];
}

/**
 * Swap in 2 parts: first the question "Do you have a Monero wallet?" (or Zcash), then the address part 1 pays,
 * then the address part 2 pays, then the refunds. One question per screen. The middle coin is what part 1 pays.
 */
function partsFields(r: PublicRoute): Field[] {
  const base = r.needs ?? { payout: r.to.id, refunds: [], holds: [] };
  const needs: AddressNeeds = tPayout(r) ? { ...base, transparentPayout: true } : base;
  const mid = r.legs[0]?.to ?? "xmr";
  const name = coinName(mid);
  const f: Field[] = [
    { k: "wallet", asset: mid, title: `Do you have a ${name} wallet?`, sub: "Part 1 pays your own wallet. The coins stay there until you send part 2.", who: null, spec: null, needs, optional: true },
    { k: `hold:${mid}`, asset: mid, title: `Your ${name} address`, sub: "Part 1 pays here.", who: seenBy(r, "hold", mid), spec: { role: "hold", asset: mid }, needs, optional: false },
    { k: "payout", asset: needs.payout, title: `Your ${symOf(needs.payout)} address`, sub: "Part 2 pays here, when you start it.", who: seenBy(r, "payout"), spec: { role: "payout", asset: needs.payout }, needs, optional: false },
    ...memoField(r, needs.payout, needs),
  ];
  for (const id of needs.refunds) {
    const part = partOf(r, id);
    // The middle coin refund goes back to your own wallet. A new address there keeps part 1's company from seeing it.
    const sub = id === mid ? `Only used if part ${part} fails. Use a new address from your ${name} wallet, not the one part 1 pays.` : `Only used if part ${part} fails.`;
    f.push({ k: `refund:${id}`, asset: id, title: `${symOf(id)} refund address`, sub, who: seenBy(r, "refund", id), spec: { role: "refund", asset: id }, needs, optional: false });
  }
  return f;
}

/** One address per screen: the payout first, then the wallet between steps, then the refunds. */
export function fieldsOf(r: PublicRoute, q: PublicQuote | undefined): Field[] {
  if (r.kind === "R2") return partsFields(r);
  const out = `${sig6(r.amountOut)} ${r.to.symbol}`;
  const payout: FieldSpec = { role: "payout", asset: r.to.id };
  if (q && r.legs.length === 1) {
    const needs = oneStepNeeds(r.legs[0]!.provider, r.from.id, r.to.id);
    const first: Field[] = [
      { k: "payout", asset: r.to.id, title: `Your ${r.to.symbol} address`, sub: `Where you get ${out}.`, who: seenBy(r, "payout"), spec: payout, needs, optional: false },
      ...memoField(r, r.to.id, needs),
    ];
    // Signed in your own wallet: the coins come from the wallet that signs, and a refund goes back to it.
    if (q.execution === "sign") return first;
    // The company's rule: needed (Beluga, for every coin but XMR), optional, or none at all (Beluga, for XMR).
    const needed = needs.refunds.includes(r.from.id);
    if (!needed && !needs.optionalRefunds?.includes(r.from.id)) return first;
    return [...first, { k: `refund:${r.from.id}`, asset: r.from.id, title: `${r.from.symbol} refund address`, sub: needed ? "Only used if the swap fails." : "Optional. Only used if the swap fails.", who: seenBy(r, "refund", r.from.id), spec: { role: "refund", asset: r.from.id }, needs, optional: !needed }];
  }
  const needs: AddressNeeds = r.needs ?? { payout: r.to.id, refunds: [], holds: [] };
  const f: Field[] = [
    { k: "payout", asset: needs.payout, title: `Your ${symOf(needs.payout)} address`, sub: `Where you get ${out}.`, who: seenBy(r, "payout"), spec: { role: "payout", asset: needs.payout }, needs, optional: false },
    ...memoField(r, needs.payout, needs),
  ];
  for (const h of needs.holds) {
    f.push({ k: `hold:${h}`, asset: h, title: `Your own ${symOf(h)} wallet`, sub: "Step 1 pays here. You send it on later.", who: seenBy(r, "hold", h), spec: { role: "hold", asset: h }, needs, optional: false });
  }
  for (const id of needs.refunds) {
    const part = partOf(r, id);
    f.push({ k: `refund:${id}`, asset: id, title: `${symOf(id)} refund address`, sub: part === 1 ? "Only used if the swap fails." : `Only used if step ${part} fails.`, who: seenBy(r, "refund", id), spec: { role: "refund", asset: id }, needs, optional: false });
  }
  // A route at 2 companies: the middle coin refund is optional. The user may have no wallet for it.
  for (const id of needs.optionalRefunds ?? []) {
    const part = partOf(r, id);
    const co = shortName(r.legs[part - 1]?.name ?? "the company");
    f.push({
      k: `refund:${id}`, asset: id, title: `${symOf(id)} refund address`,
      sub: `Only used if step ${part} fails. No ${coinName(id)} wallet? Leave it empty and ask ${co} if it fails.`,
      who: seenBy(r, "refund", id), spec: { role: "refund", asset: id }, needs, optional: true,
    });
  }
  return f;
}

/** The one line under the label: what the field needs, before the user types. */
export function helpOf(f: Field): string | null {
  if (f.memo) return memoSpec(findAsset(f.asset)?.chain)?.help ?? null;
  return f.spec ? fieldHelp(f.spec, f.needs) : null;
}

/** True when the field takes only a t-address. */
export const tOnly = (f: Field): boolean => !!f.spec && fieldType(f.spec, f.needs) === "transparent";

/** The check of one field, by the server's rule. */
export function checkOf(f: Field, v: string): FieldCheck {
  if (f.memo) return checkMemo(findAsset(f.asset)?.chain, v);
  if (!f.spec) return { ok: true };
  return checkField(f.spec, v, f.needs);
}

/** An error from the server about this field, with the value it was about. It holds until the user changes the value. */
export interface ServerError { k: string; message: string; value: string }

export interface FieldView {
  /** The value passes the field's rule. False for an empty field, even where empty is allowed (`canNext`). */
  ok: boolean;
  empty: boolean;
  /** Next (or Review) is on. */
  canNext: boolean;
  /** Show the reason now. */
  bad: boolean;
  /** The reason under the field, when `bad`. */
  reason: string | null;
  /** How to get the right type of address, when `bad`. */
  fix: string | null;
}

/**
 * What the field shows for a value. A wrong address type shows at once, from the first letters. A format error waits
 * until the user leaves the field (`touched`) or the text is long, unless it is an address of another network.
 */
export function fieldView(f: Field, v: string, opts: { touched?: boolean; chain?: Asset["chain"] | undefined; server?: ServerError | null } = {}): FieldView {
  const empty = v.trim() === "";
  const server = opts.server && opts.server.k === f.k && opts.server.value.trim() === v.trim() ? opts.server : null;
  const c = checkOf(f, v);
  if (server) return { ok: false, empty, canNext: false, bad: true, reason: server.message, fix: c.ok ? null : c.fix ?? null };
  if (c.ok) return { ok: !empty, empty, canNext: true, bad: false, reason: null, fix: null };
  const wrong = c.code === "format" && f.spec ? wrongNetwork(f.asset, opts.chain ?? findAsset(f.asset)?.chain, v) : null;
  const bad = !empty && (c.code === "type" || !!wrong || !!opts.touched || v.trim().length >= 40 || !!f.memo);
  return { ok: false, empty, canNext: false, bad, reason: bad ? wrong ?? c.reason : null, fix: bad ? c.fix ?? null : null };
}

/** The first field that does not pass, for the review: its index and reason. Null when all pass. */
export function firstProblem(fields: Field[], vals: Record<string, string>): { index: number; k: string; reason: string } | null {
  for (const [index, f] of fields.entries()) {
    const c = checkOf(f, vals[f.k] ?? "");
    if (!c.ok) return { index, k: f.k, reason: c.reason };
  }
  return null;
}

/** The step of the form that shows a field key from the server. -1 when the form has no such field. */
export const stepOf = (fields: Field[], k: string): number => fields.findIndex((f) => f.k === k);

/**
 * One field again, after the server refused its address: on a later step of a route, where the form is gone.
 * Null for a key that is not a field of this route.
 */
export function fieldFor(k: string, needs: AddressNeeds): Field | null {
  if (k === "memo") {
    const m = memoSpec(findAsset(needs.payout)?.chain);
    return m ? { k, asset: needs.payout, title: m.label, sub: "", who: null, spec: null, needs, optional: true, memo: true } : null;
  }
  const spec = fieldOf(k, needs);
  if (!spec) return null;
  const sym = symOf(spec.asset);
  const title = spec.role === "payout" ? `Your ${sym} address` : spec.role === "refund" ? `${sym} refund address` : `Your ${sym} wallet`;
  return { k, asset: spec.asset, title, sub: "", who: null, spec, needs, optional: fieldOptional(spec, needs) };
}

/** A changed field as the fields of a resume request. */
export function changeOf(k: string, v: string): { payoutAddress?: string; payoutMemo?: string; refunds?: Record<string, string>; holds?: Record<string, string> } {
  const s = v.trim();
  if (k === "payout") return { payoutAddress: s };
  if (k === "memo") return { payoutMemo: s };
  const m = /^(refund|hold):(.+)$/.exec(k);
  if (!m) return {};
  return m[1] === "refund" ? { refunds: { [m[2]!]: s } } : { holds: { [m[2]!]: s } };
}
