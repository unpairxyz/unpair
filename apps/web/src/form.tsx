import type { Asset } from "@unpair/core";
import { ArrowLeft, ArrowRight, Check, ChevronRight, ClipboardPaste, ExternalLink, Info, LoaderCircle, ScanLine, TriangleAlert, X } from "lucide-react";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { api, type PublicQuote, type PublicRoute } from "./api";
import { untilOf } from "./kept";
import { Steps } from "./detail";
import { checkText, checkTip, checkUrl } from "./checkon";
import { amount, countdown, longDate, sig6 } from "./format";
import { seenBy } from "./knows";
import { links } from "./links";
import { Sheet } from "./sheet";
import { Fold, CoinIcon, Copy, PrivacyMark, ProviderMark, Terms } from "./ui";
import { CAKE_LINE, CAKE_URL, walletsFor } from "./wallets";
import { gasPayout, gasSend, local, ltcThree, publicZec, remember, reusedNote, samePayout, usedBefore } from "./checks";
import { parseScan, schemeClash } from "./pay";
import { PAYOUT_CHANGED, orderPaysYou, routePaysYou } from "./payout";
import { PhoneLink } from "./phone";

/** The camera reader loads only when the user taps Scan. */
const ScanSheet = lazy(() => import("./scan"));
/** Signing on a phone wallet loads only when the user taps Sign. WalletConnect loads after that, in its own file. */
const SignSheet = lazy(() => import("./sign"));

/** Reads whether an address was a payout here before. Hashes only, on this device. */
function useReused(v: string, on: boolean): boolean {
  const [hit, setHit] = useState<{ v: string; used: boolean } | null>(null);
  useEffect(() => {
    if (!on || !v) return;
    let live = true;
    void usedBefore(local, v).then((used) => { if (live) setHit({ v, used }); }).catch(() => {});
    return () => { live = false; };
  }, [v, on]);
  return on && hit?.v === v ? hit.used : false;
}

type Note = string | null | false | undefined;

/**
 * The quiet notes under an address. None in the normal case. They never block the form.
 * `list` are warnings (a triangle). `info` is advice (an i).
 */
function Notes({ list, info = [], id }: { list: Note[]; info?: Note[]; id?: string }) {
  const warn = list.filter((x): x is string => !!x);
  const tips = info.filter((x): x is string => !!x);
  if (!warn.length && !tips.length) return null;
  return (
    <div className="checks" id={id}>
      {warn.map((t) => <p key={t} className="check"><TriangleAlert size={16} aria-hidden="true" />{t}</p>)}
      {tips.map((t) => <p key={t} className="check tip"><Info size={16} aria-hidden="true" />{t}</p>)}
    </div>
  );
}
import { cut, labelOf, shortName, symOf } from "./view";
import { T_NOTE, coinName, fieldView, fieldsOf, firstProblem, helpOf, partOf, stepOf, tOnly, type Field, type ServerError } from "./fields";

export { T_NOTE, coinName };

/** After a paste of a good address, the next screen comes on its own, a moment after the check shows. */
const AUTO_NEXT_MS = 450;

/**
 * The steps are in the browser history: `step` comes from there, `onStep` adds an entry, `onStepBack` goes back one.
 * A step past the last address is the review.
 */
export function OrderForm({ r, q, quoteSet, assets, step: at, backLink, onStep, onStepBack, onStepTo, onBack, onExit, onCreated }: {
  r: PublicRoute; q: PublicQuote | undefined; quoteSet: string; assets: Asset[]; step: number;
  /** The link back to this pair on home, for someone who leaves to get a wallet first. */
  backLink: string;
  onStep: (n: number) => void; onStepBack: () => void; onBack: () => void; onExit: () => void; onCreated: (kind: "order" | "route", token: string) => void;
  /** Back to an earlier step of the form, for example to the field the server refused. */
  onStepTo: (n: number) => void;
}) {
  const fields = fieldsOf(r, q);
  /** The same coin on both sides (BTC to a new BTC address): the payout address must be new. */
  const same = r.from.id === r.to.id;
  const review = at >= fields.length;
  const step = Math.min(at, fields.length - 1);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const auto = useRef<number | undefined>(undefined);
  /** The next change comes from a paste. The browser does the paste itself, so the text around it and undo stay. */
  const pasting = useRef(false);
  const f = fields[step]!;
  const [noWallet, setNoWallet] = useState(false);
  const [scanning, setScanning] = useState(false);
  /** What was wrong with the last QR code read, until the address changes. */
  const [scanErr, setScanErr] = useState<string | null>(null);
  const chain = assets.find((a) => a.id === f.asset)?.chain;
  const val = vals[f.k] ?? "";
  /** The last address error from the server, at its field, until the user changes that address. */
  const [server, setServer] = useState<ServerError | null>(null);
  // The server's own rule for this field. A wrong address type shows at once; other errors wait for a pause or a long text.
  const view = fieldView(f, val, { touched, chain, server });
  const { ok, empty, bad, canNext } = view;
  const last = step === fields.length - 1;
  const isPayout = f.k === "payout";
  const reused = useReused(val.trim(), ok && isPayout);
  const notes = ok ? [
    isPayout && publicZec(f.asset, val),
    ltcThree(f.asset, val),
    samePayout(fields.filter((x) => x.spec), vals, same),
    reused && reusedNote(f.asset, same),
  ] : [];
  const tips = [ok && isPayout && !reused && gasPayout(f.asset, chain), tOnly(f) && T_NOTE, view.fix];
  const help = helpOf(f);

  useEffect(() => {
    setTouched(false);
    if (!review && f.k !== "wallet") ta.current?.focus({ preventScroll: true });
    return () => window.clearTimeout(auto.current);
  }, [step, review]);

  const set = (v: string) => { setScanErr(null); setVals((x) => ({ ...x, [f.k]: f.memo ? v.replace(/[\r\n]+/g, "") : v.replace(/\s+/g, "") })); };
  const next = () => { if (!canNext) { setTouched(true); return; } onStep(step + 1); };
  /** A pasted address that passes the check moves on by itself. A typed one waits for Next or Enter. */
  const pasted = (raw: string) => {
    const v = raw.replace(/\s+/g, "");
    set(v);
    window.clearTimeout(auto.current);
    if (!f.memo && v !== "" && fieldView(f, v, { server }).canNext) auto.current = window.setTimeout(() => onStep(step + 1), AUTO_NEXT_MS);
  };
  /** A QR code read by the camera: only its address is used, and it goes through the same checks as a paste. */
  const scanned = (text: string) => {
    setScanning(false);
    const s = parseScan(text);
    const clash = s && schemeClash(s, f.asset, chain);
    if (!s || clash) { setScanErr(clash || "No address in this QR code."); return; }
    pasted(s.address);
    setTouched(true);
    ta.current?.focus({ preventScroll: true });
  };

  if (f.k === "wallet") {
    return (
      <div className="page form">
        <header className="top">
          <button type="button" className="ibtn" aria-label="Back" onClick={() => (step > 0 ? onStepBack() : onBack())}><ArrowLeft size={22} aria-hidden="true" /></button>
          <div className="prog" role="progressbar" aria-label="Order form" aria-valuemin={1} aria-valuemax={fields.length + 1} aria-valuenow={step + 1} aria-valuetext={`Step ${step + 1} of ${fields.length + 1}`}>
            {[...fields, null].map((_, i) => <i key={i} className={i <= at ? "on" : ""} />)}
          </div>
          <span className="top-pad" />
        </header>
        <div className="q-step" key={f.k}>
          <h1 className="q-title">{f.title}</h1>
          <p className="q-sub">{f.sub}</p>
        </div>
        <div className="cta">
          <button type="button" className="primary press" onClick={() => onStep(step + 1)}>Yes</button>
          <button type="button" className="ghost press" onClick={() => setNoWallet(true)}>No, I need one</button>
        </div>
        {noWallet && <WalletSheet coin={f.asset} backLink={backLink} onClose={() => setNoWallet(false)} />}
      </div>
    );
  }

  return (
    <div className="page form">
      <header className="top">
        <button type="button" className="ibtn" aria-label="Back" onClick={() => (step > 0 ? onStepBack() : onBack())}><ArrowLeft size={22} aria-hidden="true" /></button>
        <div className="prog" role="progressbar" aria-label="Order form" aria-valuemin={1} aria-valuemax={fields.length + 1} aria-valuenow={step + 1} aria-valuetext={`Step ${step + 1} of ${fields.length + 1}`}>
          {[...fields, null].map((_, i) => <i key={i} className={i <= at ? "on" : ""} />)}
        </div>
        <span className="top-pad" />
      </header>
      <div className="q-step" key={f.k}>
      <h1 className="q-title"><label htmlFor="addr">{f.title}</label></h1>
      {help && <p className="q-need" id="addr-need">{help}</p>}
      <p className="q-sub">{f.sub}</p>
      <div className={`field${bad ? " bad" : ""}${ok ? " good" : ""}`}>
        <textarea
          id="addr" ref={ta} rows={3} spellCheck={false} autoComplete="off" autoCapitalize="off" autoCorrect="off" placeholder={f.memo ? "Type it, or leave it empty" : "Paste your address"}
          value={val} onChange={(e) => { window.clearTimeout(auto.current); if (pasting.current) { pasting.current = false; pasted(e.target.value); } else set(e.target.value); }} onBlur={() => setTouched(true)}
          onPaste={() => { pasting.current = true; window.setTimeout(() => { pasting.current = false; }, 0); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); next(); } }}
          aria-invalid={bad} aria-describedby={`${help ? "addr-need " : ""}addr-who addr-err`}
        />
        <div className="tools">
          {ok && <span className="ok pop" role="img" aria-label="The format is right"><Check size={22} strokeWidth={2.5} aria-hidden="true" /></span>}
          {empty ? (
            <>
              <button type="button" className="ibtn" aria-label="Scan a QR code" onClick={() => setScanning(true)}><ScanLine size={22} aria-hidden="true" /></button>
              <button type="button" className="ibtn" aria-label="Paste" onClick={() => { void navigator.clipboard?.readText?.().then((t) => { pasted(t); ta.current?.focus(); }).catch(() => ta.current?.focus()); }}><ClipboardPaste size={22} aria-hidden="true" /></button>
            </>
          ) : (
            <button type="button" className="ibtn" aria-label="Clear" onClick={() => { set(""); setTouched(false); ta.current?.focus(); }}><X size={22} aria-hidden="true" /></button>
          )}
        </div>
      </div>
      {f.who && <p className="who" id="addr-who">{f.who}</p>}
      <p className="err" id="addr-err" aria-live="polite">{scanErr ?? (bad ? view.reason : "")}</p>
      <Notes list={notes} info={tips} />
      </div>
      <div className="cta">
        <button type="button" className="primary press" disabled={!canNext} onClick={next}>{last ? (f.optional && empty ? "Skip and review" : "Review") : "Next"}</button>
      </div>
      {scanning && <Suspense fallback={null}><ScanSheet onResult={scanned} onClose={() => setScanning(false)} /></Suspense>}
      {review && <Review r={r} q={q} fields={fields} vals={vals} quoteSet={quoteSet} assets={assets} onClose={onStepBack} onCreated={onCreated} onBack={onExit}
        onFix={(k, message) => {
          // An address error: back to its field, with the values kept and the reason under it.
          const i = stepOf(fields, k);
          if (i < 0) return false;
          setServer({ k, message, value: vals[k] ?? "" });
          onStepTo(i);
          return true;
        }} />}
    </div>
  );
}

/**
 * Where to get a wallet for the middle coin. Open source wallets, one row style each. A row shows only once its
 * official site is checked by hand. Cake Wallet is the main button, not a row. Nothing here calls our server.
 * The site hosts no wallet of its own.
 */
export function WalletSheet({ coin, backLink, onClose }: { coin: string; backLink: string; onClose: () => void }) {
  const list = walletsFor(coin);
  return (
    <Sheet title={`Get a ${coinName(coin)} wallet`} onClose={onClose}
      foot={<a className="primary press" href={CAKE_URL} target="_blank" rel="noreferrer noopener">Get Cake Wallet <ExternalLink size={18} aria-hidden="true" /></a>}>
      <p className="sheet-p">All are open source. Check the address bar before you download. Make a wallet, then come back with this link.</p>
      {list.length > 0 && (
        <div className="group wallets">
          {list.map((w) => (
            <div key={w.id} className="row wallet-row">
              <a className="wallet-a press" href={w.url} target="_blank" rel="noreferrer noopener">
                <span className="main">
                  <span className="t"><span className="name">{w.name}</span>{w.audit && <span className="tag audit">{w.audit.tag}</span>}</span>
                  <span className="s"><span className="sub">{w.line}</span></span>
                </span>
                <ExternalLink size={18} aria-hidden="true" />
              </a>
              {w.audit && <p className="wallet-audit">Audit by {w.audit.by}, {longDate(w.audit.date)}. <a href={w.audit.url} target="_blank" rel="noreferrer noopener">Read the report</a></p>}
            </div>
          ))}
        </div>
      )}
      <p className="sheet-p">Cake Wallet: {CAKE_LINE.charAt(0).toLowerCase() + CAKE_LINE.slice(1)} The button below opens its site.</p>
      <div className="group stack">
        <div className="row save-row">
          <span className="main"><span className="t"><span className="name">Link back to this swap</span></span><span className="s"><span className="sub">It opens this pair and amount again.</span></span></span>
          <Copy text={backLink} label="Copy link" />
          <PhoneLink link={backLink} />
        </div>
      </div>
    </Sheet>
  );
}

/** True while an order is being made, even if its sheet was closed. A reopened sheet then cannot make a second one. */
let creating = false;

/**
 * One key for each price and route, sent with the order. The server makes at most one order for a key within 10
 * minutes, so a second click, a reopened sheet or a retry after a lost answer cannot make a second order. A failure
 * with no order made frees the key, so the user can try again.
 */
const orderKeys = new Map<string, string>();
export function orderKey(quoteSet: string, routeId: string): string {
  const k = `${quoteSet}:${routeId}`;
  let v = orderKeys.get(k);
  if (!v) {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    v = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    orderKeys.set(k, v);
  }
  return v;
}
export function freeOrderKey(quoteSet: string, routeId: string): void {
  orderKeys.delete(`${quoteSet}:${routeId}`);
}
/** Keys whose order came back to this page. */
const madeKeys = new Set<string>();
export function madeWithKey(key: string): void {
  madeKeys.add(key);
}

/** The key was used before, but its answer never came to this page: the order is not in this browser. */
export const LOST_ANSWER = "An order for this price may exist, but its answer did not reach this page. This page cannot show it, so send nothing to it. Get a new price to make a new order.";

/**
 * What a failed create means for its key. The key is freed only when our server said that it made nothing: a 4xx or
 * 5xx answer from our server itself, with no order listed. No answer, or an answer from a proxy in front of the server,
 * keeps it: the order may exist. A key already used (409) needs a new price; when this page never got that order, it
 * says so, as the order is not in "your orders".
 */
export function afterFailure(e: { message: string; status?: number; answered?: boolean; created?: unknown[] }, key: string): { free: boolean; again: boolean; message: string } {
  if (e.status === 409) return { free: false, again: true, message: madeKeys.has(key) ? e.message : LOST_ANSWER };
  return { free: typeof e.status === "number" && e.answered === true && !e.created?.length, again: false, message: e.message };
}

function Review({ r, q, fields, vals, quoteSet, assets, onClose, onCreated, onBack, onFix }: {
  r: PublicRoute; q: PublicQuote | undefined; fields: Field[]; vals: Record<string, string>; quoteSet: string; assets: Asset[];
  onClose: () => void; onCreated: (kind: "order" | "route", token: string) => void; onBack: () => void;
  /** An address error from the server: go back to that field. False when the form has no such field. */
  onFix: (k: string, message: string) => boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ step: number; name: string; providerOrderId: string; trackUrl?: string; note: string }[]>([]);
  /** This price was already used for an order: only a new price can make one. */
  const [again, setAgain] = useState(false);
  /** The route is signed in the user's own phone wallet: the signing sheet is open. */
  const [signing, setSigning] = useState(false);
  const sign = q?.execution === "sign" && r.legs.length === 1;
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  // A price kept from an earlier ask (Trocador) ends sooner: only an ended price is asked for again.
  const until = untilOf(r, q);
  const expired = until ? Date.parse(until) < now : false;
  const payoutAt = fields.find((f) => f.k === "payout");
  const same = r.from.id === r.to.id;
  const reused = useReused((vals.payout ?? "").trim(), !!vals.payout);
  const checks = [
    payoutAt && publicZec(payoutAt.asset, vals.payout ?? ""),
    samePayout(fields.filter((x) => x.spec), vals, same),
    reused && payoutAt && reusedNote(payoutAt.asset, same),
    // A route at 2 companies: a middle refund left empty goes through that company's support.
    ...fields.filter((f) => r.legs.length > 1 && f.optional && f.k.startsWith("refund:") && !vals[f.k]?.trim())
      .map((f) => `No ${symOf(f.asset)} refund address. If step ${partOf(r, f.asset)} fails, you must ask ${shortName(r.legs[partOf(r, f.asset) - 1]?.name ?? "the company")} support for your coins.`),
  ];
  const tips = [gasSend(r.from.id, r.from.chain)];
  const one = !!q && r.legs.length === 1;
  const multi = r.legs.length > 1;
  /** A field that does not pass the server's rule. The order cannot be made until the user changes it. */
  const problem = firstProblem(fields, vals);
  const memo = vals["memo"]?.trim();
  const create = () => {
    if (problem) return;
    if (creating) { setError("An order is already being made. Wait a few seconds, then look in your orders on the home screen."); return; }
    creating = true;
    setBusy(true);
    setError(null);
    setMade([]);
    const payout = vals["payout"] ?? "";
    // The server keeps no copy of the order. This browser keeps its link until 7 days after the order finishes (30 days at most).
    const label = `${symOf(r.from.id)} to ${symOf(r.to.id)}${r.kind === "R2" ? " in 2 parts" : ""}`;
    const idempotencyKey = orderKey(quoteSet, r.routeId);
    const holds = Object.fromEntries(fields.filter((f) => f.k.startsWith("hold:")).map((f) => [f.asset, vals[f.k] ?? ""]));
    // The order pays an address that the user did not type: the page shows no deposit address, and keeps no link.
    const changed = () => { setError(PAYOUT_CHANGED); setAgain(true); };
    const done = one
      ? api.createOrder({ quoteSet, routeId: r.routeId, payoutAddress: payout, idempotencyKey, ...(vals[`refund:${r.from.id}`] ? { refundAddress: vals[`refund:${r.from.id}`] } : {}), ...(memo ? { payoutMemo: memo } : {}) }).then((x) => {
          madeWithKey(idempotencyKey);
          if (!orderPaysYou(x.order, payout)) return changed();
          links.save({ kind: "order", id: x.id, token: x.token, stage: 1, label });
          if (payout) void remember(local, payout).catch(() => {});
          onCreated("order", x.token);
        })
      : api.createRoute({
          quoteSet, routeId: r.routeId, payoutAddress: payout, idempotencyKey, ...(memo ? { payoutMemo: memo } : {}),
          refunds: Object.fromEntries(fields.filter((f) => f.k.startsWith("refund:")).map((f) => [f.asset, vals[f.k] ?? ""])),
          holds,
        }).then((x) => {
          madeWithKey(idempotencyKey);
          if (!routePaysYou(x.legs, payout, holds)) return changed();
          links.save({ kind: "route", id: x.id, token: x.token, stage: x.legs.filter((l) => l.order).length, label });
          if (payout) void remember(local, payout).catch(() => {});
          onCreated("route", x.token);
        });
    done.catch((e: Error & { created?: typeof made; status?: number; answered?: boolean; field?: string }) => {
      const f = afterFailure(e, idempotencyKey);
      // An address error with nothing made: free the key, and show the error at the field, with every value kept.
      if (e.field && !e.created?.length && !f.again) {
        if (f.free) freeOrderKey(quoteSet, r.routeId);
        if (onFix(e.field, e.message)) return;
      }
      setError(f.message);
      setMade(e.created ?? []);
      setAgain(f.again);
      // The server said nothing was made: the same price can be tried again. An order made anyway, a key in use, or
      // no answer from our server (the order may exist) keeps the key.
      if (f.free) freeOrderKey(quoteSet, r.routeId);
    }).finally(() => { creating = false; setBusy(false); });
  };
  return (
    <Sheet
      title="Review"
      onClose={onClose}
      locked={busy}
      top={!signing}
      foot={expired || again || made.length > 0
        ? <button type="button" className="primary press" onClick={onBack}>Get a new price</button>
        : problem
          ? <button type="button" className="primary press" onClick={() => onFix(problem.k, problem.reason)}>Change the address</button>
          : sign
            ? <button type="button" className="primary press" onClick={() => setSigning(true)}>Sign on your phone</button>
            : <button type="button" className="primary press" disabled={busy} onClick={create}>{busy ? <><LoaderCircle className="spin" size={20} aria-hidden="true" /> Creating</> : "Create order"}</button>}
    >
      <div className="pair-h" aria-hidden="true"><CoinIcon a={r.from} size={40} /><ArrowRight size={20} /><CoinIcon a={r.to} size={40} /></div>
      <div className="group">
        <div className="row kv"><span className="k">You send</span><span className="v num">{amount(r.amountIn, r.from.symbol)} {r.from.symbol}</span></div>
        <div className="row kv"><span className="k">{r.kind === "R2" ? "Today, you get about" : "You get about"}</span><span className="v num">{sig6(r.amountOut)} {r.to.symbol}</span></div>
        <div className="row kv"><span className="k">Route</span><span className="v flex"><PrivacyMark split={r.splitKnowledge} />{labelOf(r).name}</span></div>
        {fields.filter((f) => vals[f.k]).map((f) => (
          <div key={f.k} className="row kv"><span className="k">{f.k === "payout" ? (r.kind === "R2" ? "Part 2 pays" : "To") : f.memo ? f.title : f.k.startsWith("hold") ? (r.kind === "R2" ? "Part 1 pays" : `${symOf(f.asset)} wallet`) : `${symOf(f.asset)} refund`}</span><span className="v mono">{cut(vals[f.k]!)}</span></div>
        ))}
        <div className="row kv"><span className="k">Unpair fee</span><span className="v num">{r.ourFee}%</span></div>
        {until && <div className="row kv"><span className="k">Price valid</span><span className={`v num${expired ? " bad-tx" : ""}`}>{expired ? "Ended" : countdown(until, now).replace(" left", "")}</span></div>}
      </div>
      {problem && <p className="err-box" role="alert"><TriangleAlert size={18} aria-hidden="true" /> {problem.reason}</p>}
      <Notes list={checks} info={tips} />
      {multi && <Steps r={r} assets={assets} />}
      <section className="grp">
        <h3 className="group-h">You accept these terms</h3>
        <div className="group">
          {r.legs.map((l, i) => {
            const terms = one ? q!.terms : l.terms;
            const know = terms.filter((t) => t.tone === "warn" || t.tone === "bad");
            return (
              <Fold key={i} open={i === 0 && r.legs.length === 1}>
                <summary className="row">
                  <ProviderMark p={l.provider} name={l.name} />
                  <span className="main"><span className="t"><span className="name">{shortName(l.name)}</span></span><span className="s"><span className="sub">{terms.length} rules{know.length ? ` · ${know.length} to know` : ""}</span></span></span>
                  <ChevronRight className="chev" size={18} aria-hidden="true" />
                </summary>
                <div className="fold-body"><Terms list={terms} termsUrl={l.termsUrl ?? ""} provider={l.provider} /></div>
              </Fold>
            );
          })}
          {multi && r.notes.length > 0 && (
            <Fold>
              <summary className="row"><span className="main"><span className="t"><span className="name">{r.notes.length === 1 ? "1 note" : `${r.notes.length} notes`}</span></span></span><ChevronRight className="chev" size={18} aria-hidden="true" /></summary>
              <div className="fold-body flat">{r.notes.map((n) => <p key={n}>{n}</p>)}</div>
            </Fold>
          )}
        </div>
      </section>
      {error && <p className="err-box" role="alert"><TriangleAlert size={18} aria-hidden="true" /> {error}</p>}
      {made.length > 0 && (
        <div className="words">
          {made.map((c) => {
            // Only a checked company page, the same as on the order page.
            const url = checkUrl(r.legs[c.step - 1]?.provider ?? "", c.providerOrderId, c.trackUrl);
            const name = shortName(c.name);
            return <p key={c.providerOrderId}>Step {c.step}, {c.name}: order <span className="mono">{c.providerOrderId}</span>. {c.note}{url && <> <a href={url} target="_blank" rel="noopener noreferrer" title={checkTip(name)}>{checkText(name)}</a></>}</p>;
          })}
        </div>
      )}
      {sign && signing && (
        <Suspense fallback={null}>
          <SignSheet quoteSet={quoteSet} routeId={r.routeId} payout={vals["payout"] ?? ""} fromId={r.from.id} chainId={q?.signChainId} fromSymbol={r.from.symbol} toSymbol={r.to.symbol} amountIn={r.amountIn}
            onClose={() => setSigning(false)} />
        </Suspense>
      )}
    </Sheet>
  );
}
