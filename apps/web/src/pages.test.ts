import { FEE_POLICY, SPLIT_CAP_POINTS } from "@unpair/core";
import { describe, expect, it } from "vitest";
import { HOW_DESCRIPTION, HOW_LEAD, HOW_SECTIONS, KEEP_DAYS, KEEP_DONE_DAYS, KEEP_MAX, kindLine } from "./howcopy";
import { pageHref, pageOf } from "./pages";

const linksSrc = Object.values(import.meta.glob<string>("./links.ts", { query: "?raw", import: "default", eager: true }))[0] ?? "";

describe("pageOf", () => {
  it("opens the how page at /how, with or without a slash at the end", () => {
    expect(pageOf("/how")).toBe("how");
    expect(pageOf("/how/")).toBe("how");
  });
  it("opens the swap app everywhere else", () => {
    for (const p of ["/", "", "/terms", "/privacy", "/howto", "/how/x", "/HOW", "/swap/how", "/leave-kucoin", "/leave-kucoin-xmr/x"]) expect(pageOf(p)).toBe("app");
  });
  it("opens the KuCoin exit page at /leave-kucoin-xmr", () => {
    expect(pageOf("/leave-kucoin-xmr")).toBe("leave-kucoin-xmr");
    expect(pageOf("/leave-kucoin-xmr/")).toBe("leave-kucoin-xmr");
    expect(pageOf("/swap/leave-kucoin-xmr", "/swap/")).toBe("leave-kucoin-xmr");
    expect(pageHref("leave-kucoin-xmr")).toBe("/leave-kucoin-xmr");
  });
  it("reads the path under a sub path base", () => {
    expect(pageOf("/swap/how", "/swap/")).toBe("how");
    expect(pageOf("/swap/", "/swap/")).toBe("app");
    expect(pageOf("/how", "/swap/")).toBe("app");
  });
  it("makes links under the base", () => {
    expect(pageHref("how")).toBe("/how");
    expect(pageHref("app")).toBe("/");
    expect(pageHref("how", "/swap/")).toBe("/swap/how");
    expect(pageHref("app", "/swap")).toBe("/swap/");
    expect(pageOf(pageHref("how", "/swap/"), "/swap/")).toBe("how");
  });
});

/** Every sentence of the how page. */
const all = [...HOW_LEAD, ...HOW_SECTIONS.flatMap((s) => [s.title, ...s.paras, ...(s.list ?? [])])].join("\n");

describe("the how page's words", () => {
  it("never says the banned words", () => {
    for (const rx of [/trustless/i, /non.?custodial/i, /\bmix/i, /unlink/i, /anonym/i, /untraceable/i, /audit/i, /\u2014/]) expect(all).not.toMatch(rx);
  });
  it("names Cloudflare and what it sees", () => {
    expect(all).toMatch(/Cloudflare, our network provider/);
    expect(all).toMatch(/IP address, your country and each request/);
  });
  it("has every part the page needs", () => {
    expect(HOW_SECTIONS.map((s) => s.id)).toEqual(["ways", "prices", "who", "store", "fees", "risks", "who-can", "help"]);
    expect(all).toMatch(/Swap now/);
    expect(all).toMatch(/Swap in 2 parts/);
  });
  it("takes the fee and the pick rule from the code", () => {
    expect(all).toContain(`${FEE_POLICY.ourFeePct}% until ${FEE_POLICY.zeroUntil}`);
    expect(all).toContain(`at most ${FEE_POLICY.maxAfterPct}%`);
    expect(all).toContain(`at most ${SPLIT_CAP_POINTS}% more`);
  });
  it("says what the browser keeps, as links.ts keeps it", () => {
    expect(linksSrc).toContain(`MAX_AGE_MS = ${KEEP_DAYS} * 24 * 3600_000`);
    expect(linksSrc).toContain(`const MAX = ${KEEP_MAX};`);
    expect(linksSrc).toContain(`KEEP_ENDED_MS = ${KEEP_DONE_DAYS} * 24 * 3600_000`);
    expect(all).toContain(`A finished order stays ${KEEP_DONE_DAYS} days`);
  });
  it("covers Monero and Zcash, not one coin only", () => {
    expect(HOW_LEAD[0]).toMatch(/Monero \(XMR\), Zcash \(ZEC\)/);
    expect(HOW_DESCRIPTION).toMatch(/Monero, Zcash/);
    expect(all).toMatch(/shielded balance/);
  });
  it("gives each kind of company a plain line", () => {
    expect(kindLine("atomic_swap", "external")).toMatch(/eigenwallet/);
    expect(kindLine("aggregator", "sign")).toMatch(/phone wallet/);
    expect(kindLine("instant_exchange", "here")).toBe("Swap company.");
  });
});

const src = import.meta.glob<string>(["./App.tsx", "./main.tsx"], { query: "?raw", import: "default", eager: true });

describe("the how page in the app", () => {
  it("is linked from the Options sheet", () => {
    expect(src["./App.tsx"]).toContain('href={pageHref("how", import.meta.env.BASE_URL)}');
  });
  it("shows the how page, not the swap, at /how, and reads saved orders only for the app", () => {
    const main = src["./main.tsx"] ?? "";
    expect(main).toContain('page === "how" ? <Suspense fallback={null}><HowPage /></Suspense>');
    expect(main).toContain(': <App moved={moved} />');
    expect(main).toContain('page === "app" ? links.readHash() : []');
  });
});
