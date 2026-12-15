/**
 * What a route asks the user to accept. These are facts about the provider,
 * written from its own documents and terms, not opinions. The score in
 * score.ts turns them into numbers; the page shows them as sentences.
 */
export type ProviderId = "houdini" | "changenow" | "eigenwallet" | "exolix" | "godex" | "trocador" | "nanswap" | "wizardswap" | "oneclick" | "beluga" | "relay" | "lifi";

/**
 * Providers known to pay a shielded-only ZEC address (a u1 with no transparent part). Checked 2026-12-05:
 * 1Click pays shielded ZEC (its docs and our R3 and R4 routes). For the exchanges it is not checked, so they
 * get a transparent address (t1 or t3). Add an exchange here only with a dated source.
 */
export const PAYS_SHIELDED_ZEC: readonly ProviderId[] = ["oneclick"];

/** Who can hold the user's funds while a route runs. */
export type Custody =
  /** Nobody but the user and the counterparty; the protocol enforces the trade. */
  | "none"
  /** A company holds the deposit only until the payout is sent, minutes. */
  | "transit"
  /** A company holds the funds in its own accounts and settles later. */
  | "full";

/** KYCnot.me's scale: 0 never, 1 no mention, 2 rare, 3 may ask or hold mid flow, 4 mandatory. */
export type KycLevel = 0 | 1 | 2 | 3 | 4;

/**
 * What a company gets from our server. The API passes no user context to any company, so no route can name the
 * user's IP address, browser or time zone here. A company the user opens directly sees the IP: see `directConnection`.
 */
export type DataItem = "addresses" | "amounts";

export interface RouteFacts {
  provider: ProviderId;
  name: string;
  kind: "aggregator" | "instant_exchange" | "orderbook_bridge" | "atomic_swap";
  custody: Custody;
  /** Every party that can hold funds during the route, in order. */
  holders: string[];
  kyc: KycLevel;
  kycNote: string;
  /** The provider's terms let it hold or refuse a deposit after it arrived. */
  canHold: boolean;
  /** What our server sends the provider about the user, beyond the trade itself. */
  dataToProvider: DataItem[];
  /** The provider sees the user's connection directly, not through our server. */
  directConnection: boolean;
  openSource: boolean;
  sinceYear: number;
  rate: "floating" | "fixed";
  refundNote: string;
  geoNote: string;
  termsUrl: string;
  /**
   * How the user finishes: inside this app, on the provider's own app, or by signing a transaction in the user's own
   * phone wallet (WalletConnect). With "sign" there is no deposit address: the user's wallet calls the contract.
   */
  execution: "here" | "external" | "sign";
  /** Our trust tier, set by hand. `tierOf` lowers it when the evidence behind it is old or an incident is open. */
  tier: Tier;
  tierNote: string;
  /** Date (YYYY-MM-DD) of the oldest read behind this block. Stale after FACTS_STALE_DAYS. */
  factsReadAt: string;
  /** Where each fact in this block comes from, and when we read it. */
  sources: FactSource[];
  /** Operators with the same backend id share liquidity or payouts. See ownership.ts. */
  backend: string;
  /** What the provider pays us, from its own partner terms. "none" when nothing, or not known. Never used to rank. */
  income: string;
  /** Our own test swap, when there is one (YYYY-MM-DD). T1 needs one within 30 days. */
  testSwapAt?: string;
  incidents: Incident[];
}

/**
 * T1: listed over 6 months, no open freeze report, our own test swap within 30 days.
 * T2: new or not reviewed by us. T3: known rate disputes or freezes.
 */
export type Tier = "T1" | "T2" | "T3";

export interface FactSource {
  /** Which facts this source backs, in a few words. */
  about: string;
  url: string;
  /** YYYY-MM-DD. */
  readAt: string;
}

export interface Incident {
  /** bad_fill: paid less than quoted, or late past its own terms. */
  kind: "bad_fill" | "freeze" | "rate_dispute";
  /** YYYY-MM-DD. */
  at: string;
  note: string;
  url: string;
  resolved: boolean;
}

export const FACTS_STALE_DAYS = 30;

/**
 * The day of the last full read of every FACTS block. A test fails when any block was read more than FACTS_STALE_DAYS
 * before this day. Before a release, read the sources again, update the dates, and move this day to the release day.
 */
export const FACTS_REVIEWED_AT = "2026-12-09";
const DAY = 86_400_000;

/** Days since the date, whole days, from `now`. */
export function ageDays(date: string, now: number): number {
  return Math.floor((now - Date.parse(`${date}T00:00:00Z`)) / DAY);
}

/** True when the oldest read in the block is more than FACTS_STALE_DAYS old. */
export function factsStale(f: Pick<RouteFacts, "factsReadAt">, now: number): boolean {
  return ageDays(f.factsReadAt, now) > FACTS_STALE_DAYS;
}

/** The sources read more than FACTS_STALE_DAYS ago. */
export function staleSources(f: Pick<RouteFacts, "sources">, now: number): FactSource[] {
  return f.sources.filter((s) => ageDays(s.readAt, now) > FACTS_STALE_DAYS);
}

/** The stated tier, lowered to T2 without a recent test swap and to T3 with an open freeze or dispute. */
export function tierOf(f: Pick<RouteFacts, "tier" | "testSwapAt" | "incidents">, now: number): Tier {
  if (f.tier === "T3" || f.incidents.some((i) => !i.resolved && (i.kind === "freeze" || i.kind === "rate_dispute"))) return "T3";
  if (f.tier === "T1" && (!f.testSwapAt || ageDays(f.testSwapAt, now) > 30)) return "T2";
  return f.tier;
}

/** A bad fill in the last 30 days. Such a provider is shown but never picked for the user. */
export function recentBadFill(f: Pick<RouteFacts, "incidents">, now: number): Incident | undefined {
  return f.incidents.find((i) => i.kind === "bad_fill" && ageDays(i.at, now) <= 30);
}

export const FACTS: Record<ProviderId, RouteFacts> = {
  houdini: {
    provider: "houdini",
    name: "Houdini Swap",
    kind: "aggregator",
    custody: "transit",
    holders: ["The exchange Houdini picks (ChangeNOW, Changelly, StealthEX, Nexchange or a partner)"],
    kyc: 3,
    kycNote: "No account. The exchange behind the route screens the deposit and can hold it and ask for identity before it pays out.",
    canHold: true,
    // Its API needs user IP, browser and time zone headers. Houdini accepts our server's values in their place, so
    // it gets only the addresses and amounts.
    dataToProvider: ["addresses", "amounts"],
    directConnection: false,
    openSource: false,
    sinceYear: 2022,
    rate: "floating",
    refundNote: "The exchange that holds the funds refunds them, minus network fees. It can also freeze them if the law requires.",
    geoNote: "Terms exclude US persons, sanctioned countries and politically exposed persons. They ban a VPN, Tor or a proxy used to get around country blocks. The site blocks Tor and sanctioned countries.",
    termsUrl: "https://docs.houdini.com/products/swap-transfer/terms-of-service",
    execution: "here",
    tier: "T2",
    tierNote: "Listed since 2022. No test swap by us yet.",
    factsReadAt: "2026-12-09",
    sources: [
      { about: "terms, countries", url: "https://docs.houdini.com/products/swap-transfer/terms-of-service", readAt: "2026-12-09" },
      { about: "privacy, countries", url: "https://docs.houdini.com/overview/getting-started/privacy-and-compliance.md", readAt: "2026-12-09" },
      { about: "who holds the funds, refunds", url: "https://docs.houdini.com/partner-faqs.md", readAt: "2026-12-09" },
      { about: "exchanges it uses", url: "https://docs.houdini.com/overview/coverage-and-economy/chain-tokens-partners.md", readAt: "2026-12-09" },
      { about: "the user headers its API asks for", url: "https://docs.houdini.com/developer-hub/getting-started/authentication.md", readAt: "2026-12-09" },
      { about: "partner income: set per agreement", url: "https://docs.houdini.com/analytics-and-settlement.md", readAt: "2026-12-09" },
    ],
    backend: "houdini",
    income: "Houdini may pay us part of its own fee. Not confirmed. You pay the same price.",
    incidents: [],
  },
  changenow: {
    provider: "changenow",
    name: "ChangeNOW",
    kind: "instant_exchange",
    custody: "transit",
    holders: ["ChangeNOW"],
    kyc: 3,
    kycNote: "No account. An ID check comes first if you live in the EU, US, Japan, South Korea, Singapore, Hong Kong, the UAE, Australia or Canada. For others, ChangeNOW can hold a flagged deposit and ask for identity and source of funds. It can keep held funds for up to one year.",
    canHold: true,
    dataToProvider: ["addresses", "amounts"],
    directConnection: true,
    openSource: false,
    sinceYear: 2017,
    rate: "floating",
    refundNote: "Refund minus fees, after any checks, only to the sending address or the refund address set at the start. A wrong network, coin or memo costs 50 USD more.",
    geoNote: "Terms exclude the UK, India, Russia and sanctioned countries. US users need a verified account. ChangeNOW may seize funds from excluded countries.",
    termsUrl: "https://changenow.io/terms-of-use/changenow-terms",
    execution: "external",
    tier: "T2",
    tierNote: "Listed since 2017. On 2026-10-15 it fixed a flaw on its website that could show emails and swap details. It says no funds were at risk. No test swap by us yet.",
    factsReadAt: "2026-12-09",
    sources: [
      { about: "terms, custody, ID checks, refunds, countries", url: "https://changenow.io/terms-of-use/changenow-terms", readAt: "2026-12-09" },
      { about: "holds and identity checks", url: "https://changenow.io/terms-of-use/aml-kyc", readAt: "2026-12-09" },
      { about: "data it collects", url: "https://changenow.io/privacy-policy", readAt: "2026-12-09" },
      { about: "partner income: 0.4% standard for affiliates, not used here", url: "https://changenow.io/terms-of-use/affiliate-program", readAt: "2026-12-09" },
      { about: "since 2017", url: "https://changenow.io/about", readAt: "2026-12-09" },
      { about: "payout delays and outages", url: "https://status.changenow.io", readAt: "2026-12-09" },
      { about: "website flaw fixed on 2026-10-15, no funds at risk", url: "https://decrypt.co/381108/changenow-announces-now-ai-after-resolving-website-integration-vulnerability", readAt: "2026-12-09" },
    ],
    backend: "changenow",
    income: "none",
    incidents: [],
  },
  eigenwallet: {
    provider: "eigenwallet",
    name: "eigenwallet",
    kind: "atomic_swap",
    custody: "none",
    holders: [],
    kyc: 0,
    kycNote: "No company. You swap with another person's node. If the other side stops, your app can take the Bitcoin back after a timeout.",
    canHold: false,
    dataToProvider: [],
    directConnection: true,
    openSource: true,
    sinceYear: 2021,
    rate: "fixed",
    refundNote: "Bitcoin comes back after 30 blocks, about 5 hours, minus network fees. Some makers may keep a deposit of up to 20%. Open the app in time: after 144 more blocks, about a day, the maker can take the Bitcoin.",
    geoNote: "No restriction. The counterparty can refuse any trade.",
    termsUrl: "https://github.com/eigenwallet/core",
    execution: "external",
    tier: "T2",
    tierNote: "Protocol since 2021. Each maker is a separate person. Use app version 5.1.0 or newer. One taker on version 5.0.3 got about half of what was due (issue 1257, 2026-11-14); a maintainer says it was an app fault and the user was paid back. Since 4.6.6 (2026-05-27) both sides reject a fee that is too far off. A user in issue 1257 says they lost about 120 XMR in an exploit in May 2026 and got 6 XMR back. No test swap by us yet.",
    factsReadAt: "2026-12-09",
    sources: [
      { about: "protocol, license", url: "https://github.com/eigenwallet/core/tree/93839a2d2d3740048000c0651c0a461ea99d8c2b", readAt: "2026-12-09" },
      { about: "refund timeouts", url: "https://github.com/eigenwallet/core/blob/93839a2d2d3740048000c0651c0a461ea99d8c2b/swap-env/src/env.rs", readAt: "2026-12-09" },
      { about: "maker deposit of up to 20%", url: "https://github.com/eigenwallet/core/blob/93839a2d2d3740048000c0651c0a461ea99d8c2b/swap-env/src/config.rs", readAt: "2026-12-09" },
      { about: "Bitcoin fees the taker pays", url: "https://github.com/eigenwallet/core/blob/93839a2d2d3740048000c0651c0a461ea99d8c2b/swap-core/src/bitcoin/fees.rs", readAt: "2026-12-09" },
      { about: "app changes, the on-chain backup", url: "https://github.com/eigenwallet/core/blob/93839a2d2d3740048000c0651c0a461ea99d8c2b/CHANGELOG.md", readAt: "2026-12-09" },
      { about: "one low fill and its reply, a user's report of a loss in May 2026", url: "https://github.com/eigenwallet/core/issues/1257", readAt: "2026-12-09" },
      { about: "fee checks added in 4.6.6", url: "https://github.com/eigenwallet/core/pull/1051", readAt: "2026-12-09" },
      { about: "maker list and prices", url: "https://api.eigenwallet.org/api/list", readAt: "2026-12-09" },
    ],
    backend: "eigenwallet-maker",
    income: "none",
    incidents: [],
  },
  exolix: {
    provider: "exolix",
    name: "Exolix",
    kind: "instant_exchange",
    custody: "transit",
    holders: ["Exolix", "The exchange Exolix passes the trade to"],
    kyc: 3,
    kycNote: "No account. Exolix screens deposits. Exolix or the exchange it passes the trade to can hold a flagged deposit and ask for identity and source of funds. OrangeFren reports that Exolix may give a worse rate, up to 2.5%, on deposits its AML check flags. Exolix's terms say there is no other fee during the swap.",
    canHold: true,
    dataToProvider: ["addresses", "amounts"],
    directConnection: false,
    openSource: false,
    sinceYear: 2018,
    rate: "floating",
    refundNote: "Full refund for an Exolix error. For a user error, a refund with a fee or none.",
    geoNote: "Its AML policy excludes residents of countries under full sanctions, with no list.",
    termsUrl: "https://exolix.com/terms",
    execution: "here",
    tier: "T2",
    tierNote: "Listed since 2018. It passes trades to other exchanges. No test swap by us yet.",
    factsReadAt: "2026-12-09",
    sources: [
      { about: "terms, refunds, no fee beyond the rate", url: "https://exolix.com/terms", readAt: "2026-12-15" },
      { about: "report: worse rate up to 2.5% on flagged deposits", url: "https://orangefren.com/service/exolix/", readAt: "2026-12-15" },
      { about: "holds, identity checks, other exchanges, countries", url: "https://exolix.com/aml-kyc", readAt: "2026-12-09" },
      { about: "no deposit storage, since 2018", url: "https://exolix.com/faq", readAt: "2026-12-09" },
      { about: "fixed and floating rates", url: "https://exolix.com/about", readAt: "2026-12-09" },
      { about: "partner income: needs a partner key, none used here", url: "https://exolix.com/affiliate-program", readAt: "2026-12-09" },
    ],
    backend: "exolix",
    income: "none",
    incidents: [],
  },
  godex: {
    provider: "godex",
    name: "Godex",
    kind: "instant_exchange",
    custody: "transit",
    holders: ["Godex"],
    kyc: 3,
    kycNote: "No account. Godex can hold a deposit its checks flag and ask for identity.",
    canHold: true,
    dataToProvider: [],
    directConnection: true,
    openSource: false,
    sinceYear: 2018,
    rate: "fixed",
    refundNote: "Refund case by case through support, within 90 days. None for orders of 30 USD or less.",
    geoNote: "Terms exclude the US, Iran, Cuba, North Korea, Syria and more.",
    termsUrl: "https://godex.io/terms-of-use",
    execution: "external",
    tier: "T2",
    tierNote: "Listed since 2018. No test swap by us yet.",
    factsReadAt: "2026-11-03",
    sources: [
      { about: "terms, custody, refunds, countries", url: "https://godex.io/terms-of-use", readAt: "2026-11-03" },
    ],
    backend: "godex",
    income: "none",
    incidents: [],
  },
  trocador: {
    provider: "trocador",
    name: "Trocador",
    kind: "aggregator",
    custody: "transit",
    holders: ["The exchange Trocador lists"],
    kyc: 3,
    kycNote: "No account. Trocador grades each exchange A to D. Any exchange can hold a deposit and ask for identity.",
    canHold: true,
    dataToProvider: ["addresses", "amounts"],
    directConnection: false,
    openSource: false,
    sinceYear: 2022,
    rate: "floating",
    refundNote: "The exchange refunds to the address you give. Trocador's Guarantee may repay part of a trade, but not for high AML risk, police or legal holds, or exchanges rated D. Claim within 10 days.",
    geoNote: "Terms exclude the US, the EEA, China, Russia, Iran and other listed countries, for residents and citizens.",
    termsUrl: "https://trocador.app/en/termsofuse/",
    execution: "here",
    tier: "T2",
    tierNote: "Listed since 2022. Each exchange it lists is reviewed by Trocador, not by us. No test swap by us yet.",
    factsReadAt: "2026-12-03",
    sources: [
      { about: "terms, countries, refunds", url: "https://trocador.app/en/termsofuse/", readAt: "2026-12-03" },
      { about: "data kept", url: "https://trocador.app/en/privacypolicy/", readAt: "2026-12-03" },
      { about: "partner income at markup 0, refund address", url: "https://trocador.app/en/docs/", readAt: "2026-12-03" },
      { about: "who holds the funds, commission", url: "https://trocador.app/en/about/", readAt: "2026-12-03" },
      { about: "affiliate program limits", url: "https://trocador.app/en/affiliate/", readAt: "2026-12-03" },
    ],
    backend: "trocador",
    income: "Trocador pays us half of its own commission. You pay the same rate as on trocador.app.",
    incidents: [],
  },
  nanswap: {
    provider: "nanswap",
    name: "Nanswap",
    kind: "instant_exchange",
    custody: "transit",
    holders: ["Nanswap", "ChangeNOW (fills the Monero trade)"],
    kyc: 3,
    kycNote: "No account. Nanswap can freeze a flagged deposit for as long as it needs and ask for ID and source of funds. ChangeNOW or EasyBit fills the trade.",
    canHold: true,
    dataToProvider: [],
    directConnection: true,
    openSource: false,
    sinceYear: 2021,
    rate: "floating",
    refundNote: "Refund case by case, minus fees, in up to 20 business days.",
    geoNote: "Terms exclude the US and its territories, Iran, Cuba, Syria, North Korea, Crimea, Sudan, Bangladesh, Bolivia and countries under UN sanctions. Nanswap may seize funds from users there.",
    termsUrl: "https://nanswap.com/terms-of-service",
    execution: "external",
    tier: "T2",
    tierNote: "Listed since 2021. No test swap by us yet.",
    factsReadAt: "2026-12-09",
    sources: [
      { about: "terms, custody, refunds, countries", url: "https://nanswap.com/terms-of-service", readAt: "2026-12-09" },
      { about: "data it collects", url: "https://nanswap.com/privacy-policy", readAt: "2026-12-09" },
      { about: "same payout transaction as ChangeNOW", url: "https://orangefren.com/blog/mystery_swapper_2026_11/", readAt: "2026-12-09" },
    ],
    backend: "changenow",
    income: "none",
    incidents: [],
  },
  wizardswap: {
    provider: "wizardswap",
    name: "WizardSwap",
    kind: "instant_exchange",
    custody: "transit",
    holders: ["WizardSwap"],
    kyc: 2,
    kycNote: "No account. Its pages state no KYC policy. Its FAQ says it may freeze and seize stolen funds.",
    canHold: true,
    dataToProvider: ["addresses", "amounts"],
    directConnection: false,
    openSource: false,
    sinceYear: 2020,
    rate: "floating",
    refundNote: "A short deposit is partly filled. A late deposit gets the rate at that time. A failed order goes back to your refund address, minus the network fee.",
    geoNote: "No published country list.",
    termsUrl: "https://www.wizardswap.io/faq",
    execution: "here",
    tier: "T2",
    tierNote: "Listed since 2020. No test swap by us yet.",
    factsReadAt: "2026-12-09",
    sources: [
      { about: "freeze policy, custody, fee of about 2.2%, short and late deposits", url: "https://www.wizardswap.io/faq", readAt: "2026-12-09" },
      { about: "service, no country list", url: "https://www.wizardswap.io/", readAt: "2026-12-09" },
      { about: "order window, refund address, partner income needs a key", url: "https://www.wizardswap.io/api", readAt: "2026-12-09" },
    ],
    backend: "wizardswap",
    income: "none",
    incidents: [],
  },
  oneclick: {
    provider: "oneclick",
    name: "1Click (NEAR Intents)",
    kind: "orderbook_bridge",
    custody: "transit",
    holders: ["1Click (NEAR Intents)", "a bridge or router it uses on some routes"],
    kyc: 3,
    kycNote: "No account. 1Click screens each swap. It can delay, block or reject a swap and need not tell you. It shares data with analytics firms and law enforcement.",
    canHold: true,
    dataToProvider: ["addresses", "amounts"],
    directConnection: false,
    openSource: false,
    sinceYear: 2024,
    rate: "floating",
    refundNote: "If the swap does not fill before its deadline, 1Click sends the deposit back to your refund address, minus a refund fee. Its terms do not promise a refund, and it does not review user errors under 300 USD.",
    geoNote: "Terms exclude restricted persons and restricted countries.",
    termsUrl: "https://docs.near-intents.org/security-compliance/terms-of-service.md",
    execution: "here",
    tier: "T2",
    tierNote: "Halted on 2026-10-01 after an exploit. The attacker returned the funds. No test swap by us yet.",
    factsReadAt: "2026-12-09",
    sources: [
      { about: "terms: holds, refunds, data sharing, countries", url: "https://docs.near-intents.org/security-compliance/terms-of-service.md", readAt: "2026-12-09" },
      { about: "terms s.4.1(b): no public benchmarking without consent. We have 1Click's permission to compare its prices.", url: "https://docs.near-intents.org/security-compliance/terms-of-service.md", readAt: "2026-12-09" },
      { about: "terms s.4.1(h): each swap shows the user's own wallet address, not an intermediary wallet. s.7.11(c): an unfilled swap goes back to its fixed address", url: "https://docs.near-intents.org/security-compliance/terms-of-service.md", readAt: "2026-12-09" },
      { about: "fees: no app fee from us, 1Click keeps its own", url: "https://docs.near-intents.org/resources/fees.md", readAt: "2026-12-09" },
      { about: "refund fee", url: "https://docs.near-intents.org/api-reference/oneclick/request-a-swap-quote", readAt: "2026-12-09" },
      { about: "smallest amounts on some chains", url: "https://docs.near-intents.org/resources/swap-limits.md", readAt: "2026-12-09" },
      { about: "token list, quote and status API", url: "https://1click.chaindefuser.com/v0/tokens", readAt: "2026-12-09" },
      { about: "exploit, funds returned", url: "https://decrypt.co/380014/near-intents-recovers-3-8-million-after-48-hour-ultimatum", readAt: "2026-12-09" },
    ],
    backend: "oneclick",
    income: "none",
    incidents: [
      { kind: "freeze", at: "2026-10-01", note: "Swaps halted after a 3.8M USD exploit. The attacker returned the funds.", url: "https://decrypt.co/380014/near-intents-recovers-3-8-million-after-48-hour-ultimatum", resolved: true },
    ],
  },
  beluga: {
    provider: "beluga",
    name: "Beluga",
    kind: "instant_exchange",
    custody: "transit",
    holders: ["Beluga", "Hyperliquid and the asset bridges Beluga uses"],
    kyc: 3,
    kycNote: "No account and no identity check for an order. Beluga screens addresses before the swap. A flagged order goes to refund and can need further checks. A large order can wait for a manual review.",
    canHold: true,
    // Without a partner key: our server sends the pair and the amount, for the quote only, and the user gives the
    // addresses on beluga.to. With BELUGA_GATE and BELUGA_KEY the adapter makes the order here and sends both addresses
    // too (see beluga.ts).
    dataToProvider: ["amounts"],
    directConnection: true,
    openSource: false,
    sinceYear: 2026,
    rate: "floating",
    refundNote: "Refund in the coin you sent, minus the network fee. It goes to the refund address you gave, which cannot be changed, or to the sending address. XMR refunds always need an address from you, through support.",
    geoNote: "Its compliance policy excludes sanctioned persons and residents of Cuba, Iran, North Korea, Crimea, Donetsk, Luhansk, Kherson and Zaporizhzhia. Beluga can close other countries. Minimum age 18.",
    termsUrl: "https://beluga.to/docs/terms",
    execution: "external",
    tier: "T2",
    tierNote: "New service since November 2026. Operator not named. Holds your coins for minutes. We show it up to 10,000 USD. Its separate XMR2 bridge counted one credit twice on 2026-11-15, by its own status page. The bridge runs again. No test swap by us yet.",
    factsReadAt: "2026-12-09",
    sources: [
      { about: "terms, custody, age limit, review of large orders", url: "https://beluga.to/docs/terms", readAt: "2026-12-09" },
      { about: "fees, limits, waiting times", url: "https://beluga.to/docs/fees", readAt: "2026-12-09" },
      { about: "screening, holds, countries", url: "https://beluga.to/docs/compliance-policy", readAt: "2026-12-09" },
      { about: "flagged deposits, further checks", url: "https://beluga.to/docs/faq", readAt: "2026-12-09" },
      { about: "refunds", url: "https://beluga.to/docs/refund-policy", readAt: "2026-12-09" },
      { about: "data kept", url: "https://beluga.to/docs/privacy", readAt: "2026-12-09" },
      { about: "every order goes through Hyperliquid", url: "https://beluga.to/docs/exchange", readAt: "2026-12-09" },
      { about: "the keyless quote API", url: "https://beluga.to/docs/api/quote", readAt: "2026-12-09" },
      { about: "rate limits, keys for orders", url: "https://beluga.to/docs/limits", readAt: "2026-12-09" },
      { about: "partner income: needs a key, none used here", url: "https://beluga.to/docs/integrators", readAt: "2026-12-09" },
      { about: "bridge counting error on 2026-11-15, all parts on now", url: "https://beluga.to/api/status", readAt: "2026-12-09" },
      { about: "listed since November 2026", url: "https://orangefren.com/service/beluga/", readAt: "2026-12-09" },
    ],
    backend: "beluga",
    income: "none",
    incidents: [],
  },
  relay: {
    provider: "relay",
    name: "Relay",
    kind: "orderbook_bridge",
    custody: "transit",
    holders: ["Relay (its deposit address, then its contract)", "the solver that fills the order"],
    kyc: 3,
    kycNote: "No account and no identity check in its docs. Relay checks every address with TRM Labs, Chainalysis, ZeroShadow and its own block list, at the quote and again before the fill. A flagged fill stops and the funds stay in its contract until the sending address takes them out.",
    canHold: true,
    dataToProvider: ["addresses", "amounts"],
    directConnection: false,
    openSource: false,
    sinceYear: 2023,
    rate: "floating",
    refundNote: "If the fill fails or the deposit is too small for the fees, Relay sends it back to your refund address on the source chain, minus the gas for the refund. A deposit too small for that gas is not sent back. A token it does not support is not sent back and can be lost.",
    geoNote: "Its terms page refuses our reads. A copy from May 2026 excludes sanctioned persons and Cuba, Iran, North Korea, Syria, Crimea, Donetsk, Luhansk and other places under full US sanctions. Run by Uneven Labs, Inc.",
    termsUrl: "https://relay.link/terms",
    execution: "here",
    tier: "T2",
    tierNote: "Running since 2023. Its API showed orders before they ran, and bots used this against about 5,600 users; Relay said it would pay them back. A news report says about 38M USD linked to North Korea went through Relay on 2026-10-31 while its address checks were on. No test swap by us yet.",
    factsReadAt: "2026-12-08",
    sources: [
      { about: "deposit addresses, refunds, refund address, no deposit window", url: "https://docs.relay.link/features/deposit-addresses", readAt: "2026-12-09" },
      { about: "who holds the deposit: a key inside a secure enclave (TEE), sweeps only to its contract", url: "https://docs.relay.link/references/protocol/components/deposit-addresses", readAt: "2026-12-09" },
      { about: "the contract, solvers fill with their own funds", url: "https://docs.relay.link/references/protocol/security", readAt: "2026-12-09" },
      { about: "address checks and holds", url: "https://docs.relay.link/security/transaction-screening", readAt: "2026-12-09" },
      { about: "status words", url: "https://docs.relay.link/references/api/get-intents-status-v3", readAt: "2026-12-09" },
      { about: "quote v3 needs a key, 50 quotes a minute with a key", url: "https://docs.relay.link/references/api/api-keys", readAt: "2026-12-09" },
      { about: "chains and tokens", url: "https://api.relay.link/chains", readAt: "2026-12-09" },
      { about: "terms, operator: the page refuses our reads", url: "https://relay.link/terms", readAt: "2026-12-08" },
      { about: "terms copy of May 2026: countries, operator", url: "https://web.archive.org/web/20260505110759id_/https://relay.link/terms", readAt: "2026-12-09" },
      { about: "North Korea funds through Relay on 2026-10-31", url: "https://cryptobriefing.com/north-korean-hackers-relay-protocol-38m/", readAt: "2026-12-09" },
      { about: "orders shown early, users paid back, report dated 2026-09-29", url: "https://www.odaily.news/en/newsflash/521108", readAt: "2026-12-09" },
    ],
    backend: "relay",
    income: "none",
    incidents: [
      { kind: "bad_fill", at: "2026-09-29", note: "Its API showed orders before they ran. Bots traded ahead of about 5,600 users. Relay said it would pay back about 312,000 USD. The date is from a third party.", url: "https://www.odaily.news/en/newsflash/521108", resolved: true },
    ],
  },
  lifi: {
    provider: "lifi",
    name: "LI.FI",
    kind: "aggregator",
    custody: "transit",
    holders: ["The bridge LI.FI picks (for example CCTP, Across, Relay or Layerswap)"],
    kyc: 1,
    kycNote: "No account and no identity check in its docs. You sign in your own wallet. The bridge LI.FI picks has its own terms.",
    canHold: false,
    dataToProvider: ["addresses", "amounts"],
    directConnection: false,
    openSource: true,
    sinceYear: 2022,
    rate: "floating",
    refundNote: "If the bridge fails, the coins go back to the wallet that signed, on the chain they left from, minus gas. Sometimes the bridge pays a different token on the target chain. The gas you paid is not given back.",
    geoNote: "Terms exclude sanctioned persons, places under full UN, EU, US or UK sanctions, and all US persons. Run by LI.FI Service GmbH, Berlin.",
    termsUrl: "https://li.fi/legal/terms-and-conditions/",
    execution: "sign",
    tier: "T2",
    tierNote: "Running since 2022. Its contract was attacked in July 2024 through approvals with no limit, by its own report. Here each approval is for the exact amount only. LI.FI keeps a fee of 0.25%, inside the price. No test swap by us yet.",
    factsReadAt: "2026-12-09",
    sources: [
      { about: "quote, status and chains API, no key", url: "https://docs.li.fi/api-reference/get-a-quote-for-a-token-transfer", readAt: "2026-12-09" },
      { about: "rate limits: 75 quotes in two hours with no key", url: "https://docs.li.fi/api-reference/rate-limits", readAt: "2026-12-09" },
      { about: "the contract address on each chain", url: "https://docs.li.fi/smart-contracts/deployments-contract-addresses", readAt: "2026-12-09" },
      { about: "contract code, open source", url: "https://github.com/lifinance/contracts", readAt: "2026-12-09" },
      { about: "July 2024 attack through approvals with no limit", url: "https://li.fi/knowledge-hub/incident-report-16th-july", readAt: "2026-12-09" },
      { about: "fee of 0.25%, from a live quote", url: "https://li.quest/v1/quote", readAt: "2026-12-09" },
      { about: "terms: countries, operator, no holds", url: "https://li.fi/legal/terms-and-conditions/", readAt: "2026-12-09" },
    ],
    backend: "lifi",
    income: "none",
    incidents: [],
  },
};
