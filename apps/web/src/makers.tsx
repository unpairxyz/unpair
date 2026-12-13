import { ChevronRight, RefreshCw } from "lucide-react";
import type { QuotesResponse } from "./api";
import { appMakerOfBoard, routeOfMaker } from "./eigen";
import { AppGuide } from "./guide";
import { Fragment, useEffect, useRef, useState } from "react";
import { api, type MakersResponse, type MakerView } from "./api";
import { ago, pctShort } from "./format";
import { revealSoon } from "./motion";
import { Sheet } from "./sheet";
import { Copy, Fold, ProviderMark } from "./ui";
import { boardLines, btcShort, makerGroups, makerLines, makerMax, makerSub, peerShort } from "./view";

type State = { s: "loading" } | { s: "error" } | { s: "ok"; data: MakersResponse };

/**
 * The eigenwallet makers our board checks: price, size, reserve check and uptime. "Use this maker" opens its route
 * when the current prices have one, or shows the steps in the app for it.
 */
export function MakersSheet({ top, onClose, res, stale = false, refund, onRoute }: {
  top: boolean; onClose: () => void; res?: QuotesResponse | null;
  /** The prices are old or for another amount: a maker's route is not offered from them. */
  stale?: boolean; refund?: string; onRoute?: (routeId: string) => void;
}) {
  const [st, setSt] = useState<State>({ s: "loading" });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setSt({ s: "loading" });
    api.makers().then((data) => live && setSt({ s: "ok", data }), () => live && setSt({ s: "error" }));
    return () => { live = false; };
  }, [n]);

  const again = <button type="button" className="btn-s strong" onClick={() => setN((x) => x + 1)} disabled={st.s === "loading"}><RefreshCw size={16} aria-hidden="true" /> Refresh</button>;

  if (st.s !== "ok") {
    return (
      <Sheet title="Makers" top={top} onClose={onClose}>
        <p className="foot" aria-busy={st.s === "loading"}>{st.s === "loading" ? "Asking the makers…" : "The maker check did not answer. Try again soon."}</p>
        {st.s === "error" && <div className="foot-row"><span />{again}</div>}
      </Sheet>
    );
  }
  const d = st.data;
  if (!d.enabled) {
    return <Sheet title="Makers" top={top} onClose={onClose}><p className="foot">The maker check is off on this server.</p></Sheet>;
  }
  const { selling, idle, away } = makerGroups(d.makers);
  return (
    <Sheet title="Makers" top={top} onClose={onClose}>
      <div className="info">
        <div className="how-stats">
          <div><span className="info-big num">{d.summary.online}</span><span className="lbl">online now</span></div>
          <div><span className="info-big num">{d.summary.verified}</span><span className="lbl">reserve checked</span></div>
          <div><span className="info-big num">{btcShort(d.summary.checkedMaxBtc, 1)}</span><span className="lbl">BTC backed</span></div>
        </div>
        <p className="tx">{boardLines(d).join(" ")}</p>
        <p>A reserve proof shows coins at one moment. It does not show how a maker will act.</p>
      </div>
      <h3 className="group-h">Selling now</h3>
      <div className="group">
        {selling.map((m) => <MakerRow key={m.peer} m={m} use={{ res: stale ? null : res, refund: refund ?? "", onRoute }} />)}
        {selling.length === 0 && <div className="row"><span className="main"><span className="s">No maker is selling right now.</span></span></div>}
      </div>
      {(idle.length > 0 || away.length > 0) && <h3 className="group-h">Others</h3>}
      {idle.length > 0 && (
        <div className="group">
          <Fold>
            <summary className="row"><span className="main"><span className="t"><span className="name">{idle.length} online, not selling</span></span></span><ChevronRight className="chev" size={18} aria-hidden="true" /></summary>
            {idle.map((m) => <MakerRow key={m.peer} m={m} />)}
          </Fold>
        </div>
      )}
      {away.length > 0 && (
        <div className="group">
          <Fold>
            <summary className="row"><span className="main"><span className="t"><span className="name">{away.length} not answering</span></span></span><ChevronRight className="chev" size={18} aria-hidden="true" /></summary>
            {away.map((m) => <MakerRow key={m.peer} m={m} />)}
          </Fold>
        </div>
      )}
      <div className="foot-row"><span>Checked {ago(d.updatedAt, Date.now())}</span>{again}</div>
    </Sheet>
  );
}

export interface Use { res: QuotesResponse | null | undefined; refund: string; onRoute: ((routeId: string) => void) | undefined }

/**
 * "Use this maker": it opens the maker's route when the current prices have one and the page can open it.
 * If not, it shows the steps in the app inside the row, without amounts.
 */
export function MakerUse({ m, use, open = false }: { m: MakerView; use: Use; open?: boolean }) {
  const [guide, setGuide] = useState(open);
  const box = useRef<HTMLDivElement>(null);
  const id = routeOfMaker(use.res, m.peer);
  const go = id && use.onRoute ? id : null;
  return (
    <>
      <div className="foot-row">
        <span>{go ? "This maker has a price for your amount." : ""}</span>
        {go
          ? <button type="button" className="btn-s" onClick={() => use.onRoute!(go)}>Use this maker</button>
          : <button type="button" className="btn-s" aria-expanded={guide} onClick={() => { if (!guide) revealSoon(() => box.current); setGuide((x) => !x); }}>{guide ? "Hide the steps" : "Use this maker"}</button>}
      </div>
      {guide && !go && <div ref={box} className="guide-in"><AppGuide maker={appMakerOfBoard(m)} amt={null} refund={use.refund} /></div>}
    </>
  );
}

function MakerRow({ m, use }: { m: MakerView; use?: Use }) {
  const max = makerMax(m);
  return (
    <Fold>
      <summary className={`row kv${m.online ? "" : " dim"}`}>
        <ProviderMark p="eigenwallet" name="eigenwallet" />
        <span className="main">
          <span className="t"><span className="name mono">{peerShort(m.peer)}</span></span>
          <span className="s"><span className="sub">{makerSub(m).split(" · ").map((part, i, all) => <Fragment key={part}>{i > 0 && " "}<span style={{ whiteSpace: "nowrap" }}>{part}{i < all.length - 1 ? " ·" : ""}</span></Fragment>)}</span></span>
        </span>
        {m.online && (
          <span className="v num">
            {m.price === null ? "no price" : m.vsMarketPct !== null ? pctShort(m.vsMarketPct) : ""}
            <small className="d">{max ? `max ${btcShort(max)} BTC` : "not selling"}</small>
          </span>
        )}
      </summary>
      <div className="fold-body">
        {makerLines(m).map((l) => <p key={l}>{l}</p>)}
        <div className="row peer-row"><span className="main"><span className="s">Peer ID, as the eigenwallet app shows it</span><span className="mono addr-sm">{m.peer}</span></span><Copy text={m.peer} label="Copy peer ID" /></div>
        {use && <MakerUse m={m} use={use} />}
      </div>
    </Fold>
  );
}
