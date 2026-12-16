import type { Asset, Priority } from "@unpair/core";
import { ArrowDownUp, Check, ChevronDown, ChevronRight, History, LoaderCircle, RefreshCw, Search, SlidersHorizontal, TriangleAlert, WifiOff } from "lucide-react";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { api, type ConfigResponse, type FeePolicy, type QuotesResponse } from "./api";
import { ExitBanner } from "./banner-ui";
import { Detail, StaleFactsBody, findRoute, usd } from "./detail";
import { amount, clock, eta, sig6 } from "./format";
import { morph, revealSoon, useCount } from "./motion";
import { HOME, deeper, knownPair, memory, navFromUrl, pairFromUrl, urlOf, type Nav, type Screen, type SheetSpec } from "./nav";
import { RoutesList } from "./routes";
import { Sheet } from "./sheet";
import { links, type SavedLink } from "./links";
import { OrdersSheet } from "./orders";
import { ContactRow } from "./contact";
import { Fold, Brand, CoinIcon, Logos, PrivacyMark, ProviderMark, Seg, chainName, providerName, soft } from "./ui";
import { exitPair } from "./banner";
import { OLD_TAG, TAG_HINT, closedNotes, costMore, homeName, keepPrices, labelOf, markClosed, pricesOld, providersOf, servicesOf, shapesOf, tagsOf, useTarget } from "./view";
import { EDGE_LINE, SAME_NO_ROUTE, bothLine, canSplit, middleLine, middleOf, middlesOf, modeFor, modesFor, onlyLine, pairFor, pickSide, pickable, sameLine, sameOk, settle, switchLine, whoLines, withPick, type Mode, type SwitchState } from "./choice";
import type { Middle } from "./api";
import { siteOf } from "./parts";
import { forget, local, seenCount } from "./checks";
import { groupCoins, networksLine } from "./coinlist";
import { RECOVERY_LINE, fromOldApp } from "./oldapp";
import { walletsFor } from "./wallets";
import { roundHint } from "./suggest";
import { pageHref } from "./pages";
import { isBusy, nextWait } from "./poll";
import { TYPING_PAUSE_MS, keepOf, mergeKept, pageAsk, type Kept } from "./kept";

// The order form, the order screens and the makers list load when they are opened: home loads first.
const OrderForm = lazy(() => import("./form").then((m) => ({ default: m.OrderForm })));
const OrderTrack = lazy(() => import("./track").then((m) => ({ default: m.OrderTrack })));
const RouteTrack = lazy(() => import("./track").then((m) => ({ default: m.RouteTrack })));
const OldLink = lazy(() => import("./track").then((m) => ({ default: m.OldLink })));
const MakersSheet = lazy(() => import("./makers").then((m) => ({ default: m.MakersSheet })));

const FALLBACK_POLICY: FeePolicy = { ourFeePct: 0, zeroUntil: "2027-06-30", maxAfterPct: 0.3, text: "" };
/** The sorts a link may ask for. */
const PRIORITIES: [Priority, string][] = [["price", "Price"], ["speed", "Speed"], ["trust", "Trust"], ["privacy", "2 companies"]];
type Theme = "system" | "dark" | "light";
/** Prices are asked for again after this long, or sooner when a price ends sooner. */
const QUOTE_LIFE_MS = 60_000;
/** Back on the tab after this long: ask again. */
const STALE_ON_FOCUS_MS = 20_000;
/** New prices come by themselves this many times in a row. Then they wait for the user, so an idle tab does not ask forever. */
const MAX_AUTO = 10;
/** After the first 429 to a price ask, the page asks again in 2 x this. The wait doubles with each 429 after it. */
const BUSY_BASE_MS = 5_000;

const store = {
  get: (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

function useWide(): boolean {
  const q = "(min-width: 1100px)";
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

export function App({ moved = [] }: { moved?: Omit<SavedLink, "at">[] }) {
  /** Orders from a "#import=" link, waiting for the user's yes. */
  const [pending, setPending] = useState(moved);
  const [params] = useState(() => new URLSearchParams(window.location.search));
  /** A "?swap=" or "?q=" link from the old Zcash app: show where its recovery file opens. */
  const [oldApp, setOldApp] = useState(() => fromOldApp(window.location.search));
  // A link sets the pair, like /?from=xmr&to=btc. With no link, the page opens on the last pair and amount.
  const [linked] = useState(() => pairFromUrl(window.location.search, memory.get()));
  const [last] = useState(() => (linked.from || linked.amount ? {} : memory.get()));
  const [cfg, setCfg] = useState<ConfigResponse | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  /** Swap now, or Swap in 2 parts (XMR or ZEC in the user's own wallet between the parts). */
  const [askedMode, setModeState] = useState<Mode>(linked.mode ?? (linked.from ? "now" : last.mode) ?? "now");
  /** The middle coin the user asked for in 2 parts. The one used is `middleOf`: the asked one when it fits the pair. */
  const [askedMiddle, setMiddle] = useState<Middle | undefined>(linked.middle ?? (linked.from ? undefined : last.middle));
  // Any two different coins work, in both choices. The same coin twice stays, unless it is XMR or ZEC.
  const [first] = useState(() => {
    const f = linked.from ?? last.from ?? "btc", t = linked.to ?? last.to ?? "xmr";
    return pairFor("now", f, t, ["btc", "xmr", "usdt-tron", "eth", "ltc"]);
  });
  const [from, setFrom] = useState(first.from);
  const [to, setTo] = useState(first.to);
  /** The way used. A pair that allows only one way uses it: the same coin twice goes in 2 parts, XMR and ZEC go now. */
  const mode = modeFor(askedMode, from, to);
  /** The ways this pair does not allow: shown, but they cannot be picked. */
  const modesOff = (["now", "parts"] as const).filter((m) => !modesFor(from, to).includes(m) && modesFor(from, to).length > 0);
  const [amt, setAmt] = useState(linked.amount ?? last.amount ?? "0.01");
  const [priority, setPriority] = useState<Priority>(PRIORITIES.find(([p]) => p === params.get("priority"))?.[0] ?? "price");
  /** The answer as the server sent it. `result`, below, has the pick the switch asks for. */
  const [raw, setResult] = useState<QuotesResponse | null>(null);
  /** USD prices seen on this visit, for the "≈ $" line when an answer has none (XMR to ZEC in 2 parts has no route). */
  const [usdSeen, setUsdSeen] = useState<Partial<Record<string, number>>>({});
  /** The "Use 2 unrelated companies" switch. Its default comes once per pair and amount: see `settle`. */
  const [swSaved, setSw] = useState<SwitchState | null>(null);
  /** Changes after Forget, so the Options sheet shows the new count. */
  const [, setForgot] = useState(0);
  /** When the result came, by this browser's clock. */
  const [gotAt, setGotAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [nav, setNavState] = useState<Nav>(() => navFromUrl(window.location.search, window.location.hash));
  const [theme, setTheme] = useState<Theme>(() => (["dark", "light"].includes(store.get("theme") ?? "") ? (store.get("theme") as Theme) : "system"));
  const [flip, setFlip] = useState(false);
  const [keep, setKeep] = useState(() => memory.on());
  const wide = useWide();
  const seq = useRef(0);
  const main = useRef<HTMLDivElement>(null);
  const { screen, sheets } = nav;
  const orderId = nav.order;
  const routeOrderId = nav.route;

  // History: every screen, sheet and form step is one entry, so the browser's back button undoes it.
  const navRef = useRef(nav);
  navRef.current = nav;
  const depth = useRef(0);
  /** The place of each history entry up to the one we are on, so a jump back can find the last plain home. */
  const stack = useRef<Nav[]>([nav]);
  /** Where to land after going back some entries (a new order replaces the steps that made it). */
  const landing = useRef<Nav | null>(null);
  const pair = () => ({ from, to, amount: amt, priority, ...(mode === "parts" ? { mode, ...(askedMiddle ? { middle: askedMiddle } : {}) } : {}) });
  const pairRef = useRef(pair());
  pairRef.current = pair();
  const show = (next: Nav, dir: "fwd" | "back") => {
    const a = navRef.current;
    const moves = a.screen.s !== next.screen.s || a.order !== next.order || a.route !== next.route || a.old !== next.old || (a.screen.s === "detail" && next.screen.s === "detail" && a.screen.id !== next.screen.id);
    if (moves) morph(() => setNavState(next), dir);
    else setNavState(next);
  };
  const go = (next: Nav, mode: "push" | "replace" = "push") => {
    if (mode === "push") depth.current += 1;
    stack.current = [...stack.current.slice(0, depth.current), next];
    const url = urlOf(window.location.href, next, pairRef.current);
    try {
      window.history[mode === "push" ? "pushState" : "replaceState"]({ nav: next, depth: depth.current }, "", url);
    } catch { /* a sandboxed frame: the state still changes */ }
    show(next, deeper(navRef.current, next) ? "fwd" : "back");
  };
  /** Back one entry. On the first entry, go to `up` instead, so a deep link still has a way back. */
  const back = (up: Nav) => {
    if (depth.current > 0) window.history.back();
    else go(up, "replace");
  };
  useEffect(() => {
    try { window.history.replaceState({ nav: navRef.current, depth: 0 }, "", window.location.href); } catch { /* sandboxed */ }
    const pop = (e: PopStateEvent) => {
      const st = e.state as { nav?: Nav; depth?: number } | null;
      depth.current = st?.depth ?? 0;
      const land = landing.current;
      if (land) { landing.current = null; go(land, "replace"); return; }
      const next = st?.nav ?? navFromUrl(window.location.search, window.location.hash);
      stack.current = [...stack.current.slice(0, depth.current), next];
      // The pair and amount are a choice, not a place: back keeps the ones on the screen, and the link says the same.
      try { window.history.replaceState(window.history.state, "", urlOf(window.location.href, next, pairRef.current)); } catch { /* sandboxed */ }
      show(next, deeper(navRef.current, next) ? "fwd" : "back");
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);

  useEffect(() => {
    if (theme === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
    store.set("theme", theme);
  }, [theme]);

  const loadMeta = () => {
    api.config().then(setCfg).catch((e: Error) => setError(e.message));
    api.assets().then((r) => setAssets(r.assets)).catch((e: Error) => setError(e.message));
  };
  useEffect(loadMeta, []);
  /** The page changed the pair itself (a coin from a link that is not in the list). */
  const fixed = useRef(false);
  // A coin that is not in the list (from a link or an old visit) is changed when the list comes.
  useEffect(() => {
    if (!assets.length) return;
    const ids = assets.map((a) => a.id);
    const k = knownPair(from, to, ids);
    const p = pairFor(mode, k.from, k.to, ids);
    // The page's own change, not the person's: the ask it makes is the page's own too.
    if (p.from !== from || p.to !== to) fixed.current = true;
    if (p.from !== from) setFrom(p.from);
    if (p.to !== to) setTo(p.to);
  }, [assets]);

  // The pair and amount live in the link of the entry we are on, and in this browser for the next visit.
  useEffect(() => {
    try { window.history.replaceState(window.history.state, "", urlOf(window.location.href, navRef.current, pairRef.current)); } catch { /* sandboxed */ }
    if (/^\d*\.?\d+$/.test(amt)) memory.set({ from, to, amount: amt, mode, ...(askedMiddle ? { middle: askedMiddle } : {}) });
  }, [from, to, amt, priority, mode, askedMiddle]);

  const inOrder = !!(orderId || routeOrderId || nav.old);
  /** Swap in 2 parts: the middle coin for this pair. Null when none fits (XMR to ZEC, or ZEC to XMR). */
  const middle = mode === "parts" ? middleOf(from, to, askedMiddle) : null;
  /** The same coin on both sides. Swap in 2 parts takes it (not XMR or ZEC twice). Swap now offers to switch. */
  const same = from === to;
  /** XMR to XMR or ZEC to ZEC: not offered in either choice. */
  const sameBad = same && !sameOk(from, to);
  const valid = /^\d*\.?\d+$/.test(amt) && Number(amt) > 0 && !sameBad;
  // New prices as you type: wait for a short pause in typing. A new pair, sort or refresh asks at once.
  /** The amount the last run of this effect saw, valid or not. A change since then is typing. */
  const seen = useRef(amt);
  /** The next ask comes from the timer, not from the user. */
  const byTimer = useRef(false);
  /** Asks in a row that came from the timer. */
  const autos = useRef(0);
  /**
   * Only the person's own ask goes to Trocador: a change to the pair, the amount or a choice, or a tap on Refresh or
   * Try again. Every other ask is the page's own and goes with auto=1, so the server does not ask Trocador: the first
   * ask when the page opens (from a link, the last visit or the defaults), a timer, a retry after a 429, back on the
   * tab, back from an order page, a reload. The routes of the person's own last ask are kept (see kept.ts).
   */
  const userAsk = useRef(false);
  const kept = useRef<Kept | null>(null);
  /** The pair, amount and choices of the last ask. Empty before the first one. */
  const asked = useRef("");
  const [paused, setPaused] = useState(false);
  /** 429 answers to price asks since the last good answer. */
  const busyRuns = useRef(0);
  /** After a 429: the wait before the page asks for prices again on its own. Null after any other answer. */
  const [retryIn, setRetryIn] = useState<number | null>(null);
  useEffect(() => {
    const key = `${from}>${to}>${amt}>${priority}>${mode}>${middle ?? ""}`;
    const isAuto = pageAsk({ tap: userAsk.current, last: asked.current, key, pageChange: fixed.current });
    userAsk.current = false;
    fixed.current = false;
    if (inOrder) return;
    asked.current = key;
    const typing = seen.current !== amt;
    seen.current = amt;
    if (!valid) { setResult(null); setBusy(false); return; }
    autos.current = byTimer.current ? autos.current + 1 : 0;
    byTimer.current = false;
    setPaused(false);
    const mine = ++seq.current;
    setBusy(true);
    setError(null);
    setRetryIn(null);
    const t = setTimeout(() => {
      api.quotes(from, to, amt, priority, mode, middle ?? undefined, isAuto)
        .then((r) => {
          busyRuns.current = 0;
          setUsdSeen((had) => keepPrices(had, r.reference));
          if (mine !== seq.current) return;
          const now = Date.now();
          // The person's own ask: keep its Trocador routes. The page's own ask: put them back while they last.
          let shown = r;
          if (isAuto) ({ res: shown, kept: kept.current } = mergeKept(r, kept.current, now));
          else kept.current = keepOf(r, now);
          setResult(shown);
          setGotAt(now);
        })
        // Never leave the old prices live under a new amount.
        .catch((e: Error) => {
          if (mine !== seq.current) return;
          setError(e.message);
          setResult(null);
          if (!isAuto) kept.current = null;
          // Only a 429 asks again on its own. Any other error waits for "Try again", as before.
          if (isBusy(e)) { busyRuns.current += 1; setRetryIn(nextWait(BUSY_BASE_MS, busyRuns.current, e.retryAfterMs)); }
        })
        .finally(() => { if (mine === seq.current) setBusy(false); });
    }, typing ? TYPING_PAUSE_MS : 0);
    return () => clearTimeout(t);
  }, [from, to, amt, priority, mode, middle, inOrder, nonce, valid]);
  // The switch for this answer, worked out now so the first paint already shows it. It is kept after the paint.
  const sw = raw ? settle(swSaved, raw) : swSaved;
  useEffect(() => { if (sw !== swSaved) setSw(sw); }, [sw, swSaved]);
  const splitOn = !!sw?.on;
  // The switch sets the pick for every sort. The server gives the two picks for the sort asked.
  const result = raw ? withPick(raw, splitOn) : null;
  const flipSplit = (on: boolean) => { if (sw) setSw({ ...sw, on, byUser: true }); };

  // Prices end. While home shows them, they are asked for again on time, and when you come back to the tab.
  // Not while a sheet is open, so rows do not move under a finger: closing the sheet asks if the time is up.
  // After MAX_AUTO asks in a row with no touch from the user, the prices wait for a tap.
  const homeShows = screen.s === "home" || (wide && screen.s === "detail");
  const auto = !inOrder && homeShows && sheets.length === 0 && !paused;
  const life = quoteLife(result, gotAt);
  useEffect(() => {
    if (!auto || !result || busy) return;
    const t = setTimeout(() => {
      if (document.visibilityState !== "visible") return;
      if (autos.current >= MAX_AUTO) { setPaused(true); return; }
      byTimer.current = true;
      setNonce((n) => n + 1);
    }, Math.max(0, gotAt + life - Date.now()));
    const vis = () => { if (document.visibilityState === "visible" && Date.now() - gotAt > Math.min(STALE_ON_FOCUS_MS, life)) setNonce((n) => n + 1); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearTimeout(t); document.removeEventListener("visibilitychange", vis); };
  }, [auto, result, busy, gotAt, life]);
  // After a 429 the prices are asked for again on their own, slower each time. Each of these asks counts to MAX_AUTO.
  useEffect(() => {
    if (!auto || retryIn === null) return;
    /** The wait ended while the tab was hidden: ask when it shows again. */
    let due = false;
    const go = (): void => {
      if (document.visibilityState !== "visible") { due = true; return; }
      if (autos.current >= MAX_AUTO) { setPaused(true); return; }
      byTimer.current = true;
      setNonce((n) => n + 1);
    };
    const t = setTimeout(go, retryIn);
    const vis = () => { if (due) { due = false; go(); } };
    document.addEventListener("visibilitychange", vis);
    return () => { clearTimeout(t); document.removeEventListener("visibilitychange", vis); };
  }, [auto, retryIn]);
  /** The person asks: Refresh, Try again. */
  const refresh = () => { userAsk.current = true; setNonce((n) => n + 1); };

  // A new screen starts at its top, with the focus on it.
  useEffect(() => {
    if (wide && screen.s !== "form") return;
    window.scrollTo(0, 0);
    main.current?.querySelector<HTMLElement>(".page")?.focus({ preventScroll: true });
  }, [screen, inOrder, wide]);

  // Any pair. Picking a coin never changes the other side. The same coin can be on both sides, except XMR or ZEC:
  // picking one of those for the other side swaps the two.
  const pickBoth = (side: "from" | "to", id: string) => {
    const p = pickSide(side, id, from, to);
    setFrom(p.from);
    setTo(p.to);
  };
  const pickFrom = (id: string) => pickBoth("from", id);
  const pickTo = (id: string) => pickBoth("to", id);
  /** A new choice. The pair never changes on its own. */
  const setMode = (m: Mode) => {
    if (m !== mode && modesFor(from, to).includes(m)) setModeState(m);
  };
  /** Each company's site, from its terms link: where to ask about an order. */
  const sites: Record<string, string> = Object.fromEntries(Object.entries(cfg?.facts ?? {}).flatMap(([p, f]) => { const u = siteOf(f.termsUrl); return u ? [[p, u]] : []; }));

  const fromA = assets.find((a) => a.id === from);
  const toA = assets.find((a) => a.id === to);
  // Prices for another pair are never shown under this one, not even dimmed.
  const fits = !!result && result.from === from && result.to === to && (result.mode ?? "now") === mode && (mode !== "parts" || (result.middleAsked ?? result.middle) === middle);
  /** The coin held between the parts: the one these prices use. The server can use the other one when only it has a route at 2 companies. */
  const held = (fits && result?.middle) || middle;
  /** Both middle coins have a route at 2 different companies: the page offers the choice. Before prices come, both that fit. */
  const bothMiddles = mode === "parts" && middlesOf(from, to).length === 2 && (!fits || (result?.middles ?? []).length === 2);
  const pick = (fits && result?.routes.find((r) => r.pick)) || null;
  // Asking again for the same pair, amount and sort: the shown prices stay usable and are not dimmed.
  const quiet = fits && !!result && result.amount === amt && result.priority === priority;
  // Prices for another amount or sort are dimmed and cannot be used, whether new ones are on their way or not.
  // Paused prices are old: they wait for a tap.
  // Prices whose time is up are dimmed too while new ones are on the way.
  const dim = pricesOld({ fits, quiet, paused, busy, gotAt, life, now: Date.now() });
  const policy = result?.feePolicy ?? cfg?.feePolicy ?? FALLBACK_POLICY;
  const open = (s: SheetSpec) => go({ ...navRef.current, sheets: [...navRef.current.sheets, s] });
  const closeTop = () => back({ ...navRef.current, sheets: navRef.current.sheets.slice(0, -1) });
  const openDetail = (id: string) => go({ ...navRef.current, screen: { s: "detail", id }, sheets: [] });
  const goHome = () => go(HOME);
  /** The banner's action: send XMR, then type the amount. */
  const moveOut = () => {
    const p = exitPair(from, to);
    setFrom(p.from);
    setTo(p.to);
    document.getElementById("amt-in")?.focus();
  };
  /** A split part goes on home with its amount. The sheets and screens above home leave the history, so back does not open them again. */
  const toPart = (size: string) => {
    setAmt(size);
    let i = depth.current;
    while (i > 0 && !isHome(stack.current[i])) i--;
    if (depth.current > i) { landing.current = HOME; window.history.go(i - depth.current); }
    else go(HOME, "replace");
  };
  /** An order check on its way: a second tap waits for it. */
  const checking = useRef(false);
  const use = (id: string) => {
    // Old prices are never used under a new amount: the button waits for the new ones.
    if (dim || checking.current) return;
    const f = result && findRoute(result, id);
    if (!f) return;
    // The detail shows the way to an outside app, a route with no order here, and a route whose company takes no orders now.
    if (useTarget(f) === "detail") { openDetail(id); return; }
    const back = screen.s === "detail" ? "detail" : "home";
    const toForm = () => {
      // The form keeps the prices it opened with. An answer still on its way is for the same amount and sort, so it can be dropped.
      seq.current++;
      setBusy(false);
      go({ ...navRef.current, screen: { s: "form", id, back, step: 0 }, sheets: [] });
    };
    // Just before the addresses: ask again whether each company takes orders now. A company can stop after the prices came.
    // When the check itself fails, the form opens as before: the order call says what is wrong.
    checking.current = true;
    closedNotes(providersOf(f.r), api.orderable)
      .then((notes) => {
        checking.current = false;
        if (Object.keys(notes).length === 0) { toForm(); return; }
        // Mark its routes here too, and show the note with the next route that takes orders.
        setResult((r) => (r ? markClosed(r, notes) : r));
        openDetail(id);
      });
  };
  const upFrom = (s: Screen): Nav => ({ ...HOME, screen: s.s === "form" && s.back === "detail" ? { s: "detail", id: s.id } : { s: "home" } });
  // A link to a form for a route that these prices do not have: go to where the form came from, and fix the link.
  const noForm = screen.s === "form" && !!result && fits && !findRoute(result, screen.id);
  useEffect(() => {
    if (noForm) go(upFrom(navRef.current.screen), "replace");
  }, [noForm]);
  /** A new order: the form steps that made it leave the history, so back does not open a used form. */
  const created = (kind: "order" | "route", token: string) => {
    const target: Nav = { ...HOME, order: kind === "order" ? token : null, route: kind === "route" ? token : null };
    if (depth.current > 0) { landing.current = target; window.history.go(-depth.current); }
    else go(target, "replace");
  };

  // Screens.
  let body: React.ReactNode;
  let twoPane = false;
  if (routeOrderId) body = <RouteTrack key={routeOrderId} token={routeOrderId} assets={assets} sites={sites} onLeave={goHome} />;
  else if (orderId) body = <OrderTrack key={orderId} token={orderId} assets={assets} onLeave={goHome} />;
  else if (nav.old) body = <OldLink onLeave={goHome} />;
  else if (screen.s === "form" && result) {
    const f = findRoute(result, screen.id);
    const sc = screen;
    body = f ? (
      <OrderForm key={sc.id} r={f.r} q={f.q} quoteSet={f.r.quoteSet ?? result.quoteSet} assets={assets} step={sc.step} backLink={urlOf(window.location.href, HOME, pairRef.current)}
        onStep={(n) => go({ ...navRef.current, screen: { ...sc, step: n } })}
        onStepBack={() => back({ ...navRef.current, screen: { ...sc, step: Math.max(0, sc.step - 1) } })}
        onStepTo={(n) => {
          // Back through the history to that step, so the steps after it leave the history too.
          const d = sc.step - n;
          if (d > 0 && depth.current >= d) window.history.go(-d);
          else go({ ...navRef.current, screen: { ...sc, step: n } }, "replace");
        }}
        onBack={() => back(upFrom(sc))}
        onExit={() => { if (depth.current > sc.step) window.history.go(-(sc.step + 1)); else go(upFrom(sc), "replace"); }}
        onCreated={created} />
    ) : Home();
  } else {
    const detailId = screen.s === "detail" ? screen.id : null;
    const detail = detailId && result ? (
      <Detail res={result} routeId={detailId} assets={assets} cfg={cfg} backLabel={wide ? "All routes" : "Back"} vt={!wide}
        onBack={() => back(HOME)} onUse={use} onInfo={open} onOpen={openDetail} onPart={toPart} stale={dim} />
    ) : null;
    if (wide) {
      twoPane = true;
      body = (
        <>
          {Home()}
          <aside className="pane" aria-label={detail ? "Route" : "All routes"}>
            {detail ?? (result ? (
              <div className="page">
                <header className="top"><h2 className="pane-h">All routes</h2></header>
                {List()}
                <div className="pane-fade" aria-hidden="true" />
              </div>
            ) : <div className="page"><header className="top"><h2 className="pane-h">All routes</h2></header>{PaneState()}</div>)}
          </aside>
        </>
      );
    } else body = detail ?? Home();
  }

  function PaneState() {
    if (busy) return <div className="group">{[0, 1, 2, 3].map((i) => <SkelRow key={i} />)}</div>;
    return <p className="foot">{error ? "Quotes did not load." : "Enter an amount to see every route."}</p>;
  }

  function List() {
    if (!result || !fits) return null;
    return <RoutesList res={result} priority={priority} onPriority={setPriority} off={dim} busy={busy}
      activeId={screen.s === "detail" ? screen.id : null}
      onOpen={openDetail} onRefresh={refresh}
      onInfo={(k) => open(k === "legend" ? { kind: "legend" } : k === "plan" ? { kind: "plan" } : k === "how" ? { kind: "how" } : { kind: "noanswer" })} />;
  }

  /** The line under the route: how many services we asked, and the Unpair fee. While prices come in, no count: not every service takes every pair. */
  function Proof() {
    if (busy && !pick) {
      return (
        <div className="proof" role="status" aria-live="polite">
          <LoaderCircle className="spin" size={18} aria-hidden="true" />
          <span>Checking services</span>
        </div>
      );
    }
    if (!result || !fits || !pick) return <div className="proof" aria-hidden="true" />;
    const n = servicesOf(result).checked.length;
    return (
      <button type="button" className="proof press" onClick={() => open({ kind: "how" })} aria-label={`How we found this route: ${n} ${n === 1 ? "service" : "services"} checked, ${policy.ourFeePct}% Unpair fee${paused ? ". These prices are old" : ""}`}>
        {busy ? <LoaderCircle className="spin" size={18} aria-hidden="true" /> : paused ? <RefreshCw size={18} aria-hidden="true" /> : <Ring key={gotAt} ms={life} />}
        <span><b className="num">{n}</b> {n === 1 ? "service" : "services"} checked · <b className="num">{policy.ourFeePct}%</b> Unpair fee</span>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
    );
  }

  /**
   * Who sees what, on the first screen: one summary line, and the "Use 2 unrelated companies" switch when on and off
   * pick different routes. Each company's line is in the route detail.
   */
  function WhoCard() {
    if (!pick || !result) return null;
    const w = whoLines(pick);
    const sw = canSplit(result);
    // The same cost line for every route, on or off.
    const line = sw ? switchLine(result) : null;
    return (
      <div className={`who-card${dim ? " stale" : ""}`}>
        {sw && (
          <div className="sw-row">
            <span className="main"><label className="name" htmlFor="sw-split">Use 2 unrelated companies</label>{line && <span className="s" id="sw-split-l">{line}</span>}</span>
            <button id="sw-split" type="button" role="switch" aria-checked={splitOn} className="toggle press" {...soft(dim, () => flipSplit(!splitOn))} {...(line ? { "aria-describedby": "sw-split-l" } : {})}><i aria-hidden="true" /></button>
          </div>
        )}
        <button type="button" className="who-h press" {...soft(dim, () => openDetail(pick.routeId))}>
          <b>Who sees what</b><span className="sr">Open details</span><ChevronRight size={18} aria-hidden="true" />
        </button>
        <p className="who-sum">{bothLine(w.both)}</p>
      </div>
    );
  }

  function Home() {
    const out = pick ? Number(pick.amountOut) : 0;
    const refIn = fromA && (result?.reference[fromA.reference] ?? usdSeen[fromA.reference]);
    const refOut = toA && (result?.reference[toA.reference] ?? usdSeen[toA.reference]);
    const label = pick ? { ...labelOf(pick), name: homeName(pick) } : null;
    const external = pick && result ? (() => { const f = findRoute(result, pick.routeId); return !!f?.q && pick.legs.length === 1 && f.q.execution === "external"; })() : false;
    // An outside app or a route with no order here: the button opens the detail, which shows the way.
    const cta = sameBad ? "Pick a different coin" : !valid ? "Enter an amount" : busy && !pick ? "Finding routes" : error && !result ? "No prices" : !pick ? "No route" : paused && !busy ? "Get new prices" : external ? `Use ${providerName(pick.legs[0]?.provider ?? "")}` : mode === "parts" ? "Start part 1" : `Get ${toA?.symbol ?? to.toUpperCase()}`;
    // On a wide screen with a route open in the pane, that route's button is the one primary button.
    const paneOpen = wide && screen.s === "detail";
    const fit = fitSize(amt, pick ? sig6(pick.amountOut) : "0");
    let zone: React.ReactNode = null;
    if (busy && !pick) zone = <><SkelRow />{Proof()}{!wide && <div className="alt-link sk-link" aria-hidden="true"><span className="sk sk-l1" /></div>}</>;
    else if (error && !result) zone = (
      <div className="note-row" role="alert">
        <span className="ico bad"><WifiOff size={20} aria-hidden="true" /></span>
        <span className="main"><b>Quotes did not load</b><span className="s">{error}</span></span>
        <button type="button" className="btn-s" onClick={() => { if (!cfg) loadMeta(); refresh(); }}><RefreshCw size={16} aria-hidden="true" /> Try again</button>
      </div>
    );
    else if (result && fits && !pick) zone = (
      <div className="note-row" role="status">
        <span className="ico"><TriangleAlert size={20} aria-hidden="true" /></span>
        <span className="main"><b>{result.routes.length ? "No route picked" : same ? SAME_NO_ROUTE : "No route for this amount"}</b><span className="s">{result.routes.length ? "See all routes and choose." : "Try a bigger or smaller amount."}</span></span>
      </div>
    );
    else if (pick && label) zone = (
      <>
        <button type="button" className={`route-row row press settle${dim ? " stale" : ""}`} {...soft(dim, () => openDetail(pick.routeId))}
          aria-label={`Route: ${label.name}. ${pick.splitKnowledge ? "Split" : "Sees both"}. Who sees what`}>
          <Logos legs={pick.legs} />
          <span className="main">
            <span className="t"><span className="name">{label.name}</span><PrivacyMark split={pick.splitKnowledge} label={false} /></span>
            <span className="s">
              {(pick.etaMinutes !== null || label.sub) && <span className="sub num">{pick.etaMinutes !== null ? eta(pick.etaMinutes) : label.sub}</span>}
              {tagsOf(pick, []).filter(([k]) => k === "new").map(([k, t]) => <span key={k} className={`tag ${k}`} title={TAG_HINT[k]}>{t}</span>)}
            </span>
          </span>
          <ChevronRight className="chev" size={20} aria-hidden="true" />
        </button>
        {WhoCard()}
        {Proof()}
        {!wide && (
          <button type="button" className="alt-link press" onClick={() => open({ kind: "routes" })}>
            <span><b>All routes</b></span><ChevronRight size={18} aria-hidden="true" />
          </button>
        )}
      </>
    );
    return (
      <div className={`page home${!wide && sheets.length === 0 ? " vt" : ""}`}>
        <header className="top">
          <a className="brand" href="./" onClick={(e) => { e.preventDefault(); goHome(); }} aria-label="Unpair, home"><Brand size={32} slip /></a>
          <span className="grow" />
          <button type="button" className="ibtn" aria-label="Orders" onClick={() => open({ kind: "history" })}><History size={22} aria-hidden="true" /></button>
          <button type="button" className="ibtn" aria-label="Options" onClick={() => open({ kind: "options" })}><SlidersHorizontal size={22} aria-hidden="true" /></button>
        </header>
        {(from === "xmr" || to === "xmr") && <ExitBanner onMove={moveOut} />}
        {pending.length > 0 && (
          <aside className="note-row moved" aria-label="Orders from a link">
            <span className="main"><b>{pending.length === 1 ? "1 order came from a link." : `${pending.length} orders came from a link.`} Add them?</b><span className="s">Add only orders you made yourself. Open each one to check it before you send coins.</span></span>
            <span className="moved-b">
              <button type="button" className="btn-s" onClick={() => { links.addMoved(pending); setPending([]); }}>Add</button>
              <button type="button" className="btn-s" onClick={() => setPending([])}>No</button>
            </span>
          </aside>
        )}
        {oldApp && (
          <aside className="note-row moved" aria-label="Link from the old Zcash app">
            <span className="main"><b>This link is from the old Unpair Zcash app. It is no longer served.</b><span className="s"><RecoveryLine /></span></span>
            <span className="moved-b"><button type="button" className="btn-s" onClick={() => setOldApp(false)}>OK</button></span>
          </aside>
        )}
        <section className="swap" aria-label="Swap" style={{ "--amt-n": fit } as React.CSSProperties}>
          <div className="amt-card" onClick={(e) => { if (!(e.target as HTMLElement).closest("button")) document.getElementById("amt-in")?.focus(); }}>
            <label className="lbl" htmlFor="amt-in">You send</label>
            <div className="amt-row">
              <input id="amt-in" className="amt num" inputMode="decimal" autoComplete="off" spellCheck={false} value={amt} placeholder="0"
                onChange={(e) => { let v = e.target.value.replace(/,/g, ".").replace(/[^\d.]/g, ""); const p = v.split("."); if (p.length > 2) v = `${p[0]}.${p.slice(1).join("")}`; setAmt(v); }} aria-describedby="fiat-in" />
              {CoinPill("from")}
            </div>
            <div className="fiat num" id="fiat-in">{refIn && Number(amt) > 0 ? `≈ ${usd(Number(amt) * refIn)}` : " "}</div>
          </div>
          <button type="button" className={`flip${flip ? " spin" : ""}`} aria-label="Switch send and get" onClick={() => { setFlip(!flip); setFrom(to); setTo(from); }}><ArrowDownUp size={20} aria-hidden="true" /></button>
          <div className="amt-card second">
            <span className="lbl" id="out-l">{mode === "parts" ? "You get about" : "You get"}</span>
            <div className="amt-row">
              <output className={`amt num${dim ? " stale" : ""}`} aria-labelledby="out-l">
                {busy && !pick ? <span className="sk sk-amt" /> : pick ? <Counted value={pick.amountOut} /> : sameBad ? null : <span className="mu">0</span>}
              </output>
              {CoinPill("to")}
            </div>
            <div className="fiat num">{refOut && out ? `≈ ${usd(out * refOut)}` : " "}</div>
          </div>
        </section>
        <div className="mode">
          <Seg<Mode> label="How to swap" value={mode} onChange={setMode} off={modesOff} options={[["now", "Swap now"], ["parts", "Swap in 2 parts"]]} />
          {modesOff.length > 0 && !same && <p className="mode-l" role="status">{onlyLine(from, to)}</p>}
          {sameBad && <p className="mode-l" role="status">{sameLine(from, to)}</p>}
          {mode === "parts" && same && !sameBad && bothMiddles && <p className="mode-l" role="status">{sameLine(from, to, held)}</p>}
          {mode === "parts" && !sameBad && (bothMiddles ? (
            <div className="mid-pick">
              <span className="lbl" aria-hidden="true">Coin you hold between parts</span>
              <Seg<Middle> label="Coin you hold between parts" value={held ?? "xmr"} onChange={setMiddle} options={[["xmr", "XMR"], ["zec", "ZEC"]]} />
            </div>
          ) : <p className="mode-l" role="status">{middleLine(from, to, held, fits ? result?.middles : undefined)}</p>)}
          {mode === "parts" && roundHint(amt) && (
            <button type="button" className="hint press" onClick={() => setAmt(roundHint(amt)!)}>
              Send a round <b className="num">{roundHint(amt)} {fromA?.symbol ?? from.toUpperCase()}</b>? The rest stays in your wallet.
            </button>
          )}
        </div>
        <div className="route-zone">{zone}</div>
        {!paneOpen && (
          <div className="cta">
            {paused && !busy && pick
              ? <button type="button" className="primary press" onClick={refresh}>{cta}</button>
              : sameBad
                ? <button type="button" className="primary press" onClick={() => open({ kind: "coin", side: "to" })}>{cta}</button>
                : <button type="button" className="primary press" {...soft(!pick || dim, () => pick && use(pick.routeId))}>{cta}</button>}
          </div>
        )}
        <ContactRow />
      </div>
    );
  }

  function CoinPill(side: "from" | "to") {
    const a = side === "from" ? fromA : toA;
    return (
      <button type="button" className="coin-pill press" onClick={() => open({ kind: "coin", side })} aria-label={`${side === "from" ? "Coin you send" : "Coin you get"}: ${a ? `${a.symbol} on ${chainName(a.chain)}` : "choose"}. Change`}>
        {a ? <CoinIcon a={a} size={28} /> : null}<span>{a?.symbol ?? (side === "from" ? from : to).toUpperCase()}</span><ChevronDown size={18} aria-hidden="true" />
      </button>
    );
  }

  return (
    <div className={`app${twoPane ? " two" : ""}`} ref={main}>
      <div className="col"><Suspense fallback={<div className="page" aria-busy="true" />}>{body}</Suspense></div>
      {sheets.map((s, i) => <SheetSlot key={`${i}-${s.kind}`}>{SheetFor(s, i === sheets.length - 1)}</SheetSlot>)}
    </div>
  );

  function SheetFor(spec: SheetSpec, top: boolean) {
    const p = { top, onClose: closeTop };
    switch (spec.kind) {
      case "routes":
        return <Sheet title="All routes" {...p}>{result && fits ? List() : <p className="foot">No prices yet.</p>}</Sheet>;
      case "fee":
        return (
          <Sheet title="Unpair fee" {...p}>
            <div className="info"><div className="info-big num">{policy.ourFeePct}%</div><p className="tx">{policy.text}</p><p>The companies on a route keep their own fees. They are already in the amount you get.</p></div>
          </Sheet>
        );
      case "legend":
        return (
          <Sheet title="Split or sees both" {...p}>
            <div className="info">
              <div className="lg-row"><PrivacyMark split label={false} /><span><b>Split.</b> No swap company sees both sides.</span></div>
              <div className="lg-row"><PrivacyMark split={false} label={false} /><span><b>Sees both.</b> One company sees where your coins come from and where they go.</span></div>
              <div className="lg-row"><span className="num lg-k">−%</span><span>What you get against the market price, fees included.</span></div>
            </div>
          </Sheet>
        );
      case "inout":
        return (
          <Sheet title="In and Out" {...p}>
            <div className="info">
              <div className="lg-row"><i className="dot on one" /><span><b>In.</b> Sees where your coins come from.</span></div>
              <div className="lg-row"><i className="dot on one" /><span><b>Out.</b> Sees the address you get paid to.</span></div>
              <div className="lg-row"><i className="dot on both" /><span>A company with both dots can link the two.</span></div>
              <p>This comes from the lines the server sends for each route. Tap a company to read its line.</p>
            </div>
          </Sheet>
        );
      case "why": {
        const alt = result?.pick?.alternative;
        const altR = alt ? result?.routes.find((r) => r.routeId === alt.routeId) : undefined;
        return (
          <Sheet title="Why this route" {...p}>
            <div className="info">
              <p className="tx">{result?.pick?.reason}</p>
              {altR && <p>The alternative is {labelOf(altR).name}{alt ? `. It ${costMore(alt.extraPct)}` : ""}.</p>}
              {raw && canSplit(raw) && <p>Use 2 unrelated companies: {splitOn ? "on" : "off"}. Change it on the first screen.</p>}
            </div>
          </Sheet>
        );
      }
      case "facts":
        return <Sheet title={OLD_TAG} {...p}><div className="info"><StaleFactsBody items={spec.items} /></div></Sheet>;
      case "site":
        return <Sheet title="What each one sees" {...p}><div className="info">{spec.lines.map((l) => <p key={l} className={l.startsWith("This site:") ? "tx" : ""}>{l}</p>)}</div></Sheet>;
      case "market": {
        const rows = [...new Set(spec.keys)].filter((k) => k !== "usd").map((k) => result?.referenceDetail.prices[k]).filter((x): x is NonNullable<typeof x> => !!x);
        return (
          <Sheet title="Market price" {...p}>
            <div className="info">
              <p>{result?.referenceDetail.method}</p>
              {rows.length === 0 && <p>No market price right now.</p>}
              {rows.map((x) => (
                <div key={x.key} className="group mkt">
                  <div className="row kv"><span className="k">{x.key.toUpperCase()}</span><span className="v num">{usd(x.median)}{x.weak ? " · few sources" : ""}</span></div>
                  {x.sources.map((s) => <div key={s.venue} className="row kv"><span className="k"><a href={s.url} target="_blank" rel="noreferrer noopener">{s.venue}</a></span><span className="v num">{usd(s.price)} · {clock(s.at).slice(0, 5)}</span></div>)}
                </div>
              ))}
            </div>
          </Sheet>
        );
      }
      case "noanswer":
        return (
          <Sheet title="No answer" {...p}>
            <div className="info">{result?.failures.map((f, i) => <p key={i}><b>{providerName(f.provider)}.</b> {f.message}</p>)}</div>
          </Sheet>
        );
      case "plan": {
        const plan = result?.splitPlan;
        const sym = plan?.slices[0]?.from.symbol ?? "";
        return (
          <Sheet title="Split for price" {...p}>
            {plan ? (
              <div className="info">
                <div className="info-big num">{amount(plan.amountOut, plan.slices[0]?.to.symbol ?? "")}<small> {plan.slices[0]?.to.symbol}</small></div>
                <p className="tx">{plan.slices.length} parts, each at a different company. For each coin you send, the parts give you {plan.bendPoints}% more than one swap of the whole amount.</p>
                <ol className="parts">
                  {plan.slices.map((s, i) => (
                    <li key={s.routeId} className="part">
                      <span className="part-n num" aria-hidden="true">{i + 1}</span>
                      <Logos legs={s.legs} />
                      <span className="main"><span className="t"><span className="name">{labelOf(s).name}</span></span><span className="s"><span className="sub num">{amount(s.amountIn, s.from.symbol)} {s.from.symbol} → {amount(s.amountOut, s.to.symbol)} {s.to.symbol}</span></span></span>
                      <button type="button" className="btn-s" onClick={() => toPart(s.amountIn)} aria-label={`Swap part ${i + 1}: ${amount(s.amountIn, s.from.symbol)} ${s.from.symbol}`}>Swap</button>
                    </li>
                  ))}
                </ol>
                {Number(plan.kept) > 0 && <p>Keep {plan.kept} {sym} in your wallet.</p>}
                <p>{plan.note}</p>
                <p>Tap Swap to get a price for that part.</p>
              </div>
            ) : <p className="foot">No split plan for this amount.</p>}
          </Sheet>
        );
      }
      case "how": {
        if (!result || !fits) return <Sheet title="How we found this" {...p}><p className="foot">No prices yet.</p></Sheet>;
        const sv = servicesOf(result);
        const sh = shapesOf(result);
        return (
          <Sheet title="How we found this" {...p}>
            <div className="info">
              <div className="how-stats">
                <div><span className="info-big num">{sv.checked.length}</span><span className="lbl">{sv.checked.length === 1 ? "service checked" : "services checked"}</span></div>
                <div><span className="info-big num">{result.routes.length}</span><span className="lbl">routes built</span></div>
                <div><span className="info-big num">{policy.ourFeePct}%</span><span className="lbl">Unpair fee</span></div>
              </div>
              <p className="tx">We asked each service that takes this pair for a price, all at the same time. Then we joined the prices into routes: one company, or {sh.multi ? "up to 3 companies one after another" : "more steps when they fit"}. Each step of a route has its own price.</p>
            </div>
            <h3 className="group-h">Routes</h3>
            <div className="group">
              <div className="row kv"><span className="k">One company</span><span className="v num">{sh.direct}</span></div>
              <div className="row kv"><span className="k">More steps</span><span className="v num">{sh.multi}</span></div>
              {sh.parts > 0 && <button type="button" className="row kv press" onClick={() => open({ kind: "plan" })}><span className="k">Split for price</span><span className="v num">{sh.parts} parts</span><ChevronRight className="chev" size={18} aria-hidden="true" /></button>}
              <button type="button" className="row kv press" onClick={() => open({ kind: "why" })}><span className="k">Use 2 unrelated companies</span><span className="v">{!raw || !canSplit(raw) ? "Not for this pair" : splitOn ? "On" : "Off"}</span><ChevronRight className="chev" size={18} aria-hidden="true" /></button>
            </div>
            <h3 className="group-h">Market price</h3>
            <div className="group">
              <button type="button" className="row press" onClick={() => open({ kind: "market", keys: [fromA?.reference ?? "", toA?.reference ?? ""].filter(Boolean) as Asset["reference"][] })}>
                <span className="main"><span className="s wrap">{result.referenceDetail.method}</span></span>
                <ChevronRight className="chev" size={18} aria-hidden="true" />
              </button>
            </div>
            <h3 className="group-h">Services</h3>
            <div className="group">
              {sv.checked.map((id) => id === "eigenwallet" && cfg?.makers ? (
                // eigenwallet is many makers: its row opens the list of them, when our maker board is on.
                <button key={id} type="button" className={`row press${sv.silent.includes(id) ? " dim" : ""}`} onClick={() => open({ kind: "makers" })}>
                  <ProviderMark p={id} />
                  <span className="main"><span className="t"><span className="name">{providerName(id)}</span></span><span className="s"><span className="sub">{sv.silent.includes(id) ? "Gave no price" : "Gave a price"} · See makers</span></span></span>
                  <ChevronRight className="chev" size={18} aria-hidden="true" />
                </button>
              ) : (
                <div key={id} className={`row${sv.silent.includes(id) ? " dim" : ""}`}>
                  <ProviderMark p={id} />
                  <span className="main"><span className="t"><span className="name">{providerName(id)}</span></span><span className="s"><span className="sub">{sv.silent.includes(id) ? "Gave no price" : "Gave a price"}</span></span></span>
                </div>
              ))}
            </div>
            <div className="foot-row">
              <span>{busy ? "Asking again" : paused ? "These prices are old. Tap Refresh." : <Left until={gotAt + life} />}</span>
              <button type="button" className="btn-s strong" {...soft(busy, refresh)}><RefreshCw size={16} aria-hidden="true" /> Refresh</button>
            </div>
          </Sheet>
        );
      }
      case "makers":
        return <Suspense fallback={null}><MakersSheet {...p} res={result} stale={dim} refund={cfg?.facts["eigenwallet"]?.refundNote ?? ""} onRoute={openDetail} /></Suspense>;
      case "coin":
        return <CoinSheet side={spec.side} {...p} assets={pickable(mode, assets)} cur={spec.side === "from" ? from : to} onPick={(id) => (spec.side === "from" ? pickFrom(id) : pickTo(id))} />;
      case "history":
        return <OrdersSheet {...p} onOpen={(l) => go({ ...HOME, order: l.kind === "order" ? l.token : null, route: l.kind === "route" ? l.token : null })} />;
      case "options":
        return (
          <Sheet title="Options" {...p}>
            <h3 className="group-h">Theme</h3>
            <Seg<Theme> label="Theme" value={theme} onChange={setTheme} options={[["system", "System"], ["dark", "Dark"], ["light", "Light"]]} />
            <h3 className="group-h">Remember my last swap</h3>
            <Seg<"off" | "on"> label="Remember my last swap" value={keep ? "on" : "off"} options={[["off", "Off"], ["on", "On"]]}
              onChange={(v) => { const on = v === "on"; memory.setOn(on); setKeep(on); if (on && valid) memory.set({ from, to, amount: amt, mode }); }} />
            <p className="group-n">On: this browser keeps the pair and amount, and the page opens with them next time. Off: the saved pair is deleted. Either way, this browser keeps the link of each order for 30 days at most, and 7 days after the order finishes.</p>
            <h3 className="group-h">Addresses I used</h3>
            <div className="group">
              <div className="row save-row">
                <span className="main"><span className="t"><span className="name">{seenCount(local) ? `${seenCount(local)} kept on this device` : "None kept"}</span></span><span className="s"><span className="sub">Only a scrambled code of each payout address stays here, so we can tell you when you use one again.</span></span></span>
                {seenCount(local) > 0 && <button type="button" className="btn-s" onClick={() => { forget(local); setForgot((n) => n + 1); }}>Forget</button>}
              </div>
            </div>
            <h3 className="group-h">About</h3>
            <div className="group">
              <a className="row press how-link" href={pageHref("how", import.meta.env.BASE_URL)}>
                <span className="main"><span className="t"><span className="name">How Unpair works</span></span><span className="s"><span className="sub">Who sees what, what we keep, fees, risks and help</span></span></span>
                <ChevronRight className="chev" size={18} aria-hidden="true" />
              </a>
              <Fold>
                <summary className="row"><span className="main"><span className="t"><span className="name">How we score routes</span></span></span><ChevronRight className="chev" size={18} aria-hidden="true" /></summary>
                <div className="fold-body flat">
                  <p><b>Trust</b> drops for each party that can hold your coins, for how long, for the chance it asks for ID (the KYCnot.me scale, 0 to 4), and for closed code.</p>
                  <p><b>Privacy</b> drops when a company sees your IP address because you open its site, and when a company holds your coins.</p>
                  <p><b>The percentage</b> compares what you get with a market price: the median of recent prices from several public venues, none older than 5 minutes. It includes fees and spread. Your own fee to send the coins is extra.</p>
                  <p><b>Split</b> means no swap company, and no two swap companies with one backend, sees both where your coins come from and where they go.</p>
                  <p>The terms quote each company's own terms. Nothing here is advice.</p>
                </div>
              </Fold>
              <div className="row words-row"><span className="main"><span className="s wrap"><RecoveryLine /></span></span></div>
              <div className="row words-row"><span className="main"><span className="s wrap">Our server keeps nothing about you or your orders. Your browser holds the order link. If you lose it, the swap service's own page still shows your order.</span></span></div>
              <div className="row words-row"><span className="main"><span className="s wrap">{EDGE_LINE}</span></span></div>
            </div>
          </Sheet>
        );
    }
  }

}

/** How long these prices stay: up to a minute, less when a price on the pick ends sooner. */
function quoteLife(res: QuotesResponse | null, gotAt: number): number {
  const pick = res?.routes.find((r) => r.pick);
  const ends = (pick?.legs ?? []).map((l) => (l.validUntil ? Date.parse(l.validUntil) : NaN)).filter((t) => Number.isFinite(t));
  const soonest = ends.length ? Math.min(...ends) - 5_000 - gotAt : Infinity;
  return Math.max(15_000, Math.min(QUOTE_LIFE_MS, soonest));
}

/** A plain home: no sheet, no screen above it, no order. */
const isHome = (n: Nav | undefined): boolean => !!n && n.screen.s === "home" && n.sheets.length === 0 && !n.order && !n.route && !n.old;

/** The seconds until new prices, counted down. At zero, the prices are asked for when the sheet closes. */
function Left({ until }: { until: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.round((until - Date.now()) / 1000));
  return <>{left > 0 ? `New prices in ${left} s` : "New prices when you close this"}</>;
}

/** A quiet ring that empties until the prices are asked for again. */
function Ring({ ms }: { ms: number }) {
  return (
    <svg className="ring" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="8" className="ring-bg" />
      <circle cx="10" cy="10" r="8" className="ring-fg" pathLength={100} style={{ animationDuration: `${ms}ms` }} />
    </svg>
  );
}

/** The amount you get, counted from the last one to the new one. */
function Counted({ value }: { value: string }) {
  const n = useCount(Number(value));
  return <>{sig6(String(n))}</>;
}

function SkelRow() {
  return (
    <div className="route-row row" aria-busy="true" aria-label="Finding routes">
      <span className="sk sk-dot" />
      <span className="main"><span className="sk sk-l1" /><span className="sk sk-l2" /></span>
    </div>
  );
}

/**
 * The coin list: one row per coin. A coin on one network is picked with one tap. A coin on more networks (USDC, ETH)
 * opens to show its networks, and a network is picked there. Search reads the symbol, the name and the network.
 */
function CoinSheet({ side, top, onClose, assets, cur, onPick }: { side: "from" | "to"; top: boolean; onClose: () => void; assets: Asset[]; cur: string; onPick: (id: string) => void }) {
  const [q, setQ] = useState("");
  /** Coins the user opened or closed, for this search text. */
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const list = groupCoins(assets, q, cur, chainName);
  // The coin picked now, with its check mark, is in view when the list opens.
  const curRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { curRef.current?.scrollIntoView({ block: "center" }); }, []);
  const pick = (id: string) => { onPick(id); onClose(); };
  return (
    <Sheet title={side === "from" ? "You send" : "You get"} top={top} onClose={onClose}>
      <label className="search"><Search size={18} aria-hidden="true" /><span className="sr">Search coins or networks</span><input value={q} placeholder="Search coin or network" autoComplete="off" onChange={(e) => { setQ(e.target.value); setToggled({}); }} /></label>
      <div className="group">
        {list.map((g) => {
          const one = g.items.length === 1 ? g.items[0]! : null;
          const here = g.items.some((a) => a.id === cur);
          if (one) {
            return (
              <button key={g.symbol} ref={here ? curRef : undefined} type="button" className="row press" aria-current={here || undefined} onClick={() => pick(one.id)}>
                <CoinIcon a={one} />
                <span className="main"><span className="t"><span className="name">{g.symbol}</span></span><span className="s"><span className="sub">{chainName(one.chain)}</span></span></span>
                {here && <Check className="ac-tx" size={20} aria-hidden="true" />}
              </button>
            );
          }
          const open = toggled[g.symbol] ?? g.open;
          return (
            <div key={g.symbol} className="coin-group">
              <button type="button" ref={here && !open ? curRef : undefined} className="row press" aria-expanded={open} onClick={(e) => { const box = e.currentTarget.parentElement; setToggled((t) => ({ ...t, [g.symbol]: !open })); if (!open) revealSoon(() => box); }}>
                <CoinIcon a={{ symbol: g.symbol, chain: g.items[0]!.chain }} />
                <span className="main"><span className="t"><span className="name">{g.symbol}</span></span><span className="s"><span className="sub">On {networksLine(g.items, chainName)}</span></span></span>
                <ChevronRight className={`chev${open ? " up" : ""}`} size={18} aria-hidden="true" />
              </button>
              {open && g.items.map((a) => (
                <button key={a.id} ref={a.id === cur ? curRef : undefined} type="button" className="row press net-row" aria-current={a.id === cur || undefined} onClick={() => pick(a.id)}>
                  <CoinIcon a={a} size={28} />
                  <span className="main"><span className="t"><span className="name">{g.symbol} on {chainName(a.chain)}</span></span></span>
                  {a.id === cur && <Check className="ac-tx" size={20} aria-hidden="true" />}
                </button>
              ))}
            </div>
          );
        })}
        {list.length === 0 && <div className="row"><span className="main"><span className="s">No match</span></span></div>}
      </div>
    </Sheet>
  );
}

/** The amounts on home share one size: the longer of the two decides it, so both always fit. */
function fitSize(a: string, b: string): number {
  return Math.max(4, a.length, b.length);
}

const SheetSlot = ({ children }: { children: React.ReactNode }) => <>{children}</>;

/** The recovery help line, with each wallet name a link to its checked site. */
function RecoveryLine() {
  const url = (id: string) => walletsFor("zec").find((w) => w.id === id)?.url;
  return <>{RECOVERY_LINE.split(/(Zingo!|Zkool)/).map((t, i) => {
    const href = t === "Zingo!" ? url("zingo") : t === "Zkool" ? url("zkool") : undefined;
    return href ? <a key={i} className="inl" href={href} target="_blank" rel="noreferrer">{t}</a> : t;
  })}</>;
}
