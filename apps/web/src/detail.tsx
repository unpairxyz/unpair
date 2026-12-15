import type { Asset } from "@unpair/core";
import { ArrowLeft, Check, ChevronRight, Clock, ExternalLink, Info, TriangleAlert } from "lucide-react";
import type { ConfigResponse, PublicQuote, PublicRoute, QuotesResponse } from "./api";
import { ago, amount, clock, eta, feeTotal, pctShort, sig6 } from "./format";
import { knowsOf, legName, makerName, siteSees } from "./knows";
import { listOf } from "./list";
import { RouteMark, hasMark } from "./marks";
import { Fold, Brand, CoinOf, Copy, Logos, PrivacyMark, ProviderMark, Terms, providerName, providerOfName } from "./ui";
import { EIGEN_DOWNLOAD, appMakerOf, peerFromAddr } from "./eigen";
import { AppGuide } from "./guide";
import { NO_OTHER_ROUTE, OLD_TAG, costMore, idsOf, labelOf, nextOrderable, shortName, siteShort, staleFacts, staleLine, symOf, tagsOf, type StaleFacts } from "./view";

import type { Info as NavInfo } from "./nav";
export type Info = NavInfo;

/** A route, its quote when it has one step, and the makers when it is the eigenwallet row. */
export function findRoute(res: QuotesResponse, id: string): { r: PublicRoute; q?: PublicQuote; group?: PublicQuote[] } | null {
  // A part of the split plan is a route of its own, priced at its own size.
  const part = res.splitPlan?.slices.find((x) => x.routeId === id);
  if (part) return { r: part };
  const r = res.routes.find((x) => x.routeId === id);
  if (!r) return null;
  const q = r.legs.length === 1 ? res.quotes.find((x) => x.routeId === id) : undefined;
  const item = listOf(res).find((i) => idsOf(i).includes(id));
  return { r, ...(q ? { q } : {}), ...(item?.group ? { group: item.group } : {}) };
}

/** Why a route has the OLD_TAG: when we last read each company's terms, and links to the old sources. */
export function StaleFactsBody({ items }: { items: StaleFacts[] }) {
  return (
    <>
      {items.map((x) => (
        <div key={x.name} className="stale-f">
          <p>{staleLine(x)}</p>
          {x.sources.length > 0 && (
            <ul className="src-list">
              {x.sources.map((s, j) => <li key={s.url + j}><a href={s.url} target="_blank" rel="noreferrer noopener">{s.about}</a></li>)}
            </ul>
          )}
        </div>
      ))}
    </>
  );
}

export const usd = (n: number): string => `$${n >= 100 ? Math.round(n).toLocaleString("en-US") : n.toFixed(2)}`;

/** Who sees what: In and Out for each company, from the server's own lines. Words when the lines do not fit. */
function WhoSees({ r, onInfo }: { r: PublicRoute; onInfo: (i: Info) => void }) {
  const knows = knowsOf(r);
  const site = siteSees(r);
  const multi = r.legs.length > 1;
  const mark = (op: string, leg: number) => {
    const l = r.legs[leg];
    if (!l) return "";
    if (op === l.name) return l.provider;
    if (l.provider === "eigenwallet") return "eigenwallet";
    return providerOfName(op);
  };
  return (
    <section className="grp">
      <div className="group-h with-btn">
        <h3>Who sees what</h3>
        <button type="button" className="ibtn" aria-label="What In and Out mean" onClick={() => onInfo({ kind: "inout" })}><Info size={20} aria-hidden="true" /></button>
      </div>
      <div className="group">
        {knows ? (
          <>
            <div className="ws-head" aria-hidden="true"><span>Company</span><span>In</span><span>Out</span></div>
            {knows.map((k, i) => {
              const l = r.legs[k.leg]!;
              const both = k.seesInput && k.seesOutput;
              const sub = multi ? `Step ${k.leg + 1} · ${symOf(l.from)} → ${symOf(l.to)}` : k.operator !== l.name && l.via && k.operator === l.via ? `Works for ${shortName(l.name)}` : "";
              const dot = (on: boolean, side: string) => <span className="dotc"><i className={`dot${on ? ` on ${both ? "both" : "one"}` : ""}`} role="img" aria-label={`${side}: ${on ? "sees" : "does not see"}`} /></span>;
              return (
                <Fold key={i}>
                  <summary className="row">
                    <ProviderMark p={mark(k.operator, k.leg)} name={k.operator} />
                    <span className="main"><span className="t"><span className="name wrap">{shortName(k.operator.replace(/^Maker\s+/, ""))}</span></span>{sub && <span className="s"><span className="sub">{sub}</span></span>}</span>
                    <span className="dots">{dot(k.seesInput, "In")}{dot(k.seesOutput, "Out")}</span>
                  </summary>
                  <div className="fold-body"><p>{k.operator}: {k.sees}.</p></div>
                </Fold>
              );
            })}
          </>
        ) : (
          <div className="words">{r.whoSees.filter((w) => !w.startsWith("This site:")).map((w) => <p key={w}>{w}</p>)}</div>
        )}
        <button type="button" className="row press" onClick={() => onInfo({ kind: "site", lines: r.whoSees })}>
          <span className="co co-brand" aria-hidden="true"><Brand size={32} /></span>
          <span className="main"><span className="t"><span className="name">Unpair</span></span><span className="s"><span className="sub wrap">{siteShort(site)}</span></span></span>
          <ChevronRight className="chev" size={18} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}

/** The steps of a route with more than one step: who pays what to whom. */
export function Steps({ r, assets }: { r: PublicRoute; assets: Asset[] }) {
  const legOf = (who: string) => r.legs.find((l) => who === l.name || who === legName(l) || who.startsWith(l.name));
  return (
    <section className="grp">
      <h3 className="group-h">Steps</h3>
      <div className="group">
        <ol className="steps">
          {r.steps.map((s, i) => {
            const l = s.who === "You" ? undefined : legOf(s.who);
            const amt = s.amount ? `${amount(s.amount, symOf(s.asset))} ${symOf(s.asset)}` : symOf(s.asset);
            const line = s.kind === "send" ? (s.who === "You" ? `You send ${amt}` : `${shortName(s.who)} sends ${amt}`)
              : s.kind === "swap" ? `${shortName(l?.name ?? s.who)} pays ${amt}`
              : s.kind === "hold" ? `You hold ${symOf(s.asset)} in your wallet`
              : s.kind === "receive" ? `You get ${amt}` : s.text;
            return (
              <li key={i} title={s.text}>
                {l ? <ProviderMark p={l.provider} name={l.name} /> : <CoinOf id={s.asset} assets={assets} />}
                <span>{line}</span>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

export function Detail({ res, routeId, assets, cfg, onBack, backLabel, onUse, onInfo, onOpen, onPart, vt = false, stale = false }: {
  res: QuotesResponse; routeId: string; assets: Asset[]; cfg: ConfigResponse | null; onBack: () => void; backLabel: string;
  onUse: (id: string) => void; onInfo: (i: Info) => void; onOpen: (id: string) => void; onPart: (size: string) => void; vt?: boolean;
  /** These prices are for another amount or sort, or they are old: they are shown dimmed and cannot be used. */
  stale?: boolean;
}) {
  const found = findRoute(res, routeId);
  if (!found) {
    return (
      <div className="page">
        <header className="top"><button type="button" className="ibtn" aria-label={backLabel} onClick={onBack}><ArrowLeft size={22} aria-hidden="true" /></button><h1>Route</h1><span className="top-pad" /></header>
        <div className="note-row" role="status"><span className="main"><b>This route is gone</b><span className="s">Prices changed. Go back and pick again.</span></span></div>
      </div>
    );
  }
  const { r, q, group } = found;
  const multi = r.legs.length > 1;
  const label = labelOf(r);
  const altIds = res.pick?.alternative ? [res.pick.alternative.routeId] : [];
  const now = Date.now();
  const tags = tagsOf(r, altIds, now).filter(([k]) => k === "new" || k === "old" || k === "age");
  const oldFacts = tags.some(([k]) => k === "old") ? staleFacts(r, now) : [];
  const isAlt = altIds.includes(r.routeId);
  const ref = res.reference[r.to.reference];
  const alt = res.pick?.alternative ? res.routes.find((x) => x.routeId === res.pick!.alternative!.routeId) : undefined;
  const extra = res.pick?.alternative?.extraPct;
  const rate = r.legs.some((l) => l.rateType === "float") ? "Can move" : "Fixed";
  // The list of all makers comes from our maker board. Without the board there is nothing to open.
  const allMakers = !!cfg?.makers && r.legs.some((l) => l.provider === "eigenwallet");
  const termsUrl = (p: string, u?: string) => u || cfg?.facts[p]?.termsUrl || "";
  const external = q && !multi && q.execution === "external";
  // An eigenwallet maker: the page shows the steps in the app and the maker to select there.
  const appMaker = external && q.provider === "eigenwallet" ? appMakerOf(q) ?? peerFromAddr(q.peer) : null;
  const reason = res.pick?.reason ?? "";
  const noteCount = (r.waitLadder ? 1 : 0) + (multi ? r.notes.length : 0);
  const part = r.kind === "SP" ? r.part : undefined;
  // A company on this route does not take orders from us now. The price stays, so it compares; the button offers the next route.
  const closedNote = r.orderNote ?? q?.orderNote;
  const next = closedNote ? nextOrderable(res, r.routeId) : null;

  return (
    <div className={`page detail${vt ? " vt" : ""}`}>
      <header className="top">
        <button type="button" className="ibtn" aria-label={backLabel} onClick={onBack}><ArrowLeft size={22} aria-hidden="true" /></button>
        <h1>{label.name}</h1>
        <span className="top-pad" />
      </header>
      <section className="hero">
        <Logos legs={r.legs} size="lg" />
        <span className="lbl">You get</span>
        <div className={`big num${stale ? " stale" : ""}`}>{sig6(r.amountOut)}<small>{r.to.symbol}</small></div>
        <div className="fiat num">{ref ? `≈ ${usd(Number(r.amountOut) * ref)}` : " "}</div>
        <div className="meta">
          <span className="chip"><PrivacyMark split={r.splitKnowledge} label={false} /><b>{r.splitKnowledge ? "Split" : "Sees both"}</b></span>
          {r.etaMinutes !== null && <span className="chip"><Clock size={18} aria-hidden="true" /><b className="num">{eta(r.etaMinutes)}</b></span>}
          {multi && <span className="chip">{hasMark(r.kind) && <RouteMark kind={r.kind} />}<b>{r.legs.length} steps</b></span>}
          {!multi && label.sub && <span className="chip"><b>{label.sub}</b></span>}
          {tags.map(([k, t]) => k === "old"
            ? <button key={k} type="button" className={`chip tagchip ${k} press`} onClick={() => onInfo({ kind: "facts", items: oldFacts })}><b>{t}</b><Info size={16} aria-hidden="true" /></button>
            : <span key={k} className={`chip tagchip ${k}`}><b>{t}</b></span>)}
        </div>
        {(r.kind === "R7" || r.kind === "R8") && r.notes[0] && <p className="mode-l mid-l">{r.notes[0]}</p>}
      </section>

      {closedNote && (
        <div className="note-row" role="alert">
          <span className="ico bad"><TriangleAlert size={20} aria-hidden="true" /></span>
          <span className="main"><b>No orders now</b><span className="s">{closedNote}</span></span>
        </div>
      )}

      {r.pick && reason && (
        <div className="why">
          <button type="button" className="why-h press" onClick={() => onInfo({ kind: "why" })}>
            <Check size={20} aria-hidden="true" />
            <b>Picked</b>
            <span className="why-l">Why</span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          {alt && alt.routeId !== r.routeId && (
            <button type="button" className="alt-link press" onClick={() => onOpen(alt.routeId)}>
              <PrivacyMark split={alt.splitKnowledge} label={false} />
              <span><b>{labelOf(alt).name}</b><span className="num">, {costMore(extra ?? 0)}</span></span>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {isAlt && !r.pick && (
        <div className="why">
          <div className="why-h"><PrivacyMark split label={false} /><b>Alternative</b>{extra !== undefined && <span className="why-l num">{costMore(extra)}</span>}</div>
        </div>
      )}
      {r.quarantine && (
        <div className="why bad">
          <div className="why-h"><TriangleAlert size={20} aria-hidden="true" /><b>Not picked</b></div>
          <p>{r.quarantine}</p>
        </div>
      )}

      {oldFacts.length > 0 && (
        <div className="why old">
          <div className="why-h"><Clock size={20} aria-hidden="true" /><b>{OLD_TAG}</b></div>
          <StaleFactsBody items={oldFacts} />
        </div>
      )}

      <WhoSees r={r} onInfo={onInfo} />
      {multi && <Steps r={r} assets={assets} />}

      <section className="grp">
        <h3 className="group-h">Costs</h3>
        <div className="group">
          <button type="button" className="row kv press" onClick={() => onInfo({ kind: "fee" })}><span className="k">Unpair fee</span><span className="v num">{r.ourFee}%</span><ChevronRight className="chev" size={18} aria-hidden="true" /></button>
          {r.costPct !== undefined ? (
            <button type="button" className="row kv press" onClick={() => onInfo({ kind: "market", keys: [r.from.reference, r.to.reference] })}><span className="k">Price vs market</span><span className="v num">{pctShort(r.costPct)}</span><ChevronRight className="chev" size={18} aria-hidden="true" /></button>
          ) : null}
          {r.legs.map((l, i) => l.networkFees ? (
            <Fold key={`f${i}`}>
              <summary className="row kv"><span className="k">Network fees{multi ? `, step ${i + 1}` : ""}</span><span className="v num">{feeTotal(l.networkFees, symOf(l.from), symOf(l.to)).replace(/^Includes about /, "").replace(/ network fee$/, "")}</span><ChevronRight className="chev" size={18} aria-hidden="true" /></summary>
              <div className="fold-body flat">
                {l.networkFees.items.map((x) => <p key={x.key}>{x.label}: {amount(x.amount, "")} {symOf(x.asset)}</p>)}
                <p>{l.networkFees.note}</p>
                {Number(l.networkFees.ifFails) > 0 && <p>If the swap fails, about {amount(l.networkFees.ifFails, "")} {symOf(l.from)} more.</p>}
              </div>
            </Fold>
          ) : null)}
          {r.legs.map((l, i) => l.networkFee ? <div key={`n${i}`} className="row kv"><span className="k">Your send fee, step {i + 2}</span><span className="v num">≈ {l.networkFee} {symOf(l.to)}</span></div> : null)}
          {q?.minIn && <div className="row kv"><span className="k">Min</span><span className="v num">{amount(q.minIn, q.from.symbol)} {q.from.symbol}</span></div>}
          {q?.maxIn && <div className="row kv"><span className="k">Max</span><span className="v num">{amount(q.maxIn, q.from.symbol)} {q.from.symbol}</span></div>}
          <div className="row kv"><span className="k">Rate</span><span className="v">{rate}</span></div>
        </div>
      </section>

      {((group && group.length > 1) || allMakers) && (
        <section className="grp">
          <h3 className="group-h">Makers</h3>
          <div className="group">
            {group && group.length > 1 && group.map((m) => (
              <button key={m.routeId} type="button" className={`row kv press${m.routeId === r.routeId ? " active" : ""}`} aria-current={m.routeId === r.routeId || undefined} onClick={() => onOpen(m.routeId)}>
                <span className="k">{makerName(m, group)}</span>
                <span className="v num">{amount(m.amountOut, m.to.symbol)}<small className="d">{pctShort(m.costPct)}</small></span>
              </button>
            ))}
            {allMakers && (
              <button type="button" className="row press" onClick={() => onInfo({ kind: "makers" })}>
                <span className="main"><span className="t"><span className="name">All makers</span></span><span className="s"><span className="sub">Price, size, reserve check, uptime</span></span></span>
                <ChevronRight className="chev" size={18} aria-hidden="true" />
              </button>
            )}
          </div>
        </section>
      )}

      <section className="grp">
        <h3 className="group-h">Terms</h3>
        <div className="group">
          {r.legs.map((l, i) => {
            const terms = q && !multi ? q.terms : l.terms;
            const warn = terms.filter((t) => t.tone === "warn" || t.tone === "bad").length;
            return (
              <Fold key={i}>
                <summary className="row">
                  <ProviderMark p={l.provider} name={l.name} />
                  <span className="main"><span className="t"><span className="name">{shortName(l.name)}</span></span><span className="s"><span className="sub">{terms.length} rules{warn ? ` · ${warn} to know` : ""}</span></span></span>
                  <ChevronRight className="chev" size={18} aria-hidden="true" />
                </summary>
                <div className="fold-body"><Terms list={terms} termsUrl={termsUrl(l.provider, l.termsUrl)} provider={l.provider} /></div>
              </Fold>
            );
          })}
          <Fold>
            <summary className="row"><span className="main"><span className="t"><span className="name">Sources</span></span><span className="s"><span className="sub">Where each price and fact comes from</span></span></span><ChevronRight className="chev" size={18} aria-hidden="true" /></summary>
            <div className="fold-body flat">
              {r.legs.map((l, i) => (
                <div key={i} className="src">
                  <p><b>{multi ? `Step ${i + 1}, ` : ""}{legName(l)}.</b> Price read {clock(l.fetchedAt)} ({ago(l.fetchedAt, Date.now())}). {l.rateType === "fixed" ? "Fixed rate" : "Float rate"}{l.validUntil ? `, valid until ${clock(l.validUntil)}` : ""}.</p>
                  <p className="code">{l.sourceEndpoint}</p>
                  <p>Facts read {l.factsReadAt}: {l.factsSources.map((f, j) => <span key={f.url + j}>{j > 0 ? ", " : ""}<a href={f.url} target="_blank" rel="noreferrer noopener">{f.about}</a></span>)}.</p>
                </div>
              ))}
              <p>Paid to us by the {multi ? "companies" : "company"}: {r.ourIncome.replace(/\.+$/, "")}.</p>
              {r.badges.length > 0 && <p>{r.badges.join(" · ")}</p>}
            </div>
          </Fold>
        </div>
      </section>

      {(r.waitLadder || (multi && r.notes.length > 0)) && (
        <section className="grp">
          <h3 className="group-h">Good to know</h3>
          <div className="group">
            <Fold>
              <summary className="row"><span className="main"><span className="t"><span className="name">{noteCount === 1 ? "1 note" : `${noteCount} notes`}</span></span></span><ChevronRight className="chev" size={18} aria-hidden="true" /></summary>
              <div className="fold-body flat">
                {r.waitLadder && <p>{r.waitLadder.note}</p>}
                {multi && r.notes.map((n) => <p key={n}>{n}</p>)}
              </div>
            </Fold>
          </div>
        </section>
      )}

      {appMaker && q && (
        <AppGuide maker={appMaker}
          // Old prices give no amount: the app swaps all the Bitcoin it gets, so an old number here would be wrong.
          amt={stale ? null : { send: amount(r.amountIn, r.from.symbol), get: amount(r.amountOut, r.to.symbol) }}
          refund={q.terms.find((t) => t.key === "refund")?.detail ?? ""}
          onOther={allMakers ? () => onInfo({ kind: "makers" }) : onBack} otherLabel={allMakers ? "See all makers" : backLabel} />
      )}

      {external && !appMaker && q?.peer && (
        <section className="grp">
          <h3 className="group-h">Maker address for the {providerName(q.provider)} app</h3>
          <div className="group"><div className="row"><span className="main"><span className="mono addr-sm">{q.peer}</span></span><Copy text={q.peer} label="Copy maker address" /></div></div>
        </section>
      )}

      {part && (
        <div className="why">
          <div className="why-h"><b>Part {part.index} of {part.of}</b><span className="why-l num">{amount(r.amountIn, r.from.symbol)} {r.from.symbol}</span></div>
          {res.splitPlan && <p>{res.splitPlan.note}</p>}
        </div>
      )}

      <div className="cta">
        {part ? (
          <button type="button" className="primary press" onClick={() => onPart(r.amountIn)}>Swap this part</button>
        ) : closedNote ? (
          next ? (
            <button type="button" className="primary press" disabled={stale} onClick={() => onUse(next.routeId)}>{stale ? "Waiting for new prices" : `Use ${labelOf(next).name} instead`}</button>
          ) : (
            <p className="cta-note">{NO_OTHER_ROUTE}</p>
          )
        ) : appMaker ? (
          <a className="primary press" href={EIGEN_DOWNLOAD} target="_blank" rel="noreferrer noopener">Get the eigenwallet app <ExternalLink size={18} aria-hidden="true" /></a>
        ) : external ? (
          <a className="primary press" href={q!.url || termsUrl(q!.provider)} target="_blank" rel="noreferrer noopener">Open {providerName(q!.provider)} <ExternalLink size={18} aria-hidden="true" /></a>
        ) : (q && !multi) || r.orderable ? (
          <button type="button" className="primary press" disabled={stale} onClick={() => onUse(r.routeId)}>{stale ? "Waiting for new prices" : "Use this route"}</button>
        ) : (
          <p className="cta-note">No order here for this route. Do the steps at each company.</p>
        )}
      </div>
    </div>
  );
}
