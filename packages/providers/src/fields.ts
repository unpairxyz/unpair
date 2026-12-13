/**
 * One rule per address field, for the server and the page. Pure: no network, no Node code.
 *
 * A field has a role (the payout, a refund for a coin, a wallet the user holds a coin in between steps) and the route
 * says what type of address each role needs. The page shows the same help and the same reason as the server, so the
 * user learns about a wrong address type while typing, not after the order is sent.
 *
 * Field keys: "payout", "refund:<asset id>", "hold:<asset id>", "memo". The API puts the key in an address error.
 */
import { asset, findAsset, routeNeeds, type ProviderId, type RouteLeg } from "@unpair/core";
import { checkAddress } from "./address.js";

/** What a route asks for, as asset ids. The same shape as the route's needs; only the parts that touch addresses. */
export interface AddressNeeds {
  payout: string;
  refunds: string[];
  holds: string[];
  optionalRefunds?: string[];
  shieldedPayout?: true;
  transparentPayout?: true;
  shieldedRefunds?: string[];
  transparentHolds?: string[];
  transparentRefunds?: string[];
}

export type FieldRole = "payout" | "refund" | "hold";
export interface FieldSpec { role: FieldRole; asset: string }
/** The address type a field takes. "any" is any address of the coin's chain that the route can pay. */
export type AddressType = "shielded" | "transparent" | "any";

/**
 * The result of a field check. `code`: "type" (an address of the right coin, but the wrong type: show it at once),
 * "format" (not an address of this coin, or a typo), "missing" (empty, and the field is needed).
 * `fix`: how to get the right type of address, when there is a short way to say it.
 */
export type FieldCheck =
  | { ok: true; empty?: true; kind?: string }
  | { ok: false; code: "type" | "format" | "missing"; reason: string; fix?: string };

export const fieldKey = (f: FieldSpec): string => (f.role === "payout" ? "payout" : `${f.role}:${f.asset}`);

/** The field of a key. Null for a key that is not an address field ("memo", or an unknown key). */
export function fieldOf(key: string, needs: Pick<AddressNeeds, "payout">): FieldSpec | null {
  if (key === "payout") return { role: "payout", asset: needs.payout };
  const m = /^(refund|hold):([a-z0-9-]{2,16})$/.exec(key);
  return m ? { role: m[1] as FieldRole, asset: m[2]! } : null;
}

/**
 * A one-step order as needs. A company that refuses any ZEC payout but a t-address (it says so in its own check)
 * gets a transparent payout. The refund address is optional, except at Beluga: it needs one for every coin but XMR,
 * and takes none for XMR.
 */
export const T_ONLY_PAYERS: readonly ProviderId[] = ["exolix", "nanswap"];
export function oneStepNeeds(provider: ProviderId, from: string, to: string): AddressNeeds {
  const refund = provider === "beluga" ? (from === "xmr" ? {} : { refunds: [from] }) : { optionalRefunds: [from] };
  return {
    payout: to, refunds: [], holds: [], ...refund,
    ...(findAsset(to)?.chain === "zcash" && T_ONLY_PAYERS.includes(provider) ? { transparentPayout: true as const } : {}),
  };
}

/**
 * The needs of a route that already has an order, from its steps: the same rule as when it was quoted. `payTo`
 * "held" marks a step that pays the user's own wallet between steps.
 */
export function needsOfLegs(legs: { provider: ProviderId; from: string; to: string; payTo: "user" | "held" | "next" }[]): AddressNeeds {
  const asLegs = legs.map((l) => ({ quote: { provider: l.provider, from: asset(l.from), to: asset(l.to) }, userHeld: l.payTo === "held" }));
  return routeNeeds(asLegs as unknown as RouteLeg[]);
}

/** The address type the field needs. Only Zcash has a choice of types today. */
export function fieldType(f: FieldSpec, needs: AddressNeeds): AddressType {
  if (findAsset(f.asset)?.chain !== "zcash") return "any";
  if (f.role === "payout") return needs.shieldedPayout ? "shielded" : needs.transparentPayout ? "transparent" : "any";
  if (f.role === "refund") return needs.shieldedRefunds?.includes(f.asset) ? "shielded" : needs.transparentRefunds?.includes(f.asset) ? "transparent" : "any";
  // A held ZEC wallet is shielded-only, unless the company that pays it is not known to pay a shielded address.
  return needs.transparentHolds?.includes(f.asset) ? "transparent" : "shielded";
}

/** True when the user may leave the field empty. */
export function fieldOptional(f: FieldSpec, needs: AddressNeeds): boolean {
  return f.role === "refund" && !needs.refunds.includes(f.asset) && !!needs.optionalRefunds?.includes(f.asset);
}

/** Chain names, and how an address starts, for the line under a label. Keyed by chain, so a new chain adds a row. */
const CHAIN_HELP: Record<string, string> = {
  bitcoin: "Bitcoin address. It starts with bc1, 1 or 3.",
  litecoin: "Litecoin address. It starts with ltc1, L or M.",
  monero: "Monero address. It starts with 4 or 8.",
  ethereum: "Ethereum address. It starts with 0x.",
  base: "Base address. It starts with 0x.",
  arbitrum: "Arbitrum address. It starts with 0x.",
  bsc: "BNB Chain address. It starts with 0x.",
  solana: "Solana address.",
  tron: "Tron address. It starts with T.",
};

export const SHIELDED_HELP = "Shielded only: a unified address that starts with u1 and has no transparent part.";
export const TRANSPARENT_HELP = "Transparent address that starts with t1 or t3.";
export const ZEC_ANY_HELP = "Unified address (u1) or transparent address (t1 or t3).";
/** How to get a shielded-only unified address. No wallet names: not every wallet has the same screens. */
export const SHIELDED_FIX = "In your Zcash wallet, open Receive and copy the shielded address, not the transparent one. If your wallet lets you pick the parts of the address, turn off the transparent part.";
export const TRANSPARENT_FIX = "In your Zcash wallet, open Receive and copy the transparent address. It starts with t1.";

/** The one line under a field's label: what the field needs, before the user types. Null when there is nothing to say. */
export function fieldHelp(f: FieldSpec, needs: AddressNeeds): string | null {
  const chain = findAsset(f.asset)?.chain;
  if (chain === "zcash") {
    const t = fieldType(f, needs);
    return t === "shielded" ? SHIELDED_HELP : t === "transparent" ? TRANSPARENT_HELP : ZEC_ANY_HELP;
  }
  return chain ? CHAIN_HELP[chain] ?? null : null;
}

/** The start of a Zcash address, from its first letters. Works on a part of an address too. */
function zecStart(v: string): "t1" | "t3" | "u1" | "zs" | "tex" | null {
  const s = v.trim().toLowerCase();
  if (s.startsWith("tex1")) return "tex";
  if (s.startsWith("t1")) return "t1";
  if (s.startsWith("t3")) return "t3";
  if (s.startsWith("u1")) return "u1";
  if (s.startsWith("zs1")) return "zs";
  return null;
}

const ZEC_NAME = { t1: "a transparent address (t1)", t3: "a transparent address (t3)", u1: "a unified address (u1)", zs: "a Sapling address (zs)", tex: "a TEX address (tex1)" } as const;

/**
 * Check one field. The same function runs on the server before any order is made, and on the page while the user
 * types, pastes or scans. A wrong Zcash address type shows from its first letters, before the address is complete.
 */
export function checkField(f: FieldSpec, value: string, needs: AddressNeeds): FieldCheck {
  const a = findAsset(f.asset);
  const v = value.trim();
  if (!a) return { ok: false, code: "format", reason: "This coin is not known." };
  if (v === "") {
    if (fieldOptional(f, needs)) return { ok: true, empty: true };
    if (f.role === "refund") return { ok: false, code: "missing", reason: `A refund address for ${a.symbol} is needed. Use your own wallet, not an exchange account.` };
    if (f.role === "hold") return { ok: false, code: "missing", reason: `Your own ${a.symbol} wallet address is needed for the coins you hold between steps.` };
    return { ok: false, code: "missing", reason: "No address." };
  }
  const need = fieldType(f, needs);
  const what = f.role === "refund" ? "This refund" : "This step";
  if (a.chain === "zcash" && need !== "any") {
    const start = zecStart(v);
    if (need === "shielded" && start && start !== "u1") {
      return { ok: false, code: "type", reason: `This is ${ZEC_NAME[start]}. ${what} needs a shielded-only address (u1).`, fix: SHIELDED_FIX };
    }
    if (need === "transparent" && start && start !== "t1" && start !== "t3") {
      return { ok: false, code: "type", reason: `This is ${ZEC_NAME[start]}. This company pays only a transparent address (t1 or t3).`, fix: TRANSPARENT_FIX };
    }
  }
  const c = checkAddress(a.chain, v);
  if (!c.ok) return { ok: false, code: "format", reason: c.reason };
  if (a.chain === "zcash" && need === "shielded" && c.landing !== "shielded") {
    return { ok: false, code: "type", reason: "This unified address also has a transparent part. Use a shielded-only one.", fix: SHIELDED_FIX };
  }
  if (a.chain === "zcash" && need === "transparent" && c.kind !== "p2pkh" && c.kind !== "p2sh") {
    return { ok: false, code: "type", reason: "This company pays only a transparent address (t1 or t3).", fix: TRANSPARENT_FIX };
  }
  return { ok: true, kind: c.kind };
}

/** The name of a field in a message from the server, for example "Your BTC refund address". */
export function fieldName(f: FieldSpec): string {
  const sym = findAsset(f.asset)?.symbol ?? f.asset.toUpperCase();
  return f.role === "refund" ? `Your ${sym} refund address` : f.role === "hold" ? `Your ${sym} wallet address` : `Your ${sym} address`;
}

/** A check that failed, as one line from the server: the field's name, then the reason. A missing address says it all. */
export function fieldError(f: FieldSpec, c: Extract<FieldCheck, { ok: false }>): string {
  return c.code === "missing" && f.role !== "payout" ? c.reason : `${fieldName(f)}: ${c.reason}`;
}

/** Every address field a route asks for, in the order the form shows them: payout, wallets between steps, refunds. */
export function routeFields(needs: AddressNeeds): FieldSpec[] {
  return [
    { role: "payout", asset: needs.payout },
    ...needs.holds.map((asset): FieldSpec => ({ role: "hold", asset })),
    ...[...needs.refunds, ...(needs.optionalRefunds ?? []).filter((x) => !needs.refunds.includes(x))].map((asset): FieldSpec => ({ role: "refund", asset })),
  ];
}

/** The addresses of a request, by field key. */
export interface FieldValues { payout: string; refunds: Record<string, string>; holds: Record<string, string> }
const valueOf = (f: FieldSpec, a: FieldValues): string => (f.role === "payout" ? a.payout : (f.role === "refund" ? a.refunds : a.holds)[f.asset] ?? "");

/** The first field that fails, with its key and the line for the user. Null when every field passes. */
export function firstFieldProblem(needs: AddressNeeds, a: FieldValues, only?: (f: FieldSpec) => boolean): { field: string; error: string } | null {
  for (const f of routeFields(needs)) {
    if (only && !only(f)) continue;
    const c = checkField(f, valueOf(f, a), needs);
    if (!c.ok) return { field: fieldKey(f), error: fieldError(f, c) };
  }
  return null;
}

// ---- memo, destination tag ----

/**
 * Chains whose exchange accounts need a memo or a tag with the address. None of today's chains does. Keyed by chain,
 * so a new chain adds its row and the form shows the field.
 */
export interface MemoSpec { label: string; help: string; check: (v: string) => string | null }
const MEMOS: Record<string, MemoSpec> = {
  xrp: {
    label: "Destination tag",
    help: "Destination tag needed if this address is at an exchange. It is a number.",
    check: (v) => (/^\d{1,10}$/.test(v) && Number(v) <= 4294967295 ? null : "A destination tag is a number from 0 to 4294967295."),
  },
  stellar: {
    label: "Memo",
    help: "Memo needed if this address is at an exchange.",
    check: (v) => (new TextEncoder().encode(v).length <= 28 ? null : "A Stellar memo has 28 letters or less."),
  },
  ton: {
    label: "Comment",
    help: "Comment (memo) needed if this address is at an exchange.",
    check: (v) => (v.length <= 120 ? null : "The comment is too long. Use 120 letters or less."),
  },
};

/** The memo or tag a payout on this chain can have. Null when the chain takes none. */
export const memoSpec = (chain: string | undefined): MemoSpec | null => (chain ? MEMOS[chain] ?? null : null);

/** Check a payout memo. Empty is always fine: a memo is only for an address at an exchange. */
export function checkMemo(chain: string | undefined, value: string): FieldCheck {
  const v = value.trim();
  if (v === "") return { ok: true, empty: true };
  const m = memoSpec(chain);
  if (!m) return { ok: false, code: "format", reason: "This coin takes no memo. Leave it empty." };
  const bad = m.check(v);
  return bad ? { ok: false, code: "format", reason: bad } : { ok: true };
}
