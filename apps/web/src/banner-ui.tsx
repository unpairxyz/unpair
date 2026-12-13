import { ArrowRight, X } from "lucide-react";
import { useState } from "react";
import { bannerClose, bannerShows, bannerText } from "./banner";
import { pageHref } from "./pages";

/** One calm line on home: the fact (a link to the steps on /leave-kucoin-xmr), one action, and a close button. Closed once, it stays closed in this browser. */
export function ExitBanner({ onMove }: { onMove: () => void }) {
  const [now] = useState(() => Date.now());
  const [closed, setClosed] = useState(() => bannerClose.closed());
  if (!bannerShows(now, closed)) return null;
  return (
    <aside className="exit" aria-label="Notice">
      <p>
        {/* The date never breaks at its hyphens. */}
        <a className="exit-read" href={pageHref("leave-kucoin-xmr", import.meta.env.BASE_URL)}>{bannerText(now).split(/(\d{4}-\d{2}-\d{2})/).map((t, i) => (i % 2 ? <span key={i} className="nw">{t}</span> : t))}</a>{" "}
        <button type="button" className="exit-go" onClick={onMove}>Move XMR out<ArrowRight size={16} aria-hidden="true" /></button>
      </p>
      <button type="button" className="ibtn exit-x" aria-label="Close notice" onClick={(e) => {
        bannerClose.close();
        setClosed(true);
        // The button goes away. A keyboard user keeps their place: the focus moves to the amount, not to the top of the page.
        // A tap (detail > 0) does not move the focus, so no phone keyboard opens.
        if (e.detail === 0) document.getElementById("amt-in")?.focus();
      }}><X size={18} aria-hidden="true" /></button>
    </aside>
  );
}
