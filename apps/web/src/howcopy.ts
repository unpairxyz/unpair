import { FEE_POLICY, SPLIT_CAP_POINTS } from "@unpair/core";

/**
 * The words of the /how page. Each claim here comes from the code: the fee from FEE_POLICY, the pick rule from
 * score.ts, what this site sees from knowledge.ts and app.ts, what the browser keeps from links.ts, checks.ts and
 * nav.ts. Change the code and these words together.
 */
export interface HowSection {
  id: string;
  title: string;
  paras: string[];
  /** Short points, shown as a list after the paragraphs. */
  list?: string[];
}

/** Open order links stay in this browser this many days at most (links.ts). */
export const KEEP_DAYS = 30;
/** At most this many order links stay in this browser (links.ts). */
export const KEEP_MAX = 10;
/** A finished order stays in this browser this many days (KEEP_ENDED_MS in links.ts). */
export const KEEP_DONE_DAYS = 7;

export const HOW_TITLE = "How Unpair works";

/** The meta description of the page. */
export const HOW_DESCRIPTION = "How Unpair compares swap routes for Monero, Zcash and other coins: who sees what, what we keep, fees, risks and help.";

export const HOW_LEAD = [
  "Unpair compares swap prices for Monero (XMR), Zcash (ZEC) and many other coins. You choose the coin you send, the coin you get and the amount. We ask many swap companies for a price at the same time. Then we show each route with its price, its time and who sees what.",
  "You choose a route. The company on that route does the swap. You send the coins from your own wallet. This site has no wallet, and it never holds your coins.",
];

export const HOW_SECTIONS: HowSection[] = [
  {
    id: "ways",
    title: "Swap now or Swap in 2 parts",
    paras: [
      "Swap now: you make one order. You send your coins, and the company sends the coin you want to your address.",
      "Swap in 2 parts: part 1 swaps your coins to XMR or ZEC, paid to your own wallet. Part 2 swaps from that wallet to the coin you want. A different company does each part. You start part 2 when you are ready.",
      "In 2 parts, the company of part 1 sees what you send. The company of part 2 sees where the coins go. Each part has its own fees and takes its own time.",
    ],
  },
  {
    id: "prices",
    title: "How we compare prices",
    paras: [
      "We ask each company that takes your pair for a price, all at the same time. Each price already has the company's fee and spread in it. The network fee to send your coins is extra.",
      "We compare what you get with a market price: the median of recent prices from several public venues. A price older than 5 minutes is not used.",
      `We pick the route that gives you the most coins. When a route where no swap company sees both sides costs at most ${SPLIT_CAP_POINTS}% more, we pick that one and show the other next to it. You can turn this off with "Use 2 unrelated companies".`,
      "A company with a recent bad fill, or an open report of frozen funds, is shown but not picked. What a company pays us never changes the pick or the order of the list.",
      "You can sort all routes by price, speed, trust or 2 companies. Trust goes down for each party that can hold your coins, for how long, for the chance that it asks for ID, and for closed code.",
      "Most prices float. A price on the page lasts about 1 minute. The company sets the final amount when your coins arrive, so you can get a little more or less.",
    ],
  },
  {
    id: "who",
    title: "Who sees what",
    paras: [],
    list: [
      "Cloudflare, our network provider, runs in front of this site. It sees your IP address, your country and each request. It also sees the addresses and amounts you send to our server.",
      "Our server sees the pair and the amount when it asks for prices. When you make an order here, it also sees your payout and refund addresses while it makes the order. It keeps none of them.",
      "Houdini's API asks for an IP address, a browser name and a time zone. Our server sends its own values, not yours. So Houdini does not get your IP address, browser or time zone.",
      "Each company sees the addresses and amounts of its own order. So does an exchange that it passes the order to. Each route shows these names.",
      "When you finish on a company's own site or app, that company also sees your IP address.",
      "For an atomic swap with eigenwallet there is no company. The maker sees your Bitcoin side only.",
      "For a route you sign on your phone (LI.FI), the page and your phone talk through the WalletConnect relay. The relay sees the IP addresses of both. It cannot read the messages. The page never sees your keys.",
      "The blockchain: on Bitcoin, Ethereum and most other chains, anyone can see the addresses and amounts of a transaction. A transparent Zcash address (t1 or t3) is public too. Monero and shielded Zcash do not show them.",
    ],
  },
  {
    id: "store",
    title: "What we store",
    paras: [
      "Our server has no accounts and no database of orders. When you make an order, the server seals its details into a code that only the server can open. Your browser keeps that code in the order link, after the # sign. The page sends the code in the body of a request, not in the address.",
      `This browser keeps your open order links, so you can find them again. A finished order stays ${KEEP_DONE_DAYS} days, so you still have its order ID for support. Each link stays ${KEEP_DAYS} days at most, and the list holds ${KEEP_MAX} orders at most. You can remove them in Orders.`,
      "Options can keep the last pair and amount. This is off until you turn it on. Options also keeps a scrambled code of each payout address you use, so the page can tell you when you use one again. You can delete these codes.",
      "Our server keeps prices in memory for about 10 minutes, so an order can use the price you saw. To stop abuse, it counts requests for 1 minute with a scrambled code of your IP address, in memory only.",
      "For some companies, our server reads the payout on the blockchain to see how close it came to the quote. You can also tell us what you received. We keep only counts.",
      "If you lose the order link and this browser forgets it, we cannot find your order. The company still can.",
    ],
  },
  {
    id: "fees",
    title: "Fees",
    paras: [
      `Unpair adds ${FEE_POLICY.ourFeePct}% until ${FEE_POLICY.zeroUntil}. After that, at most ${FEE_POLICY.maxAfterPct}%.`,
      "Each company keeps its own fee. It is already in the amount you get. You also pay the network fee to send your coins.",
      "Some companies may pay us a part of their own fee. You pay the same price, and it does not change the pick.",
    ],
  },
  {
    id: "risks",
    title: "Risks",
    paras: [],
    list: [
      "A company holds your coins from when they arrive until it pays out. This is usually some minutes.",
      "A company can hold a deposit and ask for ID and the source of the funds. Some can keep held funds for a long time. ChangeNOW says up to one year. Read the company's terms on the route.",
      "The price can change before your coins arrive.",
      "Send the exact coin, on the exact network, with the memo when there is one. A wrong one can cost a fee or be lost.",
      "Some companies pay ZEC only to a transparent address (t1 or t3). Then anyone can see that payment on the Zcash chain. Move the ZEC to your shielded balance before you send it on.",
      "An atomic swap needs the eigenwallet app. Keep it open, or open it again in time. If the swap stops, the app can take your Bitcoin back after about 5 hours. If the app stays closed for about one more day, the maker can take the Bitcoin. Some makers can keep a deposit of up to 20%.",
      "First time? Try a small amount.",
      "Nothing on this site is advice.",
    ],
  },
  {
    id: "who-can",
    title: "Where it works",
    paras: [
      "Our server refuses requests from Cuba, Iran, North Korea and Syria, by the country Cloudflare reports. Some companies exclude more places in their terms. There, we do not show their routes.",
    ],
  },
  {
    id: "help",
    title: "Help with an order",
    paras: [
      "We never hold your coins, so we cannot send them back or make an order go faster. The company on your route can.",
      "Open your order and go to Details. Copy the company's order ID. Then contact that company's support and give them the ID.",
      "If you lose the order link, the company's own page still shows your order.",
    ],
  },
];

/** The companies section: its words around the live list from the server. */
export const COMPANIES_TITLE = "The companies we ask";
export const COMPANIES_LEAD = "This list comes from our server now. Each company runs its swaps under its own terms.";
export const COMPANIES_FAILED = "The list did not load. Try again later.";

/** One plain line for each kind of company. */
export function kindLine(kind: string, execution: string): string {
  if (kind === "atomic_swap") return "Atomic swaps with other people, in the eigenwallet app.";
  if (execution === "sign") return "You sign the swap in your own phone wallet.";
  if (kind === "aggregator") return "Passes your swap to an exchange it picks.";
  if (kind === "orderbook_bridge") return "A swap network that works across chains.";
  return "Swap company.";
}
