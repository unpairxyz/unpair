import { ExternalLink } from "lucide-react";
import type { AppMaker } from "./api";
import { EIGEN_DOWNLOAD, NOT_LISTED, appLimits, appRate, guideSteps, peerHead, type GuideAmount } from "./eigen";
import { Copy } from "./ui";

/** The maker as the app's offer list shows it: peer ID, price, limits. The user compares these in the app. */
export function AppMakerBox({ maker }: { maker: AppMaker }) {
  const rate = appRate(maker.rate);
  const limits = appLimits(maker.minBtc, maker.maxBtc);
  return (
    <div className="guide-m">
      <div className="row"><span className="main"><span className="s">Peer ID, starts with <b className="mono">{peerHead(maker.peerId)}</b></span><span className="mono addr-sm">{maker.peerId}</span></span><Copy text={maker.peerId} label="Copy peer ID" /></div>
      {rate && <div className="row kv"><span className="k">Exchange rate, about</span><span className="v num">{rate}</span></div>}
      {limits && <div className="row kv"><span className="k">Swap limits</span><span className="v num">{limits}</span></div>}
    </div>
  );
}

/**
 * The steps in the eigenwallet desktop app. Our page holds no coins and asks for no address: it only says which
 * maker to select there. `onOther` goes back to pick a different maker on our page.
 */
export function AppGuide({ maker, amt, refund, onOther, otherLabel }: {
  maker: AppMaker; amt: GuideAmount | null; refund: string; onOther?: () => void; otherLabel?: string;
}) {
  return (
    <section className="grp">
      <h3 className="group-h">Swap in the eigenwallet app</h3>
      <p className="group-n">This page does not do the swap and holds no coins. You do these steps in the eigenwallet desktop app.</p>
      {amt && (
        <div className="group">
          <div className="row kv"><span className="k">You send</span><span className="v num">{amt.send} BTC</span></div>
          <div className="row kv"><span className="k">You get about</span><span className="v num">{amt.get} XMR</span></div>
        </div>
      )}
      <ol className="parts guide">
        {guideSteps(amt, refund).map((s, i) => (
          <li key={s.key} className="part">
            <span className="part-n num" aria-hidden="true">{i + 1}</span>
            <span className="main">
              <span className="t">{s.title}</span>
              <span className="s">{s.text}</span>
              {s.key === "get" && <a className="guide-a" href={EIGEN_DOWNLOAD} target="_blank" rel="noreferrer noopener">Official download page <ExternalLink size={16} aria-hidden="true" /></a>}
              {s.key === "select" && <AppMakerBox maker={maker} />}
            </span>
          </li>
        ))}
      </ol>
      <div className="why">
        <div className="why-h"><b>The app does not show this maker?</b></div>
        <p>{NOT_LISTED}</p>
        {onOther && <div className="guide-other"><button type="button" className="btn-s" onClick={onOther}>{otherLabel ?? "Pick a different maker"}</button></div>}
      </div>
    </section>
  );
}
