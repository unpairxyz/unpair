import { ChevronRight, Download, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import { savedAt } from "./format";
import { FROM_FILE, FROM_LINK, MOVED_TO, ORDERS_FILE_MAX_BYTES, links, moveLink, ordersFile, ordersFileName, readOrdersFile, type SavedLink } from "./links";
import { saveText } from "./parts";
import { Sheet } from "./sheet";

/** The host of a link, for a button: "https://unpair.xyz/" gives "unpair.xyz". */
export const hostOf = (u: string): string => { try { return new URL(u).host; } catch { return u; } };

/** The text of one row in the Orders sheet. */
export function rowOf(l: SavedLink, now: number): { name: string; sub: string } {
  if (l.label === FROM_FILE) return { name: "Order from a file", sub: "Not opened yet" };
  if (l.fromLink || l.label === FROM_LINK) return { name: "Order from a link", sub: "Not opened yet" };
  if (l.ended !== undefined) {
    const done = savedAt(l.ended, now);
    return { name: l.label, sub: done ? `Finished ${done}` : "Finished" };
  }
  const when = savedAt(l.made ?? l.at, now);
  return { name: l.label, sub: when ? `Made ${when}` : "" };
}

/**
 * The line after "Load orders from a file". `found`: the good orders in the file, or null when it is not an orders
 * file. `fresh`: the ones this browser did not have. `added`: the ones it kept (the list holds 10 at most).
 */
export function loadNote(found: number | null, fresh: number, added: number): string {
  if (found === null) return "This is not an orders file. Nothing was added.";
  if (found === 0) return "No order in this file is correct. Nothing was added.";
  if (fresh === 0) return found === 1 ? "This order is already here." : "These orders are already here.";
  const full = added < fresh ? ` The list is full, so ${fresh - added === 1 ? "1 order was" : `${fresh - added} orders were`} not added.` : "";
  if (added === 0) return `Nothing was added.${full} Remove an order you do not need, then load the file again.`;
  return `Added ${added === 1 ? "1 order" : `${added} orders`}.${full} Add only orders you made yourself. Open each one to check it before you send coins.`;
}

/** The orders this browser keeps, newest first. Each one opens its order page. Nothing here goes to the server. */
export function OrdersSheet({ top, onClose, onOpen }: { top: boolean; onClose: () => void; onOpen: (l: SavedLink) => void }) {
  const [, changed] = useState(0);
  /** "Remove all" was tapped once: the next tap removes them. */
  const [sure, setSure] = useState(false);
  const list = links.list();
  const now = Date.now();
  const rows = useRef<HTMLDivElement>(null);
  const removeAll = useRef<HTMLButtonElement>(null);
  /**
   * The button under the finger goes away. After the next paint, move the focus to `to()`, or to the sheet when
   * `to()` gives nothing, so a keyboard or screen reader user keeps their place.
   */
  const keepFocus = (e: React.MouseEvent, to: () => HTMLElement | null | undefined = () => null) => {
    const s = (e.currentTarget as HTMLElement).closest<HTMLElement>(".sheet");
    requestAnimationFrame(() => {
      const t = to();
      if (t) t.focus({ preventScroll: true });
      else if (s && !s.contains(document.activeElement)) s.focus({ preventScroll: true });
    });
  };
  /** After a row goes, the focus goes to the row now in its place, or to the row before it. */
  const remove = (e: React.MouseEvent, id: string, i: number) => {
    keepFocus(e, () => {
      const open = rows.current?.querySelectorAll<HTMLElement>(".order-a");
      return open?.length ? open[Math.min(i, open.length - 1)] : null;
    });
    links.remove(id); changed((n) => n + 1);
  };
  const clear = (e: React.MouseEvent) => { keepFocus(e); links.clear(); setSure(false); changed((n) => n + 1); };
  const fileIn = useRef<HTMLInputElement>(null);
  /** What the last "Load orders from a file" did. */
  const [note, setNote] = useState<string | null>(null);
  /** Read the file the user picked, in the browser. It is only parsed as JSON. */
  const load = (f: File | undefined) => {
    if (fileIn.current) fileIn.current.value = "";
    if (!f) return;
    if (f.size > ORDERS_FILE_MAX_BYTES) { setNote(loadNote(null, 0, 0)); return; }
    f.text().then((text) => {
      const got = readOrdersFile(text);
      const now = Date.now();
      const fresh = got ? got.filter((l) => !links.list(now).some((x) => x.id === l.id)).length : 0;
      const added = got && fresh ? links.addMoved(got, now, FROM_FILE) : 0;
      setNote(loadNote(got ? got.length : null, fresh, added));
      changed((n) => n + 1);
    }).catch(() => setNote("The file could not be read. Nothing was added."));
  };

  return (
    <Sheet title="Orders" top={top} onClose={onClose}>
      {list.length === 0 ? <p className="foot">No orders yet. Orders you make appear here.</p> : (
        <div ref={rows} className="group orders">
          {list.map((l, i) => {
            const r = rowOf(l, now);
            return (
              <div key={l.id} className="row order-row">
                <button type="button" className="order-a press" onClick={() => onOpen(l)}>
                  <span className="main">
                    <span className="t"><span className="name">{r.name}</span></span>
                    {r.sub && <span className="s"><span className="sub num">{r.sub}</span></span>}
                  </span>
                  <ChevronRight className="chev" size={18} aria-hidden="true" />
                </button>
                <button type="button" className="ibtn" aria-label={`Remove order ${l.label} from this browser`} onClick={(e) => remove(e, l.id, i)}><X size={18} aria-hidden="true" /></button>
              </div>
            );
          })}
        </div>
      )}
      {list.length > 0 && (sure ? (
        <div className="foot-row orders-sure" role="group" aria-label="Remove all orders">
          <span>Remove {list.length === 1 ? "1 order" : `all ${list.length} orders`} from this browser?</span>
          <span className="moved-b">
            <button type="button" className="btn-s bad" onClick={clear}>Remove</button>
            <button type="button" className="btn-s" autoFocus onClick={(e) => { keepFocus(e, () => removeAll.current); setSure(false); }}>Cancel</button>
          </span>
        </div>
      ) : (
        <div className="foot-row">
          <span />
          <button ref={removeAll} type="button" className="btn-s" onClick={() => setSure(true)}>Remove all</button>
        </div>
      ))}
      {MOVED_TO && list.length > 0 && (
        <a className="alt-link press" href={moveLink(MOVED_TO, list)}>
          <span><b>Open my orders on {hostOf(MOVED_TO)}</b></span><ChevronRight size={18} aria-hidden="true" />
        </a>
      )}
      <div className="orders-file">
        {list.length > 0 && (
          <button type="button" className="alt-link press" onClick={() => saveText(ordersFileName(), ordersFile(list), "application/json")}>
            <Download size={18} aria-hidden="true" /><span><b>Save my orders</b></span>
          </button>
        )}
        <button type="button" className="alt-link press" onClick={() => fileIn.current?.click()}>
          <Upload size={18} aria-hidden="true" /><span><b>Load orders from a file</b></span>
        </button>
        <input ref={fileIn} type="file" accept=".json,application/json" hidden onChange={(e) => load(e.currentTarget.files?.[0])} />
      </div>
      {note && <p className="saved-note" role="status">{note}</p>}
      <p className="saved-note">Saved only in this browser, for 30 days at most. A finished order stays 7 days. Our server keeps no copy.</p>
      <p className="saved-note">The orders file opens your orders. Anyone with the file can see them. Keep it private.</p>
    </Sheet>
  );
}
