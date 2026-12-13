import type { ReactNode } from "react";
import type { PublicRoute } from "./api";

/**
 * Our own mark for each kind of route with more steps. Ink lines on paper, one red stroke: the coins.
 * Drawn on a 36 grid with 3 px ink, so it stays sharp at card size.
 */
const SHIELD = "M0 0 8 3.2v7.3c0 5-3.2 8.6-8 10.9-4.8-2.3-8-5.9-8-10.9V3.2z";
const DRAW: Partial<Record<PublicRoute["kind"], ReactNode>> = {
  // Shielded Entry: the coins go into the shield.
  R4: (
    <>
      <path className="mk-fill" transform="translate(23 7)" d={SHIELD} />
      <path className="mk-cut" d="M15 18h9" />
      <path className="mk-coin" d="M4 18h18M17 13l5 5-5 5" />
    </>
  ),
  // Shielded Exit: the coins leave and end behind the shield.
  R3: (
    <>
      <path className="mk-fill" transform="translate(13 7)" d={SHIELD} />
      <path className="mk-cut" d="M14 18h8" />
      <path className="mk-coin" d="M13 18h18M26 13l5 5-5 5" />
    </>
  ),
  // Two Doors: one line through two doors.
  R5: (
    <>
      <path className="mk-line" d="M6 30V7h8v23M22 30V7h8v23M3 30h30" />
      <path className="mk-coin" d="M2 19h28M26 14.5l4.5 4.5-4.5 4.5" />
    </>
  ),
  // Pool Crossing: from one bank to the other over the water.
  R6: (
    <>
      <path className="mk-line" d="M4 23c3.5-3.5 5.8-3.5 9.3 0s5.8 3.5 9.3 0 5.9-3.5 9.4 0M4 30c3.5-3.5 5.8-3.5 9.3 0s5.8 3.5 9.3 0 5.9-3.5 9.4 0" />
      <path className="mk-coin" d="M5 17C8 4 25 3 29 15M22.5 13l7 4 2.500-7.5" />
    </>
  ),
  // Split, 2 companies: two separate doors, the coins pass from one to the other.
  R7: (
    <>
      <path className="mk-line" d="M4 30V8h9v22M23 30V8h9v22" />
      <path className="mk-coin" d="M2 19h31M28.5 14.5 33 19l-4.5 4.5" />
    </>
  ),
  // ZEC hop: two jumps, with one stop in the middle.
  R10: (
    <>
      <path className="mk-coin" d="M4 20C6 7 15 7 18 19c3-12 12-12 14 1" />
      <path className="mk-line" d="M13 24h10l-10 8h10" />
    </>
  ),
};

export const hasMark = (kind: PublicRoute["kind"]): boolean => kind in DRAW;

export function RouteMark({ kind }: { kind: PublicRoute["kind"] }) {
  return (
    <span className="rmark" aria-hidden="true" data-kind={kind}>
      <svg viewBox="0 0 36 36" width="36" height="36">{DRAW[kind]}</svg>
    </span>
  );
}
