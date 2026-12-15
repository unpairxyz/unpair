import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OrderView, QuotedView } from "./api";
import { FLOAT_NOTE, PaidNote, paidLine } from "./paid";

const fixed: QuotedView = { amountIn: "1", amountOut: "0.1234", rateType: "fixed" };
const float: QuotedView = { ...fixed, rateType: "float" };
const done = (o: Partial<OrderView> = {}): Pick<OrderView, "status" | "actualOut" | "receivedIn"> => ({ status: "done", actualOut: "0.1227", ...o });
/** A done order with no amount sent. */
const unpaid: Pick<OrderView, "status"> = { status: "done" };
const html = (lines: ReturnType<typeof paidLine>[]) => renderToStaticMarkup(createElement(PaidNote, { lines }));

describe("how close the payment came to the quote, on the order page", () => {
  it("shows one plain line for a done order", () => {
    const l = paidLine(done(), fixed, "btc", "xmr");
    expect(l).toEqual({ text: "You got 99.4% of the quoted amount (quoted 0.1234 XMR, got 0.1227 XMR).", float: false });
    const out = html([l]);
    expect(out).toContain("You got 99.4% of the quoted amount (quoted 0.1234 XMR, got 0.1227 XMR).");
    expect(out).not.toContain(FLOAT_NOTE);
  });

  it("adds the floating-rate note, once, and blames no one", () => {
    const out = html([paidLine(done(), float, "btc", "xmr"), paidLine(done({ actualOut: "0.1240" }), float, "btc", "xmr", "Step 2, Exolix")]);
    expect(out).toContain("Floating rate: the market moved while the swap ran.");
    expect(out.split(FLOAT_NOTE)).toHaveLength(2);
    expect(out).toContain("Step 2, Exolix paid 100.5% of the quoted amount (quoted 0.1234 XMR, paid 0.124 XMR).");
  });

  it("scales the quote to the deposit that arrived, and says so", () => {
    const l = paidLine(done({ actualOut: "0.1227", receivedIn: "0.99" }), fixed, "btc", "xmr")!;
    expect(l.text).toBe("You got 100.4% of the quoted amount (quoted 0.122166 XMR, got 0.1227 XMR). The quote is scaled to the 0.99 BTC that arrived.");
  });

  it("shows nothing with no amount sent, before done, or with no quote", () => {
    expect(paidLine(unpaid, fixed, "btc", "xmr")).toBeNull();
    expect(paidLine({ status: "exchanging", actualOut: "0.1227" }, fixed, "btc", "xmr")).toBeNull();
    expect(paidLine(done(), undefined, "btc", "xmr")).toBeNull();
    expect(paidLine(null, fixed, "btc", "xmr")).toBeNull();
    expect(html([paidLine(unpaid, float, "btc", "xmr"), null])).toBe("");
  });

  it("uses plain words only", () => {
    const out = html([paidLine(done({ receivedIn: "0.99" }), float, "btc", "xmr"), paidLine(done(), fixed, "btc", "xmr", "Step 1, Godex")]);
    expect(out).not.toMatch(/\u2014|trustless|non.?custodial|\bmix|unlink|anonymous|untraceable|AML|scam|cheat/i);
  });
});
