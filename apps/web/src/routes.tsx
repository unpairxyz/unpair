import { ChevronRight, Info, RefreshCw, Split } from "lucide-react";
import type { Priority } from "@unpair/core";
import type { QuotesResponse } from "./api";
import { aligned, amount, clock, pctShort } from "./format";
import type { Item } from "./list";
import { Logos, PrivacyMark, ProviderMark, Seg, providerName, soft } from "./ui";
import { TAG_HINT, groupList, idsOf, labelOf, pricesAt, servicesOf, tagsOf } from "./view";

/** One route as a row: marks, name, privacy dots, its tags, the amount and its cost against the market. */
export function RouteRow({ item, altIds, onOpen, noTag = false, active = false, base, off = false }: { item: Item; altIds: string[]; onOpen: (id: string) => void; noTag?: boolean; active?: boolean; base?: string; off?: boolean }) {
  const { r, group } = item;
  const l = labelOf(r, group?.length ?? 0);
  // In the Picked group the group title says Picked. New service and the old-terms tag always show. The detail says which terms are old.
  const tags = tagsOf({ ...r, routeId: idsOf(item).find((x) => altIds.includes(x)) ?? r.routeId }, altIds).filter(([k]) => !(noTag && k === "pick"));
  const cost = r.costPct !== undefined ? pctShort(r.costPct) : "";
  return (
    <button type="button" className={`row press${r.quarantine || r.orderNote ? " dim" : ""}${active ? " active" : ""}`} aria-current={active || undefined} {...soft(off, () => onOpen(r.routeId))}
      aria-label={`${l.name}${l.sub ? `, ${l.sub}` : ""}. ${amount(r.amountOut, r.to.symbol)} ${r.to.symbol}${cost ? `, ${cost}` : ""}. ${r.splitKnowledge ? "Split" : "Sees both"}${tags.map((t) => `. ${t[1]}`).join("")}`}>
      <Logos legs={r.legs} />
      <span className="main">
        <span className="t"><span className="name">{l.name}</span><PrivacyMark split={r.splitKnowledge} label={false} /></span>
        {(tags.length > 0 || l.sub) && <span className="s">{l.sub && <span className="sub">{l.sub}</span>}{tags.map(([k, t]) => <span key={k} className={`tag ${k}`} title={TAG_HINT[k]}>{t}</span>)}</span>}
      </span>
      <span className="end">
        <span className="v num">{aligned(r.amountOut, base ?? r.amountOut)}</span>
        {cost && <span className="d num">{cost}</span>}
      </span>
    </button>
  );
}

function Group({ title, note, off = false, children }: { title: string; note?: string; off?: boolean; children: React.ReactNode }) {
  return (
    <section className={`grp${off ? " stale" : ""}`}>
      <h3 className="group-h">{title}</h3>
      {note && <p className="group-n">{note}</p>}
      <div className="group">{children}</div>
    </section>
  );
}

/** Every route, in groups. On a phone it sits in a sheet; on a wide screen it is the right pane. */
/** The sorts of the list. "privacy" puts routes at 2 unrelated companies first: its label says 2 companies, never "private". */
const SORTS: [Priority, string][] = [["price", "Price"], ["speed", "Speed"], ["trust", "Trust"], ["privacy", "2 companies"]];

/**
 * `off`: the prices are old or paused, so the route rows are dimmed and do not open. `busy`: new prices are on the way.
 * Refresh stays on while the prices are old: it is the button that gets new ones.
 */
export function RoutesList({ res, priority, onPriority, onOpen, onInfo, onRefresh, off, busy, activeId }: {
  res: QuotesResponse; priority: Priority; onPriority: (p: Priority) => void; onOpen: (id: string) => void;
  onInfo: (k: "legend" | "noanswer" | "plan" | "how") => void; onRefresh: () => void; off: boolean; busy: boolean; activeId?: string | null;
}) {
  const g = groupList(res);
  const altIds = res.pick?.alternative ? [res.pick.alternative.routeId] : [];
  const ref = res.routes.find((x) => x.pick)?.amountOut ?? res.routes[0]?.amountOut;
  const row = (i: Item, noTag = false) => <RouteRow key={i.key} item={i} altIds={altIds} onOpen={onOpen} noTag={noTag} active={!!activeId && idsOf(i).includes(activeId)} off={off} {...(ref ? { base: ref } : {})} />;
  const empty = res.routes.length === 0;
  return (
    <div className="routes">
      <h3 className="group-h sort-h">Sort by</h3>
      <Seg<Priority> label="Sort by" value={priority} onChange={onPriority} options={SORTS} />
      <div className="legend">
        <span><PrivacyMark split label={false} /> Split</span>
        <span><PrivacyMark split={false} label={false} /> Sees both</span>
        <button type="button" className="ibtn" aria-label="What the dots mean" onClick={() => onInfo("legend")}><Info size={20} aria-hidden="true" /></button>
      </div>
      {empty && <div className="note-row" role="status"><span className="main"><b>No route for this amount</b><span className="s">Try a bigger or smaller amount.</span></span></div>}
      {g.picked.length > 0 && <Group title="Picked" off={off}>{g.picked.map((i) => row(i, true))}</Group>}
      {g.split.length > 0 && <Group title="Split" off={off}>{g.split.map((i) => row(i))}</Group>}
      {g.both.length > 0 && <Group title="Sees both" off={off}>{g.both.map((i) => row(i))}</Group>}
      {res.splitPlan && (
        <Group title="Split for price" off={off}>
          <button type="button" className="row press" onClick={() => onInfo("plan")}>
            <span className="co co-letter" aria-hidden="true"><Split size={18} /></span>
            <span className="main"><span className="t"><span className="name">{res.splitPlan.slices.length} parts</span></span><span className="s"><span className="sub">At companies that share no backend</span></span></span>
            <span className="end"><span className="v num">{amount(res.splitPlan.amountOut, res.to.toUpperCase())}</span></span>
          </button>
        </Group>
      )}
      {g.notPicked.length > 0 && <Group title="Not picked" off={off}>{g.notPicked.map((i) => row(i))}</Group>}
      {g.noAnswer.length > 0 && (
        <Group title="No answer">
          {g.noAnswer.map((p) => (
            <button key={p} type="button" className="row press dim" onClick={() => onInfo("noanswer")}>
              <ProviderMark p={p} />
              <span className="main"><span className="t"><span className="name">{providerName(p)}</span></span><span className="s"><span className="sub">Gave no price</span></span></span>
              <ChevronRight className="chev" size={18} aria-hidden="true" />
            </button>
          ))}
        </Group>
      )}
      <button type="button" className="proof press" onClick={() => onInfo("how")}>
        <span><b className="num">{servicesOf(res).checked.length}</b> services checked · How we found these</span>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
      <div className="foot-row">
        <span>{(() => { const at = pricesAt(res); return at ? `Prices from ${clock(at).slice(0, 5)}` : "Prices"; })()}</span>
        <button type="button" className="btn-s strong" aria-busy={busy || undefined} {...soft(busy, onRefresh)}><RefreshCw className={busy ? "spin" : undefined} size={16} aria-hidden="true" /> {busy ? "Asking again" : "Refresh"}</button>
      </div>
    </div>
  );
}
