/**
 * The page of one order on the company's own site. Each pattern is the one its adapter uses:
 * Exolix, ChangeNOW, WizardSwap and Beluga build it from the order id. Nanswap and LI.FI send the link with the order;
 * it is used only when it is on their own site.
 * No link for Trocador, Godex, Houdini, 1Click, Relay and eigenwallet: we have no checked pattern for them.
 */
const BUILT: Record<string, (id: string) => string> = {
  exolix: (id) => `https://exolix.com/transaction/${encodeURIComponent(id)}`,
  changenow: (id) => `https://changenow.io/exchange/txs/${encodeURIComponent(id)}`,
  wizardswap: (id) => `https://www.wizardswap.io/id=${encodeURIComponent(id)}`,
  beluga: (id) => `https://beluga.to/#o=${encodeURIComponent(id)}`,
};

/** The companies whose order link comes with the order, and the start it must have. */
const SENT: Record<string, string> = {
  nanswap: "https://nanswap.com/",
  lifi: "https://scan.li.fi/",
};

/** The company's page for this order, or undefined when we have no checked pattern for the company. */
export function checkUrl(provider: string, orderId: string | undefined, trackUrl?: string | undefined): string | undefined {
  const built = BUILT[provider];
  if (built) return orderId ? built(orderId) : undefined;
  const start = SENT[provider];
  return start && trackUrl?.startsWith(start) && !/\s/.test(trackUrl) ? trackUrl : undefined;
}

/** The words of the link and of its tooltip. */
export const checkText = (name: string): string => `Check on ${name}`;
export const checkTip = (name: string): string => `Opens ${name}'s site. It sees your IP.`;
