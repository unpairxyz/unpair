import { Smartphone } from "lucide-react";
import { useState } from "react";
import { Sheet } from "./sheet";
import { Qr } from "./qr";

/** The host the user should see in the address bar. Always unpair.xyz, so a copy of the page at another address does not name itself. Local test hosts show as they are. */
export const hostLine = (host: string): string =>
  `Check that the address bar shows ${/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? host : "unpair.xyz"}.`;

/**
 * "Open on phone": a QR code of a link, made on this device, so someone on a computer can go on with a phone.
 * `secret`: the link opens an order, so the sheet says to keep the code private.
 */
export function PhoneLink({ link, secret = false }: { link: string; secret?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="ibtn" aria-label="Open on phone" onClick={() => setOpen(true)}><Smartphone size={20} aria-hidden="true" /></button>
      {open && (
        <Sheet title="Open on phone" onClose={() => setOpen(false)}>
          <div className="phone-qr"><div className="qr"><Qr text={link} /></div></div>
          <p className="sheet-p">Scan it with your phone camera. {hostLine(window.location.host)}</p>
          {secret && <p className="sheet-p">Anyone who scans it can open your order. Show it to no one else.</p>}
        </Sheet>
      )}
    </>
  );
}
