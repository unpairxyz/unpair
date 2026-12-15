import { paidPct, paidRatio } from "@unpair/core";
import { Scale } from "lucide-react";
import type { OrderView, QuotedView } from "./api";
import { amount } from "./format";
import { symOf } from "./view";

/** The note under a floating-rate payment. Facts only: it names no company and blames no one. */
export const FLOAT_NOTE = "Floating rate: the market moved while the swap ran.";

export interface PaidLine {
  text: string;
  float: boolean;
}

/**
 * One plain line: how close the payment came to the quote. Null until the order is done and the company says what it
 * sent, or when the quote of the order is not known (a token made before it was kept).
 *
 * `step`: for a step of a route, "Step 2, Exolix". The quote is scaled to the deposit that arrived when the company
 * reports that deposit; else it is compared as it is (see paidRatio).
 */
export function paidLine(o: Pick<OrderView, "status" | "actualOut" | "receivedIn"> | null | undefined, quoted: QuotedView | undefined, from: string, to: string, step?: string): PaidLine | null {
  if (!o || o.status !== "done") return null;
  const p = paidRatio(quoted, o.actualOut, o.receivedIn);
  if (!p) return null;
  const sym = symOf(to);
  const q = `${amount(String(p.expected), sym)} ${sym}`;
  const got = `${amount(o.actualOut!, sym)} ${sym}`;
  const lead = step ? `${step} paid ${paidPct(p.ratio)}% of the quoted amount (quoted ${q}, paid ${got}).` : `You got ${paidPct(p.ratio)}% of the quoted amount (quoted ${q}, got ${got}).`;
  const fromSym = symOf(from);
  const scaled = p.scaled && o.receivedIn ? ` The quote is scaled to the ${amount(o.receivedIn, fromSym)} ${fromSym} that arrived.` : "";
  return { text: lead + scaled, float: p.rateType === "float" };
}

/** The lines of an order or a route, with the floating-rate note once. Nothing when there is no line. */
export function PaidNote({ lines }: { lines: (PaidLine | null)[] }) {
  const shown = lines.filter((l): l is PaidLine => l !== null);
  if (shown.length === 0) return null;
  return (
    <div className="note-row paid" role="note">
      <span className="ico"><Scale size={20} aria-hidden="true" /></span>
      <span className="main">
        {shown.map((l) => <b key={l.text}>{l.text}</b>)}
        {shown.some((l) => l.float) && <span className="s">{FLOAT_NOTE}</span>}
      </span>
    </div>
  );
}
