/**
 * Wallets to suggest when the user has no wallet for the middle coin. All are open source.
 * A wallet is listed only once its official site is checked by hand, from 2 sources (the project's GitHub and ZecHub).
 * An audit tag shows only where a public report exists, and names what the report covers.
 * Cake Wallet is the main button of the sheet, not a row. Nothing here calls our server. The page counts no clicks.
 */
export interface WalletLink {
  id: string;
  name: string;
  line: string;
  url: string;
  /** `tag` says what was audited, not only that something was. */
  audit?: { by: string; date: string; tag: string; scope: string; url: string };
}

/**
 * Cake Wallet. Its home page lists Monero (XMR) and Zcash (ZEC) among its coins: checked 2026-12-05 at
 * https://cakewallet.com. The same site is on its GitHub repo (cake-tech/cake_wallet) and on ZecHub's wallet page.
 */
const CAKE = { name: "Cake Wallet", url: "https://cakewallet.com", line: "Phone and computer. Holds XMR and ZEC." } as const;

export const WALLETS: Record<"xmr" | "zec", WalletLink[]> = {
  xmr: [
    { id: "feather", name: "Feather", line: "Computer.", url: "https://featherwallet.org" },
    { id: "monero-gui", name: "Monero GUI", line: "The Monero project's own wallet. Computer.", url: "https://www.getmonero.org/downloads/" },
    { id: "stack", name: "Stack Wallet", line: "Phone and computer.", url: "https://stackwallet.com" },
  ],
  zec: [
    // Checked 2026-12-05. Zodl (formerly Zashi): zodl.com is on the zodl-inc GitHub org and on zechub.wiki/wallets.
    { id: "zodl", name: "Zodl", line: "Formerly Zashi. Phone.", url: "https://zodl.com" },
    // Zingo!: zingolabs.org is on the zingolabs GitHub (zingolib) and on zechub.wiki/wallets.
    { id: "zingo", name: "Zingo!", line: "Phone and computer.", url: "https://zingolabs.org" },
    // Zkool: its GitHub repo (hhanh00/zkool2) names this site, and so does zechub.wiki/wallets.
    { id: "zkool", name: "Zkool", line: "Phone and computer.", url: "https://hhanh00.github.io/zkool2/" },
    {
      // The report covers the Keystone firmware's Zcash support (and the Keystone and Zcash SDK code it links to), not the Zodl app.
      id: "keystone", name: "Keystone", line: "A hardware wallet, for large amounts. Use it with the Zodl app.", url: "https://keyst.one",
      audit: { by: "Least Authority", date: "2025-03-20", tag: "Audited: Keystone Zcash support", scope: "Keystone firmware's Zcash support", url: "https://leastauthority.com/zcg-keystone-hardware-wallet-final-audit-report" },
    },
  ],
};

/** The Cake Wallet link: the main button at the foot of the sheet. */
export const CAKE_URL: string = CAKE.url;
export const CAKE_LINE: string = CAKE.line;

/** The wallets for a coin. Empty for a coin with no list. */
export const walletsFor = (coin: string): WalletLink[] => (coin === "xmr" || coin === "zec" ? WALLETS[coin] : []);
