import { FACTS, type Quote } from "@unpair/core";
import { allIn, btcFeeRates, type FeeRates } from "./btcfees.js";
import { boardPicks, dialAddress, type BoardMaker, type MakerBoard } from "./makerboard.js";
import { ProviderError, cached, endpoint, getJson, stamp, trim, type Provider, type QuoteRequest } from "./types.js";

const LIST = "https://api.eigenwallet.org/api/list";

/**
 * Makers older than this miss known fixes: no check of the other side's fees (added in 4.6.6,
 * github.com/eigenwallet/core/pull/1051) and a maker quoting about half the market (fixed in 5.0.1,
 * github.com/eigenwallet/core/issues/1241).
 */
export const MIN_MAKER_VERSION = "5.0.1";

export const CAPACITY_NOTE = "Stated by the maker, not proven.";
export const CHECKED_CAPACITY_NOTE = "Capped at the XMR the maker proved it holds.";
/** Where board quotes come from, as the page shows it: our own endpoint. */
export const BOARD_SOURCE = "GET /v1/makers";

interface Maker { peerId: string; multiAddr: string; testnet: boolean; version: string; price: number; minSwapAmount: number; maxSwapAmount: number; age: number; recommended?: boolean }

/** A maker to quote, from the public list or from our board. */
interface Source { at: number; endpoint: string; list: (Maker & { board?: BoardMaker })[] }

/** Board makers in the list's shape. The max is the checked max, never more. */
export function fromBoard(makers: BoardMaker[]): (Maker & { board: BoardMaker })[] {
  return boardPicks(makers).map((m) => ({
    peerId: m.peer_id, multiAddr: dialAddress(m), testnet: false, version: m.version ?? "",
    price: m.quote!.price_sats, minSwapAmount: m.quote!.min_sats, maxSwapAmount: m.checked_max_sats!, age: 0, board: m,
  }));
}

/**
 * eigenwallet makers: atomic swaps from BTC to XMR, one maker per route. Only
 * the quote is made here; the swap runs in the eigenwallet desktop app.
 *
 * With our maker board, only makers that are online, checked and mostly up are
 * quoted, at their live price, and the max is what their reserve proof backs.
 * When the board fails, is old, or has no maker to offer, the public list is used as before.
 */
export function eigenwallet(feeRates: () => Promise<FeeRates> = btcFeeRates(), board?: MakerBoard): Provider {
  const publicList = cached(60_000, async (): Promise<Source> => {
    const r = await getJson<Maker[]>(LIST);
    if (r.status !== 200 || !Array.isArray(r.body)) throw new ProviderError("eigenwallet", `list ${r.status}`, r.status);
    return { at: Date.now(), endpoint: endpoint("GET", LIST), list: r.body.filter((m) => !m.testnet) };
  }, 5 * 60_000);
  const makers = async (): Promise<Source> => {
    if (board) {
      try {
        const b = await board.makers();
        const list = fromBoard(b.makers);
        // A board with no maker to offer (no proof checked, nodes down, our network down) must not hide the route.
        if (list.length > 0) return { at: b.updatedAt * 1000, endpoint: BOARD_SOURCE, list };
      } catch {
        // fall through to the public list
      }
    }
    return publicList();
  };
  const p: Provider = {
    id: "eigenwallet",
    facts: FACTS.eigenwallet,
    supports: (from, to) => from.id === "btc" && to.id === "xmr",
    async quote(req: QuoteRequest): Promise<Quote[]> {
      const sats = Math.round(Number(req.amountIn) * 1e8);
      if (!(sats > 0)) return [];
      const [{ at, endpoint: source, list }, rates] = await Promise.all([makers(), feeRates()]);
      return list
        .filter((m) => m.price > 0)
        .flatMap((m): Quote[] => {
          const net = allIn(sats, m.price, rates);
          // The maker's limits are on the locked amount, after the Bitcoin fees.
          if (!net || net.lockSats < m.minSwapAmount || net.lockSats > m.maxSwapAmount) return [];
          const host = hostOf(m.multiAddr);
          return [{
            routeId: `eigenwallet:${m.peerId.slice(-8)}`,
            provider: "eigenwallet" as const,
            via: host,
            from: req.from,
            to: req.to,
            amountIn: req.amountIn,
            // price is satoshi per XMR. The network fees the user pays are taken out.
            amountOut: trim(net.out),
            quotedOut: trim(net.gross),
            networkFees: net.fees,
            // One Bitcoin confirmation and ten Monero confirmations, in practice 30 to 60 minutes.
            etaMinutes: 45,
            sourceEndpoint: source,
            fetchedAt: stamp(at),
            // The maker's list price; the app asks the maker for a firm price before the swap.
            rateType: "float" as const,
            minIn: trim((m.minSwapAmount + net.feeSats) / 1e8, 8),
            // The max plus the Bitcoin fees, like the minimum. From the board it is the checked max; from the list, the maker's own number.
            maxIn: trim((m.maxSwapAmount + net.feeSats) / 1e8, 8),
            capacity: m.board ? CHECKED_CAPACITY_NOTE : CAPACITY_NOTE,
            // What the app's offer list shows for this maker: peer ID, price, and its own limits (not our checked max).
            ref: { multiAddr: m.multiAddr, peerId: m.peerId, version: m.version, priceSats: m.price, minSats: m.minSwapAmount, maxSats: m.board?.quote?.max_sats ?? m.maxSwapAmount },
            facts: FACTS.eigenwallet,
            notes: m.board ? withBoardNotes(makerNotes(host, m.version, net.fees.ifFails), m.board) : makerNotes(host, m.version, net.fees.ifFails),
          }];
        });
    },
  };
  return p;
}

/** What our board checked, put before the last note. */
export function withBoardNotes(notes: string[], m: BoardMaker): string[] {
  const add = [`We checked this maker's reserve proof on ${m.reserve.nodes} Monero nodes: ${m.reserve.bucket ?? "an amount"}. A proof shows coins at one moment only.`];
  if (m.uptime_24h !== null) add.push(`It answered ${Math.round(m.uptime_24h * 100)}% of our checks in the last 24 hours.`);
  if (m.group && m.group.size > 1) add.push(`It shares one wallet with ${m.group.size - 1} other maker${m.group.size > 2 ? "s" : ""}.`);
  return [...notes.slice(0, -1), ...add, ...notes.slice(-1)];
}

export function hostOf(multiAddr: string): string {
  const m = /^\/(?:dns4|dns6|dns|ip4|ip6|onion3)\/([^/]+)/.exec(multiAddr);
  const h = m?.[1] ?? multiAddr;
  return h.length > 24 ? `${h.slice(0, 12)}…${h.slice(-6)}` : h;
}

/** Notes for one maker row. The amount shown has the estimated network fees taken out. */
export function makerNotes(host: string, version: string, ifFails: string): string[] {
  const notes = [
    `Maker ${host} sets its own price.`,
    "The amount you get already has the estimated network fees taken out: to start the swap, for the app's on-chain backup, and a small Monero fee. The maker pays its own redeem fee.",
    "Your own wallet's fee to send Bitcoin to the app is extra.",
    `If the swap does not complete, you also pay about ${ifFails} BTC in network fees to get the Bitcoin back, or more when the maker takes a deposit.`,
    "The app asks the maker for a firm price. It warns when that price is over 2% below the list price, and stops at over 5%.",
    `Maker runs version ${version || "unknown"}.`,
  ];
  if (!version || olderThan(version, MIN_MAKER_VERSION)) notes.push(`This maker runs a version older than ${MIN_MAKER_VERSION}, without known fixes.`);
  notes.push("Needs the eigenwallet desktop app.");
  return notes;
}

/** True when dotted version `a` is lower than `b`. Text after a dash is ignored. */
export function olderThan(a: string, b: string): boolean {
  const pa = a.split("-")[0]!.split(".").map((x) => Number(x) || 0);
  const pb = b.split("-")[0]!.split(".").map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return false;
}
