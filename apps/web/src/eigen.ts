import type { AppMaker, MakerView, PublicQuote, QuotesResponse } from "./api";

/**
 * The way to an eigenwallet swap. Our page only picks the maker: the swap runs in the eigenwallet desktop app.
 * Each line below follows what the app (version 5.1.0) shows: the Swap page, the "Click to view offers" button,
 * the deposit address of the app's own Bitcoin wallet, the offer list with each maker's peer ID, price and limits,
 * the Select and Confirm buttons, and the Redeem Policy setting.
 */

/** The official download page the project's own README points to. */
export const EIGEN_DOWNLOAD = "https://github.com/eigenwallet/core/releases/latest";
/** The oldest app version we tell people to use. The facts say the same. */
export const EIGEN_MIN_APP = "5.1.0";

/** The route id our eigenwallet provider gives a maker: the last 8 characters of its peer ID. */
export const makerRouteId = (peerId: string): string => `eigenwallet:${peerId.slice(-8)}`;

/** The route for this maker in the current prices, when there is one. */
export function routeOfMaker(res: Pick<QuotesResponse, "routes"> | null | undefined, peerId: string): string | null {
  const id = makerRouteId(peerId);
  return res?.routes.some((r) => r.routeId === id) ? id : null;
}

/**
 * Every peer ID starts with "12D3KooW", and the app cuts long text at the end. So the first 14 characters are what
 * the user can see and compare in the app's list.
 */
export function peerHead(peerId: string): string {
  return peerId.length > 16 ? `${peerId.slice(0, 14)}…` : peerId;
}

/** A price in BTC per XMR as the app writes it: 8 decimals and the unit "XMR/BTC". */
export function appRate(btcPerXmr: string | undefined | null): string | null {
  const n = Number(btcPerXmr);
  return btcPerXmr && Number.isFinite(n) && n > 0 ? `${n.toFixed(8)} XMR/BTC` : null;
}

/** A maker's limits as the app writes them: BTC with 6 decimals, "min – max". */
export function appLimits(minBtc: string | undefined | null, maxBtc: string | undefined | null): string | null {
  const a = Number(minBtc);
  const b = Number(maxBtc);
  if (!minBtc || !maxBtc || !Number.isFinite(a) || !Number.isFinite(b) || b <= 0) return null;
  return `${a.toFixed(6)} BTC – ${b.toFixed(6)} BTC`;
}

/** The maker block from a quote, or from a board row when there is no quote for it. */
export function appMakerOf(q: Pick<PublicQuote, "maker"> | undefined): AppMaker | null {
  return q?.maker?.peerId ? q.maker : null;
}
/** The peer ID at the end of a multiaddr ("…/p2p/<peer ID>"), for an answer without the maker block. */
export function peerFromAddr(addr: string | undefined): AppMaker | null {
  const m = addr ? /\/p2p\/([1-9A-HJ-NP-Za-km-z]+)$/.exec(addr) : null;
  return m ? { peerId: m[1]! } : null;
}
export function appMakerOfBoard(m: Pick<MakerView, "peer" | "price" | "minBtc" | "maxBtc">): AppMaker {
  return { peerId: m.peer, ...(m.price ? { rate: m.price } : {}), ...(m.minBtc ? { minBtc: m.minBtc } : {}), ...(m.maxBtc ? { maxBtc: m.maxBtc } : {}) };
}

export interface GuideStep { key: "get" | "where" | "open" | "send" | "select" | "confirm" | "wait"; title: string; text: string }

/** What the user swaps, when the guide comes from a route with an amount. */
export interface GuideAmount { send: string; get: string }

/**
 * The steps in the app, in order. `refund` is the refund line of the facts, so no number here is our own.
 * With no amount (opened from the list of makers), the deposit step says to send what you want to swap.
 */
export function guideSteps(amt: GuideAmount | null, refund: string): GuideStep[] {
  return [
    { key: "get", title: "Get the app", text: `Download eigenwallet from its official page. Use version ${EIGEN_MIN_APP} or newer.` },
    {
      key: "where", title: "Choose where your XMR goes",
      text: "The app puts the XMR in its own Monero wallet. To get it at a different address, set it in the app before you start: Settings, Redeem Policy, External. Then type the address in \"External Monero redeem address\". You type it in the app only. This page never sees it.",
    },
    { key: "open", title: "Open the Swap page", text: "In the app, open Swap. Then click the button \"Click to view offers\"." },
    {
      key: "send", title: "Send Bitcoin to the app",
      text: `The app shows a deposit address for its own Bitcoin wallet. ${amt ? `Send ${amt.send} BTC to it.` : "Send the BTC you want to swap to it."} The app swaps all the Bitcoin in that wallet, so send only what you want to swap. The app keeps a small part for fees and shows the rest as \"Available to swap\".`,
    },
    { key: "select", title: "Select this maker", text: "Find the offer with the peer ID below. Each offer shows its peer ID at the top. The app shows 3 offers on each page. Use the page numbers below the list to see more offers. Click Select. Select works only when the app has enough Bitcoin for that maker." },
    { key: "confirm", title: "Confirm", text: `The app shows what you send, what you get and the fees. Click Confirm before the offer ends.${amt ? ` You get about ${amt.get} XMR.` : ""}` },
    { key: "wait", title: "Keep the app open", text: `Keep the app open until the swap is done.${refund ? ` If the swap fails: ${refund}` : ""}` },
  ];
}

/** When the app does not list this maker. We do not tell users to add anything to the app. */
export const NOT_LISTED = "Look at all the pages of the offer list first. The app finds makers by itself. It may not see this maker yet. Wait a few minutes and look again, or pick a different maker here.";
