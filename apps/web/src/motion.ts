import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

/** The user asked for less motion: every animation here is skipped. */
export function calm(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/** A soft spring as an easing curve: a small overshoot, then rest. Only for transform and opacity. */
export const SPRING = "linear(0, 0.009, 0.035 2.1%, 0.141, 0.281 6.7%, 0.723 12.9%, 0.938 16.7%, 1.017, 1.077, 1.121, 1.149 24.3%, 1.159, 1.163, 1.161, 1.154 29.9%, 1.129 32.8%, 1.051 39.6%, 1.017 43.1%, 0.991, 0.977 51%, 0.974 53.8%, 0.975 57.1%, 0.997 69.8%, 1.003 76.9%, 1.004 83.8%, 1)";
/** The same feel with no overshoot, for things that must not pass their place (a sheet edge). */
export const SETTLE = "cubic-bezier(.22, 1, .36, 1)";

type Doc = Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void>; ready: Promise<void>; updateCallbackDone: Promise<void> } };

/**
 * Change the screen inside a view transition, when the browser has one: the parts with the same
 * view-transition-name move from their old place to the new one. Else the change is plain.
 */
export function morph(change: () => void, dir: "fwd" | "back" = "fwd"): void {
  const d = document as Doc;
  if (calm() || !d.startViewTransition) { change(); return; }
  document.documentElement.dataset["nav"] = dir;
  const t = d.startViewTransition(() => flushSync(change));
  // A transition the browser drops (a resize, a second change) still changes the screen: nothing to report.
  t.ready.catch(() => undefined);
  t.updateCallbackDone.catch(() => undefined);
  t.finished.finally(() => { delete document.documentElement.dataset["nav"]; }).catch(() => undefined);
}

/** A number that counts from the value before to the new one in about 450 ms. Text only, no layout move. */
export function useCount(target: number): number {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  const raf = useRef(0);
  useEffect(() => {
    cancelAnimationFrame(raf.current);
    const start = from.current;
    if (calm() || !Number.isFinite(start) || !Number.isFinite(target) || start === target || start === 0) {
      from.current = target;
      setShown(target);
      return;
    }
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 450);
      const e = 1 - (1 - k) ** 3;
      const v = start + (target - start) * e;
      from.current = v;
      setShown(k < 1 ? v : target);
      if (k < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [target]);
  return shown;
}

/** A box on the screen, top and bottom in px. */
export type Span = { top: number; bottom: number };

/**
 * How far to scroll down so a part that just opened shows in the view: 0 when it fits already.
 * A part taller than the view comes to its top, so its title stays in sight. It never scrolls up.
 */
export function revealBy(el: Span, view: Span): number {
  if (el.bottom <= view.bottom) return 0;
  return Math.max(0, Math.min(el.bottom - view.bottom, el.top - view.top));
}

/** The room between the sticky parts of a scroller: the pane header at the top, the sticky button at the foot. */
function viewOf(sc: HTMLElement | null): Span {
  const box = sc ? sc.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  let top = box.top;
  let bottom = box.bottom;
  const root = sc ?? document.body;
  for (const s of root.querySelectorAll<HTMLElement>(".top, .cta")) {
    if (getComputedStyle(s).position !== "sticky" || (!sc && s.closest(".pane, .layer"))) continue;
    const r = s.getBoundingClientRect();
    if (s.classList.contains("cta")) bottom = Math.min(bottom, r.top);
    else top = Math.max(top, r.bottom);
  }
  // A small gap, so the last line does not touch the edge.
  return { top: top + 8, bottom: bottom - 12 };
}

/** Scroll the part that just opened into the view, when it is out of it. Smooth, or at once for less motion. */
export function reveal(el: Element | null | undefined): void {
  if (!el) return;
  const sc = el.parentElement?.closest<HTMLElement>(".pane, .sheet-body") ?? null;
  const by = revealBy(el.getBoundingClientRect(), viewOf(sc));
  if (by <= 0) return;
  const opts: ScrollToOptions = { top: by, behavior: calm() ? "auto" : "smooth" };
  if (sc) sc.scrollBy(opts);
  else window.scrollBy(opts);
}

/** The same, after the next paint: the new part is on the page by then. */
export function revealSoon(get: () => Element | null | undefined): void {
  requestAnimationFrame(() => reveal(get()));
}
