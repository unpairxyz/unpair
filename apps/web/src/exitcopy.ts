import { FEE_POLICY } from "@unpair/core";
import { COINEX_END, KUCOIN_END } from "./banner";

/**
 * The words of the /leave-kucoin-xmr page. The dates come from banner.ts, where each one has its public source.
 * KuCoin (checked 2026-12-13): "The withdrawal service for XMR will be closed at 8:00 on December 31, 2026 (UTC)."
 * Deposits "will remain closed", and trading ended 2026-11-30 08:00 UTC.
 * It also says: "KuCoin may close the withdrawal service before the scheduled deadline".
 * https://www.kucoin.com/announcement/en-kucoin-will-delist-xmr-on-2026-11-30
 * The fee comes from FEE_POLICY. Change the code and these words together.
 */
export interface ExitSection {
  id: string;
  title: string;
  paras: string[];
  /** Short points, shown as a list after the paragraphs. */
  list?: string[];
  /** The section ends with the button that opens the swap with XMR to send. */
  swap?: boolean;
}

/** "2026-12-31 at 08:00 UTC" for a time in ms. */
export function utcLine(ms: number): string {
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} at ${iso.slice(11, 16)} UTC`;
}

export const EXIT_TITLE = "Leave KuCoin with your XMR";

/** The meta description of the page. */
export const EXIT_DESCRIPTION = `KuCoin XMR withdrawals end ${utcLine(KUCOIN_END)}. Withdraw to your own wallet first, send a test amount, then swap if you want another coin.`;

/** The text of the swap button. */
export const EXIT_SWAP = "Swap my XMR";

/** The first words. After a date, they speak of it in the past. */
export function exitLead(now: number): string[] {
  const kucoin = now < KUCOIN_END
    ? `KuCoin closes XMR withdrawals on ${utcLine(KUCOIN_END)}. XMR trading on KuCoin stopped on 2026-11-30. XMR deposits are closed. KuCoin says it can close withdrawals before this date.`
    : `KuCoin closed XMR withdrawals on ${utcLine(KUCOIN_END)}. If your XMR is still there, contact KuCoin support.`;
  const coinex = now < COINEX_END
    ? `CoinEx stops all withdrawals on ${utcLine(COINEX_END)}. The same steps apply there.`
    : `CoinEx stopped all withdrawals on ${utcLine(COINEX_END)}.`;
  return [kucoin, coinex, "Do not wait until the last day. A withdrawal can take time."];
}

export const EXIT_SECTIONS: ExitSection[] = [
  {
    id: "wallet",
    title: "Step 1: Withdraw to your own wallet",
    paras: [
      "Withdraw your XMR from KuCoin to a Monero wallet that you control. In your own wallet, only you have the keys.",
      "Some well-known Monero wallets:",
    ],
    list: [
      "Feather Wallet, for desktop.",
      "Cake Wallet, for phone and desktop.",
      "Monero GUI, the wallet of the Monero project, for desktop.",
      "eigenwallet, for desktop.",
    ],
  },
  {
    id: "test",
    title: "Step 2: Send a small test amount first",
    paras: [
      "Withdraw a small amount first. Wait until it shows in your wallet. Then withdraw the rest.",
      "Get the wallet only from its own official site. Write down the seed words and keep them offline. Anyone with the seed words can take the coins.",
      "Monero needs 10 confirmations before you can spend it again. This is about 20 minutes.",
    ],
  },
  {
    id: "swap",
    title: "Step 3: Swap here, if you want another coin",
    paras: [
      "When the XMR is in your wallet, you can swap it here. We compare the prices of many swap companies. You send the XMR from your own wallet.",
      `Unpair adds ${FEE_POLICY.ourFeePct}% until ${FEE_POLICY.zeroUntil}. After that, at most ${FEE_POLICY.maxAfterPct}%. Each company keeps its own fee. It is already in the price.`,
    ],
    swap: true,
  },
  {
    id: "dont",
    title: "What not to do",
    paras: [],
    list: [
      "Do not send XMR from KuCoin straight to a swap deposit address. The exchange can block or delay the withdrawal, and the swap order can end before the coins arrive. Then you may have to ask the swap company to send them back.",
      "Do not send XMR to a KuCoin deposit address. XMR deposits there are closed.",
      "Do not give your seed words to anyone. Support never asks for them.",
    ],
  },
];
