import { mayReport, type Asset, type ProviderId } from "@unpair/core";
import { needsOfLegs } from "@unpair/providers/check";
import { CalendarPlus, Check, ChevronRight, Clock, Download, ExternalLink, LoaderCircle, TriangleAlert, Wallet, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type OrderResponse, type RouteOrderView } from "./api";
import { checkText, checkTip, checkUrl } from "./checkon";
import { countdown, orderLink, sig6 } from "./format";
import { links } from "./links";
import { SPRING, calm } from "./motion";
import { Sheet } from "./sheet";
import { Fold, CoinOf, Copy, ProviderMark, Seg, chainName, providerName } from "./ui";
import { Qr } from "./qr";
import { cut, isBad, laneOf, orderNodes, routeNodes, routeOut, shortName, symOf, type NodeState, type StepNode } from "./view";
import { amountOk, dayTime, isParts, moveNote, overSent, partRows, priceLine, reminderText, saveText, type PartRow } from "./parts";
import { payUri } from "./pay";
import { PollGuard, isBusy, nextWait } from "./poll";
import { PhoneLink } from "./phone";
import { changeOf, fieldFor, fieldView, helpOf, type ServerError } from "./fields";
import { PAYOUT_CHANGED, changePaysYou } from "./payout";
import { PaidAsk, PaidNote, paidLine } from "./paid";
import { SAME_WINDOW, WINDOWS, eventUid, firstAmount, firstTime, icsText, pickTime, roundDown } from "./suggest";

function useNow(ms = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

type Tracked = { id: string; token: string };

/** The normal wait between two order status reads. */
const POLL_MS = 7000;

/**
 * Ask the server again every 7 seconds, with the newest token. After a 429 the page waits longer, and goes back to
 * every 7 seconds after the next good answer. Only its answer moves the status.
 * Each answer brings a new token: it goes in the link (after "#") and in this browser, in place of the old one.
 * When this browser has a newer copy of the same order (a step started in another tab), that copy is used.
 */
function usePoll<T extends Tracked>(kind: "order" | "route", first: string, load: (token: string) => Promise<T>, info: (t: T) => { stage: number; label: string; ended: boolean }):
  { data: T | null; error: string | null; set: (t: T) => void; token: () => string; foreign: boolean; keep: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A link that this browser did not make: maybe someone else's order. It is kept only after the user says it is theirs.
  const [foreign, setForeign] = useState(false);
  const tok = useRef(first);
  const last = useRef<T | null>(null);
  // Old answers are dropped in memory: the check against saved links does not work when storage is blocked.
  const guard = useRef(new PollGuard());
  const store = (x: T): void => {
    const i = info(x);
    // A finished order stays 7 days, marked finished. An expired or failed one stays (30 days at most). Support needs the order id.
    const l = { kind, id: x.id, token: x.token, stage: i.stage, label: i.label };
    if (i.ended) links.finish(l);
    else links.save(l);
  };
  /** `n`: the request number the answer is for, or null for an answer from a step started here. */
  const took = (x: T, n: number | null): boolean => {
    const i = info(x);
    if (!(n === null ? guard.current.own(i.stage) : guard.current.take(n, i.stage))) return false;
    const newer = links.newer(x.id, i.stage);
    if (newer) { tok.current = newer.token; return true; }
    tok.current = x.token;
    last.current = x;
    keepLink(kind, x.token);
    const known = links.known(x.id);
    setForeign(!known);
    if (known) store(x);
    setData(x);
    return false;
  };
  useEffect(() => {
    let alive = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    /** 429 answers since the last good answer. Each one makes the next wait longer. A good answer sets it back to 0. */
    let busy = 0;
    const later = (ms: number): void => { clearTimeout(t); t = setTimeout(tick, ms); };
    const tick = (): void => {
      later(POLL_MS);
      const n = guard.current.ask();
      load(tok.current).then((x) => { if (alive) { busy = 0; setError(null); if (took(x, n)) tick(); } }).catch((e: Error) => {
        if (!alive) return;
        setError(e.message);
        if (isBusy(e)) busy += 1;
        if (busy) later(nextWait(POLL_MS, busy, isBusy(e) ? e.retryAfterMs : undefined));
      });
    };
    tick();
    return () => { alive = false; clearTimeout(t); };
  }, [first]);
  return {
    data, error, set: (x) => { took(x, null); }, token: () => tok.current, foreign,
    keep: () => { if (last.current) store(last.current); setForeign(false); },
  };
}

/** The warning for an order link this browser did not make. A scammer can send a link to an order that pays them. */
function Foreign({ to, onKeep }: { to?: string | undefined; onKeep: () => void }) {
  return (
    <div className="note-row" role="alert">
      <span className="ico bad"><TriangleAlert size={20} aria-hidden="true" /></span>
      <span className="main"><b>This order was not made in this browser.</b>
        <span className="s">Someone can send you a link to an order that pays them. Send only when the address in "Coins go to"{to ? <> (<span className="mono">{to}</span>)</> : null} is yours, every character.</span>
        <button type="button" className="btn-s" onClick={onKeep}>It is my order. Keep it here</button>
      </span>
    </div>
  );
}

/** Put the newest token in the address bar and in this history entry, so reload and back open the newest copy. */
function keepLink(kind: "order" | "route", token: string): void {
  try {
    const st = (window.history.state ?? {}) as { nav?: Record<string, unknown> };
    const nav = st.nav ? { ...st.nav, [kind]: token } : st.nav;
    window.history.replaceState({ ...st, ...(nav ? { nav } : {}) }, "", orderLink(window.location.href, kind, token));
  } catch { /* a sandboxed frame */ }
}

/** The coins and companies of the route in a row. The company at work now has a ring. */
export function Lane({ legs, at, done, assets }: { legs: { provider: string; name: string; from: string; to: string }[]; at: number; done: number; assets: Asset[] }) {
  const { coins, cos } = laneOf(legs);
  return (
    <ol className="lane" aria-label="Route">
      {coins.map((c, i) => (
        <Fragment key={i}>
          {i > 0 && <li className={`seg-line${done >= i ? " on" : ""}`} aria-hidden="true" />}
          <li className="lane-coin"><CoinOf id={c} assets={assets} size={i === 0 || i === coins.length - 1 ? 28 : 22} /><span className="sr">{symOf(c)}</span></li>
          {i < cos.length && (
            <>
              <li className={`seg-line${done > i ? " on" : ""}`} aria-hidden="true" />
              <li className={`lane-co${at === i ? " now" : ""}${done > i ? " done" : ""}`} {...(at === i ? { "aria-current": "step" as const } : {})}>
                <ProviderMark p={cos[i]!.provider} name={cos[i]!.name} />
                <span className="sr">{`Step ${i + 1}, ${shortName(cos[i]!.name)}${done > i ? ", done" : at === i ? ", now" : ""}`}</span>
              </li>
            </>
          )}
        </Fragment>
      ))}
    </ol>
  );
}

/** The status, one line per step. A step that changes since the last check moves, one after the other. */
function Stepper({ nodes }: { nodes: StepNode[] }) {
  const before = useRef<NodeState[] | null>(null);
  const prev = before.current;
  const order: number[] = [];
  nodes.forEach((n, i) => { if (prev && prev[i] !== undefined && prev[i] !== n.state) order.push(i); });
  useEffect(() => { before.current = nodes.map((n) => n.state); });
  return (
    <ol className="stepper" aria-label="Progress">
      {nodes.map((n, i) => (
        <li key={i} className={`${n.state}${order.includes(i) ? " chg" : ""}`} style={order.includes(i) ? { "--k": order.indexOf(i) } as React.CSSProperties : undefined}
          {...(n.state === "now" || n.state === "you" ? { "aria-current": "step" as const } : {})}>
          <span className="node" aria-hidden="true">{n.state === "done" ? <Check size={16} strokeWidth={3} /> : n.state === "bad" ? <X size={16} strokeWidth={3} /> : null}</span>
          <span className="line">{n.line}<span className="sr">{n.state === "done" ? ", done" : n.state === "now" ? ", now" : n.state === "you" ? ", your turn" : n.state === "bad" ? ", stopped" : ""}</span></span>
          {n.provider && <ProviderMark p={n.provider} />}
        </li>
      ))}
    </ol>
  );
}

/** The address in groups of 4, so it is easy to check by eye. "0x" stands on its own, so the rest splits evenly. */
export function groupsOf4(text: string): string[] {
  const head = /^0x/i.test(text) ? [text.slice(0, 2)] : [];
  return [...head, ...(text.slice(head.length ? 2 : 0).match(/.{1,4}/g) ?? [])];
}
const Groups = ({ text }: { text: string }) => <>{groupsOf4(text).map((g, i) => <span key={i}>{g}</span>)}</>;

/** One provider order a user can find without our link: the service, its order id, its own page when it has one. */
export interface Fallback { name: string; orderId: string; trackUrl?: string | undefined }

/** Copy the link that opens this order again, or open it on a phone. We keep no copy, so the page says how to find the order without it. */
function SaveLink({ link, lost, reminder, first }: { link: string; lost?: Fallback[] | undefined; reminder?: ((at: Date | null) => string) | undefined; first?: Date | null | undefined }) {
  // `first`: the time "Pick a time for me" starts on (the same coin on both sides). It is the same each time the order
  // opens, so a saved reminder still agrees with the page. Else no time until the user picks one.
  const [at, setAt] = useState<Date | null>(first ?? null);
  return (
    <>
      <div className="row save-row">
        <span className="main"><span className="t"><span className="name">Save this link</span></span><span className="s"><span className="sub">{reminder ? "Open it on any device to start part 2. We keep no copy." : "Only your browser has it. We keep no copy."}</span></span></span>
        <Copy text={link} label="Copy link" />
        <PhoneLink link={link} secret />
      </div>
      {reminder && <TimePick at={at} onPick={setAt} start={first ? SAME_WINDOW : undefined} />}
      {reminder && (
        <div className="row save-row">
          <span className="main"><span className="t"><span className="name">Save a reminder</span></span><span className="s"><span className="sub">{at ? "A text file with the link, and a calendar file with your time. The calendar file has no link." : "A small text file with the link. Made on this device."}</span></span></span>
          <button type="button" className="ibtn" aria-label="Save a reminder text file" onClick={() => saveText("unpair-part-2.txt", reminder(at))}><Download size={20} aria-hidden="true" /></button>
          {at && <button type="button" className="ibtn" aria-label="Save a calendar file" onClick={() => saveText("unpair-part-2.ics", calendar(at), "text/calendar;charset=utf-8")}><CalendarPlus size={20} aria-hidden="true" /></button>}
        </div>
      )}
      {lost?.map((f) => (
        <div key={f.orderId} className="row words-row">
          <span className="main"><span className="s wrap">{lostLine(f)}{f.trackUrl && <> <a className="inl" href={f.trackUrl} target="_blank" rel="noopener noreferrer" title={checkTip(f.name)}>Open {f.name}'s page</a></>}</span></span>
        </div>
      ))}
    </>
  );
}

/** The calendar event for part 2. No order link in it: a calendar often syncs to a server. */
const calendar = (at: Date): string => icsText({
  start: at, now: new Date(), uid: eventUid(), title: "Unpair: start part 2",
  body: "Open the order link you saved and start part 2. Unpair keeps no copy of the link.",
});

/**
 * "Pick a time for me": the user picks a window, and this device picks a random time inside it. Not by itself,
 * except for the same coin on both sides: then it starts on `start`, and the user can pick another window.
 * Nothing goes to a server. The time goes in the reminder files only.
 */
function TimePick({ at, onPick, start }: { at: Date | null; onPick: (d: Date | null) => void; start?: string | undefined }) {
  const [win, setWin] = useState<string | null>(start ?? null);
  const pick = (k: string) => { setWin(k); onPick(pickTime(Date.now(), WINDOWS.find((w) => w.key === k)!.ms)); };
  return (
    <div className="row time-row">
      <span className="main">
        <span className="t"><span className="name">Pick a time for me</span></span>
        <span className="s"><span className="sub">{at ? <>Part 2 at <b className="num">{dayTime(at.toISOString())}</b>. Picked at random on this device.</> : "Optional. Choose a window and this device picks a random time in it."}</span></span>
        <Seg<string> label="Pick a time within" value={win} onChange={pick} options={WINDOWS.map((w) => [w.key, w.label.replace("Within ", "")])} />
      </span>
    </div>
  );
}

/**
 * "Check on Exolix": the order on the company's own site, in a new tab. One link per company with a checked page.
 * The tooltip says that the company then sees the user's IP.
 */
function CheckLinks({ legs }: { legs: { provider: string; name: string; orderId: string; trackUrl?: string | undefined }[] }) {
  const links = legs.map((l) => ({ ...l, url: checkUrl(l.provider, l.orderId, l.trackUrl) })).filter((l) => l.url);
  if (links.length === 0) return null;
  return (
    <div className="check-on">
      {links.map((l) => (
        <a key={l.orderId} className="press" href={l.url} target="_blank" rel="noopener noreferrer" title={checkTip(l.name)}>
          <ExternalLink size={16} aria-hidden="true" />{checkText(l.name)}
        </a>
      ))}
    </div>
  );
}

/** What to do without our link. */
export function lostLine(f: Fallback): string {
  return f.trackUrl
    ? `If you lose this link, ${f.name}'s own page still shows the order. Order ${f.orderId}.`
    : `If you lose this link, ask ${f.name} support about order ${f.orderId}.`;
}

/** Who to ask about each part: its name, order id, and site. Rows inside Details. */
function Companies({ rows, parts }: { rows: PartRow[]; parts: boolean }) {
  return (
    <>
      {rows.map((p) => (
        <div key={p.n} className="row">
          <span className="main">
            <span className="t"><span className="name">{parts ? "Part" : "Step"} {p.n}: {p.name}</span></span>
            <span className="s"><span className="sub">{p.orderId ? <>Order id <span className="mono">{cut(p.orderId)}</span></> : "Not started yet"}</span></span>
          </span>
          {p.orderId && <Copy text={p.orderId} label={`Copy the ${p.name} order id`} />}
          {p.site && <a className="ibtn" href={p.site} target="_blank" rel="noopener noreferrer" aria-label={`Open ${p.name}'s site`} title={checkTip(p.name)}><ExternalLink size={20} aria-hidden="true" /></a>}
        </div>
      ))}
    </>
  );
}

/** The note for a link from before orders were sealed. */
export function OldLink({ onLeave }: { onLeave: () => void }) {
  return (
    <div className="page">
      <header className="top"><button type="button" className="ibtn" aria-label="Close" onClick={onLeave}><X size={22} aria-hidden="true" /></button><h1>Old link</h1><span className="top-pad" /></header>
      <div className="note-row" role="alert">
        <span className="ico bad"><TriangleAlert size={20} aria-hidden="true" /></span>
        <span className="main"><b>This order link no longer opens here.</b><span className="s">We stopped keeping order records, so old links do not work. Your swap still runs at the swap service. To check it, use the service's own page or ask its support.</span></span>
      </div>
      <div className="cta"><button type="button" className="primary press" onClick={onLeave}>New swap</button></div>
    </div>
  );
}

/** Closing an open order asks first: the link is the only way back to it. */
function Leave({ link, lost, onLeave, onStay }: { link: string; lost?: Fallback[] | undefined; onLeave: () => void; onStay: () => void }) {
  return (
    <Sheet title="Leave this order?" onClose={onStay} foot={<button type="button" className="primary press" onClick={onLeave}>Leave</button>}>
      <p className="sheet-p">The order goes on without this page. Save the link to see it again. We keep no copy.</p>
      <div className="group"><SaveLink link={link} lost={lost} /></div>
    </Sheet>
  );
}

/** The close button of an order page. It asks first while the order is still open. */
function useLeave(link: string, open: boolean, onLeave: () => void, lost?: Fallback[] | undefined): { close: () => void; sheet: React.ReactNode } {
  const [ask, setAsk] = useState(false);
  return {
    close: () => (open ? setAsk(true) : onLeave()),
    sheet: ask ? <Leave link={link} lost={lost} onLeave={onLeave} onStay={() => setAsk(false)} /> : null,
  };
}

/** The name of the file for a company's signed letter. Only letters, digits, _ and - from the order id. */
export const letterFile = (provider: string, orderId: string): string => `${provider}-order-${orderId.replace(/[^A-Za-z0-9_-]/g, "")}.asc`;

/** Save the company's signed letter for the order as an .asc file. Nothing goes to a server. */
function LetterLink({ provider, orderId, letter }: { provider: string; orderId: string; letter: string }) {
  return (
    <button type="button" className="ghost press" onClick={() => saveText(letterFile(provider, orderId), letter, "application/pgp-signature")}>
      <Download size={18} aria-hidden="true" /> {shortName(providerName(provider))}'s signed letter for this order
    </button>
  );
}

function Deposit({ asset, assets, address, amountText, about, memo, expiresAt, stepLine, payTo, warn, lane, link, lost, extra, onClose, onSent, onNew }: {
  asset: string; assets: Asset[]; address: string; amountText: string; about: boolean; memo?: string | undefined; expiresAt?: string | undefined; stepLine?: string;
  /** More under the saved link, such as the company's signed letter. */
  extra?: React.ReactNode;
  /** Where the coins go at the end of this step: the user checks it is their own address. */
  payTo?: string | undefined; warn?: React.ReactNode;
  lane: React.ReactNode; link: string; lost?: Fallback[] | undefined; onClose: () => void; onSent: () => void; onNew: () => void;
}) {
  const [big, setBig] = useState(false);
  const qr = useRef<HTMLButtonElement>(null);
  const now = useNow();
  const a = assets.find((x) => x.id === asset);
  const sym = a?.symbol ?? symOf(asset);
  // A payment link when the coin has a safe standard, with the amount only when it is exact. Else the address alone.
  const code = payUri(asset, a?.chain, address, about ? undefined : amountText, memo);
  const left = expiresAt ? countdown(expiresAt, now) : "";
  // The time is up: no address to send to, even while the server has not said "expired" yet.
  const over = left === "deadline passed";
  return (
    <div className="page dep-page">
      <header className="top">
        <button type="button" className="ibtn" aria-label="Close" onClick={onClose}><X size={22} aria-hidden="true" /></button>
        <h1>{over ? "Time is up" : "Deposit"}</h1>
        <span className="top-pad" />
      </header>
      {lane}
      {!over && warn}
      {over ? (
        <div className="note-row" role="alert">
          <span className="ico bad"><TriangleAlert size={20} aria-hidden="true" /></span>
          <span className="main"><b>Do not send to this order.</b><span className="s">If you already sent, keep the link. The status shows here.</span></span>
        </div>
      ) : (
        <section className="dep">
          <span className="lbl">{about ? "Send about" : "Send exactly"}</span>
          <div className="amt-l"><span className="v num">{amountText} {sym}</span><Copy text={amountText} label="Copy amount" /></div>
          {payTo && <p className="pay-to"><span className="lbl">Coins go to</span> <span className="mono">{payTo}</span></p>}
          {a && <span className="chip"><CoinOf id={asset} assets={assets} size={20} />{chainName(a.chain)} network</span>}
          <button ref={qr} type="button" className="qr" aria-label="Make the QR code bigger" onClick={() => setBig(true)}>
            <Qr text={code} center={<CoinOf id={asset} assets={assets} size={40} />} />
          </button>
          {big && <QrBig from={qr.current} onClose={() => setBig(false)}><Qr text={code} center={<CoinOf id={asset} assets={assets} size={40} />} /></QrBig>}
          {code !== address && <p className="qr-l">The code holds the address{code.includes("=") ? " and the amount" : ""}.</p>}
          {code !== address && (
            <a className="alt-link press wallet-l" href={code}>
              <Wallet size={18} aria-hidden="true" /><span><b>Open in wallet</b></span><ChevronRight size={18} aria-hidden="true" />
            </a>
          )}
          <p className="addr" aria-label={`Deposit address ${address}`}><Groups text={address} /></p>
          {memo && (
            <div className="memo">
              <span className="lbl">Memo or tag. Add it, or the coins can be lost.</span>
              <div className="amt-l"><span className="mono">{memo}</span><Copy text={memo} label="Copy memo" /></div>
            </div>
          )}
          {(stepLine || left) && <p className="warn-l"><Clock size={18} aria-hidden="true" /><span>{stepLine}{stepLine && left ? " " : ""}{left && <>Ends in <b className="num">{left.replace(" left", "")}</b></>}</span></p>}
        </section>
      )}
      <div className="group stack"><SaveLink link={link} lost={lost} />{extra}</div>
      <div className="cta">
        {over ? (
          <>
            <button type="button" className="primary press" onClick={onNew}>New swap</button>
            <button type="button" className="ghost press" onClick={onSent}>I sent it already</button>
          </>
        ) : (
          <>
            <Copy text={address} className="primary press" label="Copy address">Copy address</Copy>
            <button type="button" className="ghost press" onClick={onSent}>I sent it</button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The QR code over the whole screen, so a phone camera reads it from far. It grows from the small one.
 * A tap anywhere or Escape closes it.
 */
function QrBig({ from, onClose, children }: { from: HTMLElement | null; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLButtonElement>(null);
  const shut = useRef(false);
  const grow = (): Keyframe[] => {
    const a = from?.getBoundingClientRect();
    const b = box.current?.getBoundingClientRect();
    if (!a || !b || !b.width) return [{ transform: "scale(.6)", opacity: 0 }, { transform: "none", opacity: 1 }];
    const dx = a.left + a.width / 2 - (b.left + b.width / 2), dy = a.top + a.height / 2 - (b.top + b.height / 2);
    return [{ transform: `translate(${dx}px, ${dy}px) scale(${a.width / b.width})` }, { transform: "none" }];
  };
  useEffect(() => {
    // The page behind is inert while the big code is open: Tab cannot leave it, and a screen reader stays in it.
    const root = document.getElementById("root");
    root?.setAttribute("inert", "");
    box.current?.focus();
    if (!calm()) box.current?.animate(grow(), { duration: 420, easing: SPRING });
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      // The one button is the only stop: Tab stays on it.
      else if (e.key === "Tab") { e.preventDefault(); box.current?.focus(); }
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      if (!document.querySelector(".sheet")) root?.removeAttribute("inert");
      from?.focus({ preventScroll: true });
    };
  }, []);
  const close = () => {
    if (shut.current) return;
    shut.current = true;
    if (calm() || !box.current) { onClose(); return; }
    box.current.parentElement?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: "forwards" });
    box.current.animate([...grow()].reverse(), { duration: 220, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" }).onfinish = onClose;
  };
  return createPortal(
    <div className="qr-layer" role="dialog" aria-modal="true" aria-label="QR code, big" onClick={close}>
      <button ref={box} type="button" className="qr qr-big" aria-label="Make the QR code smaller" onClick={close}>{children}</button>
    </div>,
    document.body,
  );
}

function Details({ rows, link, lost, receipt, notes, companies }: { rows: React.ReactNode[]; link: string; lost?: Fallback[] | undefined; receipt?: string[]; notes?: string[]; companies?: React.ReactNode }) {
  return (
    <div className="group stack">
      <Fold>
        <summary className="row"><span className="main"><span className="t"><span className="name">Details</span></span></span><ChevronRight className="chev" size={18} aria-hidden="true" /></summary>
        <div className="fold-body flat">
          {rows}
          {receipt && receipt.length > 0 && <><p><b>Who saw what</b></p>{receipt.map((l) => <p key={l}>{l}</p>)}</>}
          {notes?.map((n) => <p key={n}>{n}</p>)}
          {companies && <p><b>Who to ask</b></p>}
        </div>
        {companies}
        <SaveLink link={link} lost={lost} />
      </Fold>
    </div>
  );
}

function Hero({ to, out, done }: { from: string; to: string; out: string; done: boolean; assets: Asset[] }) {
  return (
    <section className={`status-hero${done ? " is-done" : ""}`}>
      {done && <span className="done-mark" aria-hidden="true"><Check size={34} strokeWidth={3} /></span>}
      <span className="lbl">{done ? "You got" : "You get about"}</span>
      <div className="big num">{sig6(out)}<small>{symOf(to)}</small></div>
    </section>
  );
}

const Loading = ({ error, title = "Could not load the order", onLeave }: { error: string | null; title?: string; onLeave: () => void }) => (
  <div className="page">
    <header className="top"><button type="button" className="ibtn" aria-label="Close" onClick={onLeave}><X size={22} aria-hidden="true" /></button><h1>Order</h1><span className="top-pad" /></header>
    {error
      ? <div className="note-row" role="alert"><span className="ico bad"><TriangleAlert size={20} aria-hidden="true" /></span><span className="main"><b>{title}</b><span className="s">{error}</span></span></div>
      : <div className="note-row" role="status"><span className="ico"><LoaderCircle className="spin" size={20} aria-hidden="true" /></span><span className="main"><b>Loading the order</b></span></div>}
  </div>
);

const BAD_WORDS: Record<string, string> = {
  expired: "The order ended. Do not send anything now. If you sent before it ended, this page keeps checking for 3 days.",
  failed: "The swap failed. Do not send anything now.",
  refunded: "The deposit went back to your refund address.",
  action_required: "The company needs you to act. Check the order on its site.",
};

/** A one-step order: the deposit first, then the status the server reports. */
export function OrderTrack({ token, assets, onLeave }: { token: string; assets: Asset[]; onLeave: () => void }) {
  const poll = usePoll<OrderResponse>("order", token, api.order, (x) => ({ stage: 1, label: `${symOf(x.from)} to ${symOf(x.to)}`, ended: ["done", "refunded"].includes(x.order.status) }));
  const { data: o, error } = poll;
  const [sent, setSent] = useState(false);
  const link = orderLink(window.location.href, "order", poll.token());
  const st = o?.order.status;
  const lost: Fallback[] | undefined = o ? [{ name: shortName(providerName(o.order.provider)), orderId: o.order.providerOrderId, trackUrl: checkUrl(o.order.provider, o.order.providerOrderId, o.order.trackUrl) }] : undefined;
  const leave = useLeave(link, !!st && st !== "done" && !isBad(st), onLeave, lost);
  if (!o) return <Loading error={error} onLeave={onLeave} />;
  const ord = o.order;
  const name = shortName(providerName(ord.provider));
  const leg = [{ provider: ord.provider, name, from: o.from, to: o.to }];
  const nodes = orderNodes(ord, o.from, o.to, name);
  const at = ord.status === "done" ? -1 : 0;
  const done = ord.status === "done" ? 1 : 0;
  const lane = <Lane legs={leg} at={at} done={done} assets={assets} />;
  if (ord.status === "waiting_deposit" && !sent) {
    // The exact amount of the order, as the server sends it. Never rounded: a rounded amount is a different amount.
    return <>{leave.sheet}<Deposit asset={o.from} assets={assets} address={ord.depositAddress} amountText={ord.amountIn} about={false} memo={ord.depositMemo} expiresAt={ord.expiresAt}
      extra={ord.letter ? <LetterLink provider={ord.provider} orderId={ord.providerOrderId} letter={ord.letter} /> : null}
      payTo={ord.payoutAddress} warn={poll.foreign ? <Foreign onKeep={poll.keep} /> : null} lane={lane} link={link} lost={lost} onClose={leave.close} onSent={() => setSent(true)} onNew={onLeave} /></>;
  }
  const bad = isBad(ord.status);
  const open1 = ord.status !== "done" && !bad;
  return (
    <div className="page">
      <header className="top"><button type="button" className="ibtn" aria-label="Close" onClick={leave.close}><X size={22} aria-hidden="true" /></button><h1>{ord.status === "done" ? "Done" : bad ? "Stopped" : "Swapping"}</h1><span className="top-pad" /></header>
      {lane}
      {poll.foreign && open1 && <Foreign to={ord.payoutAddress} onKeep={poll.keep} />}
      <Hero from={o.from} to={o.to} out={ord.actualOut ?? ord.expectedOut} done={ord.status === "done"} assets={assets} />
      <PaidNote lines={[paidLine(ord, o.quoted, o.from, o.to)]} />
      {mayReport(ord, o.to, o.quoted, o.updatedAt) && <PaidAsk sym={symOf(o.to)} send={async (a) => poll.set(await api.reportPaid<OrderResponse>(poll.token(), a))} />}
      {bad && <div className="note-row" role="alert"><span className="ico bad"><TriangleAlert size={20} aria-hidden="true" /></span><span className="main"><b>{BAD_WORDS[ord.status]}</b>{lost?.[0]?.trackUrl && <a className="s link" href={lost[0].trackUrl} target="_blank" rel="noopener noreferrer" title={checkTip(name)}>{checkText(name)}</a>}</span></div>}
      <Stepper nodes={nodes} />
      {!bad && <CheckLinks legs={[{ provider: ord.provider, name, orderId: ord.providerOrderId, trackUrl: ord.trackUrl }]} />}
      {error && <p className="err">Last check failed: {error}</p>}
      <Details
        link={link}
        lost={lost}
        rows={[
          <p key="o">Order <span className="mono tx">{ord.providerOrderId}</span></p>,
          <p key="s">{providerName(ord.provider)}{ord.via ? ` via ${ord.via}` : ""} says: {ord.providerStatus}</p>,
          <p key="p">To <span className="mono">{cut(ord.payoutAddress)}</span></p>,
          ord.depositTxId ? <p key="d">Deposit <span className="mono">{cut(ord.depositTxId)}</span></p> : null,
          ord.payoutTxId ? <p key="x">Payout <span className="mono">{cut(ord.payoutTxId)}</span></p> : null,
          ord.letter ? <p key="l"><LetterLink provider={ord.provider} orderId={ord.providerOrderId} letter={ord.letter} /></p> : null,
        ]}
      />
      {/* No Close button here: the X at the top closes. */}
      {(ord.status === "waiting_deposit" || ord.status === "done" || bad) && <div className="cta">
        {ord.status === "waiting_deposit" && <button type="button" className="ghost press" onClick={() => setSent(false)}>Show the deposit address</button>}
        {(ord.status === "done" || bad) && <button type="button" className="primary press" onClick={onLeave}>New swap</button>}
      </div>}
      {leave.sheet}
    </div>
  );
}

/** A route with more steps: the deposit of the step that waits for coins, each step's status, and the next step. */
export function RouteTrack({ token, assets, sites = {}, onLeave }: { token: string; assets: Asset[]; sites?: Record<string, string>; onLeave: () => void }) {
  const poll = usePoll<RouteOrderView>("route", token, api.route, (x) => ({
    stage: x.legs.filter((l) => l.order).length, label: `${symOf(x.from)} to ${symOf(x.to)}${isParts(x) ? " in 2 parts" : ""}`, ended: ["done", "refunded"].includes(x.status),
  }));
  const { data: r, error, set } = poll;
  const [sent, setSent] = useState<Record<number, boolean>>({});
  // Empty until you type: the software never picks the amount for the next step. Only for the same coin on both sides
  // does part 2 start with a round amount (`firstAmount`), and the user can change it.
  const [amt, setAmt] = useState("");
  const [shielded, setShielded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /** An address the server refused for the next step, and the address the user has there now. */
  const [fix, setFix] = useState<ServerError | null>(null);
  const [fixVal, setFixVal] = useState("");
  /** After an address change, a step pays an address that the user did not type. The page then shows no deposit address. */
  const [changed, setChanged] = useState(false);
  const fixRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (fix) fixRef.current?.focus(); }, [fix?.k]);
  const link = orderLink(window.location.href, "route", poll.token());
  const lost: Fallback[] | undefined = r?.legs.filter((l) => l.order).map((l) => ({ name: shortName(l.name), orderId: l.order!.providerOrderId, trackUrl: checkUrl(l.provider, l.order!.providerOrderId, l.order!.trackUrl) }));
  const leave = useLeave(link, !!r && r.status !== "done" && !isBad(r.status), onLeave, lost);
  /** Swap in 2 parts with the same coin on both sides (BTC to a new BTC address). */
  const sameCoin = !!r && isParts(r) && r.from === r.to;
  const ready = r?.next?.ready ? r.next.amount : undefined;
  const filled = useRef(false);
  useEffect(() => {
    if (filled.current || !sameCoin || !ready) return;
    filled.current = true;
    setAmt(firstAmount(ready, true));
  }, [sameCoin, ready]);
  if (changed) return <Loading title="Different payout address" error={PAYOUT_CHANGED} onLeave={onLeave} />;
  if (!r) return <Loading error={error} onLeave={onLeave} />;
  const bad = isBad(r.status);
  const legs = r.legs.map((l) => ({ provider: l.provider, name: l.name, from: l.from, to: l.to }));
  const doneCount = r.legs.filter((l) => l.order?.status === "done").length;
  const lastLeg = r.legs[r.legs.length - 1];
  const at = r.status === "done" || r.status === "waiting_you" ? -1 : (r.step ?? 1) - 1;
  const lane = <Lane legs={legs} at={at} done={doneCount} assets={assets} />;
  const dep = r.deposit;
  // Where this segment pays: the last step with an order pays the user's final address, or the user's own wallet.
  const payTo = [...r.legs].reverse().find((l) => l.order)?.order?.payoutAddress;
  const foreign = poll.foreign ? <Foreign to={payTo} onKeep={poll.keep} /> : null;
  if (dep && !bad && !sent[dep.step]) {
    const to = r.legs[dep.step - 1];
    return (
      <>
        {leave.sheet}
        <Deposit
          asset={dep.asset} assets={assets} address={dep.address} amountText={dep.amount} about={!!dep.minIn} memo={dep.memo} expiresAt={dep.expiresAt}
          stepLine={`Step ${dep.step} of ${r.steps}${to ? `, to ${shortName(to.name)}` : ""}.`} payTo={payTo} warn={poll.foreign ? <Foreign onKeep={poll.keep} /> : null} lane={lane} link={link} lost={lost} onClose={leave.close} onSent={() => setSent({ ...sent, [dep.step]: true })} onNew={onLeave}
        />
      </>
    );
  }
  const later = !!r.next && !r.next.ready && !bad && r.status !== "done";
  const nextSym = r.next ? symOf(r.legs[r.next.step - 1]?.from ?? "") : "";
  const parts = isParts(r);
  const word = parts ? "part" : "step";
  const turn = r.status === "waiting_you" && !!r.next?.ready;
  const rows = partRows(r, sites);
  // The same coin on both sides: a time for part 2 from the start, the same on each load and in both views.
  const first = sameCoin ? firstTime(r.id, r.createdAt, WINDOWS.find((w) => w.key === SAME_WINDOW)!.ms, Date.now()) : null;
  const open = r.status !== "done" && !bad;
  const reminder = parts && open ? (at: Date | null) => reminderText({ link, from: r.from, to: r.to, ...(r.legs[0] ? { middle: r.legs[0].to } : {}), rows, waiting: turn, now: new Date(), at }) : undefined;
  const price = turn ? priceLine(r.held) : null;
  const move = turn && r.held ? moveNote(r.from, r.held.asset) : null;
  const held = r.next?.amount;
  const over = overSent(amt, held);
  // Part 1 paid ZEC to a public t-address. Sent from there, anyone can link part 2 to part 1 on the Zcash chain.
  const tHold = parts && turn && r.legs[0]?.to === "zec" && /^t[13]/.test(r.legs[0]?.order?.payoutAddress ?? "");
  // Part 1 runs: its amount is the big number. Part 2 has no price yet, so no final amount is shown as if it were firm.
  const p1 = parts && !turn && open && !r.legs[1]?.order ? r.legs[0] : undefined;
  // The field of a refused address, checked by the same rule as the order form.
  const needs = needsOfLegs(r.legs.map((l) => ({ provider: l.provider as ProviderId, from: l.from, to: l.to, payTo: l.payTo })));
  const fixField = fix ? fieldFor(fix.k, needs) : null;
  const fixView = fixField ? fieldView(fixField, fixVal, { touched: true, server: fix }) : null;
  const fixHelp = fixField ? helpOf(fixField) : null;
  const start = () => {
    setBusy(true);
    setErr(null);
    // The amount you typed, always: the server never picks one for you. Over what part 1 sent, the button asked first.
    api.resumeRoute(poll.token(), amt, over, fixField ? changeOf(fixField.k, fixVal) : undefined)
      .then((x) => {
        if (fixField && !changePaysYou(x.legs, fixField.k, fixVal)) { setChanged(true); return; }
        setAmt(""); setFix(null); set(x);
      })
      .catch((e: Error & { field?: string; value?: string }) => {
        // An address error: show the address here, so the user can change it and start again.
        const f = e.field ? fieldFor(e.field, needs) : null;
        if (f) {
          const v = e.value ?? (fix?.k === f.k ? fixVal : "");
          setFix({ k: f.k, message: e.message, value: v });
          setFixVal(v);
        } else setErr(e.message);
      })
      .finally(() => setBusy(false));
  };
  return (
    <div className="page">
      <header className="top"><button type="button" className="ibtn" aria-label="Close" onClick={leave.close}><X size={22} aria-hidden="true" /></button><h1>{r.status === "done" ? "Done" : bad ? "Stopped" : r.status === "waiting_you" ? "Your turn" : "Swapping"}</h1><span className="top-pad" /></header>
      {lane}
      {open && foreign}
      {turn && held ? (
        <section className="status-hero">
          <span className="lbl">Part 1 sent</span>
          <div className="big num">{sig6(held)}<small>{nextSym}</small></div>
          {price && <p className="hero-l">{price}</p>}
        </section>
      ) : p1 ? (
        <section className="status-hero">
          <span className="lbl">Part 1: to your wallet, about</span>
          <div className="big num">{sig6(p1.amountOut)}<small>{symOf(p1.to)}</small></div>
          <p className="hero-l">Part 2 gets a new price when you start it.</p>
        </section>
      ) : <Hero from={r.from} to={r.to} out={routeOut(r)} done={r.status === "done"} assets={assets} />}
      <PaidNote lines={r.legs.map((l) => paidLine(l.order, l.quoted, l.from, l.to, `${parts ? "Part" : "Step"} ${l.index + 1}, ${shortName(l.name)}`))} />
      {r.status === "done" && lastLeg && mayReport(lastLeg.order, lastLeg.to, lastLeg.quoted) && <PaidAsk sym={symOf(r.to)} send={async (a) => set(await api.reportPaid<RouteOrderView>(poll.token(), a))} />}
      {bad && <div className="note-row" role="alert"><span className="ico bad"><TriangleAlert size={20} aria-hidden="true" /></span><span className="main"><b>{r.status === "action_required" ? BAD_WORDS["action_required"] : "Do not send anything to this route now."}</b><span className="s">If you already sent, ask each company. The order ids are in Details.</span></span></div>}
      <Stepper nodes={routeNodes(r)} />
      <CheckLinks legs={r.legs.filter((l) => l.order).map((l) => ({ provider: l.provider, name: shortName(l.name), orderId: l.order!.providerOrderId, trackUrl: l.order!.trackUrl }))} />
      {later && (
        <>
          <div className="note-row" role="status"><span className="ico"><Clock size={20} aria-hidden="true" /></span><span className="main"><b>Come back after {word} {r.next!.step - 1} pays your wallet.</b><span className="s">Then open this link and start {word} {r.next!.step}.</span></span></div>
          <div className="group stack"><SaveLink link={link} reminder={reminder} first={first} /></div>
        </>
      )}
      {r.next?.ready && (
        <div className="next-step">
          <div className="lbl-row">
            <label className="lbl" htmlFor="r-next">Amount for {word} {r.next.step}</label>
          </div>
          <div className="field one"><input id="r-next" className="num" inputMode="decimal" autoComplete="off" value={amt} placeholder="Type an amount" aria-describedby="r-next-who r-next-over" onChange={(e) => setAmt(e.target.value.replace(/,/g, ".").replace(/[^\d.]/g, ""))} />{nextSym && <span className="unit">{nextSym}</span>}</div>
          {held && (
            <div className="chips" role="group" aria-label="Amount suggestions">
              <button type="button" className="btn-s" aria-pressed={amt === held} onClick={() => setAmt(held)}>Use all {sig6(held)}</button>
              {parts && roundDown(held).map((c) => <button key={c} type="button" className="btn-s num" aria-pressed={amt === c} onClick={() => setAmt(c)}>{c}</button>)}
            </div>
          )}
          {held && parts && roundDown(held).length > 0 && <p className="who">{sameCoin ? "A round amount is set for you. You can change it." : "A round amount is optional."} The rest stays in your wallet.</p>}
          <p className="err" id="r-next-over" aria-live="polite">{over && held ? `This is more than the ${sig6(held)} ${nextSym} that ${word} ${r.next.step - 1} sent. Check the amount.` : ""}</p>
          {tHold && (
            <div className="note-row" role="note">
              <span className="ico"><TriangleAlert size={20} aria-hidden="true" /></span>
              <span className="main"><b>Shield your ZEC first.</b><span className="s">Part 1 paid a t-address, which anyone can see on the Zcash chain. In your wallet, move the ZEC to your shielded balance. Then send part 2 from the shielded balance.</span>
                <label className="check"><input type="checkbox" checked={shielded} onChange={(e) => setShielded(e.target.checked)} /> I moved it to my shielded balance</label>
              </span>
            </div>
          )}
          {fixField && fixView && (
            <div className="fix-addr">
              <div className="lbl-row"><label className="lbl" htmlFor="r-fix">{fixField.title}</label></div>
              {fixHelp && <p className="q-need" id="r-fix-need">{fixHelp}</p>}
              <div className={`field one${fixView.bad ? " bad" : ""}${fixView.ok ? " good" : ""}`}>
                <input id="r-fix" ref={fixRef} className="mono" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={fixVal}
                  placeholder={fixField.memo ? "Type it, or leave it empty" : "Paste your address"} aria-invalid={fixView.bad} aria-describedby={`${fixHelp ? "r-fix-need " : ""}r-fix-err`}
                  onChange={(e) => setFixVal(fixField.memo ? e.target.value : e.target.value.replace(/\s+/g, ""))} />
              </div>
              <p className="err" id="r-fix-err" aria-live="polite">{fixView.bad ? fixView.reason : ""}</p>
              {fixView.bad && fixView.fix && <p className="who">{fixView.fix}</p>}
            </div>
          )}
          <p className="who" id="r-next-who">
            {word === "part" ? "Part" : "Step"} {r.next.step} gets a new price when you start it. You choose when, and how much.{move ? ` ${move}` : ""}
          </p>
        </div>
      )}
      {parts && turn && <div className="group stack"><SaveLink link={link} reminder={reminder} first={first} /></div>}
      {(error || err) && <p className="err" role="alert">{err ?? `Last check failed: ${error}`}</p>}
      <Details
        link={link}
        {...(r.legs.length > 1 ? { companies: <Companies rows={rows} parts={parts} /> } : {})}
        receipt={r.receipt}
        notes={r.notes}
        rows={r.legs.map((l) => (
          <p key={l.index}>Step {l.index + 1}, {shortName(l.name)}: {l.order ? <>order <span className="mono tx">{l.order.providerOrderId}</span>, {l.order.providerStatus}</> : "not started"}.</p>
        ))}
      />
      {/* No Close button here: the X at the top closes. */}
      {((dep && !bad) || r.next?.ready || r.status === "done" || bad) && <div className="cta">
        {dep && !bad && <button type="button" className="ghost press" onClick={() => setSent({ ...sent, [dep.step]: false })}>Show the deposit address</button>}
        {r.next?.ready ? (
          <>
            <button type="button" className="primary press" onClick={start} disabled={busy || !amountOk(amt) || (tHold && !shielded) || (!!fixView && !fixView.canNext)} {...(!amountOk(amt) && !busy ? { "aria-describedby": "r-start-h" } : {})}>
              {busy ? <><LoaderCircle className="spin" size={20} aria-hidden="true" /> Starting</> : over ? `Yes, start ${word} ${r.next.step} with ${amt} ${nextSym}` : `Start ${word} ${r.next.step}`}
            </button>
            {!amountOk(amt) && !busy && <p className="cta-note" id="r-start-h">Type how much {nextSym} to send in {word} {r.next.step}.</p>}
          </>
        ) : (r.status === "done" || bad) && <button type="button" className="primary press" onClick={onLeave}>New swap</button>}
      </div>}
      {leave.sheet}
    </div>
  );
}
