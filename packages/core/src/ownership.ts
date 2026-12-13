/**
 * Which operators share a backend. Used by split knowledge: two operators on
 * one backend count as one, so a route through both is not split.
 *
 * Two kinds of edge:
 * - same: one company or one payout wallet. Transitive: a group.
 * - routes_to: an aggregator or a front end hands trades to an exchange. Not
 *   transitive. The aggregator may see what the exchange sees, so the two may
 *   share a backend. Two aggregators that may route to one exchange may also.
 *
 * Every edge carries its evidence, the kind of evidence, a link and the date we
 * read it.
 */

export type EvidenceKind =
  /** Both paid in one on-chain transaction. */
  | "co_payout"
  /** The operator says so on its own pages or in its API. */
  | "declared"
  /** One brand, one company. */
  | "own_brand"
  /** A third party wrote about it. */
  | "public_report";

export interface OwnershipEdge {
  /** Operator names, normalised by `operatorKey`. */
  a: string;
  b: string;
  kind: "same" | "routes_to";
  evidenceKind: EvidenceKind;
  evidence: string;
  url: string;
  /** YYYY-MM-DD. */
  readAt: string;
}

const MYSTERY = "https://orangefren.com/blog/mystery_swapper_2026_11/";
const HOUDINI_PARTNERS = "https://docs.houdini.com/overview/coverage-and-economy/chain-tokens-partners.md";
const NANSWAP_TERMS = "https://nanswap.com/terms-of-service";
const TROCADOR_DOCS = "https://trocador.app/en/docs/";

export const OWNERSHIP_EDGES: readonly OwnershipEdge[] = [
  { a: "nanswap", b: "changenow", kind: "same", evidenceKind: "co_payout", evidence: "Nanswap, ChangeNOW and HiddenSwap paid in one Monero transaction.", url: MYSTERY, readAt: "2026-12-03" },
  { a: "hiddenswap", b: "changenow", kind: "same", evidenceKind: "co_payout", evidence: "HiddenSwap, ChangeNOW and Nanswap paid in one Monero transaction.", url: MYSTERY, readAt: "2026-12-01" },
  { a: "swapgate", b: "quickex", kind: "same", evidenceKind: "co_payout", evidence: "Quickex and Swapgate paid in one Monero transaction.", url: MYSTERY, readAt: "2026-12-01" },
  { a: "nanswap", b: "easybit", kind: "routes_to", evidenceKind: "declared", evidence: "Nanswap's terms name the exchange that fills the trade, ChangeNOW or EasyBit.", url: NANSWAP_TERMS, readAt: "2026-12-03" },
  { a: "houdini", b: "changenow", kind: "routes_to", evidenceKind: "declared", evidence: "Houdini's docs list this exchange as a partner that takes its trades.", url: HOUDINI_PARTNERS, readAt: "2026-12-03" },
  { a: "houdini", b: "changelly", kind: "routes_to", evidenceKind: "declared", evidence: "Houdini's docs list this exchange as a partner that takes its trades.", url: HOUDINI_PARTNERS, readAt: "2026-12-03" },
  { a: "houdini", b: "stealthex", kind: "routes_to", evidenceKind: "declared", evidence: "Houdini's docs list this exchange as a partner that takes its trades.", url: HOUDINI_PARTNERS, readAt: "2026-12-03" },
  { a: "houdini", b: "nexchange", kind: "routes_to", evidenceKind: "declared", evidence: "Houdini's docs list this exchange as a partner that takes its trades.", url: HOUDINI_PARTNERS, readAt: "2026-12-03" },
  { a: "houdini", b: "simpleswap", kind: "routes_to", evidenceKind: "declared", evidence: "Houdini's docs list this exchange as a partner that takes its trades.", url: HOUDINI_PARTNERS, readAt: "2026-12-03" },
  { a: "houdini", b: "swapuz", kind: "routes_to", evidenceKind: "declared", evidence: "Houdini's docs list this exchange as a partner that takes its trades.", url: HOUDINI_PARTNERS, readAt: "2026-12-03" },
  { a: "houdini", b: "letsexchange", kind: "routes_to", evidenceKind: "declared", evidence: "Houdini's docs list this exchange as a partner that takes its trades.", url: HOUDINI_PARTNERS, readAt: "2026-12-03" },
  { a: "houdini", b: "changehero", kind: "routes_to", evidenceKind: "declared", evidence: "Houdini's docs list this exchange as a partner that takes its trades.", url: HOUDINI_PARTNERS, readAt: "2026-12-03" },
  { a: "houdini", b: "swapter", kind: "routes_to", evidenceKind: "declared", evidence: "Houdini's docs list this exchange as a partner that takes its trades.", url: HOUDINI_PARTNERS, readAt: "2026-12-03" },
  { a: "houdini", b: "easybit", kind: "routes_to", evidenceKind: "declared", evidence: "Houdini's docs list this exchange as a partner that takes its trades.", url: HOUDINI_PARTNERS, readAt: "2026-12-03" },
  { a: "houdini", b: "coincraddle", kind: "routes_to", evidenceKind: "declared", evidence: "Houdini's docs list this exchange as a partner that takes its trades.", url: HOUDINI_PARTNERS, readAt: "2026-12-03" },
  { a: "houdini", b: "quickex", kind: "routes_to", evidenceKind: "declared", evidence: "Houdini's docs list this exchange as a partner that takes its trades.", url: HOUDINI_PARTNERS, readAt: "2026-12-03" },
  { a: "trocador", b: "changenow", kind: "routes_to", evidenceKind: "declared", evidence: "Trocador lists this exchange and creates the trade there.", url: TROCADOR_DOCS, readAt: "2026-12-01" },
  { a: "trocador", b: "exolix", kind: "routes_to", evidenceKind: "declared", evidence: "Trocador lists this exchange and creates the trade there.", url: TROCADOR_DOCS, readAt: "2026-12-01" },
  { a: "trocador", b: "stealthex", kind: "routes_to", evidenceKind: "declared", evidence: "Trocador lists this exchange and creates the trade there.", url: TROCADOR_DOCS, readAt: "2026-12-01" },
  { a: "trocador", b: "godex", kind: "routes_to", evidenceKind: "declared", evidence: "Trocador lists this exchange and creates the trade there.", url: TROCADOR_DOCS, readAt: "2026-12-01" },
  { a: "trocador", b: "wizardswap", kind: "routes_to", evidenceKind: "declared", evidence: "Trocador lists this exchange and creates the trade there.", url: TROCADOR_DOCS, readAt: "2026-12-01" },
  { a: "trocador", b: "nanswap", kind: "routes_to", evidenceKind: "declared", evidence: "Trocador lists this exchange and creates the trade there.", url: TROCADOR_DOCS, readAt: "2026-12-01" },
  { a: "trocador", b: "quickex", kind: "routes_to", evidenceKind: "declared", evidence: "Trocador lists this exchange and creates the trade there.", url: TROCADOR_DOCS, readAt: "2026-12-01" },
  { a: "beluga", b: "hyperliquid", kind: "routes_to", evidenceKind: "declared", evidence: "Beluga's docs say every exchange is routed through Hyperliquid.", url: "https://beluga.to/docs/exchange", readAt: "2026-12-03" },
];

/** Lower case, letters and digits only. "Houdini Swap" and "houdiniswap" are one key; so are "1Click" and "oneclick". */
export function operatorKey(name: string): string {
  const k = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return ALIASES[k] ?? k;
}

const ALIASES: Record<string, string> = {
  houdiniswap: "houdini",
  "1click": "oneclick",
  nearintents: "oneclick",
  nearintents1click: "oneclick",
  changenowio: "changenow",
  belugato: "beluga",
  belugaswap: "beluga",
  relaylink: "relay",
};

/** Backend id for an operator name: the smallest key in its `same` group. Unknown names are their own backend. */
export function backendOf(name: string): string {
  const start = operatorKey(name);
  const seen = new Set<string>([start]);
  const queue = [start];
  while (queue.length > 0) {
    const k = queue.shift()!;
    for (const e of OWNERSHIP_EDGES) {
      if (e.kind !== "same") continue;
      const other = e.a === k ? e.b : e.b === k ? e.a : undefined;
      if (other && !seen.has(other)) {
        seen.add(other);
        queue.push(other);
      }
    }
  }
  // The group is named after its best known member when it has one.
  for (const named of PREFERRED) if (seen.has(named)) return named;
  return [...seen].sort()[0] ?? start;
}

const PREFERRED = ["changenow", "quickex"];

/** Backends an operator may hand a trade to, its own included. */
export function reachOf(name: string): Set<string> {
  const k = operatorKey(name);
  const out = new Set<string>([backendOf(k)]);
  for (const e of OWNERSHIP_EDGES) if (e.kind === "routes_to" && e.a === k) out.add(backendOf(e.b));
  return out;
}

/**
 * True when the two operators are one backend, or may be: one group, one routes
 * trades to the other, or both may route to one exchange.
 */
export function sameBackend(a: string, b: string): boolean {
  const ra = reachOf(a);
  for (const x of reachOf(b)) if (ra.has(x)) return true;
  return false;
}

/** The edges that tie two operators, for the page. Empty when they are not tied. */
export function ownershipEvidence(a: string, b: string): OwnershipEdge[] {
  if (!sameBackend(a, b)) return [];
  const ra = reachOf(a);
  const rb = reachOf(b);
  const shared = new Set([...ra].filter((x) => rb.has(x)));
  const ka = operatorKey(a);
  const kb = operatorKey(b);
  return OWNERSHIP_EDGES.filter((e) => {
    const ends = [e.a, e.b];
    if (e.kind === "same") return ends.some((x) => shared.has(backendOf(x)));
    return (ends.includes(ka) || ends.includes(kb)) && shared.has(backendOf(e.b));
  });
}
