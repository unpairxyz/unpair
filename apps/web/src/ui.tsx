import type { Asset } from "@unpair/core";
import { Check, Copy as CopyIcon, ExternalLink } from "lucide-react";
import { Children, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Term } from "./api";
import { radioStep } from "./list";
import { revealSoon } from "./motion";
import ada from "./coins/ada.svg";
import avax from "./coins/avax.svg";
import bch from "./coins/bch.svg";
import bnb from "./coins/bnb.svg";
import btc from "./coins/btc.svg";
import dai from "./coins/dai.svg";
import doge from "./coins/doge.svg";
import eth from "./coins/eth.svg";
import ltc from "./coins/ltc.svg";
import pol from "./coins/pol.svg";
import sol from "./coins/sol.svg";
import ton from "./coins/ton.svg";
import trx from "./coins/trx.svg";
import usdc from "./coins/usdc.svg";
import usdt from "./coins/usdt.svg";
import xmr from "./coins/xmr.svg";
import xrp from "./coins/xrp.svg";
import zec from "./coins/zec.svg";
import belugaLogo from "./providers/beluga.svg";
import changenowLogo from "./providers/changenow.png";
import eigenwalletLogo from "./providers/eigenwallet.svg";
import exolixLogo from "./providers/exolix.png";
import godexLogo from "./providers/godex.png";
import houdiniLogo from "./providers/houdini.png";
import layerswapLogo from "./providers/layerswap.png";
import lifiLogo from "./providers/lifi.svg";
import nanswapLogo from "./providers/nanswap.png";
import nearIntentsLogo from "./providers/nearintents.png";
import relayLogo from "./providers/relay.png";
import trocadorLogo from "./providers/trocador.png";
import wizardswapLogo from "./providers/wizardswap.png";

const COIN: Record<string, string> = {
  XMR: xmr, BTC: btc, LTC: ltc, ZEC: zec, ETH: eth, SOL: sol, BNB: bnb, USDC: usdc, USDT: usdt, DAI: dai,
  POL: pol, AVAX: avax, TRX: trx, DOGE: doge, XRP: xrp, TON: ton, ADA: ada, BCH: bch,
};
const CHAIN_ICON: Partial<Record<Asset["chain"], string>> = { ethereum: eth, solana: sol, tron: trx, bsc: bnb, polygon: pol, avalanche: avax };
const CHAIN_DOT: Partial<Record<Asset["chain"], string>> = { base: "#0052ff", arbitrum: "#28a0f0", optimism: "#ff0420" };
/** The chain each coin is native to. A coin on any other chain (ETH on Base) shows that chain in its corner. */
const HOME: Record<string, Asset["chain"]> = { ETH: "ethereum", BNB: "bsc", SOL: "solana", POL: "polygon", AVAX: "avalanche", TRX: "tron" };

const CHAIN_NAME: Record<Asset["chain"], string> = {
  monero: "Monero", bitcoin: "Bitcoin", litecoin: "Litecoin", zcash: "Zcash", ethereum: "Ethereum", base: "Base", arbitrum: "Arbitrum", solana: "Solana", tron: "Tron", bsc: "BNB Chain",
  optimism: "Optimism", polygon: "Polygon", avalanche: "Avalanche", dogecoin: "Dogecoin", xrp: "XRP Ledger", ton: "TON", cardano: "Cardano", bitcoincash: "Bitcoin Cash",
};
export function chainName(c: Asset["chain"]): string {
  return CHAIN_NAME[c] ?? c;
}

/** A token (USDC, USDT, DAI) or a coin away from its own chain (ETH on Base): its icon shows the chain. */
export function onOtherChain(a: Pick<Asset, "symbol" | "chain">): boolean {
  if (a.symbol === "USDC" || a.symbol === "USDT" || a.symbol === "DAI") return true;
  const home = HOME[a.symbol];
  return !!home && home !== a.chain;
}

export function providerName(p: string): string {
  return { houdini: "Houdini Swap", changenow: "ChangeNOW", eigenwallet: "eigenwallet", exolix: "Exolix", godex: "Godex", trocador: "Trocador", nanswap: "Nanswap", wizardswap: "WizardSwap", oneclick: "1Click", beluga: "Beluga", relay: "Relay", lifi: "LI.FI" }[p] ?? p;
}

/** A coin, with its chain in the corner when the coin is a token on someone else's chain. */
export function CoinIcon({ a, size = 32 }: { a: Pick<Asset, "symbol" | "chain">; size?: number }) {
  const token = onOtherChain(a);
  const badge = token ? CHAIN_ICON[a.chain] : undefined;
  const dot = token ? CHAIN_DOT[a.chain] : undefined;
  return (
    <span className="coin" style={{ width: size, height: size }} aria-hidden="true">
      {COIN[a.symbol] ? <img src={COIN[a.symbol]} alt="" /> : <span className="coin-fb">{a.symbol[0]}</span>}
      {badge && <span className="chain"><img src={badge} alt="" /></span>}
      {dot && <span className="chain" style={{ background: dot }} />}
    </span>
  );
}

/** A coin from its asset id, with the asset list when it has the coin. */
export function CoinOf({ id, assets, size }: { id: string; assets: Asset[]; size?: number }) {
  const a = assets.find((x) => x.id === id) ?? { symbol: id.toUpperCase().split("-")[0]!, chain: "monero" as const };
  return <CoinIcon a={a} {...(size ? { size } : {})} />;
}

/** Each provider's own icon, from its website. */
const PROVIDER_LOGO: Record<string, string> = {
  houdini: houdiniLogo, changenow: changenowLogo, eigenwallet: eigenwalletLogo, exolix: exolixLogo,
  godex: godexLogo, trocador: trocadorLogo, nanswap: nanswapLogo, wizardswap: wizardswapLogo,
  oneclick: nearIntentsLogo, beluga: belugaLogo, lifi: lifiLogo, relay: relayLogo, layerswap: layerswapLogo,
};
/** A company named in the server's lines, to its icon when we have one. */
const BY_NAME: Record<string, string> = { changenow: "changenow", exolix: "exolix", godex: "godex", trocador: "trocador", nanswap: "nanswap", wizardswap: "wizardswap", beluga: "beluga", lifi: "lifi", relay: "relay", layerswap: "layerswap" };
export const providerOfName = (name: string): string => BY_NAME[name.toLowerCase().replace(/[^a-z]/g, "")] ?? "";

/** Icons drawn edge to edge: they fill the circle, or their mark is cut. */
const FULL = new Set(["oneclick", "lifi", "relay", "layerswap"]);

/** A company mark: its icon, or its first letter. */
export function ProviderMark({ p, name, size }: { p: string; name?: string; size?: "lg" | "sm" }) {
  const logo = PROVIDER_LOGO[p];
  const letter = (name ?? providerName(p)).replace(/^Maker\s+/, "").trim().slice(0, 1).toUpperCase() || "?";
  return (
    <span className={`co${size ? ` co-${size}` : ""}${logo ? "" : " co-letter"}${FULL.has(p) ? " co-full" : ""}`} aria-hidden="true">
      {logo ? <img src={logo} alt="" /> : letter}
    </span>
  );
}

/** Up to two company marks, the second one over the first. */
export function Logos({ legs, size }: { legs: { provider: string; name: string }[]; size?: "lg" }) {
  return (
    <span className={`logos${size ? ` logos-${size}` : ""}${legs.length > 1 ? " two" : ""}`} aria-hidden="true">
      {legs.slice(0, 2).map((l, i) => <ProviderMark key={i} p={l.provider} name={l.name} {...(size ? { size } : {})} />)}
    </span>
  );
}

/** Two dots. Apart: no single company sees both sides. Joined: one company does. */
export function PrivacyMark({ split, label = true }: { split: boolean; label?: boolean }) {
  return <span className={`pm ${split ? "split" : "both"}`} {...(label ? { role: "img", "aria-label": split ? "Split" : "Sees both" } : { "aria-hidden": true })}><i /><i /></span>;
}

const TERM_TONE: Record<Term["tone"], string> = { good: "Good", warn: "Know this", bad: "Risk", plain: "Fact" };

/** What you accept, in the company's own words: the short line, then the full sentence. */
export function Terms({ list, termsUrl, provider }: { list: Term[]; termsUrl: string; provider: string }) {
  return (
    <div className="terms">
      {list.map((t, i) => (
        <p key={i} className="term">
          <i className={`tone ${t.tone}`} role="img" aria-label={TERM_TONE[t.tone]} />
          <span>{t.key === "note" || t.short.endsWith("…") ? t.detail : <><b>{t.short}.</b> {t.detail}</>}</span>
        </p>
      ))}
      {termsUrl && termsUrl !== "#" && (
        <a className="link-row" href={termsUrl} target="_blank" rel="noreferrer noopener">{providerName(provider)} terms <ExternalLink size={16} aria-hidden="true" /></a>
      )}
    </div>
  );
}

/** Arrow keys for a row of radio buttons: the focus and the choice move together. */
export function radioKeys(e: KeyboardEvent<HTMLElement>) {
  const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)')];
  const to = radioStep(e.key, all.indexOf(e.target as HTMLButtonElement), all.length);
  if (to === null) return;
  e.preventDefault();
  all[to]?.focus();
  all[to]?.click();
}

/** A segmented switch: radio buttons with arrow keys. */
/** A choice of a few. The value can be none of them: then none is checked, and Tab reaches the first. */
export function Seg<T extends string>({ label, value, options, onChange, off = [] }: { label: string; value: T | null; options: [T, string][]; onChange: (v: T) => void; off?: readonly T[] }) {
  const none = !options.some(([v]) => v === value);
  return (
    <div className="seg" role="radiogroup" aria-label={label} onKeyDown={radioKeys}>
      {options.map(([v, t], i) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} disabled={off.includes(v)} tabIndex={value === v || (none && i === 0) ? 0 : -1} onClick={() => onChange(v)}>{t}</button>
      ))}
    </div>
  );
}

/** Copy a text. The icon turns into a check for a moment. */
export function Copy({ text, label = "Copy", children, className = "ibtn" }: { text: string; label?: string; children?: ReactNode; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      aria-label={children ? undefined : done ? "Copied" : label}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        }).catch(() => undefined);
      }}
    >
      {done ? <Check className="pop" size={20} strokeWidth={2.5} aria-hidden="true" /> : <CopyIcon size={20} aria-hidden="true" />}
      {children && <span>{done ? "Copied" : children}</span>}
      <span className="sr" aria-live="polite">{done ? "Copied" : ""}</span>
    </button>
  );
}

/**
 * The Unpair mark: a coin cut in two, on a dark tile, drawn inline on a 32 px grid (same shapes as favicon.svg).
 * With `slip`, the two halves slide together along the cut once on load, and a short slip plays on hover (styles in theme.css).
 * The load class goes away when its animation ends, so moving the pointer away does not play the load again.
 */
export function Brand({ size = 28, slip = false }: { size?: number; slip?: boolean }) {
  const [loaded, setLoaded] = useState(!slip);
  return (
    <svg className={`brand-mark${slip ? " hov" : ""}${loaded ? "" : " slip"}`} viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false" onAnimationEnd={() => setLoaded(true)}>
      <rect width="32" height="32" rx="7" fill="#111114" />
      <g transform="translate(0 2)"><g className="bm-lo"><path d="M26.71 17.36A10.8 10.8 0 1 1 8.49 8.24Z" fill="#ff7a2e" /></g></g>
      <g transform="translate(-2 -2)"><g className="bm-hi"><path d="M26.71 17.36A10.8 10.8 0 0 0 8.49 8.24Z" fill="#f4f1ea" /></g></g>
    </svg>
  );
}

/**
 * A folded part: its first child is the summary row. The rest is only on the page while it is open,
 * so a closed fold adds no words to the screen. When the user opens it, the page scrolls to show it, if it must.
 */
export function Fold({ children, open = false }: { children: ReactNode; open?: boolean }) {
  const [on, setOn] = useState(open);
  const ref = useRef<HTMLDetailsElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    if (on && opened.current) revealSoon(() => ref.current);
    opened.current = false;
  }, [on]);
  const [head, ...body] = Children.toArray(children);
  return (
    <details ref={ref} className="fold" open={on} onToggle={(e) => {
      const now = e.currentTarget.open;
      // Only a user's open scrolls: a fold that starts open does not move the page.
      if (now && !on) opened.current = true;
      setOn(now);
    }}>{head}{on && body}</details>
  );
}

/**
 * A button that is off for a moment, such as while prices refresh, without `disabled`: a disabled button drops the
 * keyboard and screen reader focus to the page. It stays in the tab order, says it is off, and a click does nothing.
 */
export function soft(off: boolean, onClick: () => void): { "aria-disabled"?: true; onClick: () => void } {
  return { ...(off ? { "aria-disabled": true as const } : {}), onClick: () => { if (!off) onClick(); } };
}
