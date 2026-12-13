import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { SETTLE, calm } from "./motion";

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/** A sheet edge on a phone: it comes up from the bottom and can be pulled down. On a wide screen it is a dialog. */
const phone = () => !window.matchMedia("(min-width: 760px) and (min-height: 600px)").matches;

/**
 * A bottom sheet on a phone, a centred dialog on a wide screen.
 * It keeps the focus inside, closes on Escape, on the dim area and when pulled down, and gives the focus back to what opened it.
 * It slides out before it closes. Only the top sheet takes keys: a sheet below it is inert.
 */
/** `locked`: the sheet cannot close now, for example while it makes an order. */
export function Sheet({ title, onClose, children, foot, top = true, locked = false }: { title: string; onClose: () => void; children: ReactNode; foot?: ReactNode; top?: boolean; locked?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useRef(onClose);
  close.current = onClose;
  const leaving = useRef(false);
  const lock = useRef(locked);
  lock.current = locked;
  // What had the focus when the sheet opened. Read once, on the first render.
  const opener = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    const root = document.getElementById("root");
    root?.setAttribute("inert", "");
    document.body.style.overflow = "hidden";
    return () => {
      // The last sheet to close gives the page back.
      if (!document.querySelector(".sheet")) {
        root?.removeAttribute("inert");
        document.body.style.overflow = "";
      }
      const o = opener.current;
      if (o && document.contains(o) && !o.closest("[inert]")) o.focus({ preventScroll: true });
    };
  }, []);

  /** Slide out from where the sheet is now, then close. */
  const leave = (from = 0) => {
    if (leaving.current || lock.current) return;
    leaving.current = true;
    const s = ref.current;
    if (!s || calm()) { close.current(); return; }
    const p = phone();
    const h = s.getBoundingClientRect().height;
    const a = s.animate(
      p ? [{ transform: `translate(-50%, ${from}px)` }, { transform: `translate(-50%, ${h + 24}px)` }]
        : [{ transform: "translate(-50%, -50%)", opacity: 1 }, { transform: "translate(-50%, -48%) scale(.97)", opacity: 0 }],
      { duration: p ? 220 : 160, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" },
    );
    scrim.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: "forwards" });
    a.onfinish = () => close.current();
  };

  // Pull down to close, on touch. From the handle and the title at any time; from the body only when it is at its top.
  const drag = useRef<{ y0: number; y: number; t: number; v: number; on: boolean } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if (!top || lock.current || e.pointerType === "mouse" || !phone() || calm()) return;
    const inBody = body.current?.contains(e.target as Node);
    if (inBody && (body.current!.scrollTop > 0 || (e.target as HTMLElement).closest("input, textarea"))) return;
    drag.current = { y0: e.clientY, y: 0, t: e.timeStamp, v: 0, on: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const s = ref.current;
    if (!d || !s) return;
    const y = e.clientY - d.y0;
    if (!d.on) {
      if (y < -4) { drag.current = null; return; }
      if (y < 8) return;
      d.on = true;
      s.setPointerCapture?.(e.pointerId);
    }
    const dt = Math.max(1, e.timeStamp - d.t);
    d.v = (y - d.y) / dt;
    d.y = y;
    d.t = e.timeStamp;
    s.style.transform = `translate(-50%, ${Math.max(0, y)}px)`;
    if (scrim.current) scrim.current.style.opacity = String(Math.max(0.2, 1 - y / (s.offsetHeight || 1)));
  };
  const onUp = () => {
    const d = drag.current;
    const s = ref.current;
    drag.current = null;
    if (!d?.on || !s) return;
    const h = s.offsetHeight || 1;
    if (d.y > h * 0.3 || d.v > 0.6) { s.style.transform = ""; leave(Math.max(0, d.y)); return; }
    // Not far enough: back to its place.
    s.animate([{ transform: `translate(-50%, ${Math.max(0, d.y)}px)` }, { transform: "translate(-50%, 0)" }], { duration: 260, easing: SETTLE });
    s.style.transform = "";
    if (scrim.current) scrim.current.style.opacity = "";
  };

  const keys = (e: React.KeyboardEvent) => {
    if (!top) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      leave();
      return;
    }
    if (e.key !== "Tab" || !ref.current) return;
    const all = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
    if (all.length === 0) return;
    const first = all[0]!, last = all[all.length - 1]!;
    if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  return createPortal(
    <div className="layer" {...(top ? {} : { inert: true })}>
      <div ref={scrim} className="scrim" onClick={() => leave()} />
      <div ref={ref} className="sheet" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} onKeyDown={keys}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <div className="grab" aria-hidden="true" />
        <div className="sheet-top">
          <h2 id={id}>{title}</h2>
          <button type="button" className="ibtn" aria-label="Close" {...(locked ? { "aria-disabled": true } : {})} onClick={() => leave()}><X size={22} aria-hidden="true" /></button>
        </div>
        <div ref={body} className="sheet-body">{children}</div>
        {foot && <div className="sheet-foot">{foot}</div>}
      </div>
    </div>,
    document.body,
  );
}
