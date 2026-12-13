import qrcode from "qrcode-generator";
import type { ReactNode } from "react";

/** A QR code as an SVG, made on this device. Only the order screens load it. */
export function Qr({ text, center }: { text: string; center?: ReactNode }) {
  const q = qrcode(0, center ? "H" : "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  const cells: string[] = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) cells.push(`M${c} ${r}h1v1h-1z`);
  return (
    <>
      <svg viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" aria-hidden="true"><path d={cells.join("")} fill="#111" /></svg>
      {center && <span className="qr-center">{center}</span>}
    </>
  );
}
