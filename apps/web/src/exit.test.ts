import { FEE_POLICY } from "@unpair/core";
import { describe, expect, it } from "vitest";
import { COINEX_END, KUCOIN_END } from "./banner";
import { EXIT_DESCRIPTION, EXIT_SECTIONS, EXIT_SWAP, EXIT_TITLE, exitLead, utcLine } from "./exitcopy";
import { pairFromUrl } from "./nav";
import { swapXmrHref } from "./pages";

const at = (iso: string) => Date.parse(iso);
const before = at("2026-12-13T12:00:00Z");
const after = at("2027-01-05T12:00:00Z");

/** Every sentence of the page, before and after the dates. */
const all = [
  EXIT_TITLE, EXIT_DESCRIPTION, EXIT_SWAP, ...exitLead(before), ...exitLead(after),
  ...EXIT_SECTIONS.flatMap((s) => [s.title, ...s.paras, ...(s.list ?? [])]),
].join("\n");

const src = import.meta.glob<string>(["./main.tsx", "./banner-ui.tsx", "./exit.tsx", "../public/sitemap.xml"], { query: "?raw", import: "default", eager: true });

describe("the KuCoin exit page's words", () => {
  it("never says the banned words, and has no email address", () => {
    for (const rx of [/trustless/i, /non.?custodial/i, /\bmix/i, /unlink/i, /anonym/i, /untraceable/i, /audit/i, /\u2014/, /@/]) expect(all).not.toMatch(rx);
  });
  it("gives the dates from banner.ts, in UTC", () => {
    expect(utcLine(KUCOIN_END)).toBe("2026-12-31 at 08:00 UTC");
    expect(utcLine(COINEX_END)).toBe("2026-12-22 at 02:00 UTC");
    expect(exitLead(before).join(" ")).toContain("KuCoin closes XMR withdrawals on 2026-12-31 at 08:00 UTC.");
    expect(exitLead(before).join(" ")).toContain("CoinEx stops all withdrawals on 2026-12-22 at 02:00 UTC.");
    expect(EXIT_DESCRIPTION).toContain("2026-12-31 at 08:00 UTC");
    expect(exitLead(before)[0]).toContain("KuCoin says it can close withdrawals before this date.");
  });
  it("speaks of each date in the past once it has gone", () => {
    expect(exitLead(KUCOIN_END - 1)[0]).toMatch(/^KuCoin closes/);
    expect(exitLead(KUCOIN_END)[0]).toMatch(/^KuCoin closed/);
    expect(exitLead(COINEX_END - 1)[1]).toMatch(/^CoinEx stops/);
    expect(exitLead(COINEX_END)[1]).toMatch(/^CoinEx stopped/);
  });
  it("has the steps in order, then what not to do", () => {
    expect(EXIT_SECTIONS.map((s) => s.id)).toEqual(["wallet", "test", "swap", "dont"]);
    expect(EXIT_SECTIONS.filter((s) => s.swap).map((s) => s.id)).toEqual(["swap"]);
    for (const w of ["Feather", "Cake Wallet", "Monero GUI", "eigenwallet"]) expect(all).toContain(w);
    expect(all).toMatch(/small amount first/);
    expect(all).toMatch(/Do not send XMR from KuCoin straight to a swap deposit address/);
  });
  it("has no links to wallets: no affiliate links", () => {
    expect(all).not.toMatch(/https?:|www\./);
  });
  it("takes the fee from the code", () => {
    expect(all).toContain(`Unpair adds ${FEE_POLICY.ourFeePct}% until ${FEE_POLICY.zeroUntil}`);
    expect(all).toContain(`at most ${FEE_POLICY.maxAfterPct}%`);
  });
});

describe("the KuCoin exit page in the app", () => {
  it("opens the swap with XMR to send", () => {
    expect(swapXmrHref()).toBe("/?from=xmr");
    expect(swapXmrHref("/swap/")).toBe("/swap/?from=xmr");
    expect(pairFromUrl("?from=xmr")).toEqual({ from: "xmr", to: "btc" });
  });
  it("is its own page in main.tsx, and sets its title and description", () => {
    expect(src["./main.tsx"]).toContain('page === "leave-kucoin-xmr" ? <Suspense fallback={null}><ExitPage /></Suspense>');
    expect(src["./exit.tsx"]).toContain("setHead(`${EXIT_TITLE} · Unpair`, EXIT_DESCRIPTION");
  });
  it("is linked from the banner", () => {
    expect(src["./banner-ui.tsx"]).toContain('href={pageHref("leave-kucoin-xmr", import.meta.env.BASE_URL)}');
  });
  it("is in the sitemap, with home and /how", () => {
    const locs = [...(src["../public/sitemap.xml"] ?? "").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(["https://unpair.xyz/", "https://unpair.xyz/how", "https://unpair.xyz/leave-kucoin-xmr"]);
  });
});
